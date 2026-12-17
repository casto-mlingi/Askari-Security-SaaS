import { Router } from 'express';
import { day, fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { allow, companyFor, isPrivileged, isSelfOnly, record, requireAuth } from './auth.js';
import { sendAlertEmail } from './mail.js';
import { sms } from './sms.js';
import { approveLeave, categoryOf, judgeLeave, tellLeave } from './rules.js';

export const field = Router();
field.use(requireAuth);
const TZ = process.env.APP_TIMEZONE || 'Africa/Dar_es_Salaam';
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

/** A guard the signed-in person may act on. Supervisors are limited to the sites they run. */
export async function guardFor(req, id) {
  const u = req.user;
  const g = isUuid(id) ? await one('SELECT g.id, g.full_name, g.phone, g.status, g.company_id, g.current_site_id, s.supervisor_id AS site_supervisor, s.name AS site_name FROM guards g LEFT JOIN sites s ON s.id = g.current_site_id WHERE g.id = $1', [id]) : null;
  if (!g || (!isPrivileged(u) && g.company_id !== u.company_id) || (isSelfOnly(u) && g.id !== u.id)) fail(404, 'Guard not found.', 'not_found');
  if (u.role === 'supervisor' && g.site_supervisor !== u.id
    // A guard sent to cover counts as theirs on that day.
    && !(await one('SELECT 1 AS x FROM rosters r JOIN sites s ON s.id = r.site_id WHERE r.guard_id = $1 AND s.supervisor_id = $2 AND r.shift_date BETWEEN $3::date - 1 AND $3::date + 14', [g.id, u.id, today()]))) fail(403, 'This guard is not at one of your sites.', 'forbidden');
  return g;
}

// ---- Roster ----
const SCHEDULERS = ['super_admin', 'system_hr', 'company_admin', 'operations_manager', 'hr_officer', 'control_room', 'supervisor'];
const SHIFTS = ['day', 'night', 'swing'], SHIFT_STATUS = ['scheduled', 'present', 'absent', 'on_leave'];
field.get('/rosters', route(async req => {
  const u = req.user, where = [], v = [];
  const add = (sql, x) => { v.push(x); where.push(sql.replace('?', `$${v.length}`)); };
  if (isSelfOnly(u)) add('guard_id = ?', u.id);
  else if (!isPrivileged(u)) add('company_id = ?', companyFor(req));
  if (isUuid(req.query.site_id)) add('site_id = ?', req.query.site_id);
  if (day(req.query.start)) add('shift_date >= ?', req.query.start);
  if (day(req.query.end)) add('shift_date <= ?', req.query.end);
  return q(`SELECT * FROM rosters ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY shift_date DESC, created_at DESC LIMIT 20000`, v);
}));
field.post('/rosters', allow(...SCHEDULERS), route(async req => {
  const b = req.body || {};
  const date = day(b.shift_date || b.date) || fail(400, 'Choose a date.');
  const shift = SHIFTS.includes(b.shift_type) ? b.shift_type : fail(400, 'Choose day, night or swing.');
  const status = SHIFT_STATUS.includes(b.status) ? b.status : 'scheduled';
  const g = await guardFor(req, b.guard_id);
  if (req.user.role === 'supervisor' && status === 'present') fail(403, 'Check the guard in from the Operations page while you are at the site.', 'use_check_in');
  if (!g.company_id || g.status !== 'active') fail(400, `${g.full_name} is not an active guard.`);
  const site_id = uuidOrNull(b.site_id) || g.current_site_id;
  return tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`${g.id}${date}`]); // two people saving at once cannot double-book
    if (status !== 'on_leave' && await t.one("SELECT 1 AS x FROM leave_requests WHERE guard_id = $1 AND status = 'approved' AND $2::date BETWEEN start_date AND end_date", [g.id, date])) fail(409, `${g.full_name} is on approved leave that day.`, 'on_leave');
    const had = await t.one('SELECT id FROM rosters WHERE guard_id = $1 AND shift_date = $2 ORDER BY created_at LIMIT 1', [g.id, date]);
    return had
      ? t.one('UPDATE rosters SET shift_type = $1, status = $2, site_id = COALESCE($3, site_id), updated_at = now() WHERE id = $4 RETURNING *', [shift, status, site_id, had.id])
      : t.one('INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [g.company_id, site_id, g.id, date, shift, status]);
  });
}));
field.delete('/rosters/:id', allow(...SCHEDULERS), route(async req => {
  const r = isUuid(req.params.id) ? await one('SELECT * FROM rosters WHERE id = $1', [req.params.id]) : null;
  if (!r) fail(404, 'Shift not found.', 'not_found');
  await guardFor(req, r.guard_id);
  await q('DELETE FROM rosters WHERE id = $1', [r.id]);
  return { ok: true };
}));
/** Many cells of the roster at once. Each is checked on its own, so one clash never loses the rest. */
field.post('/rosters/bulk', allow(...SCHEDULERS), route(async req => {
  const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 1500), saved = [], removed = [], problems = [], people = new Map();
  if (!items.length) fail(400, 'Nothing to save.');
  for (const it of items) {
    const date = day(it?.shift_date);
    if (!date || (it.shift_type && !SHIFTS.includes(it.shift_type))) continue;
    let g = people.get(it.guard_id);
    if (!g) { try { g = await guardFor(req, it.guard_id); } catch (e) { g = { bad: e.message, full_name: 'Guard' }; } people.set(it.guard_id, g); }
    const no = why => problems.push({ guard_id: it.guard_id, name: g.full_name, date, why });
    if (g.bad) { no(g.bad); continue; }
    if (g.status !== 'active') { no('Not an active guard'); continue; }
    const row = await tx(async t => {
      await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`${g.id}${date}`]);
      const had = await t.one('SELECT * FROM rosters WHERE guard_id = $1 AND shift_date = $2 ORDER BY created_at LIMIT 1', [g.id, date]);
      if (!it.shift_type) { if (!had) return null; if (had.status !== 'scheduled') return { why: had.status === 'on_leave' ? 'On leave' : 'Attendance is already recorded' }; await t.q('DELETE FROM rosters WHERE id = $1', [had.id]); return { gone: had.id }; }
      if (await t.one("SELECT 1 AS x FROM leave_requests WHERE guard_id = $1 AND status = 'approved' AND $2::date BETWEEN start_date AND end_date", [g.id, date])) return { why: 'On approved leave' };
      const site = (isUuid(it.site_id) && (await t.one('SELECT id FROM sites WHERE id = $1 AND company_id = $2 AND ($3::uuid IS NULL OR supervisor_id = $3)', [it.site_id, g.company_id, req.user.role === 'supervisor' ? req.user.id : null]))?.id) || had?.site_id || g.current_site_id;
      if (!site) return { why: 'Has no site' };
      if (had && had.status !== 'scheduled') return { why: 'Attendance is already recorded' };
      return had ? t.one('UPDATE rosters SET shift_type = $2, site_id = $3, updated_at = now() WHERE id = $1 RETURNING *', [had.id, it.shift_type, site])
        : t.one("INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status) VALUES ($1,$2,$3,$4,$5,'scheduled') RETURNING *", [g.company_id, site, g.id, date, it.shift_type]);
    });
    if (row?.why) no(row.why); else if (row?.gone) removed.push(row.gone); else if (row) saved.push(row);
  }
  if (saved.length + removed.length > 1) record(req, 'Changed the roster', { entity: 'roster', detail: `${saved.length} shifts set, ${removed.length} removed` });
  return { saved, removed, problems };
}));
/** Repeats a run of days straight after itself. Days that already have a shift, or approved leave, are left alone. */
field.post('/rosters/copy', allow(...SCHEDULERS), route(async req => {
  const start = day(req.body?.start) || fail(400, 'Choose a start date.');
  const days = [7, 14, 28].includes(Number(req.body?.days)) ? Number(req.body.days) : 7;
  const c = companyFor(req, req.body?.company_id) || fail(400, 'Choose a company.');
  const rows = await q(`INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status)
    SELECT r.company_id, g.current_site_id, r.guard_id, r.shift_date + $3::int, r.shift_type, 'scheduled'
    FROM rosters r JOIN guards g ON g.id = r.guard_id AND g.status = 'active' AND g.company_id = r.company_id LEFT JOIN sites s ON s.id = g.current_site_id
    WHERE r.company_id = $1 AND r.shift_date >= $2::date AND r.shift_date < $2::date + $3::int AND ($4::uuid IS NULL OR s.supervisor_id = $4) AND ($5::uuid IS NULL OR r.site_id = $5)
      AND NOT EXISTS (SELECT 1 FROM rosters x WHERE x.guard_id = r.guard_id AND x.shift_date = r.shift_date + $3::int)
      AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.guard_id = r.guard_id AND l.status = 'approved' AND r.shift_date + $3::int BETWEEN l.start_date AND l.end_date)
    RETURNING id`, [c, start, days, req.user.role === 'supervisor' ? req.user.id : null, uuidOrNull(req.body?.site_id)]);
  if (rows.length) record(req, 'Copied roster', { entity: 'roster', detail: `${rows.length} shifts from ${start}`, company_id: c });
  return { added: rows.length };
}));

