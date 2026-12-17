import { Router } from 'express';
import { day, fail, one, q, route, text } from './db.js';
import { allow, companyFor, record, requireAuth } from './auth.js';
import { sms } from './sms.js';

export const rules = Router();
rules.use(requireAuth);
export const TZ = process.env.APP_TIMEZONE || 'Africa/Dar_es_Salaam';
const localDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

/** What each company can set. Overtime starts switched off, because turning it on raises pay. */
export const DEFAULTS = {
  overtime: { on: false, auto_approve: false, day_hours: 9, week_hours: 45, month_hours: 195, rate: 1.5, rest_rate: 2, holiday_rate: 2, night_extra: 5, break_minutes: 0, cap_hours: 50, holidays: [] },
  leave: { auto: true, critical_days: 3, normal_days: 5, notice_days: 7, max_away: 10, keep_covered: true },
  patrol: { answer_seconds: 120, grace_minutes: 15 },
};
const merge = saved => Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(saved?.[k] || {}) }]));
export const rulesFor = async (company_id, t = { one }) => merge((await t.one('SELECT ops_rules FROM companies WHERE id = $1', [company_id]))?.ops_rules);

const LIMITS = { day_hours: [1, 24], week_hours: [1, 168], month_hours: [1, 744], rate: [1, 10], rest_rate: [1, 10], holiday_rate: [1, 10], night_extra: [0, 200], break_minutes: [0, 240], cap_hours: [0, 400], critical_days: [0, 60], normal_days: [0, 60], notice_days: [0, 90], max_away: [0, 100], answer_seconds: [30, 900], grace_minutes: [1, 240] };
const MANAGERS = ['super_admin', 'company_admin', 'hr_officer'];
rules.get('/rules', allow(...MANAGERS, 'operations_manager', 'control_room', 'finance'), route(async req => rulesFor(companyFor(req, req.query.company_id) || fail(400, 'Choose a company.', 'choose_company'))));
rules.patch('/rules', allow(...MANAGERS, 'operations_manager'), route(async req => {
  const b = req.body || {}, id = companyFor(req, b.company_id) || fail(400, 'Choose a company.', 'choose_company'), now = await rulesFor(id);
  for (const [group, fields] of Object.entries(DEFAULTS)) {
    if (!b[group]) continue;
    if (group === 'overtime' && !MANAGERS.includes(req.user.role)) fail(403, 'Only HR or the company admin can set overtime.', 'forbidden');
    for (const [k, normal] of Object.entries(fields)) {
      if (b[group][k] === undefined) continue;
      if (typeof normal === 'boolean') now[group][k] = !!b[group][k];
      else if (k === 'holidays') now[group][k] = [...new Set((Array.isArray(b[group][k]) ? b[group][k] : []).map(day).filter(Boolean))].sort().slice(0, 100);
      else { const n = Number(b[group][k]), [lo, hi] = LIMITS[k]; if (b[group][k] === '' || !Number.isFinite(n) || n < lo || n > hi) fail(400, `${k.replace(/_/g, ' ')} must be from ${lo} to ${hi}.`); now[group][k] = n; }
    }
  }
  await q('UPDATE companies SET ops_rules = $2::jsonb, updated_at = now() WHERE id = $1', [id, JSON.stringify(now)]);
  record(req, 'Changed operation rules', { entity: 'company', id, detail: Object.keys(DEFAULTS).filter(k => b[k]).join(', '), company_id: id });
  return now;
}));

// ---- Overtime ----
const H = 3600000;
const mondayOf = d => { const t = Date.parse(`${d}T00:00:00Z`), wd = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - wd * 24 * H).toISOString().slice(0, 10); };
const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 24 * H).toISOString().slice(0, 10);
const quarter = h => Math.floor(h * 4 + 1e-6) / 4; // pay whole quarter hours
/** Hours between 20:00 and 06:00. Times are local, written as if they were UTC. */
export const nightHours = (a, b) => { let n = 0; for (let t = Math.floor(a / (24 * H)) * 24 * H - 4 * H; t < b; t += 24 * H) n += Math.max(0, Math.min(b, t + 10 * H) - Math.max(a, t)); return n / H; };

