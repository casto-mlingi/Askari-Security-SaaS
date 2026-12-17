import crypto from 'crypto';
import { Router } from 'express';
import { fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { allow, checkNewPassword, companyFor, emailTaken, forgetAccount, hashPassword, isPrivileged, isSelfOnly, record, requireAuth, setPassword, hashPin } from './auth.js';

export const company = Router();
company.use(requireAuth);
const email = v => { const e = String(v || '').toLowerCase().trim(); return /^\S+@\S+\.\S+$/.test(e) ? e : fail(400, 'Enter a valid email.'); };

// ---- Companies ----
company.get('/companies', route(async req => {
  if (isPrivileged(req.user)) return q('SELECT * FROM companies ORDER BY created_at DESC');
  // Bank details and pay rules stay on the finance pages.
  return req.user.company_id ? q(`SELECT ${isSelfOnly(req.user) ? 'id, name, is_active' : 'id, name, slug, contact_email, is_active, plan, max_guards, paid_until, created_at, updated_at'} FROM companies WHERE id = $1`, [req.user.company_id]) : [];
}));
company.post('/companies', allow('super_admin'), route(async (req, res) => {
  const name = text(req.body?.name, 120) || fail(400, 'Enter the company name.');
  const slug = String(req.body?.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (await one('SELECT 1 AS x FROM companies WHERE slug = $1', [slug])) fail(409, `The short web name "${slug}" is already used.`, 'conflict');
  const c = await one('INSERT INTO companies (name, slug, contact_email) VALUES ($1,$2,$3) RETURNING *', [name, slug, email(req.body?.contact_email)]);
  record(req, 'Registered company', { entity: 'company', id: c.id, detail: c.name, company_id: c.id });
  res.status(201);
  return c;
}));
company.patch('/companies/:id', allow('super_admin'), route(async req => {
  const b = req.body || {}, id = uuidOrNull(req.params.id);
  const c = await one('UPDATE companies SET name = COALESCE($2, name), contact_email = COALESCE($3, contact_email), is_active = COALESCE($4, is_active), updated_at = now() WHERE id = $1 RETURNING *',
    [id, text(b.name, 120), b.contact_email === undefined ? null : email(b.contact_email), typeof b.is_active === 'boolean' ? b.is_active : null]);
  if (!c) fail(404, 'Company not found.', 'not_found');
  if (typeof b.is_active === 'boolean') { forgetAccount(); record(req, b.is_active ? 'Activated company' : 'Suspended company', { entity: 'company', id, detail: c.name, company_id: id }); }
  else record(req, 'Edited company', { entity: 'company', id, detail: c.name, company_id: id });
  return c;
}));

/** Stops hiring past the number of guards in the company's plan. No limit set means no limit. */
export async function roomForGuard(t, company_id) {
  const c = company_id && await t.one("SELECT c.max_guards, (SELECT COUNT(*)::int FROM guards g WHERE g.company_id = c.id AND g.status = 'active') AS n FROM companies c WHERE c.id = $1 FOR UPDATE", [company_id]);
  if (c && c.max_guards != null && c.n >= c.max_guards) fail(409, `Your plan covers ${c.max_guards} active guards. Ask AMINI for a bigger plan.`, 'plan_limit');
}

// ---- Staff ----
const STAFF_COLUMNS = 'id, full_name, role, email, company_id, avatar_url, current_site_id, phone, is_active, created_at, updated_at';
const MAY_CREATE = {
  super_admin: ['system_hr', 'company_admin', 'hr_officer', 'procurement', 'supervisor', 'control_room', 'reg_officer', 'finance', 'operations_manager'],
  company_admin: ['operations_manager', 'hr_officer', 'control_room', 'procurement', 'supervisor', 'reg_officer', 'finance'],
  hr_officer: ['control_room', 'procurement', 'supervisor', 'reg_officer'],
};
company.get('/profiles', route(async req => {
  const u = req.user;
  if (isPrivileged(u)) return q(`SELECT ${STAFF_COLUMNS} FROM profiles ORDER BY created_at DESC`);
  if (!u.company_id) return [];
  // Guards only need to know who supervises them.
  if (isSelfOnly(u)) return q("SELECT id, full_name, role, phone, company_id, is_active FROM profiles WHERE company_id = $1 AND role = 'supervisor'", [u.company_id]);
  return q(`SELECT ${STAFF_COLUMNS} FROM profiles WHERE company_id = $1 ORDER BY created_at DESC`, [u.company_id]);
}));
company.post('/profiles', route(async (req, res) => {
  const b = req.body || {}, role = String(b.role || '');
  if (!(MAY_CREATE[req.user.role] || []).includes(role)) fail(403, 'Your role cannot create this kind of account.', 'forbidden');
  const full_name = text(b.full_name, 120) || fail(400, 'Enter the full name.');
  const mail = email(b.email);
  checkNewPassword(b.password);
  const company_id = role === 'system_hr' ? null : isPrivileged(req.user) ? uuidOrNull(b.company_id) || fail(400, 'Choose a company.') : req.user.company_id;
  if (await emailTaken(mail)) fail(409, 'This email already has an account.', 'conflict');
  const hash = await hashPassword(b.password), id = crypto.randomUUID();
  const p = await tx(async t => {
    await t.q('INSERT INTO users (id, email, role, password, full_name, company_id) VALUES ($1,$2,$3,$4,$5,$6)', [id, mail, role, hash, full_name, company_id]);
    return t.one(`INSERT INTO profiles (id, email, role, password_hash, full_name, company_id, phone, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,true) RETURNING ${STAFF_COLUMNS}`, [id, mail, role, hash, full_name, company_id, text(b.phone, 30)]);
  });
  record(req, 'Added staff member', { entity: 'staff', id, detail: `${full_name}, ${role}`, company_id });
  res.status(201);
  return p;
}));
async function staffMember(req) {
  const p = isUuid(req.params.id) ? await one(`SELECT ${STAFF_COLUMNS} FROM profiles WHERE id = $1`, [req.params.id]) : null;
  const u = req.user;
  if (!p || (!isPrivileged(u) && p.company_id !== u.company_id)) fail(404, 'Staff member not found.', 'not_found');
  if (!(MAY_CREATE[u.role] || []).includes(p.role)) fail(403, 'Your role cannot change this account.', 'forbidden');
  return p;
}
company.patch('/profiles/:id', allow('super_admin', 'company_admin', 'hr_officer'), route(async req => {
  const p = await staffMember(req), b = req.body || {};
  const role = b.role && b.role !== p.role ? ((MAY_CREATE[req.user.role] || []).includes(b.role) && b.role !== 'system_hr' && p.role !== 'system_hr' ? b.role : fail(403, 'You cannot give this role.', 'forbidden')) : null;
  // Someone with no company can be given one. Moving between companies stays off: their records belong to the first.
  const joins = req.user.role === 'super_admin' && !p.company_id && p.role !== 'system_hr' && isUuid(b.company_id) ? (await one('SELECT id FROM companies WHERE id = $1', [b.company_id]))?.id || fail(400, 'Choose a company.') : null;
  const row = await tx(async t => {
    await t.q('UPDATE users SET full_name = COALESCE($2, full_name), role = COALESCE($3, role), company_id = COALESCE($4, company_id) WHERE id = $1', [p.id, text(b.full_name, 120), role, joins]);
    if (joins) await t.q('UPDATE profiles SET company_id = $2 WHERE id = $1', [p.id, joins]);
    return t.one(`UPDATE profiles SET full_name = COALESCE($2, full_name), role = COALESCE($3, role), phone = COALESCE($4, phone), updated_at = now() WHERE id = $1 RETURNING ${STAFF_COLUMNS}`, [p.id, text(b.full_name, 120), role, text(b.phone, 30)]);
  });
  forgetAccount(p.id);
  record(req, 'Edited staff member', { entity: 'staff', id: p.id, detail: row.full_name, company_id: p.company_id });
  return row;
}));
const setActive = active => route(async req => {
  const p = await staffMember(req);
  await q('UPDATE profiles SET is_active = $2, updated_at = now() WHERE id = $1', [p.id, active]);
  forgetAccount(p.id);
  record(req, active ? 'Reactivated staff member' : 'Deactivated staff member', { entity: 'staff', id: p.id, detail: p.full_name, company_id: p.company_id });
  return { ...p, is_active: active };
});
company.post('/profiles/:id/deactivate', allow('super_admin', 'company_admin', 'hr_officer'), setActive(false));
company.post('/profiles/:id/activate', allow('super_admin', 'company_admin', 'hr_officer'), setActive(true));
company.post('/profiles/:id/reset-password', allow('super_admin', 'company_admin', 'hr_officer'), route(async req => {
  const p = await staffMember(req);
  await setPassword(p.id, req.body?.new_password, false);
  record(req, 'Set a staff password', { entity: 'staff', id: p.id, detail: p.full_name, company_id: p.company_id });
  return { ok: true };
}));
company.delete('/profiles/:id', allow('super_admin', 'company_admin'), route(async req => {
  const p = await staffMember(req);
  await tx(async t => {
    await t.q('UPDATE sites SET supervisor_id = NULL WHERE supervisor_id = $1', [p.id]);
    await t.q('UPDATE guards SET assigned_supervisor_id = NULL WHERE assigned_supervisor_id = $1', [p.id]);
    await t.q('DELETE FROM users WHERE id = $1', [p.id]);
    await t.q('DELETE FROM profiles WHERE id = $1', [p.id]);
  });
  forgetAccount(p.id);
  record(req, 'Deleted staff member', { entity: 'staff', id: p.id, detail: p.full_name, company_id: p.company_id });
  return { ok: true };
}));

// ---- Sites ----
const place = (v, max, name) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && Math.abs(n) <= max ? n : fail(400, `${name} must be a number between -${max} and ${max}.`); };
company.get('/sites', route(async req => {
  const u = req.user;
  if (isPrivileged(u)) return q('SELECT * FROM sites ORDER BY created_at DESC');
  if (isSelfOnly(u)) return q("SELECT DISTINCT s.id, s.name, s.lat, s.lng, s.geofence_radius_meters, s.company_id, s.supervisor_id, s.post_orders FROM sites s JOIN guards g ON g.id = $1 WHERE s.id = g.current_site_id OR s.id IN (SELECT site_id FROM rosters WHERE guard_id = $1 AND shift_date >= CURRENT_DATE - 1) OR s.id IN (SELECT site_id FROM attendance_logs WHERE guard_id = $1 AND checked_in_at > now() - interval '2 days')", [u.id]);
  return u.company_id ? q('SELECT * FROM sites WHERE company_id = $1 ORDER BY created_at DESC', [u.company_id]) : [];
}));
const checkSupervisor = async (id, company_id) => {
  if (!id) return null;
  const p = isUuid(id) ? await one("SELECT id FROM profiles WHERE id = $1 AND role = 'supervisor' AND company_id = $2 AND is_active IS NOT FALSE", [id, company_id]) : null;
  return p ? p.id : fail(400, 'Choose an active supervisor from the same company.');
};
company.post('/sites', allow('super_admin', 'company_admin', 'operations_manager'), route(async (req, res) => {
  const b = req.body || {};
  const name = text(b.name, 120) || fail(400, 'Enter the site name.');
  const company_id = companyFor(req, b.company_id) || fail(400, 'Choose a company.');
  const s = await one('INSERT INTO sites (name, lat, lng, geofence_radius_meters, supervisor_id, company_id, check_in_code) VALUES ($1,$2,$3,$4,$5,$6, lpad((1000 + floor(random() * 9000))::int::text, 4, \'0\')) RETURNING *',
    [name, place(b.lat, 90, 'Latitude'), place(b.lng, 180, 'Longitude'), Math.min(5000, Math.max(20, Math.round(Number(b.geofence_radius_meters)) || 100)), await checkSupervisor(b.supervisor_id, company_id), company_id]);
  record(req, 'Added site', { entity: 'site', id: s.id, detail: s.name, company_id });
  res.status(201);
  return s;
}));
const site = async req => {
  const s = isUuid(req.params.id) ? await one('SELECT * FROM sites WHERE id = $1', [req.params.id]) : null;
  return s && (isPrivileged(req.user) || s.company_id === req.user.company_id) ? s : fail(404, 'Site not found.', 'not_found');
};
company.patch('/sites/:id', allow('super_admin', 'company_admin', 'operations_manager'), route(async req => {
  const s = await site(req), b = req.body || {};
  const has = k => Object.prototype.hasOwnProperty.call(b, k);
  const supervisor = has('supervisor_id') ? await checkSupervisor(b.supervisor_id, s.company_id) : s.supervisor_id;
  const row = await tx(async t => {
    const r = await t.one('UPDATE sites SET name = $2, lat = $3, lng = $4, geofence_radius_meters = $5, supervisor_id = $6, post_orders = $7, updated_at = now() WHERE id = $1 RETURNING *',
      [s.id, has('name') ? text(b.name, 120) || s.name : s.name, has('lat') ? place(b.lat, 90, 'Latitude') : s.lat, has('lng') ? place(b.lng, 180, 'Longitude') : s.lng, has('geofence_radius_meters') ? Math.min(5000, Math.max(20, Math.round(Number(b.geofence_radius_meters)) || 100)) : s.geofence_radius_meters, supervisor, has('post_orders') ? text(b.post_orders, 8000) : s.post_orders]);
    // Guards at a site always report to that site's supervisor.
    if (supervisor !== s.supervisor_id) await t.q('UPDATE guards SET assigned_supervisor_id = $2, updated_at = now() WHERE current_site_id = $1', [s.id, supervisor]);
    return r;
  });
  record(req, has('supervisor_id') ? (supervisor ? 'Assigned supervisor to site' : 'Removed supervisor from site') : 'Edited site', { entity: 'site', id: s.id, detail: row.name, company_id: s.company_id });
  return row;
}));
company.post('/sites/:id/new-code', allow('super_admin', 'company_admin', 'operations_manager', 'control_room'), route(async req => {
  const s = await site(req);
  record(req, 'Changed site check-in code', { entity: 'site', id: s.id, detail: s.name, company_id: s.company_id });
  return one("UPDATE sites SET check_in_code = lpad((1000 + floor(random() * 9000))::int::text, 4, '0') WHERE id = $1 RETURNING *", [s.id]);
}));
company.post('/profiles/:id/ussd-pin', allow('super_admin', 'company_admin', 'hr_officer'), route(async req => {
  const p = await staffMember(req);
  await q('UPDATE profiles SET ussd_pin = $2, pin_fails = 0, pin_locked_until = NULL WHERE id = $1', [p.id, await hashPin(req.body?.pin)]);
  record(req, 'Set a USSD PIN', { entity: 'staff', id: p.id, detail: p.full_name, company_id: p.company_id });
  return { ok: true };
}));
company.delete('/sites/:id', allow('super_admin', 'company_admin'), route(async req => {
  const s = await site(req);
  const { n } = await one('SELECT COUNT(*)::int AS n FROM guards WHERE current_site_id = $1', [s.id]);
  if (n) fail(409, `Move the ${n} guard${n === 1 ? '' : 's'} at this site first.`, 'conflict');
  await tx(async t => { await t.q('DELETE FROM rosters WHERE site_id = $1 AND shift_date >= CURRENT_DATE', [s.id]); await t.q('DELETE FROM sites WHERE id = $1', [s.id]); });
  record(req, 'Deleted site', { entity: 'site', id: s.id, detail: s.name, company_id: s.company_id });
  return { ok: true };
}));

// ---- Notices ----
company.get('/announcements', route(async req => {
  const u = req.user;
  const sql = w => `SELECT a.id, a.company_id, a.title, a.content, a.author_profile_id, a.created_at, p.full_name AS author_name FROM announcements a LEFT JOIN profiles p ON p.id = a.author_profile_id ${w} ORDER BY a.created_at DESC LIMIT 500`;
  return u.role === 'super_admin' || u.role === 'system_hr' ? q(sql('')) : u.company_id ? q(sql('WHERE a.company_id IS NULL OR a.company_id = $1'), [u.company_id]) : q(sql('WHERE a.company_id IS NULL'));
}));
company.post('/announcements', allow('super_admin', 'system_hr', 'company_admin', 'hr_officer', 'operations_manager', 'control_room'), route(async (req, res) => {
  const title = text(req.body?.title, 150) || fail(400, 'Enter a title.'), content = text(req.body?.content, 5000) || fail(400, 'Write the notice.');
  const a = await one('INSERT INTO announcements (company_id, title, content, author_profile_id) VALUES ($1,$2,$3,$4) RETURNING *', [companyFor(req, req.body?.company_id), title, content, req.user.id]);
  record(req, 'Posted notice', { entity: 'notice', id: a.id, detail: title, company_id: a.company_id });
  res.status(201);
  return { ...a, author_name: req.user.full_name };
}));
company.delete('/announcements/:id', allow('super_admin', 'system_hr', 'company_admin', 'hr_officer', 'operations_manager', 'control_room'), route(async req => {
  const a = await one('DELETE FROM announcements WHERE id = $1 AND ($2::boolean OR company_id = $3) RETURNING id, title, company_id', [uuidOrNull(req.params.id), isPrivileged(req.user), req.user.company_id]);
  if (!a) fail(404, 'Notice not found.', 'not_found');
  record(req, 'Deleted notice', { entity: 'notice', id: a.id, detail: a.title, company_id: a.company_id });
  return { ok: true };
}));

// ---- Activity log ----
company.get('/activity', allow('super_admin', 'company_admin'), route(async req => {
  const c = req.user.role === 'super_admin' ? null : companyFor(req);
  return q(`SELECT l.id, l.created_at, l.actor_name, l.action, l.entity, l.detail, l.company_id, c.name AS company_name FROM activity_log l LEFT JOIN companies c ON c.id = l.company_id ${c ? 'WHERE l.company_id = $1' : ''} ORDER BY l.id DESC LIMIT 2000`, c ? [c] : []);
}));