// ---- Check-in ----
const metres = (a, b, c, d) => { const r = x => (x * Math.PI) / 180; const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(h)); };
field.get('/ops/attendance', route(async req => {
  const u = req.user, hours = Math.min(24 * 92, Math.max(1, Number(req.query.hours) || 24));
  const who = isSelfOnly(u) ? 'a.guard_id = $2' : isPrivileged(u) ? '$2::uuid IS NULL' : 's.company_id = $2';
  return q(`SELECT a.*, g.full_name AS guard_name, s.name AS site_name FROM attendance_logs a JOIN guards g ON g.id = a.guard_id LEFT JOIN sites s ON s.id = a.site_id
    WHERE a.checked_in_at > now() - ($1 || ' hours')::interval AND ${who} ORDER BY a.checked_in_at DESC LIMIT 10000`, [String(hours), isSelfOnly(u) ? u.id : isPrivileged(u) ? null : companyFor(req)]);
}));
/** Where the guard should be right now: the shift they were given, or else their usual site. */
export async function dutySite(guardId) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  return one(`SELECT s.*, r.id AS roster_id, r.shift_type FROM guards g
    LEFT JOIN LATERAL (SELECT * FROM rosters r WHERE r.guard_id = g.id AND r.status <> 'on_leave' AND (r.shift_date = $2::date OR ($3::int < 9 AND r.shift_type = 'night' AND r.shift_date = $2::date - 1)) ORDER BY ($3::int < 9 AND r.shift_type = 'night' AND r.shift_date = $2::date - 1) DESC LIMIT 1) r ON true
    JOIN sites s ON s.id = COALESCE(r.site_id, g.current_site_id) WHERE g.id = $1`, [guardId, today(), hour]);
}
/** How far a phone is from a site, and whether that counts as being there. */
const standing = (s, b) => {
  const lat = Number(b?.lat), lng = Number(b?.lng);
  if (b?.lat == null || b?.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) fail(400, 'Turn on location on your phone, then try again.', 'no_location');
  if (s.lat == null || s.lng == null) fail(400, `${s.name} has no location set. Tell the control room.`);
  const away = metres(lat, lng, s.lat, s.lng);
  // Phones are often off by tens of metres indoors, so allow for the accuracy the phone reports, up to 50 m.
  return { lat, lng, away: Math.round(away), inside: away <= (s.geofence_radius_meters || 200) + Math.min(50, Math.max(0, Number(b.accuracy) || 0)) };
};
const far = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);
/** Stops a supervisor who is not at the site. */
export async function atSite(req, siteId) {
  const s = await one('SELECT * FROM sites WHERE id = $1', [siteId]);
  if (!s) fail(404, 'Site not found.', 'not_found');
  const p = standing(s, req.body);
  if (!p.inside) { record(req, 'Tried to record attendance away from the site', { entity: 'site', id: s.id, detail: `${far(p.away)} from ${s.name}`, company_id: s.company_id }); fail(403, `You are ${far(p.away)} from ${s.name}. You can record this only when you are at the site.`, 'outside_zone'); }
  return p;
}
export async function checkIn({ guard, by, byName, lat, lng, accuracy, method }) {
  const s = await dutySite(guard.id);
  if (guard.status !== 'active' || !s) fail(400, 'This guard is not assigned to a site.', 'no_site');
  let away = 0, status = 'present';
  const here = ['gps', 'supervisor'].includes(method);
  if (method === 'gps') {
    const p = standing(s, { lat, lng, accuracy });
    away = p.away;
    if (!p.inside) status = 'rejected';
  }
  return tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`in${guard.id}`]);
    if (status === 'present' && await t.one("SELECT 1 AS x FROM attendance_logs WHERE guard_id = $1 AND status = 'present' AND checked_out_at IS NULL AND checked_in_at > now() - interval '16 hours'", [guard.id])) fail(409, 'Already checked in.', 'already_checked_in');
    const a = await t.one('INSERT INTO attendance_logs (guard_id, site_id, supervisor_id, lat, lng, distance_meters, status, method, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [guard.id, s.id, by || s.supervisor_id, here ? lat : s.lat ?? 0, here ? lng : s.lng ?? 0, Math.round(away), status, method, byName || null]);
    if (status === 'present' && s.roster_id) await t.q("UPDATE rosters SET status = 'present', updated_at = now() WHERE id = $1", [s.roster_id]);
    return { ...a, guard_name: guard.full_name, site_name: s.name };
  });
}
export const checkOut = async (guardId, how = 'app', by = null) => (await one(`UPDATE attendance_logs SET checked_out_at = now(), out_method = $2, out_by = $3 WHERE id = (SELECT id FROM attendance_logs WHERE guard_id = $1 AND status = 'present' AND checked_out_at IS NULL AND checked_in_at > now() - interval '24 hours' ORDER BY checked_in_at DESC LIMIT 1) RETURNING *`, [guardId, how, by])) || fail(409, 'There is no open check-in to close.', 'not_checked_in');