/**
 * One guard's work, day by day. Overtime is what goes past the daily hours, then past the weekly hours.
 * Work on a holiday, or on the seventh day of a full week, is paid at its own rate for every hour.
 */
export function workOut(logs, r, salary) {
  const hourly = salary / r.month_hours, days = new Map();
  for (const l of logs) { const d = l.start.slice(0, 10), a = Date.parse(`${l.start}Z`), b = l.stop ? Date.parse(`${l.stop}Z`) : null; const x = days.get(d) || { date: d, worked: 0, night: 0, open: false, site: l.site_name, from: l.start, to: l.stop }; if (b === null) x.open = true; else { x.worked += Math.min(24, (b - a) / H); x.night += nightHours(a, b); x.to = l.stop; } days.set(d, x); }
  const weeks = new Map();
  for (const x of [...days.values()].sort((a, b) => a.date.localeCompare(b.date))) { const w = mondayOf(x.date); weeks.set(w, [...(weeks.get(w) || []), x]); }
  const out = [];
  for (const list of weeks.values()) {
    let ordinary = 0;
    list.forEach((x, i) => {
      const worked = x.open && !x.worked ? 0 : Math.max(0, quarter(x.worked - (x.worked > 5 ? r.break_minutes / 60 : 0)));
      const kind = r.holidays.includes(x.date) ? 'holiday' : i === 6 ? 'rest_day' : 'normal';
      let hours = 0;
      if (kind !== 'normal') hours = worked;
      else { const past = Math.max(0, worked - r.day_hours), usual = worked - past, over = Math.max(0, ordinary + usual - r.week_hours); ordinary += usual - over; hours = past + over; }
      const rate = kind === 'holiday' ? r.holiday_rate : kind === 'rest_day' ? r.rest_rate : r.rate, night = Math.min(worked, quarter(x.night));
      out.push({ date: x.date, site_name: x.site, from: x.from, to: x.to, open: x.open, worked, hours, kind, rate, night, hourly, pay: Math.round(hours * hourly * rate), night_pay: Math.round(night * hourly * r.night_extra / 100) });
    });
  }
  return out;
}

