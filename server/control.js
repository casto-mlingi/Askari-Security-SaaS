import { Router } from 'express';
import { day, fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { allow, companyFor, record, requireAuth } from './auth.js';
import { atSite, guardFor, raise, today } from './field.js';
import { sms, smsReady } from './sms.js';

export const control = Router();
control.use(requireAuth);
export const DESK = ['super_admin', 'company_admin', 'operations_manager', 'hr_officer', 'control_room'];
export const SHIFT = { day: { starts_at: '06:00', hours: 12 }, swing: { starts_at: '14:00', hours: 8 }, night: { starts_at: '18:00', hours: 12 } };
const GRACE = 15; // minutes before someone counts as late
const TZ = process.env.APP_TIMEZONE || 'Africa/Dar_es_Salaam';
const NAMES = { day: 'mchana', night: 'usiku', swing: 'jioni' };

/** The moment a local day and time happen, whatever time zone the server itself runs in. */
const momentOf = (date, time) => { const guess = Date.parse(`${date}T${time}:00Z`), shown = new Date(guess).toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T'); return guess - (Date.parse(`${shown}Z`) - guess); };
const isOver = (date, type, post) => Date.now() > momentOf(date, post?.starts_at || SHIFT[type].starts_at) + (post?.hours || SHIFT[type].hours) * 3600000;

/** The whole picture for one day: what each site needs, who is down for it and who has turned up. */
export async function board(companyId, date, supervisorId = null) {
  const [sites, posts, shifts, seen, free, leave, alerts, rounds, reports] = await Promise.all([
    q('SELECT s.id, s.name, s.supervisor_id, s.check_in_code, p.full_name AS supervisor_name, p.phone AS supervisor_phone FROM sites s LEFT JOIN profiles p ON p.id = s.supervisor_id WHERE s.company_id = $1 AND ($2::uuid IS NULL OR s.supervisor_id = $2) ORDER BY s.name', [companyId, supervisorId]),
    q('SELECT x.* FROM site_posts x JOIN sites s ON s.id = x.site_id WHERE s.company_id = $1', [companyId]),
    q(`SELECT r.id, r.site_id, r.guard_id, r.shift_type, r.status, g.full_name, g.phone, g.current_site_id, g.passport_photo_url, x.hours,
        ((r.shift_date + COALESCE(x.starts_at, CASE r.shift_type WHEN 'day' THEN '06:00' WHEN 'swing' THEN '14:00' ELSE '18:00' END)::time) AT TIME ZONE $3) AS starts
      FROM rosters r JOIN guards g ON g.id = r.guard_id LEFT JOIN site_posts x ON x.site_id = r.site_id AND x.shift_type = r.shift_type WHERE r.company_id = $1 AND r.shift_date = $2 ORDER BY g.full_name`, [companyId, date, TZ]),
    q("SELECT a.* FROM attendance_logs a JOIN sites s ON s.id = a.site_id WHERE s.company_id = $1 AND a.status = 'present' AND a.checked_in_at > $2::date - interval '4 hours' AND a.checked_in_at < $2::date + interval '34 hours' ORDER BY a.checked_in_at", [companyId, date]),
    q(`SELECT g.id, g.full_name, g.phone, g.current_site_id, s.name AS site_name,
        (SELECT r.shift_type FROM rosters r WHERE r.guard_id = g.id AND r.shift_date = $2::date - 1 AND r.status <> 'on_leave' LIMIT 1) AS yesterday,
        (SELECT r.shift_type FROM rosters r WHERE r.guard_id = g.id AND r.shift_date = $2::date + 1 AND r.status <> 'on_leave' LIMIT 1) AS tomorrow,
        (SELECT COUNT(*)::int FROM rosters r WHERE r.guard_id = g.id AND r.shift_date BETWEEN $2::date - 6 AND $2::date AND r.status <> 'on_leave') AS shifts_in_week
      FROM guards g LEFT JOIN sites s ON s.id = g.current_site_id
      WHERE g.company_id = $1 AND g.status = 'active' AND NOT EXISTS (SELECT 1 FROM rosters r WHERE r.guard_id = g.id AND r.shift_date = $2)
        AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.guard_id = g.id AND l.status = 'approved' AND $2::date BETWEEN l.start_date AND l.end_date) ORDER BY shifts_in_week, g.full_name`, [companyId, date]),
    q(`SELECT l.*, g.full_name AS guard_name, g.phone, s.name AS site_name, (SELECT COUNT(*)::int FROM rosters r WHERE r.guard_id = l.guard_id AND r.shift_date BETWEEN l.start_date AND l.end_date) AS shifts_affected
      FROM leave_requests l JOIN guards g ON g.id = l.guard_id LEFT JOIN sites s ON s.id = g.current_site_id WHERE g.company_id = $1 AND l.status = 'pending' ORDER BY l.start_date`, [companyId]),
    q("SELECT a.*, s.name AS site_name FROM field_alerts a LEFT JOIN sites s ON s.id = a.site_id WHERE a.company_id = $1 AND (a.status = 'open' OR a.handled_at > now() - interval '12 hours') ORDER BY (a.status = 'open') DESC, (a.kind = 'emergency') DESC, a.created_at DESC LIMIT 100", [companyId]),
    q("SELECT DISTINCT ON (r.site_id) r.* FROM patrol_rounds r WHERE r.company_id = $1 AND r.starts_at > now() - interval '24 hours' ORDER BY r.site_id, r.starts_at DESC", [companyId]),
    q("SELECT r.id, r.site_id, r.status FROM client_reports r WHERE r.company_id = $1 AND r.status IN ('new','checked')", [companyId]),
  ]);
  const now = Date.now();
  const people = shifts.map(r => {
    const start = new Date(r.starts).getTime(), hours = r.hours || SHIFT[r.shift_type]?.hours || 12;
    const log = seen.filter(a => a.guard_id === r.guard_id && a.site_id === r.site_id && Date.parse(a.checked_in_at) > start - 4 * 3600000 && Date.parse(a.checked_in_at) < start + hours * 3600000).at(-1);
    const state = r.status === 'on_leave' ? 'on_leave' : log ? (log.checked_out_at ? 'finished' : 'on_post') : r.status === 'present' ? 'on_post' : r.status === 'absent' ? 'absent' : now > start + hours * 3600000 ? 'no_show' : now > start + GRACE * 60000 ? 'late' : 'expected';
    return { roster_id: r.id, guard_id: r.guard_id, name: r.full_name, phone: r.phone, photo: r.passport_photo_url, site_id: r.site_id, shift: r.shift_type, state, starts: r.starts, is_cover: !!r.current_site_id && r.current_site_id !== r.site_id, checked_in_at: log?.checked_in_at || null, checked_out_at: log?.checked_out_at || null, method: log?.method || null };
  });
  const cards = sites.map(s => {
    const shiftsHere = Object.keys(SHIFT).map(type => {
      const post = posts.find(p => p.site_id === s.id && p.shift_type === type), here = people.filter(p => p.site_id === s.id && p.shift === type);
      const working = here.filter(p => !['on_leave', 'absent', 'no_show'].includes(p.state)).length, needed = post?.guards_needed || 0;
      return { type, needed, starts_at: post?.starts_at || SHIFT[type].starts_at, hours: post?.hours || SHIFT[type].hours, people: here, working, on_post: here.filter(p => p.state === 'on_post').length, over: isOver(date, type, post), gap: Math.max(0, needed - working) };
    });
    return { ...s, shifts: shiftsHere, has_posts: shiftsHere.some(x => x.needed), round: rounds.find(r => r.site_id === s.id) || null, client_reports: reports.filter(r => r.site_id === s.id).length };
  });
  return { date, today: today(), server_time: new Date().toISOString(), sms_ready: smsReady, sites: cards, free, leave, alerts, client_reports: reports.length };
}

control.get('/control/board', allow(...DESK, 'supervisor'), route(async req => {
  const c = companyFor(req, req.query.company_id) || fail(400, 'Choose a company.', 'choose_company');
  const b = await board(c, day(req.query.date) || today(), req.user.role === 'supervisor' ? req.user.id : null);
  if (req.user.role === 'supervisor') { const mine = new Set(b.sites.map(s => s.id)); return { ...b, leave: [], alerts: b.alerts.filter(a => mine.has(a.site_id)), free: [] }; }
  return b;
}));

control.get('/site-posts', allow(...DESK, 'system_hr', 'supervisor'), route(req => q('SELECT x.* FROM site_posts x JOIN sites s ON s.id = x.site_id WHERE ($1::uuid IS NULL OR s.company_id = $1)', [companyFor(req, req.query.company_id)])));

/** How many guards each shift needs at a site. */
control.put('/sites/:id/posts', allow('super_admin', 'company_admin', 'operations_manager', 'control_room'), route(async req => {
  const s = isUuid(req.params.id) ? await one('SELECT * FROM sites WHERE id = $1', [req.params.id]) : null;
  if (!s || (req.user.role !== 'super_admin' && s.company_id !== req.user.company_id)) fail(404, 'Site not found.', 'not_found');
  const rows = (Array.isArray(req.body?.posts) ? req.body.posts : []).filter(p => SHIFT[p?.shift_type]).map(p => {
    const n = Number(p.guards_needed), at = String(p.starts_at || SHIFT[p.shift_type].starts_at);
    if (!Number.isInteger(n) || n < 0 || n > 500) fail(400, 'Guards needed must be a whole number.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) fail(400, 'Start time must look like 06:00.');
    const hours = p.hours == null || p.hours === '' ? SHIFT[p.shift_type].hours : Number(p.hours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 24) fail(400, 'A shift is from 1 to 24 hours.');
    return [p.shift_type, n, at, hours];
  });
  await tx(async t => { for (const r of rows) await t.q('INSERT INTO site_posts (site_id, shift_type, guards_needed, starts_at, hours) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (site_id, shift_type) DO UPDATE SET guards_needed = EXCLUDED.guards_needed, starts_at = EXCLUDED.starts_at, hours = EXCLUDED.hours', [s.id, ...r]); });
  record(req, 'Changed guards needed', { entity: 'site', id: s.id, detail: `${s.name}: ${rows.map(r => `${r[1]} ${r[0]}`).join(', ')}`, company_id: s.company_id });
  return q('SELECT * FROM site_posts WHERE site_id = $1', [s.id]);
}));

/** Puts one guard on one shift, at their own site or as cover elsewhere. */
control.post('/control/assign', allow(...DESK), route(async req => {
  const b = req.body || {}, date = day(b.date) || fail(400, 'Choose a date.');
  if (!SHIFT[b.shift_type]) fail(400, 'Choose a shift.');
  const g = await guardFor(req, b.guard_id);
  const s = isUuid(b.site_id) ? await one('SELECT * FROM sites WHERE id = $1', [b.site_id]) : null;
  if (!s || s.company_id !== g.company_id) fail(404, 'Site not found.', 'not_found');
  const post = await one('SELECT starts_at, hours FROM site_posts WHERE site_id = $1 AND shift_type = $2', [s.id, b.shift_type]);
  if (isOver(date, b.shift_type, post)) fail(400, 'That shift has already ended.');
  if (g.status !== 'active') fail(400, `${g.full_name} is not an active guard.`);
  const row = await tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`${g.id}${date}`]);
    if (await t.one("SELECT 1 AS x FROM leave_requests WHERE guard_id = $1 AND status = 'approved' AND $2::date BETWEEN start_date AND end_date", [g.id, date])) fail(409, `${g.full_name} is on leave that day.`, 'on_leave');
    const had = await t.one('SELECT r.*, s.name AS site_name FROM rosters r LEFT JOIN sites s ON s.id = r.site_id WHERE r.guard_id = $1 AND r.shift_date = $2 LIMIT 1', [g.id, date]);
    if (had) fail(409, `${g.full_name} already has a ${had.shift_type} shift at ${had.site_name || 'another site'} that day.`, 'already_assigned');
    return t.one("INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status) VALUES ($1,$2,$3,$4,$5,'scheduled') RETURNING *", [g.company_id, s.id, g.id, date, b.shift_type]);
  });
  if (b.notify !== false) sms(g.phone, `AMINI: ${g.full_name.split(' ')[0]}, umepangiwa zamu ya ${NAMES[b.shift_type]} tarehe ${date.split('-').reverse().join('/')} saa ${post?.starts_at || SHIFT[b.shift_type].starts_at}, kituo: ${s.name}.`);
  record(req, 'Assigned shift', { entity: 'guard', id: g.id, detail: `${g.full_name}, ${b.shift_type} at ${s.name}, ${date}`, company_id: g.company_id });
  return row;
}));

