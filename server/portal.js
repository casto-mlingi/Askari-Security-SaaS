import { Router } from 'express';
import crypto from 'crypto';
import { day, fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { allow, checkNewPassword, companyFor, emailTaken, forgetAccount, hashPassword, record, requireAuth, setPassword } from './auth.js';
import { dutySite, guardFor, raise, recordIncident, today } from './field.js';
import { sms, smsReady } from './sms.js';
import { pulse } from './sync.js';

export const portal = Router();
portal.use(requireAuth);
const DESK = ['super_admin', 'company_admin', 'operations_manager', 'hr_officer', 'control_room'];
const needCompany = (req, v) => companyFor(req, v) || fail(400, 'Choose a company.', 'choose_company');
const files = v => (Array.isArray(v) ? v : []).map(x => text(x, 300)).filter(x => x && /^[\w.\-:/]+$/.test(x)).slice(0, 6);

// ---- Messages. The control room is at the centre: everyone else talks to it, or to their own site's group. ----
const mine = async u => {
  if (u.role === 'guard') { const s = await dutySite(u.id); return [['guard', u.id], ...(s ? [['site', s.id]] : [])]; }
  if (u.role === 'client') return [['client', u.client_id]];
  return [['staff', u.id], ...(u.role === 'supervisor' ? (await q('SELECT id FROM sites WHERE supervisor_id = $1', [u.id])).map(s => ['site', s.id]) : [])];
};
const titleOf = async (kind, id, company_id) => (await one({ guard: 'SELECT full_name AS n FROM guards WHERE id = $1 AND company_id = $2', staff: 'SELECT full_name AS n FROM profiles WHERE id = $1 AND company_id = $2', site: 'SELECT name AS n FROM sites WHERE id = $1 AND company_id = $2', client: 'SELECT name AS n FROM clients WHERE id = $1 AND company_id = $2' }[kind], [id, company_id]))?.n || fail(404, 'Not found.', 'not_found');
async function open(company_id, kind, id) {
  if (!['guard', 'staff', 'site', 'client'].includes(kind) || !isUuid(id)) fail(400, 'Choose who to write to.');
  const title = await titleOf(kind, id, company_id);
  return one('INSERT INTO chat_threads (company_id, kind, subject_id, title) VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, kind, subject_id) DO UPDATE SET title = EXCLUDED.title RETURNING *', [company_id, kind, id, title]);
}
const isDesk = u => DESK.includes(u.role);
const thread = async req => {
  const t = isUuid(req.params.id) ? await one('SELECT * FROM chat_threads WHERE id = $1', [req.params.id]) : null, u = req.user;
  if (!t || (u.role !== 'super_admin' && t.company_id !== u.company_id)) fail(404, 'Conversation not found.', 'not_found');
  if (!isDesk(u) && !(await mine(u)).some(([k, id]) => k === t.kind && id === t.subject_id)) fail(404, 'Conversation not found.', 'not_found');
  return t;
};
const CHATTERS = allow(...DESK, 'guard', 'client', 'supervisor', 'procurement', 'reg_officer', 'finance');
const reader = u => u.id || '00000000-0000-0000-0000-000000000000';
portal.get('/chat/threads', CHATTERS, route(async req => {
  const u = req.user, c = u.role === 'super_admin' ? needCompany(req, req.query.company_id) : u.company_id;
  if (!isDesk(u)) for (const [k, id] of await mine(u)) await open(c, k, id);
  const own = isDesk(u) ? null : (await mine(u)).map(([k, id]) => `${k}${id}`);
  const rows = await q(`SELECT t.*, (SELECT COUNT(*)::int FROM chat_messages m WHERE m.thread_id = t.id AND m.sender_id IS DISTINCT FROM $2 AND m.created_at > COALESCE((SELECT read_at FROM chat_reads r WHERE r.thread_id = t.id AND r.reader_id = $2), '2000-01-01')) AS unread
    FROM chat_threads t WHERE t.company_id = $1 AND ($3::text[] IS NULL OR t.kind || t.subject_id = ANY($3)) AND ($3::text[] IS NOT NULL OR t.last_at IS NOT NULL) ORDER BY t.last_at DESC NULLS LAST LIMIT 500`, [c, reader(u), own]);
  // To everyone outside the desk, their own conversation is simply "Control room".
  return rows.map(t => ({ ...t, title: !isDesk(u) && t.kind !== 'site' ? 'Control room' : t.title }));
}));
portal.get('/chat/unread', CHATTERS, route(async req => {
  const u = req.user, c = u.role === 'super_admin' ? companyFor(req, req.query.company_id) : u.company_id;
  if (!c) return { n: 0 };
  const own = isDesk(u) ? null : (await mine(u)).map(([k, id]) => `${k}${id}`);
  return one(`SELECT COUNT(DISTINCT t.id)::int AS n FROM chat_threads t JOIN chat_messages m ON m.thread_id = t.id WHERE t.company_id = $1 AND ($3::text[] IS NULL OR t.kind || t.subject_id = ANY($3)) AND m.sender_id IS DISTINCT FROM $2
    AND m.created_at > COALESCE((SELECT read_at FROM chat_reads r WHERE r.thread_id = t.id AND r.reader_id = $2), '2000-01-01')`, [c, reader(u), own]);
}));
/** Everyone the control room can write to. */
portal.get('/chat/people', allow(...DESK), route(async req => {
  const c = needCompany(req, req.query.company_id);
  const [guards, staff, sites, clients] = await Promise.all([
    q("SELECT g.id, g.full_name AS name, g.phone, s.name AS detail FROM guards g LEFT JOIN sites s ON s.id = g.current_site_id WHERE g.company_id = $1 AND g.status = 'active' ORDER BY g.full_name", [c]),
    q("SELECT id, full_name AS name, phone, role AS detail FROM profiles WHERE company_id = $1 AND is_active IS NOT FALSE AND role NOT IN ('client','guard','applicant') AND id IS DISTINCT FROM $2 ORDER BY full_name", [c, req.user.id]),
    q('SELECT id, name FROM sites WHERE company_id = $1 ORDER BY name', [c]), q('SELECT id, name, contact_name AS detail FROM clients WHERE company_id = $1 AND is_active ORDER BY name', [c])]);
  return { guards, staff, sites, clients, sms_ready: smsReady };
}));
portal.post('/chat/open', allow(...DESK), route(async req => open(needCompany(req, req.body?.company_id), req.body?.kind, req.body?.id)));
portal.get('/chat/threads/:id', CHATTERS, route(async req => {
  const t = await thread(req);
  const rows = await q('SELECT * FROM (SELECT * FROM chat_messages WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 200) x ORDER BY created_at', [t.id]);
  await q('INSERT INTO chat_reads (thread_id, reader_id) VALUES ($1,$2) ON CONFLICT (thread_id, reader_id) DO UPDATE SET read_at = now()', [t.id, reader(req.user)]);
  return { thread: { ...t, title: !isDesk(req.user) && t.kind !== 'site' ? 'Control room' : t.title }, messages: rows };
}));
async function say(t, { id, name, role }, body, file_url = null, via = 'app') {
  const m = await one('INSERT INTO chat_messages (thread_id, sender_id, sender_name, sender_role, body, file_url, via) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [t.id, id, name, role, body, file_url, via]);
  await q('UPDATE chat_threads SET last_text = $2, last_from = $3, last_at = now() WHERE id = $1', [t.id, body ? body.slice(0, 140) : 'Photo or file', name]);
  pulse(t.company_id, ['chat']);
  return m;
}
portal.post('/chat/threads/:id', CHATTERS, route(async (req, res) => {
  const t = await thread(req), body = text(req.body?.body, 2000), file = files([req.body?.file_url])[0] || null;
  if (!body && !file) fail(400, 'Write a message first.');
  const m = await say(t, { id: reader(req.user), name: req.user.full_name, role: req.user.role }, body, file);
  await q('INSERT INTO chat_reads (thread_id, reader_id, read_at) VALUES ($1,$2,now()) ON CONFLICT (thread_id, reader_id) DO UPDATE SET read_at = now()', [t.id, reader(req.user)]); // writing back means it was read
  if (req.body?.sms && isDesk(req.user) && body) {
    const to = t.kind === 'guard' ? await q('SELECT phone FROM guards WHERE id = $1', [t.subject_id]) : t.kind === 'staff' ? await q('SELECT phone FROM profiles WHERE id = $1', [t.subject_id])
      : t.kind === 'site' ? await q("SELECT DISTINCT g.phone FROM attendance_logs a JOIN guards g ON g.id = a.guard_id WHERE a.site_id = $1 AND a.status = 'present' AND a.checked_out_at IS NULL AND a.checked_in_at > now() - interval '16 hours'", [t.subject_id]) : [];
    for (const p of to) sms(p.phone, `AMINI ${req.user.full_name}: ${body}`);
  }
  res.status(201);
  return m;
}));
/** A guard's reply by SMS, or a message left by USSD. */
export async function fromPhone(guard, words) { const body = text(words, 1000); if (body) await say(await open(guard.company_id, 'guard', guard.id), { id: guard.id, name: guard.full_name, role: 'guard' }, body, null, 'sms'); }
export const unreadFor = async guard => { const m = await one("SELECT m.*, t.id AS tid FROM chat_threads t JOIN chat_messages m ON m.thread_id = t.id WHERE t.kind = 'guard' AND t.subject_id = $1 AND m.sender_id IS DISTINCT FROM $1 AND m.created_at > COALESCE((SELECT read_at FROM chat_reads WHERE thread_id = t.id AND reader_id = $1), now() - interval '7 days') ORDER BY m.created_at LIMIT 1", [guard.id]); if (m) await q('INSERT INTO chat_reads (thread_id, reader_id, read_at) VALUES ($1,$2,$3) ON CONFLICT (thread_id, reader_id) DO UPDATE SET read_at = EXCLUDED.read_at', [m.tid, guard.id, m.created_at]); return m; };

// ---- Occurrence book ----
const LOG = ['note', 'visitor', 'handover', 'delivery', 'vehicle', 'fault'];
portal.get('/site-log', allow(...DESK, 'supervisor', 'guard'), route(async req => {
  const u = req.user, days = Math.min(92, Math.max(1, Number(req.query.days) || 14)), sites = u.role === 'guard' ? [(await dutySite(u.id))?.id].filter(Boolean) : u.role === 'supervisor' ? (await q('SELECT id FROM sites WHERE supervisor_id = $1', [u.id])).map(s => s.id) : null;
  const c = u.role === 'super_admin' ? needCompany(req, req.query.company_id) : u.company_id;
  return q("SELECT l.*, s.name AS site_name FROM site_log l JOIN sites s ON s.id = l.site_id WHERE l.company_id = $1 AND ($2::uuid[] IS NULL OR l.site_id = ANY($2)) AND l.created_at > now() - ($3 || ' days')::interval ORDER BY l.created_at DESC LIMIT 3000", [c, sites, String(days)]);
}));
portal.post('/site-log', allow(...DESK, 'supervisor', 'guard'), route(async (req, res) => {
  const u = req.user, b = req.body || {}, site_id = u.role === 'guard' ? (await dutySite(u.id))?.id : uuidOrNull(b.site_id);
  const s = site_id && await one('SELECT * FROM sites WHERE id = $1', [site_id]);
  if (!s || (u.role !== 'super_admin' && s.company_id !== u.company_id) || (u.role === 'supervisor' && s.supervisor_id !== u.id)) fail(404, 'Choose a site.', 'not_found');
  const l = await one('INSERT INTO site_log (company_id, site_id, author_id, author_name, author_role, kind, detail, photo_url, for_client) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [s.company_id, s.id, u.id, u.full_name, u.role, LOG.includes(b.kind) ? b.kind : 'note', text(b.detail, 3000) || fail(400, 'Write what happened.'), files([b.photo_url])[0] || null, u.role === 'guard' ? false : !!b.for_client]);
  res.status(201);
  return { ...l, site_name: s.name };
}));
portal.patch('/site-log/:id', allow(...DESK, 'supervisor'), route(async req => {
  const l = await one('UPDATE site_log SET for_client = $2 WHERE id = $1 AND ($3::uuid IS NULL OR company_id = $3) AND ($4::uuid IS NULL OR site_id IN (SELECT id FROM sites WHERE supervisor_id = $4)) RETURNING *', [uuidOrNull(req.params.id), !!req.body?.for_client, req.user.role === 'super_admin' ? null : req.user.company_id, req.user.role === 'supervisor' ? req.user.id : null]);
  return l || fail(404, 'Entry not found.', 'not_found');
}));

// ---- Client sign-ins ----
const OWN = allow('super_admin', 'company_admin', 'operations_manager', 'finance');
const clientOf = async (req, id) => { const c = isUuid(id) ? await one('SELECT * FROM clients WHERE id = $1', [id]) : null; return c && (req.user.role === 'super_admin' || c.company_id === req.user.company_id) ? c : fail(404, 'Client not found.', 'not_found'); };
portal.get('/clients/:id/logins', OWN, route(async req => q("SELECT id, full_name, email, phone, is_active, created_at FROM profiles WHERE client_id = $1 AND role = 'client' ORDER BY full_name", [(await clientOf(req, req.params.id)).id])));
portal.post('/clients/:id/logins', OWN, route(async (req, res) => {
  const c = await clientOf(req, req.params.id), b = req.body || {}, email = String(b.email || '').toLowerCase().trim(), name = text(b.full_name, 120) || fail(400, 'Enter the person\'s name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter a valid email.');
  checkNewPassword(b.password);
  if (await emailTaken(email)) fail(409, 'This email already has an account.', 'conflict');
  const id = crypto.randomUUID(), hash = await hashPassword(b.password);
  const p = await tx(async t => {
    await t.q("INSERT INTO users (id, email, role, password, full_name, company_id) VALUES ($1,$2,'client',$3,$4,$5)", [id, email, hash, name, c.company_id]);
    return t.one("INSERT INTO profiles (id, email, role, password_hash, full_name, company_id, client_id, phone, is_active) VALUES ($1,$2,'client',$3,$4,$5,$6,$7,true) RETURNING id, full_name, email, phone, is_active, created_at", [id, email, hash, name, c.company_id, c.id, text(b.phone, 30)]);
  });
  record(req, 'Gave a client a sign-in', { entity: 'client', id: c.id, detail: `${name}, ${c.name}`, company_id: c.company_id });
  res.status(201);
  return p;
}));
portal.patch('/clients/:id/logins/:login', OWN, route(async req => {
  const c = await clientOf(req, req.params.id), p = isUuid(req.params.login) ? await one("SELECT id, full_name FROM profiles WHERE id = $1 AND client_id = $2 AND role = 'client'", [req.params.login, c.id]) : null;
  if (!p) fail(404, 'Sign-in not found.', 'not_found');
  if (req.body?.password) await setPassword(p.id, req.body.password, false);
  if (typeof req.body?.is_active === 'boolean') await q('UPDATE profiles SET is_active = $2 WHERE id = $1', [p.id, req.body.is_active]);
  forgetAccount(p.id);
  record(req, req.body?.password ? 'Set a client\'s password' : 'Changed a client sign-in', { entity: 'client', id: c.id, detail: p.full_name, company_id: c.company_id });
  return one('SELECT id, full_name, email, phone, is_active, created_at FROM profiles WHERE id = $1', [p.id]);
}));

// ---- What the client sees ----
const CLIENT = allow('client');
portal.get('/client/home', CLIENT, route(async req => {
  const c = req.user.client_id, now = today();
  const [client, sites, team, seen, log, rounds, invoices] = await Promise.all([
    one('SELECT c.name, m.name AS company_name, m.phone AS company_phone FROM clients c JOIN companies m ON m.id = c.company_id WHERE c.id = $1', [c]),
    q('SELECT s.id, s.name, p.full_name AS supervisor_name, p.phone AS supervisor_phone, COALESCE((SELECT SUM(guards_needed) FROM site_posts WHERE site_id = s.id), 0)::int AS needed FROM sites s LEFT JOIN profiles p ON p.id = s.supervisor_id WHERE s.client_id = $1 ORDER BY s.name', [c]),
    // Names and photos only. NIDA numbers, phones and pay never leave the security company.
    q(`SELECT r.site_id, r.shift_date, r.shift_type, r.status, g.id AS guard_id, g.full_name, g.passport_photo_url, COALESCE(x.starts_at, CASE r.shift_type WHEN 'day' THEN '06:00' WHEN 'swing' THEN '14:00' ELSE '18:00' END) AS starts_at FROM rosters r JOIN sites s ON s.id = r.site_id JOIN guards g ON g.id = r.guard_id LEFT JOIN site_posts x ON x.site_id = r.site_id AND x.shift_type = r.shift_type WHERE s.client_id = $1 AND r.shift_date BETWEEN $2::date - 1 AND $2::date + 6 AND r.status <> 'on_leave' ORDER BY r.shift_date, r.shift_type, g.full_name`, [c, now]),
    q("SELECT a.guard_id, a.site_id, g.full_name, g.passport_photo_url, a.checked_in_at, a.checked_out_at FROM attendance_logs a JOIN sites s ON s.id = a.site_id JOIN guards g ON g.id = a.guard_id WHERE s.client_id = $1 AND a.status = 'present' AND a.checked_in_at > now() - interval '7 days' ORDER BY a.checked_in_at DESC LIMIT 500", [c]),
    q('SELECT l.id, l.site_id, l.kind, l.detail, l.photo_url, l.author_role, l.created_at, s.name AS site_name FROM site_log l JOIN sites s ON s.id = l.site_id WHERE s.client_id = $1 AND l.for_client ORDER BY l.created_at DESC LIMIT 100', [c]),
    q("SELECT r.site_id, COUNT(*)::int AS planned, COUNT(*) FILTER (WHERE r.status = 'done')::int AS done FROM patrol_rounds r JOIN sites s ON s.id = r.site_id WHERE s.client_id = $1 AND r.status <> 'open' AND r.starts_at > now() - interval '7 days' GROUP BY r.site_id", [c]),
    q("SELECT id, number, month, issue_date, due_date, total, paid, status FROM invoices WHERE client_id = $1 AND status IN ('sent','paid') ORDER BY issue_date DESC LIMIT 60", [c]),
  ]);
  return { ...client, today: now, sites, team, seen, log, rounds, invoices };
}));
const STEPS = `(SELECT COALESCE(json_agg(json_build_object('who', x.who, 'who_role', x.who_role, 'action', x.action, 'note', x.note, 'evidence', x.evidence, 'for_client', x.for_client, 'created_at', x.created_at) ORDER BY x.created_at), '[]') FROM client_report_steps x WHERE x.report_id = r.id`;
portal.get('/client/reports', CLIENT, route(req => q(`SELECT r.id, r.number, r.title, r.detail, r.severity, r.happened_at, r.evidence, r.status, r.sent_name, r.created_at, s.name AS site_name, g.full_name AS guard_name, ${STEPS} AND x.for_client) AS steps FROM client_reports r JOIN sites s ON s.id = r.site_id LEFT JOIN guards g ON g.id = r.guard_id WHERE r.client_id = $1 ORDER BY r.created_at DESC LIMIT 500`, [req.user.client_id])));
portal.post('/client/reports', CLIENT, route(async (req, res) => {
  const b = req.body || {}, u = req.user, s = isUuid(b.site_id) ? await one('SELECT * FROM sites WHERE id = $1 AND client_id = $2', [b.site_id, u.client_id]) : null;
  if (!s) fail(400, 'Choose one of your sites.');
  const guard = isUuid(b.guard_id) ? await one('SELECT g.id FROM guards g WHERE g.id = $1 AND EXISTS (SELECT 1 FROM rosters r WHERE r.guard_id = g.id AND r.site_id = $2)', [b.guard_id, s.id]) : null;
  const when = b.happened_at && !Number.isNaN(Date.parse(b.happened_at)) && Date.parse(b.happened_at) <= Date.now() + 60000 ? b.happened_at : null;
  const r = await one('INSERT INTO client_reports (company_id, client_id, site_id, guard_id, title, detail, severity, happened_at, evidence, sent_by, sent_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11) RETURNING *',
    [s.company_id, u.client_id, s.id, guard?.id || null, text(b.title, 150) || fail(400, 'Say what it is about.'), text(b.detail, 5000) || fail(400, 'Describe what you saw.'), ['low', 'medium', 'high', 'critical'].includes(b.severity) ? b.severity : 'medium', when, JSON.stringify(files(b.evidence)), u.id, u.full_name]);
  const name = (await one('SELECT name FROM clients WHERE id = $1', [u.client_id])).name;
  await raise({ company_id: s.company_id, site_id: s.id, guard_id: guard?.id, from_name: name, kind: b.severity === 'critical' ? 'emergency' : 'client_report', detail: `${r.title}. Sent by ${u.full_name}, with ${files(b.evidence).length} photos or files.`, channel: 'client' });
  const sup = s.supervisor_id && await one('SELECT phone FROM profiles WHERE id = $1', [s.supervisor_id]);
  if (sup?.phone) sms(sup.phone, `AMINI: ${name} ametoa taarifa ${s.name}: ${r.title}. Kagua na uandike ulichokuta.`);
  pulse(s.company_id, ['reports']);
  res.status(201);
  return { ...r, site_name: s.name, steps: [] };
}));
portal.post('/client/reports/:id/reply', CLIENT, route(async req => {
  const r = isUuid(req.params.id) ? await one('SELECT * FROM client_reports WHERE id = $1 AND client_id = $2', [req.params.id, req.user.client_id]) : null;
  if (!r) fail(404, 'Report not found.', 'not_found');
  await q("INSERT INTO client_report_steps (report_id, who, who_role, action, note, evidence, for_client) VALUES ($1,$2,'client','reply',$3,$4::jsonb,true)", [r.id, req.user.full_name, text(req.body?.note, 3000) || fail(400, 'Write your message.'), JSON.stringify(files(req.body?.evidence))]);
  if (r.status === 'closed') await q("UPDATE client_reports SET status = 'new', updated_at = now() WHERE id = $1", [r.id]); // writing again opens it again
  pulse(r.company_id, ['reports']);
  return { ok: true };
}));

// ---- The company's side: the supervisor checks, the control room or operations manager decides ----
const DECIDE = ['super_admin', 'company_admin', 'operations_manager', 'control_room'];
portal.get('/client-reports', allow(...DESK, 'supervisor'), route(req => q(`SELECT r.*, s.name AS site_name, c.name AS client_name, g.full_name AS guard_name, p.full_name AS supervisor_name, ${STEPS}) AS steps FROM client_reports r JOIN sites s ON s.id = r.site_id JOIN clients c ON c.id = r.client_id LEFT JOIN guards g ON g.id = r.guard_id LEFT JOIN profiles p ON p.id = s.supervisor_id
  WHERE r.company_id = $1 AND ($2::uuid IS NULL OR s.supervisor_id = $2) ORDER BY (r.status IN ('closed','confirmed','not_confirmed')), r.created_at DESC LIMIT 2000`, [needCompany(req, req.query.company_id), req.user.role === 'supervisor' ? req.user.id : null])));
portal.post('/client-reports/:id/steps', allow(...DECIDE, 'supervisor'), route(async req => {
  const b = req.body || {}, u = req.user, r = isUuid(req.params.id) ? await one('SELECT r.*, s.supervisor_id, s.name AS site_name FROM client_reports r JOIN sites s ON s.id = r.site_id WHERE r.id = $1', [req.params.id]) : null;
  if (!r || (u.role !== 'super_admin' && r.company_id !== u.company_id) || (u.role === 'supervisor' && r.supervisor_id !== u.id)) fail(404, 'Report not found.', 'not_found');
  const to = { checked: ['new', 'checked'], confirmed: ['new', 'checked', 'not_confirmed'], not_confirmed: ['new', 'checked', 'confirmed'], closed: ['confirmed', 'not_confirmed'], note: null }, action = Object.hasOwn(to, b.action) ? b.action : fail(400, 'Choose what to do.');
  if (u.role === 'supervisor' && !['checked', 'note'].includes(action)) fail(403, 'The control room or the operations manager decides.', 'forbidden');
  if (to[action] && !to[action].includes(r.status)) fail(409, 'Someone has already moved this report on. Open it again.', 'conflict');
  const note = text(b.note, 3000) || fail(400, action === 'checked' ? 'Write what you found.' : 'Write a note.');
  let incident = null;
  if (action === 'confirmed' && b.incident_code) { const g = isUuid(b.guard_id) ? b.guard_id : r.guard_id; if (!g) fail(400, 'Choose the guard for this incident.'); incident = await recordIncident(req, { guard_id: g, incident_type: b.incident_code, description: `Client report ${r.number}: ${r.title}. ${r.detail}\n\n${note}`, evidence_url: r.evidence?.[0], site_id: r.site_id }); }
  await tx(async t => {
    await t.q('INSERT INTO client_report_steps (report_id, who, who_role, action, note, evidence, for_client) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)', [r.id, u.full_name, u.role, action, note, JSON.stringify(files(b.evidence)), b.for_client !== undefined ? !!b.for_client : ['confirmed', 'not_confirmed', 'closed'].includes(action)]);
    if (action !== 'note') await t.q('UPDATE client_reports SET status = $2, incident_id = COALESCE($3, incident_id), updated_at = now() WHERE id = $1', [r.id, action, incident?.data.id || null]);
  });
  record(req, { checked: 'Checked a client report', confirmed: 'Confirmed a client report', not_confirmed: 'Did not confirm a client report', closed: 'Closed a client report', note: 'Wrote on a client report' }[action], { entity: 'client report', id: r.id, detail: `${r.number}, ${r.title}`, company_id: r.company_id });
  pulse(r.company_id, ['reports']);
  return { ok: true, guard: incident?.guard || null };
}));