/** Every overtime day of a month for a company, with what a manager decided. */
export async function overtimeMonth(company_id, month, t = { q, one }, guardId = null) {
  const r = (await rulesFor(company_id, t)).overtime, first = `${month}-01`, last = plus(`${plus(first, 32).slice(0, 7)}-01`, -1), from = mondayOf(first), to = plus(mondayOf(last), 6);
  const logs = await t.q(`SELECT a.guard_id, g.full_name, s.name AS site_name, to_char(a.checked_in_at AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI:SS') AS start, to_char(a.checked_out_at AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI:SS') AS stop,
      COALESCE((SELECT e.salary FROM employments e WHERE e.guard_id = a.guard_id AND e.company_id = $1 ORDER BY e.started_on DESC LIMIT 1), g.agreed_salary, 0) AS salary
    FROM attendance_logs a JOIN guards g ON g.id = a.guard_id JOIN sites s ON s.id = a.site_id
    WHERE s.company_id = $1 AND a.status = 'present' AND (a.checked_in_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date AND ($5::uuid IS NULL OR a.guard_id = $5) ORDER BY a.checked_in_at`, [company_id, from, to, TZ, guardId]);
  const said = new Map((await t.q('SELECT * FROM overtime_days WHERE company_id = $1 AND work_date BETWEEN $2 AND $3', [company_id, first, last])).map(d => [`${d.guard_id}|${d.work_date}`, d]));
  const people = new Map();
  for (const l of logs) people.set(l.guard_id, [...(people.get(l.guard_id) || []), l]);
  const rows = [];
  for (const [guard_id, list] of people) for (const d of workOut(list, r, Number(list[0].salary))) {
    if (d.date < first || d.date > last) continue;
    const s = said.get(`${guard_id}|${d.date}`), hours = s?.hours ?? d.hours;
    if (!hours && !d.night && !d.open && !s) continue;
    rows.push({ ...d, guard_id, guard_name: list[0].full_name, salary: Number(list[0].salary), counted: d.hours, hours, pay: s?.hours != null ? Math.round(hours * d.hourly * d.rate) : d.pay, status: s?.status || (r.auto_approve && !d.open ? 'approved' : 'waiting'), decided_by: s?.decided_by || null, note: s?.note || null });
  }
  return { rules: r, rows: rows.sort((a, b) => b.date.localeCompare(a.date) || a.guard_name.localeCompare(b.guard_name)) };
}
const PAYERS = ['super_admin', 'company_admin', 'hr_officer', 'operations_manager', 'finance'];
const monthOf = v => (/^20\d{2}-(0[1-9]|1[0-2])$/.test(String(v || '')) ? String(v) : fail(400, 'Choose a month.'));
rules.get('/overtime', allow(...PAYERS), route(req => overtimeMonth(companyFor(req, req.query.company_id) || fail(400, 'Choose a company.', 'choose_company'), monthOf(req.query.month))));
rules.get('/overtime/mine', allow('guard'), route(async req => { const o = await overtimeMonth(req.user.company_id, monthOf(req.query.month || localDay().slice(0, 7)), undefined, req.user.id); return { on: o.rules.on, rows: o.rows }; }));
rules.post('/overtime/decide', allow('super_admin', 'company_admin', 'hr_officer', 'operations_manager'), route(async req => {
  const b = req.body || {}, c = companyFor(req, b.company_id) || fail(400, 'Choose a company.'), status = ['approved', 'rejected', 'waiting'].includes(b.status) ? b.status : fail(400, 'Choose approve or reject.');
  const days = (Array.isArray(b.days) ? b.days : []).slice(0, 2000).filter(d => day(d?.date));
  if (!days.length) fail(400, 'Choose at least one day.');
  const hours = b.hours === undefined || b.hours === null || b.hours === '' ? null : Number(b.hours);
  if (hours !== null && !(hours >= 0 && hours <= 24)) fail(400, 'Hours must be from 0 to 24.');
  if (hours !== null && days.length > 1) fail(400, 'Change the hours one day at a time.');
  const own = new Set((await q('SELECT guard_id FROM employments WHERE company_id = $1', [c])).map(x => x.guard_id));
  const locked = new Set((await q("SELECT month FROM payroll_runs WHERE company_id = $1 AND status <> 'draft'", [c])).map(x => x.month));
  if (days.some(d => locked.has(d.date.slice(0, 7)))) fail(409, 'That month\'s payroll is approved, so its overtime cannot change.', 'conflict');
  for (const d of days) if (own.has(d.guard_id)) {
    if (status === 'waiting') await q('DELETE FROM overtime_days WHERE guard_id = $1 AND work_date = $2 AND company_id = $3', [d.guard_id, d.date, c]);
    else await q(`INSERT INTO overtime_days (guard_id, work_date, company_id, status, hours, note, decided_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (guard_id, work_date) DO UPDATE SET status = EXCLUDED.status, hours = COALESCE(EXCLUDED.hours, overtime_days.hours), note = COALESCE(EXCLUDED.note, overtime_days.note), decided_by = EXCLUDED.decided_by, decided_at = now()`, [d.guard_id, d.date, c, status, hours, text(b.note, 300), req.user.full_name]);
  }
  record(req, `${status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Reopened'} overtime`, { entity: 'overtime', detail: `${days.length} ${days.length === 1 ? 'day' : 'days'}`, company_id: c });
  return { ok: true };
}));