const ON_SITE = ['guard', 'supervisor', 'control_room', 'operations_manager', 'company_admin', 'hr_officer'];
field.post('/ops/attendance', allow(...ON_SITE), route(async (req, res) => {
  const b = req.body || {}, self = req.user.role === 'guard';
  const guard = await guardFor(req, self ? req.user.id : b.guard_id);
  // A supervisor signs for the guard, so the supervisor's own phone must be at the site.
  const watch = req.user.role === 'supervisor', p = watch ? await atSite(req, (await dutySite(guard.id))?.id) : null;
  const log = await checkIn({ guard, by: self ? null : req.user.id, byName: self ? null : req.user.full_name, lat: p?.lat ?? b.lat, lng: p?.lng ?? b.lng, accuracy: b.accuracy, method: self ? 'gps' : watch ? 'supervisor' : 'manual' });
  if (log.status === 'rejected') raise({ company_id: guard.company_id, site_id: log.site_id, guard_id: guard.id, from_name: guard.full_name, kind: 'outside_zone', detail: `Tried to check in ${log.distance_meters} m from ${log.site_name}` });
  res.status(201);
  return log;
}));
field.post('/ops/attendance/checkout', allow(...ON_SITE), route(async req => {
  const self = req.user.role === 'guard', g = await guardFor(req, self ? req.user.id : req.body?.guard_id), watch = req.user.role === 'supervisor';
  if (watch) await atSite(req, (await one("SELECT site_id FROM attendance_logs WHERE guard_id = $1 AND status = 'present' AND checked_out_at IS NULL ORDER BY checked_in_at DESC LIMIT 1", [g.id]))?.site_id || fail(409, 'There is no open check-in to close.', 'not_checked_in'));
  return checkOut(g.id, self ? 'app' : watch ? 'supervisor' : 'manual', self ? null : req.user.full_name);
}));