/**
 * Puts several guards at a site in one go: their usual site, and their shifts for the days ahead.
 * Patterns repeat: "6-1" is six days on and one off. "switch" goes from days to nights after each rest.
 */
control.post('/control/deploy', allow(...DESK), route(async req => {
  const b = req.body || {}, start = day(b.start) || fail(400, 'Choose a start date.'), days = Math.min(62, Math.max(1, Math.round(Number(b.days)) || 7));
  if (start < today()) fail(400, 'That day has passed.');
  const s = isUuid(b.site_id) ? await one('SELECT * FROM sites WHERE id = $1', [b.site_id]) : null;
  if (!s || (req.user.role !== 'super_admin' && s.company_id !== req.user.company_id)) fail(404, 'Site not found.', 'not_found');
  const ids = [...new Set((Array.isArray(b.guard_ids) ? b.guard_ids : []).filter(isUuid))].slice(0, 100);
  if (!ids.length) fail(400, 'Choose at least one guard.');
  if (!SHIFT[b.shift_type]) fail(400, 'Choose a shift.');
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(b.pattern || '6-1'), on = Number(m?.[1]) || 6, off = m ? Number(m[2]) : 1;
  if (on > 14 || off > 14) fail(400, 'Choose a pattern of up to 14 days.');
  const out = await tx(async t => {
    const guards = await t.q('SELECT * FROM guards WHERE id = ANY($1) AND company_id = $2 ORDER BY full_name', [ids, s.company_id]), done = [], problems = [];
    if (guards.length < ids.length) problems.push({ name: `${ids.length - guards.length} guard(s)`, why: 'Not in this company' });
    for (const [i, g] of guards.entries()) {
      if (g.status !== 'active') { problems.push({ name: g.full_name, why: 'Not an active guard' }); continue; }
      await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`${g.id}deploy`]);
      if (b.home !== false && g.current_site_id !== s.id) await t.q('UPDATE guards SET current_site_id = $2, assigned_supervisor_id = $3, updated_at = now() WHERE id = $1', [g.id, s.id, s.supervisor_id]);
      const had = new Map((await t.q('SELECT shift_date, shift_type, site_id FROM rosters WHERE guard_id = $1 AND shift_date BETWEEN $2::date - 1 AND $2::date + $3::int', [g.id, start, days])).map(r => [r.shift_date, r]));
      const leave = await t.q("SELECT start_date, end_date FROM leave_requests WHERE guard_id = $1 AND status = 'approved'", [g.id]);
      let added = 0, kept = 0, away = 0, before = had.get(shiftDay(start, -1))?.shift_type;
      for (let d = 0; d < days; d++) {
        const date = shiftDay(start, d), step = (d + (b.stagger === false ? 0 : i)) % (on + off), turn = Math.floor((d + (b.stagger === false ? 0 : i)) / (on + off));
        if (step >= on) { before = null; continue; } // rest days are staggered, so a site never loses everyone at once
        let type = b.shift_type;
        if (b.switch && turn % 2) type = type === 'night' ? 'day' : 'night';
        if (leave.some(l => date >= l.start_date && date <= l.end_date)) { away++; before = null; continue; }
        const old = had.get(date);
        if (old && !b.replace) { kept++; before = old.shift_type; continue; }
        if (before === 'night' && type !== 'night') { before = null; continue; } // never a day shift straight after a night
        if (old) await t.q("UPDATE rosters SET site_id = $2, shift_type = $3, status = 'scheduled', updated_at = now() WHERE guard_id = $1 AND shift_date = $4 AND status = 'scheduled'", [g.id, s.id, type, date]);
        else await t.q("INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status) VALUES ($1,$2,$3,$4,$5,'scheduled')", [s.company_id, s.id, g.id, date, type]);
        added++; before = type;
      }
      done.push({ id: g.id, name: g.full_name, phone: g.phone, added });
      if (kept) problems.push({ name: g.full_name, why: `Kept ${kept} shifts they already had` });
      if (away) problems.push({ name: g.full_name, why: `On leave for ${away} of these days` });
    }
    return { done, problems };
  });
  if (b.notify !== false) for (const g of out.done) sms(g.phone, `AMINI: ${g.name.split(' ')[0]}, umepangiwa kituo cha ${s.name} kuanzia ${start.split('-').reverse().join('/')}, zamu ya ${NAMES[b.shift_type]}. Zamu ${g.added}.`);
  if (out.done.length) record(req, 'Deployed guards', { entity: 'site', id: s.id, detail: `${out.done.length} to ${s.name} from ${start}`, company_id: s.company_id });
  return { ...out, done: out.done.map(({ phone, ...g }) => g) };
}));
const shiftDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Marks someone on a shift as here, away or expected. "Here" also checks them in. */
control.post('/control/mark', allow(...DESK, 'supervisor'), route(async req => {
  const status = ['present', 'absent', 'scheduled'].includes(req.body?.status) ? req.body.status : fail(400, 'Choose present or absent.');
  const r = isUuid(req.body?.roster_id) ? await one('SELECT * FROM rosters WHERE id = $1', [req.body.roster_id]) : null;
  if (!r) fail(404, 'Shift not found.', 'not_found');
  const g = await guardFor(req, r.guard_id);
  // A supervisor has to be standing at the site to say someone is there.
  if (req.user.role === 'supervisor' && status === 'present') await atSite(req, r.site_id);
  return markShift(r, g, status, req.user, req.user.role === 'supervisor' ? 'supervisor' : 'manual');
}));
export async function markShift(r, g, status, by, method = 'manual') {
  const s = await one('SELECT * FROM sites WHERE id = $1', [r.site_id]);
  await tx(async t => {
    await t.q('UPDATE rosters SET status = $2, updated_at = now() WHERE id = $1', [r.id, status]);
    const open = await t.one("SELECT id FROM attendance_logs WHERE guard_id = $1 AND site_id = $2 AND status = 'present' AND checked_out_at IS NULL AND checked_in_at > now() - interval '16 hours' LIMIT 1", [g.id, r.site_id]);
    if (status === 'present' && !open && s && r.shift_date === today()) await t.q("INSERT INTO attendance_logs (guard_id, site_id, supervisor_id, lat, lng, distance_meters, status, method, recorded_by) VALUES ($1,$2,$3,$4,$5,0,'present',$6,$7)", [g.id, s.id, by.id || null, s.lat ?? 0, s.lng ?? 0, method, by.full_name || null]);
    if (status !== 'present' && open) await t.q('DELETE FROM attendance_logs WHERE id = $1', [open.id]);
  });
  return { ok: true, status };
}