// ---- Leave ----
export const CRITICAL = ['sick', 'funeral', 'emergency', 'maternity', 'paternity'];
const CATEGORIES = [...CRITICAL, 'annual', 'family', 'study', 'personal', 'other'];
const WORDS = [['maternity', /matern|uzazi|kujifungua/i], ['paternity', /patern/i], ['funeral', /funeral|burial|death|died|msiba|mazishi|kufiwa|amefariki/i], ['sick', /sick|ill\b|hospital|clinic|malaria|ugonjwa|mgonjwa|naumwa|hospitali/i], ['emergency', /emergenc|accident|fire|dharura|ajali/i], ['study', /exam|study|college|mtihani|masomo|chuo/i], ['family', /family|wedding|familia|harusi/i], ['annual', /annual|vacation|holiday|likizo ya mwaka/i]];
export const categoryOf = (given, reason) => (CATEGORIES.includes(given) ? given : WORDS.find(([, w]) => w.test(reason || ''))?.[0] || 'other');

/** Tests a leave request against the company's rules. Nothing is rejected here: what fails waits for a person. */
export async function judgeLeave(t, g, { start, end, category }) {
  const r = (await rulesFor(g.company_id, t)).leave, level = CRITICAL.includes(category) ? 'critical' : 'normal', checks = [];
  const length = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1, notice = Math.round((Date.parse(start) - Date.parse(localDay())) / 86400000), days = n => `${n} ${n === 1 ? 'day' : 'days'}`;
  const most = level === 'critical' ? r.critical_days : r.normal_days;
  checks.push({ ok: length <= most, text: `${days(length)}, the limit is ${days(most)}` });
  const site = g.current_site_id && await t.one(`SELECT s.name, COALESCE((SELECT SUM(guards_needed) FROM site_posts WHERE site_id = s.id), 0)::int AS needed, (SELECT COUNT(*) FROM guards x WHERE x.current_site_id = s.id AND x.status = 'active')::int AS guards,
    (SELECT COALESCE(MAX(n), 0) FROM (SELECT d, (SELECT COUNT(*) FROM leave_requests l JOIN guards x ON x.id = l.guard_id WHERE x.current_site_id = s.id AND l.status = 'approved' AND l.guard_id <> $4 AND d BETWEEN l.start_date AND l.end_date) AS n FROM generate_series($2::date, $3::date, '1 day') d) z)::int AS away FROM sites s WHERE s.id = $1`, [g.current_site_id, start, end, g.id]);
  if (level === 'normal') {
    checks.push({ ok: notice >= r.notice_days, text: `Asked ${days(notice)} ahead, needs ${days(r.notice_days)}` });
    if (site) {
      if (r.keep_covered) checks.push({ ok: !site.needed || site.guards - site.away - 1 >= site.needed, text: site.needed ? `${site.name} would have ${site.guards - site.away - 1} guards and needs ${site.needed}` : `${site.name} has no number of guards set` });
      // At least one person may always be away, or a small site could never approve anyone.
      checks.push({ ok: site.away + 1 <= Math.max(1, Math.floor(site.guards * r.max_away / 100)), text: `${site.away} other ${site.away === 1 ? 'guard is' : 'guards are'} away then` });
    } else checks.push({ ok: false, text: 'The guard has no site, so cover cannot be checked' });
  }
  return { level, checks, pass: checks.every(c => c.ok), auto: r.auto && checks.every(c => c.ok) };
}

/** Approves leave and frees the shifts. Used by people and by the automatic check. */
export async function approveLeave(t, id, by) {
  const r = await t.one("UPDATE leave_requests SET status = 'approved', decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [id, by]);
  if (!r) fail(409, 'This request was already answered.', 'conflict');
  const to_cover = await t.q("UPDATE rosters SET status = 'on_leave', updated_at = now() WHERE guard_id = $1 AND shift_date BETWEEN $2 AND $3 RETURNING id, site_id, shift_date, shift_type", [r.guard_id, r.start_date, r.end_date]);
  return { ...r, to_cover };
}
export const tellLeave = (phone, l, ok) => sms(phone, ok ? `AMINI: Likizo yako ${l.start_date} hadi ${l.end_date} IMEKUBALIWA.` : `AMINI: Ombi lako la likizo ${l.start_date} hadi ${l.end_date} halikukubaliwa. Wasiliana na control room.`);