// ---- Leave ----
field.get('/ops/leave-requests', route(async req => {
  const u = req.user;
  return q(`SELECT l.*, g.full_name AS guard_name FROM leave_requests l JOIN guards g ON g.id = l.guard_id WHERE ${isSelfOnly(u) ? 'l.guard_id = $1' : isPrivileged(u) ? '$1::uuid IS NULL' : 'g.company_id = $1'} ORDER BY l.created_at DESC LIMIT 5000`, [isSelfOnly(u) ? u.id : isPrivileged(u) ? null : companyFor(req)]);
}));
export async function askLeave({ guardId, start, end, reason, type, category, evidence_url }) {
  if (!day(start) || !day(end) || !reason) fail(400, 'Choose the dates and give a reason.');
  if (end < start) fail(400, 'The last day must be after the first day.');
  if (start < today()) fail(400, 'Leave cannot start in the past.', 'past');
  if (await one("SELECT 1 AS x FROM leave_requests WHERE guard_id = $1 AND status <> 'rejected' AND start_date <= $3 AND end_date >= $2", [guardId, start, end])) fail(409, 'Leave is already recorded for some of these days.', 'conflict');
  const kind = categoryOf(category, reason), g = await one('SELECT id, full_name, phone, company_id, current_site_id FROM guards WHERE id = $1', [guardId]);
  const out = await tx(async t => {
    const v = await judgeLeave(t, g, { start, end, category: kind });
    const l = await t.one("INSERT INTO leave_requests (guard_id, type, start_date, end_date, reason, status, category, level, checks, is_auto, evidence_url) VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8::jsonb,$9,$10) RETURNING *", [guardId, type === 'long' ? 'long' : 'short', start, end, reason, kind, v.level, JSON.stringify(v.checks), v.auto, text(evidence_url)]);
    return v.auto ? approveLeave(t, l.id, null) : l;
  });
  if (out.status === 'approved') {
    tellLeave(g.phone, out, true);
    const n = out.to_cover.length;
    await raise({ company_id: g.company_id, site_id: g.current_site_id, guard_id: g.id, from_name: g.full_name, phone: g.phone, kind: 'leave_auto', detail: `${out.level === 'critical' ? 'Critical leave' : 'Leave'} ${start} to ${end} passed every rule and was approved. ${n ? `${n} ${n === 1 ? 'shift needs' : 'shifts need'} cover.` : 'No shifts need cover.'}` });
  } else if (out.level === 'critical') await raise({ company_id: g.company_id, site_id: g.current_site_id, guard_id: g.id, from_name: g.full_name, phone: g.phone, kind: 'leave_critical', detail: `Critical leave ${start} to ${end} needs an answer: ${reason}` });
  return out;
}
const LEAVE_DESK = ['super_admin', 'company_admin', 'operations_manager', 'hr_officer', 'control_room'];
field.post('/ops/leave-requests', allow('guard', ...LEAVE_DESK), route(async (req, res) => {
  const b = req.body || {}, g = await guardFor(req, req.user.role === 'guard' ? req.user.id : b.guard_id);
  const row = await askLeave({ guardId: g.id, start: b.start_date, end: b.end_date, reason: text(b.reason, 1000), type: b.type, category: b.category, evidence_url: b.evidence_url });
  if (req.user.role !== 'guard') record(req, 'Entered leave for guard', { entity: 'guard', id: g.id, detail: `${g.full_name}, ${row.start_date} to ${row.end_date}`, company_id: g.company_id });
  res.status(201);
  return { ...row, guard_name: g.full_name };
}));
field.patch('/ops/leave-requests/:id', allow(...LEAVE_DESK), route(async req => {
  const status = ['approved', 'rejected'].includes(req.body?.status) ? req.body.status : fail(400, 'Choose approve or reject.');
  const cur = isUuid(req.params.id) ? await one('SELECT l.*, g.company_id, g.full_name, g.phone FROM leave_requests l JOIN guards g ON g.id = l.guard_id WHERE l.id = $1', [req.params.id]) : null;
  if (!cur || (!isPrivileged(req.user) && cur.company_id !== req.user.company_id)) fail(404, 'Request not found.', 'not_found');
  const row = status === 'approved' ? await tx(t => approveLeave(t, cur.id, req.user.id))
    : await one("UPDATE leave_requests SET status = 'rejected', decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [cur.id, req.user.id]) || fail(409, 'This request was already answered.', 'conflict');
  record(req, `${status === 'approved' ? 'Approved' : 'Rejected'} leave`, { entity: 'guard', id: cur.guard_id, detail: `${cur.full_name}, ${cur.start_date} to ${cur.end_date}`, company_id: cur.company_id });
  tellLeave(cur.phone, cur, status === 'approved');
  return row;
}));

// ---- Incidents and scores ----
const severityOf = p => (p >= 20 ? 'critical' : p >= 15 ? 'high' : p >= 10 ? 'medium' : 'low');
const RECORDERS = ['super_admin', 'system_hr', 'company_admin', 'operations_manager', 'hr_officer', 'control_room', 'supervisor'];
field.get('/disciplinary/records', route(async req => {
  const u = req.user;
  const sel = `SELECT d.*, s.name AS site_name FROM disciplinary_records d LEFT JOIN sites s ON s.id = d.site_id WHERE d.penalty_points >= 0 AND`;
  if (isSelfOnly(u)) return q(`${sel} d.guard_id = $1 ORDER BY d.created_at DESC`, [u.id]);
  const c = companyFor(req, req.query.company_id);
  return q(`${sel} ($1::uuid IS NULL OR d.company_id = $1) ORDER BY d.created_at DESC LIMIT 20000`, [c]);
}));
field.post('/disciplinary/records', allow(...RECORDERS), route(async (req, res) => { const out = await recordIncident(req, req.body || {}); res.status(201); return out; }));
export async function recordIncident(req, b) {
  const g = await guardFor(req, b.guard_id);
  const report = text(b.description || b.formal_report, 5000) || fail(400, 'Describe what happened.');
  const code = text(b.incident_type || b.incident_code, 40) || fail(400, 'Choose an incident type.');
  const known = await one('SELECT points FROM disciplinary_codes WHERE code = $1 AND (company_id IS NULL OR company_id = $2)', [code, g.company_id]);
  const given = b.penalty_points === undefined || b.penalty_points === null || b.penalty_points === '' ? null : Math.abs(Math.round(Number(b.penalty_points)));
  const points = Math.min(100, (Number.isFinite(given) ? given : null) ?? known?.points ?? 0);
  const [row, after] = await tx(async t => [
    await t.one(`INSERT INTO disciplinary_records (guard_id, company_id, formal_report, penalty_points, incident_code, evidence_url, severity, site_id, reported_by, reported_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [g.id, g.company_id, report, points, code, text(b.evidence_url), severityOf(points), uuidOrNull(b.site_id) || g.current_site_id, req.user.id, req.user.full_name]),
    await t.one('SELECT performance_score, status FROM guards WHERE id = $1', [g.id]),
  ]);
  sendAlertEmail(g.full_name, report, after.performance_score); // after the reply, so a slow mail server never slows saving
  record(req, 'Recorded incident', { entity: 'guard', id: g.id, detail: `${g.full_name}: ${code}, ${points} points`, company_id: g.company_id });
  return { ok: true, data: { ...row, site_name: g.site_name }, guard: { id: g.id, ...after } };
}
/** Puts something in front of the control room. */
export const raise = a => one('INSERT INTO field_alerts (company_id, site_id, guard_id, from_name, phone, kind, detail, channel) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [a.company_id, a.site_id || null, a.guard_id || null, a.from_name, a.phone || null, a.kind, text(a.detail, 2000), a.channel || 'app']).catch(e => { console.error('[alert]', e.message); return null; });

/** A guard reporting a problem on site. It never costs the guard points. */
export async function siteReport({ guard, title, notes, severity = 'low', evidence_url = null, channel = 'app' }) {
  const s = await dutySite(guard.id);
  const row = await one(`INSERT INTO disciplinary_records (guard_id, company_id, formal_report, penalty_points, incident_code, evidence_url, severity, title, site_id, reported_by_name, is_site_report) VALUES ($1,$2,$3,0,'OTHER_REPORT',$4,$5,$6,$7,$8,true) RETURNING *`,
    [guard.id, guard.company_id, notes, evidence_url, severity, title, s?.id || null, guard.full_name]);
  await raise({ company_id: guard.company_id, site_id: s?.id, guard_id: guard.id, from_name: guard.full_name, phone: guard.phone, kind: severity === 'critical' ? 'emergency' : 'report', detail: notes && notes !== title ? `${title}: ${notes}` : title, channel });
  if (severity === 'high' || severity === 'critical') sendAlertEmail(`${guard.full_name}, ${s?.name || 'no site'}`, `${title}\n${notes}`, null);
  return row;
}
field.post('/ops/incidents', allow('guard'), route(async (req, res) => {
  const b = req.body || {}, guard = await guardFor(req, req.user.id);
  const title = text(b.title, 150) || fail(400, 'Give the report a title.'), notes = text(b.notes, 5000) || fail(400, 'Describe what happened.');
  const data = await siteReport({ guard, title, notes, severity: ['low', 'medium', 'high', 'critical'].includes(b.severity) ? b.severity : 'low', evidence_url: text(b.evidence_url || b.evidence_image_url) });
  res.status(201);
  return { success: true, data };
}));
field.get('/admin/alerts/high-incidents', allow('super_admin', 'system_hr'), route(() => q(`
  SELECT g.id AS guard_id, g.full_name, c.name AS company_name, a.n AS incident_count, l.formal_report AS incident_description, l.incident_code
  FROM (SELECT guard_id, COUNT(*)::int AS n, MAX(created_at) AS last FROM disciplinary_records WHERE created_at > now() - interval '30 days' AND penalty_points > 0 GROUP BY guard_id HAVING COUNT(*) >= 3) a
  JOIN guards g ON g.id = a.guard_id AND g.status <> 'blacklisted' LEFT JOIN companies c ON c.id = g.company_id
  LEFT JOIN LATERAL (SELECT formal_report, incident_code FROM disciplinary_records d WHERE d.guard_id = g.id AND penalty_points > 0 ORDER BY created_at DESC LIMIT 1) l ON true ORDER BY a.n DESC, a.last DESC`)));

// ---- Points policy ----
// Sorted here, not in the query: an older database that has no "label" column still shows its policies, by description.
field.get('/disciplinary-codes', route(async req => (await q(`SELECT * FROM disciplinary_codes${isPrivileged(req.user) ? '' : ' WHERE company_id IS NULL OR company_id = $1'}`, isPrivileged(req.user) ? [] : [req.user.company_id]))
  .map(c => ({ ...c, label: c.label || c.description || c.code })).sort((a, b) => a.label.localeCompare(b.label))));
const POLICY = ['super_admin', 'system_hr', 'company_admin', 'hr_officer'];
const pointsOf = v => { const n = Math.abs(Math.round(Number(v))); return Number.isFinite(n) && n <= 100 ? n : fail(400, 'Points must be from 0 to 100.'); };
field.post('/disciplinary-codes', allow(...POLICY), route(async (req, res) => {
  const b = req.body || {}, code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 40) || fail(400, 'Enter a code.');
  if (await one('SELECT 1 AS x FROM disciplinary_codes WHERE code = $1', [code])) fail(409, `The code ${code} is already used. Choose another.`, 'conflict');
  const c = await one('INSERT INTO disciplinary_codes (code, company_id, label, description, points, is_ai_generated, is_approved) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING *', [code, companyFor(req, b.company_id), text(b.label, 150) || fail(400, 'Enter a name.'), text(b.description, 1000), pointsOf(b.points), !!b.is_ai_generated]);
  record(req, 'Added policy', { entity: 'policy', id: code, detail: `${c.label}, ${c.points} points`, company_id: c.company_id });
  res.status(201);
  return c;
}));
const policy = async req => {
  const c = await one('SELECT * FROM disciplinary_codes WHERE code = $1', [req.params.code]);
  if (!c) fail(404, 'Policy not found.', 'not_found');
  if (!isPrivileged(req.user) && c.company_id !== req.user.company_id) fail(403, 'This is a standard policy shared by every company. Only AMINI can change it.', 'forbidden');
  return c;
};
field.patch('/disciplinary-codes/:code', allow(...POLICY), route(async req => {
  const c = await policy(req), b = req.body || {};
  const row = await one('UPDATE disciplinary_codes SET label = $2, description = $3, points = $4, is_approved = $5, updated_at = now() WHERE code = $1 RETURNING *', [c.code, text(b.label, 150) || c.label, b.description === undefined ? c.description : text(b.description, 1000), b.points === undefined ? c.points : pointsOf(b.points), typeof b.is_approved === 'boolean' ? b.is_approved : c.is_approved]);
  record(req, 'Edited policy', { entity: 'policy', id: c.code, detail: `${row.label}, ${row.points} points`, company_id: c.company_id });
  return row;
}));
field.delete('/disciplinary-codes/:code', allow(...POLICY), route(async req => {
  const c = await policy(req);
  await q('DELETE FROM disciplinary_codes WHERE code = $1', [c.code]);
  record(req, 'Deleted policy', { entity: 'policy', id: c.code, detail: c.label, company_id: c.company_id });
  return { ok: true };
}));
