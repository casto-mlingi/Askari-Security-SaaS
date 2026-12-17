import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { fail, isUuid, one, q, route, text, tx } from './db.js';
import { mailReady, mailTo } from './mail.js';
import { sms, smsReady, toE164 } from './sms.js';

let SECRET = null;
/** Uses JWT_SECRET. Without one, makes a random secret once and keeps it in the database, never a value from the code. */
export async function loadSecret() {
  const env = process.env.JWT_SECRET;
  if (env && env !== 'dev-secret' && env.length >= 16) { SECRET = env; return; }
  console.warn('[auth] JWT_SECRET is missing or too short (16 characters or more). Using a generated one.');
  await q("INSERT INTO system_settings (key, value) VALUES ('jwt_secret', $1) ON CONFLICT (key) DO NOTHING", [crypto.randomBytes(48).toString('hex')]);
  SECRET = (await one("SELECT value FROM system_settings WHERE key = 'jwt_secret'")).value;
}

const BOOTSTRAP_ID = 'superadmin-bootstrap';
const BOOTSTRAP_EMAILS = ['admin@amini.co.tz', 'admin@amani.co.tz'];
const bootstrapPassword = () => {
  const p = process.env.MASTER_PASSWORD || process.env.AMINI_ADMIN_PASSWORD || '';
  return p.length >= 10 && p !== 'Admin@2027' ? p : null;
};
const sameText = (a, b) => { const h = s => crypto.createHash('sha256').update(String(s)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

/** An older name for the same job. */
const staffRole = r => { const s = String(r).toLowerCase(); return s === 'company_hr' ? 'hr_officer' : s; };
export const PRIVILEGED = ['super_admin', 'system_hr'];
export const isPrivileged = u => PRIVILEGED.includes(u.role);
export const isSelfOnly = u => u.role === 'guard' || u.role === 'applicant';
export const allow = (...roles) => (req, _res, next) => (roles.includes(req.user.role) ? next() : next(Object.assign(new Error('Your role cannot do this.'), { status: 403, code: 'forbidden' })));
/** The company a request acts for. Only platform staff may choose one. */
export const companyFor = (req, wanted) => (isPrivileged(req.user) ? (isUuid(wanted) ? wanted : null) : req.user.company_id || fail(403, 'Your account is not linked to a company.'));

// Accounts are re-read at most every 20 seconds, so removing or suspending someone takes effect quickly.
const accounts = new Map();
export const forgetAccount = id => (id ? accounts.delete(String(id)) : accounts.clear());
async function currentAccount(claims) {
  if (claims.sub === BOOTSTRAP_ID) return bootstrapPassword() ? { role: 'super_admin', company_id: null, full_name: 'AMINI Super Admin' } : null;
  const hit = accounts.get(claims.sub);
  if (hit && Date.now() - hit.at < 20000) return hit.account;
  let a = null;
  if (claims.role === 'guard' || claims.role === 'applicant') {
    const g = await one('SELECT g.full_name, g.status, g.company_id, c.is_active AS company_active FROM guards g LEFT JOIN companies c ON c.id = g.company_id WHERE g.id = $1', [claims.sub]);
    if (g && g.status !== 'blacklisted') a = { full_name: g.full_name, company_id: g.company_id, role: g.status === 'active' && g.company_id ? 'guard' : 'applicant' };
  } else {
    const p = await one(`SELECT COALESCE(p.full_name, u.full_name) AS full_name, COALESCE(u.role, p.role) AS role, p.client_id, (SELECT x.is_active FROM clients x WHERE x.id = p.client_id) AS client_active, COALESCE(p.company_id, u.company_id) AS company_id, COALESCE(p.is_active, true) AS is_active, c.is_active AS company_active
      FROM (SELECT $1::uuid AS id) x LEFT JOIN profiles p ON p.id = x.id LEFT JOIN users u ON u.id = x.id LEFT JOIN companies c ON c.id = COALESCE(p.company_id, u.company_id) WHERE p.id IS NOT NULL OR u.id IS NOT NULL`, [claims.sub]);
    if (p && p.is_active !== false && p.company_active !== false) a = { full_name: p.full_name, role: staffRole(p.role), company_id: p.company_id, client_id: p.client_id };
    if (a?.role === 'client' && (!p.client_id || p.client_active === false)) a = null;
  }
  if (accounts.size > 5000) accounts.clear();
  accounts.set(claims.sub, { at: Date.now(), account: a });
  return a;
}

const signedOut = new Map();
const bearer = req => { const h = req.headers.authorization || ''; return h.startsWith('Bearer ') ? h.slice(7) : null; };
export const requireAuth = (req, _res, next) => {
  (async () => {
    const token = bearer(req);
    if (!token || signedOut.has(token)) fail(401, 'Please sign in.', 'unauthorized');
    let claims;
    try { claims = jwt.verify(token, SECRET, { algorithms: ['HS256'] }); } catch { fail(401, 'Your session has ended. Please sign in again.', 'unauthorized'); }
    if (claims.scope) fail(401, 'Please sign in.', 'unauthorized');
    const a = claims.sub === BOOTSTRAP_ID || isUuid(claims.sub) ? await currentAccount(claims) : null;
    if (!a) fail(401, 'This account can no longer sign in.', 'unauthorized');
    // A client sees only what is made for clients, whatever else is added later.
    if (a.role === 'client' && !/^\/api\/(auth|client|chat|upload|sync\/versions)(\/|\?|$)/.test(req.originalUrl)) fail(403, 'Your account cannot open this.', 'forbidden');
    req.user = { sub: claims.sub, id: isUuid(claims.sub) ? claims.sub : null, email: claims.email, ...a };
  })().then(() => next(), next);
};

const hoursFor = role => (role === 'super_admin' ? 24 : 12);
const fileToken = sub => jwt.sign({ sub, scope: 'files' }, SECRET, { expiresIn: '24h' });
/** Identity papers are only served to someone who is signed in. */
export const requireFileAccess = (req, res, next) => {
  if (process.env.FILES_PUBLIC === '1') return next();
  try { if (jwt.verify(String(req.query.t || ''), SECRET, { algorithms: ['HS256'] }).scope === 'files') return next(); } catch { }
  res.status(401).type('text').send('Please sign in to open this file.');
};
const session = u => ({
  token: jwt.sign({ sub: u.id, role: u.role, email: u.email, company_id: u.company_id || null }, SECRET, { expiresIn: `${hoursFor(u.role)}h` }),
  file_token: fileToken(u.id),
  user: { id: u.id, full_name: u.full_name || 'User', role: u.role, email: u.email, company_id: u.company_id || null, is_active: true },
  expires_at: new Date(Date.now() + hoursFor(u.role) * 3600000).toISOString(),
});

// Ten wrong passwords in 15 minutes locks that email for that address for the rest of the window.
const attempts = new Map();
const WINDOW = 15 * 60000;
const tooMany = key => { const a = attempts.get(key); return !!a && Date.now() - a.at < WINDOW && a.n >= 10; };
const missed = key => { const a = attempts.get(key); if (!a || Date.now() - a.at >= WINDOW) attempts.set(key, { n: 1, at: Date.now() }); else a.n++; };
setInterval(() => { const now = Date.now(); for (const [k, a] of attempts) if (now - a.at >= WINDOW) attempts.delete(k); for (const [t, exp] of signedOut) if (exp < now) signedOut.delete(t); }, WINDOW).unref();

export const hashPassword = p => bcrypt.hash(String(p), 10);
export const checkNewPassword = p => (String(p || '').length >= 8 ? String(p) : fail(400, 'Use a password of at least 8 characters.'));
export const emailTaken = async (email, exceptId = null) => !!(await one(`SELECT 1 AS x FROM (SELECT id, email FROM profiles UNION ALL SELECT id, email FROM users UNION ALL SELECT id, email FROM guards) a WHERE lower(a.email) = $1 AND ($2::uuid IS NULL OR a.id <> $2) LIMIT 1`, [email, exceptId]));

export const auth = Router();

auth.post('/auth/login', route(async req => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const password = String(req.body?.password || '');
  if (!email || !password) fail(400, 'Enter your email and password.');
  const key = `${email}|${req.ip}`;
  if (tooMany(key)) fail(429, 'Too many wrong passwords. Wait 15 minutes and try again.', 'too_many_attempts');
  const wrong = () => { missed(key); fail(401, 'Invalid email or password', 'invalid_credentials'); };

  const master = bootstrapPassword();
  if (master && BOOTSTRAP_EMAILS.includes(email) && sameText(password, master)) return session({ id: BOOTSTRAP_ID, full_name: 'AMINI Super Admin', role: 'super_admin', email });

  const [user, profile] = await Promise.all([
    one('SELECT id, email, role, password, full_name, company_id FROM users WHERE lower(email) = $1 LIMIT 1', [email]),
    one('SELECT id, email, role, password_hash, full_name, company_id, is_active FROM profiles WHERE lower(email) = $1 LIMIT 1', [email]),
  ]);
  if (user || profile) {
    const stored = String(user?.password || profile?.password_hash || '');
    const good = stored.startsWith('$') ? await bcrypt.compare(password, stored) : !!stored && sameText(password, stored);
    if (!good) wrong();
    if (!stored.startsWith('$') && user) await q('UPDATE users SET password = $1 WHERE id = $2', [await hashPassword(password), user.id]);
    if (profile?.is_active === false) fail(403, 'This account has been deactivated. Ask your administrator.', 'account_disabled');
    const company_id = profile?.company_id || user?.company_id || null;
    if (company_id && (await one('SELECT is_active FROM companies WHERE id = $1', [company_id]))?.is_active === false) fail(403, 'Your company\'s access is suspended. Contact AMINI.', 'company_suspended');
    attempts.delete(key);
    return session({ id: profile?.id || user.id, email, role: staffRole(user?.role || profile.role), full_name: profile?.full_name || user?.full_name, company_id });
  }

  const g = await one('SELECT id, email, full_name, status, company_id, password_hash, dossier_data FROM guards WHERE lower(email) = $1 ORDER BY (company_id IS NOT NULL) DESC, created_at DESC LIMIT 1', [email]);
  if (!g) wrong();
  const stored = [g.password_hash, g.dossier_data?.password_hash].find(h => String(h || '').startsWith('$'));
  if (!stored) fail(403, 'No password has been set for this account. Ask HR to set one for you.', 'password_not_set');
  if (!(await bcrypt.compare(password, stored))) wrong();
  if (g.status === 'blacklisted') fail(403, 'This account is blocked. Contact the deployment office.', 'blacklisted');
  if (!g.password_hash) await q("UPDATE guards SET password_hash = $1, dossier_data = dossier_data - 'password_hash' WHERE id = $2", [stored, g.id]);
  attempts.delete(key);
  return session({ id: g.id, email, full_name: g.full_name, company_id: g.company_id, role: g.status === 'active' && g.company_id ? 'guard' : 'applicant' });
}));

auth.post('/auth/logout', requireAuth, route(async req => { signedOut.set(bearer(req), Date.now() + 25 * 3600000); return { success: true }; }));

auth.post('/auth/refresh', route(async req => {
  const token = bearer(req);
  if (!token || signedOut.has(token)) fail(401, 'Please sign in.', 'unauthorized');
  let c;
  try { c = jwt.verify(token, SECRET, { ignoreExpiration: true, algorithms: ['HS256'] }); } catch { fail(401, 'Please sign in.', 'unauthorized'); }
  if (c.scope || (c.exp && Date.now() / 1000 - c.exp > 300)) fail(401, 'Your session has ended. Please sign in again.', 'refresh_expired');
  forgetAccount(c.sub);
  const a = c.sub === BOOTSTRAP_ID || isUuid(c.sub) ? await currentAccount(c) : null;
  if (!a) fail(401, 'This account can no longer sign in.', 'unauthorized');
  return session({ id: c.sub, email: c.email, ...a });
}));

auth.post('/auth/file-token', requireAuth, route(async req => ({ file_token: fileToken(req.user.sub) })));

auth.post('/auth/change-password', requireAuth, route(async req => {
  const next = checkNewPassword(req.body?.new_password);
  const { id, role } = req.user;
  if (!id) fail(400, 'This account\'s password is set on the server (MASTER_PASSWORD).');
  const guard = role === 'guard' || role === 'applicant';
  const row = guard ? await one('SELECT password_hash AS h FROM guards WHERE id = $1', [id])
    : await one('SELECT COALESCE((SELECT password FROM users WHERE id = $1), (SELECT password_hash FROM profiles WHERE id = $1)) AS h', [id]);
  if (!row?.h || !(await bcrypt.compare(String(req.body?.current_password || ''), row.h))) fail(400, 'Your current password is not right.');
  await setPassword(id, next, guard);
  return { ok: true };
}));

export async function setPassword(id, password, isGuard) {
  const hash = await hashPassword(checkNewPassword(password));
  if (isGuard) await q("UPDATE guards SET password_hash = $1, dossier_data = COALESCE(dossier_data, '{}'::jsonb) - 'password_hash' WHERE id = $2", [hash, id]);
  else await tx(async t => { await t.q('UPDATE profiles SET password_hash = $1, updated_at = now() WHERE id = $2', [hash, id]); await t.q('UPDATE users SET password = $1 WHERE id = $2', [hash, id]); });
}

// ---- Forgotten password ----
const asked = new Map();
auth.post('/auth/forgot', route(async req => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter the email you sign in with.');
  const recent = k => (asked.get(k) || []).filter(t => Date.now() - t < 3600000);
  if (recent(email).length >= 4 || recent(req.ip).length >= 30) fail(429, 'Too many requests. Wait an hour and try again.', 'too_many_attempts');
  for (const k of [email, req.ip]) asked.set(k, [...recent(k), Date.now()]);
  if (asked.size > 5000) asked.clear();
  const a = await one(`SELECT p.id, p.full_name, p.phone, p.company_id, false AS guard FROM profiles p WHERE lower(p.email) = $1 AND p.is_active IS NOT FALSE
    UNION ALL SELECT g.id, g.full_name, g.phone, g.company_id, true FROM guards g WHERE lower(g.email) = $1 AND g.status <> 'blacklisted' LIMIT 1`, [email]);
  const byCode = smsReady || mailReady;
  if (a) {
    if ((smsReady && toE164(a.phone)) || mailReady) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'), words = `AMINI: ${code} is your code to set a new password. It works for 15 minutes. Never share it.`;
      await q('UPDATE password_codes SET used_at = now() WHERE account_id = $1 AND used_at IS NULL', [a.id]);
      await q('INSERT INTO password_codes (account_id, is_guard, code_hash) VALUES ($1,$2,$3)', [a.id, a.guard, await bcrypt.hash(code, 8)]);
      if (smsReady && toE164(a.phone)) sms(a.phone, words); else mailTo(email, 'Your AMINI code', words);
    } else if (!(await one("SELECT 1 AS x FROM field_alerts WHERE kind = 'password_help' AND status = 'open' AND detail LIKE $1", [`%${email}%`]))) {
      await q("INSERT INTO field_alerts (company_id, guard_id, from_name, phone, kind, detail) VALUES ($1,$2,$3,$4,'password_help',$5)", [a.company_id, a.guard ? a.id : null, a.full_name, a.phone, `Forgot the password for ${email}. Set a new one in Personnel.`]);
    }
  }
  // The same answer whether or not the account exists, so nobody can fish for emails.
  return { ok: true, by_code: byCode };
}));
auth.post('/auth/reset', route(async req => {
  const email = String(req.body?.email || '').toLowerCase().trim(), code = String(req.body?.code || '').replace(/\D/g, '');
  const next = checkNewPassword(req.body?.new_password), wrong = () => fail(400, 'That code is wrong or has run out. Ask for a new one.', 'bad_code');
  const c = await one(`UPDATE password_codes SET tries = tries + 1 WHERE id = (SELECT c.id FROM password_codes c WHERE c.used_at IS NULL AND c.created_at > now() - interval '15 minutes' AND c.tries < 5
    AND c.account_id IN (SELECT id FROM profiles WHERE lower(email) = $1 UNION SELECT id FROM guards WHERE lower(email) = $1) ORDER BY c.created_at DESC LIMIT 1) RETURNING *`, [email]);
  if (!c || !(await bcrypt.compare(code, c.code_hash))) wrong();
  if (!(await one('UPDATE password_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [c.id]))) wrong();
  await setPassword(c.account_id, next, c.is_guard);
  for (const k of [...attempts.keys()]) if (k.startsWith(`${email}|`)) attempts.delete(k);
  return { ok: true };
}));

/** USSD PINs are 4 to 6 digits, and not one of the first few anyone would try. */
export const weakPin = p => /^(\d)\1+$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p);
export const hashPin = async p => {
  const pin = String(p || '');
  if (!/^\d{4,6}$/.test(pin)) fail(400, 'A PIN is 4 to 6 digits.');
  if (weakPin(pin)) fail(400, 'That PIN is too easy to guess. Choose another.');
  return bcrypt.hash(pin, 8);
};

const signups = new Map();
auth.post('/public/signup', route(async req => {
  const n = (signups.get(req.ip) || []).filter(t => Date.now() - t < 3600000);
  if (n.length >= 20) fail(429, 'Too many sign-ups from this connection. Try again in an hour.');
  const b = req.body || {};
  const full_name = text(b.full_name, 120), phone = text(b.phone, 20), email = String(b.email || '').toLowerCase().trim();
  if (!full_name || !phone || !/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter your full name, phone number and a valid email.');
  checkNewPassword(b.password);
  if (await emailTaken(email)) fail(409, 'This email already has an account. Sign in instead.', 'conflict');
  const guard = await one(`INSERT INTO guards (full_name, nida_number, phone, dob, email, status, performance_score, password_hash, dossier_data, created_at, updated_at)
    VALUES ($1, NULL, $2, $3, $4, 'draft', 100, $5, '{"signup_method":"public"}', now(), now()) RETURNING id, full_name, phone, dob, email, status, created_at`,
    [full_name, phone, text(b.dob, 10), email, await hashPassword(b.password)]);
  signups.set(req.ip, [...n, Date.now()]);
  return { ok: true, guard, ...session({ ...guard, role: 'applicant' }) };
}));

/** One line in the activity log. Never holds up or breaks the action it records. */
export const record = (req, action, { entity, id, detail, company_id } = {}) => {
  q('INSERT INTO activity_log (company_id, actor_id, actor_name, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [company_id ?? req.user.company_id ?? null, req.user.id, req.user.full_name || req.user.email, action, entity || null, id ? String(id) : null, text(detail, 500)]).catch(e => console.warn('[activity]', e.message));
};