/**
 * Fills the gaps for up to a week with each site's own guards.
 * Fair and safe: fewest recent shifts first, one shift a day, at most six in any seven days, and no day shift straight after a night shift.
 */
control.post('/control/autofill', allow(...DESK), route(async req => {
  const start = day(req.body?.date) || fail(400, 'Choose a date.'), days = Math.min(14, Math.max(1, Number(req.body?.days) || 1));
  if (start < today()) fail(400, 'That day has passed.');
  const c = companyFor(req, req.body?.company_id) || fail(400, 'Choose a company.');
  const out = await tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`fill${c}`]);
    const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const last = shift(start, days - 1);
    const [posts, guards, existing, leave] = [
      await t.q('SELECT p.*, s.name FROM site_posts p JOIN sites s ON s.id = p.site_id WHERE s.company_id = $1 AND p.guards_needed > 0 ORDER BY s.name, p.starts_at', [c]),
      await t.q("SELECT id, full_name, current_site_id FROM guards WHERE company_id = $1 AND status = 'active' AND current_site_id IS NOT NULL ORDER BY full_name", [c]),
      await t.q('SELECT guard_id, site_id, shift_date, shift_type, status FROM rosters WHERE company_id = $1 AND shift_date BETWEEN $2::date - 7 AND $3::date + 7', [c, start, last]),
      await t.q("SELECT l.guard_id, l.start_date, l.end_date FROM leave_requests l JOIN guards g ON g.id = l.guard_id WHERE g.company_id = $1 AND l.status = 'approved' AND l.end_date >= $2 AND l.start_date <= $3", [c, start, last]),
    ];
    const plan = new Map(existing.filter(r => r.status !== 'on_leave').map(r => [`${r.guard_id}|${r.shift_date}`, r.shift_type]));
    const booked = new Set(existing.map(r => `${r.guard_id}|${r.shift_date}`));
    const add = [], gaps = [];
    const inWeek = (id, d) => { // the busiest seven days that would include d
      let most = 0;
      for (let a = -6; a <= 0; a++) { let n = 1; for (let i = 0; i < 7; i++) { const x = shift(d, a + i); if (x !== d && plan.has(`${id}|${x}`)) n++; } most = Math.max(most, n); }
      return most;
    };
    for (let i = 0; i < days; i++) {
      const d = shift(start, i);
      for (const p of posts) {
        if (isOver(d, p.shift_type, p)) continue;
        let need = p.guards_needed - existing.filter(r => r.site_id === p.site_id && r.shift_date === d && r.shift_type === p.shift_type && !['on_leave', 'absent'].includes(r.status)).length;
        const pool = guards.filter(g => g.current_site_id === p.site_id && !booked.has(`${g.id}|${d}`) && !leave.some(l => l.guard_id === g.id && d >= l.start_date && d <= l.end_date)
          && !(p.shift_type !== 'night' && plan.get(`${g.id}|${shift(d, -1)}`) === 'night') && !(p.shift_type === 'night' && ['day', 'swing'].includes(plan.get(`${g.id}|${shift(d, 1)}`))))
          .map(g => ({ g, week: inWeek(g.id, d), same: plan.get(`${g.id}|${shift(d, -1)}`) === p.shift_type ? 0 : 1 })).filter(x => x.week <= 6).sort((a, b) => a.same - b.same || a.week - b.week);
        for (const { g } of pool) { if (need <= 0) break; add.push([c, p.site_id, g.id, d, p.shift_type]); plan.set(`${g.id}|${d}`, p.shift_type); booked.add(`${g.id}|${d}`); need--; }
        if (need > 0) gaps.push({ site_id: p.site_id, site: p.name, date: d, shift: p.shift_type, missing: need });
      }
    }
    if (add.length) await t.q(`INSERT INTO rosters (company_id, site_id, guard_id, shift_date, shift_type, status) SELECT a, b, c, d, e, 'scheduled' FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::date[], $5::text[]) AS u(a, b, c, d, e)`, [0, 1, 2, 3, 4].map(k => add.map(r => r[k])));
    return { added: add.length, gaps, no_posts: !posts.length };
  });
  if (out.added) record(req, 'Filled roster automatically', { entity: 'roster', detail: `${out.added} shifts from ${start}, ${out.gaps.length} gaps left`, company_id: c });
  return out;
}));

control.post('/control/alerts', allow('guard', 'supervisor'), route(async (req, res) => {
  // The big button in the app. Location is optional: never make someone in danger wait for it.
  const b = req.body || {}, guard = req.user.role === 'guard' ? await guardFor(req, req.user.id) : null;
  const kind = ['emergency', 'cover_request'].includes(b.kind) ? b.kind : 'emergency';
  const where = Number.isFinite(b.lat) && Number.isFinite(b.lng) ? ` Location: ${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}` : '';
  res.status(201);
  return raise({ company_id: req.user.company_id, site_id: guard?.current_site_id || uuidOrNull(b.site_id), guard_id: guard?.id, from_name: req.user.full_name, phone: guard?.phone, kind, detail: `${text(b.detail, 500) || (kind === 'emergency' ? 'Needs help now' : 'Needs another guard')}.${where}` });
}));
control.patch('/control/alerts/:id', allow(...DESK, 'supervisor'), route(async req => {
  const a = await one(`UPDATE field_alerts SET status = 'closed', handled_by = $2, handled_name = $3, note = $4, handled_at = now() WHERE id = $1 AND status = 'open' AND ($5::uuid IS NULL OR company_id = $5) RETURNING *`,
    [uuidOrNull(req.params.id), req.user.id, req.user.full_name, text(req.body?.note, 500), req.user.role === 'super_admin' ? null : req.user.company_id]);
  return a || fail(409, 'Someone has already closed this.', 'conflict');
}));
