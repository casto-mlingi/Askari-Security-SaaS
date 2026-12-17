import crypto from 'crypto';
import express, { Router } from 'express';
import { fail, isUuid, one, q, route, text, tx } from './db.js';
import { allow, companyFor, record, requireAuth } from './auth.js';
import { dutySite, raise } from './field.js';
import { DEFAULTS, rulesFor, TZ } from './rules.js';
import { sms, smsReady, toE164 } from './sms.js';
import { pulse } from './sync.js';

/**
 * Patrol buttons: waterproof buttons fixed around a site. Each has its own secret address.
 * A press records the point, then the guard on post has a set number of seconds to answer, by USSD, SMS or the app.
 * No answer, or a round with points left out, goes to the control room.
 */
export const buttons = Router(), patrol = Router();
const USSD_CODE = text(process.env.USSD_CODE, 30) || null;
const onPost = site_id => q(`SELECT DISTINCT ON (g.id) g.id, g.full_name, g.phone, g.company_id FROM attendance_logs a JOIN guards g ON g.id = a.guard_id WHERE a.site_id = $1 AND a.status = 'present' AND a.checked_out_at IS NULL AND a.checked_in_at > now() - interval '16 hours' ORDER BY g.id`, [site_id]);
const planOf = site_id => one('SELECT * FROM patrol_plans WHERE site_id = $1', [site_id]);

/** Asks the guards on post to prove they are awake. One answer is enough for a press; a wake check is for one person. */
export async function ask({ site, company_id, guard = null, hit_id = null, reason, seconds }) {
  const people = guard ? [guard] : await onPost(site.id);
  if (!people.length) return null;
  const secs = seconds || (await planOf(site.id))?.answer_seconds || (await rulesFor(company_id)).patrol.answer_seconds || DEFAULTS.patrol.answer_seconds;
  const code = String(crypto.randomInt(1000, 10000));
  const c = await one("INSERT INTO wake_checks (company_id, site_id, hit_id, guard_id, reason, code, seconds, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now() + $7::int * interval '1 second') RETURNING *", [company_id, site.id, hit_id, guard?.id || null, reason, code, secs]);
  for (const p of people) sms(p.phone, `AMINI: Thibitisha uko macho ${site.name}. ${USSD_CODE ? `Piga ${USSD_CODE}, chagua 7, weka` : 'Jibu SMS hii kwa'} namba ${code} ndani ya sekunde ${secs}.`);
  pulse(company_id, ['patrol']);
  return c;
}

/** A guard answering. With SMS on, the code in the message is needed outside the app. */
export async function answerCheck(guard, code, how) {
  const s = await dutySite(guard.id), here = (await one("SELECT site_id FROM attendance_logs WHERE guard_id = $1 AND status = 'present' AND checked_out_at IS NULL ORDER BY checked_in_at DESC LIMIT 1", [guard.id]))?.site_id || s?.id;
  const c = await one(`UPDATE wake_checks SET status = 'answered', answered_by = $1, answered_name = $2, answered_at = now() WHERE id = (SELECT id FROM wake_checks WHERE status = 'waiting' AND expires_at > now() AND (guard_id = $1 OR (guard_id IS NULL AND site_id = $3)) AND ($4::text IS NULL OR code = $4) ORDER BY created_at LIMIT 1) AND status = 'waiting' RETURNING *`,
    [guard.id, guard.full_name, here || null, how === 'app' || !smsReady ? null : String(code || '')]);
  if (!c) return null;
  if (c.hit_id) await q('UPDATE patrol_hits SET guard_id = $2, guard_name = $3 WHERE id = $1', [c.hit_id, guard.id, guard.full_name]);
  pulse(c.company_id, ['patrol']);
  return c;
}
export const waitingFor = async guard => { const s = (await one("SELECT site_id FROM attendance_logs WHERE guard_id = $1 AND status = 'present' AND checked_out_at IS NULL ORDER BY checked_in_at DESC LIMIT 1", [guard.id]))?.site_id; return one("SELECT id, seconds, expires_at, reason FROM wake_checks WHERE status = 'waiting' AND expires_at > now() AND (guard_id = $1 OR (guard_id IS NULL AND site_id = $2)) ORDER BY created_at LIMIT 1", [guard.id, s || null]); };

/** Records one point. Presses within ten seconds of each other count once. */
export async function hit(point, { source, guard = null }) {
  const site = await one('SELECT * FROM sites WHERE id = $1', [point.site_id]);
  const row = await tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`hit${point.id}`]);
    await t.q('UPDATE patrol_points SET last_seen = now() WHERE id = $1', [point.id]);
    if (await t.one("SELECT 1 AS x FROM patrol_hits WHERE point_id = $1 AND created_at > now() - interval '10 seconds'", [point.id])) return null;
    const h = await t.one('INSERT INTO patrol_hits (company_id, site_id, point_id, point_name, guard_id, guard_name, source) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [point.company_id, point.site_id, point.id, point.name, guard?.id || null, guard?.full_name || null, source]);
    const round = await t.one("SELECT * FROM patrol_rounds WHERE site_id = $1 AND status = 'open' AND starts_at <= now() AND due_at > now() ORDER BY starts_at DESC LIMIT 1", [point.site_id]);
    let first = true;
    if (round) {
      const n = (await t.one('SELECT COUNT(DISTINCT point_id)::int AS n FROM patrol_hits WHERE site_id = $1 AND created_at >= $2', [point.site_id, round.starts_at])).n;
      first = round.hit === 0;
      await t.q("UPDATE patrol_rounds SET hit = $2, status = CASE WHEN $2 >= points THEN 'done' ELSE status END WHERE id = $1", [round.id, n]);
    }
    return { ...h, first };
  });
  if (!row) return { ok: true, repeat: true };
  const plan = await planOf(point.site_id), when = plan?.confirm_press || 'first';
  // A press says someone touched the button. The answer says who it was, and that they are awake.
  if (source === 'button' && (when === 'every' || (when === 'first' && row.first))) await ask({ site, company_id: point.company_id, hit_id: row.id, reason: `Pressed ${point.name}` });
  pulse(point.company_id, ['patrol']);
  return { ok: true, point: point.name, site: site.name };
}
async function emergency(point) {
  const site = await one('SELECT name FROM sites WHERE id = $1', [point.site_id]), people = await onPost(point.site_id);
  await q('UPDATE patrol_points SET last_seen = now() WHERE id = $1', [point.id]);
  if (await one("SELECT 1 AS x FROM field_alerts WHERE site_id = $1 AND kind = 'emergency' AND channel = 'button' AND status = 'open' AND created_at > now() - interval '1 minute'", [point.site_id])) return;
  await raise({ company_id: point.company_id, site_id: point.site_id, guard_id: people.length === 1 ? people[0].id : null, from_name: people.length === 1 ? people[0].full_name : `${point.name}, ${site.name}`, phone: people[0]?.phone, kind: 'emergency', detail: `SOS button held at ${point.name}`, channel: 'button' });
}

// ---- What the buttons call. No sign-in: the long secret in the address is the proof. ----
const press = route(async (req, res) => {
  const p = /^[0-9a-f]{32}$/.test(req.params.key) ? await one('SELECT * FROM patrol_points WHERE device_key = $1', [req.params.key]) : null;
  if (!p) return res.status(404).json({ ok: false });
  if (/^(sos|long|hold|emergency)$/i.test(String(req.query.type || req.body?.type || ''))) { await emergency(p); return { ok: true, sos: true }; }
  return { ok: true, repeat: !!(await hit(p, { source: 'button' })).repeat };
});
buttons.get('/patrol/press/:key', press);
buttons.post('/patrol/press/:key', press);
/** Text messages that come in: from a button with its own SIM card, or a guard answering a check. */
buttons.post('/patrol/sms/:key', express.urlencoded({ extended: false }), route(async (req, res) => {
  const key = process.env.USSD_KEY || '', h = s => crypto.createHash('sha256').update(s).digest();
  if (key.length < 16 || !crypto.timingSafeEqual(h(req.params.key), h(key))) return res.status(404).json({ ok: false });
  const b = req.body || {}, last = String(toE164(b.from || b.msisdn) || '').slice(-9), words = String(b.text || b.message || '').trim();
  if (last.length !== 9) return { ok: true };
  const p = await one("SELECT * FROM patrol_points WHERE right(regexp_replace(COALESCE(device_phone, ''), '\\D', '', 'g'), 9) = $1 LIMIT 1", [last]);
  if (p) { if (/sos|help|alarm|emergency/i.test(words)) await emergency(p); else await hit(p, { source: 'button' }); return { ok: true }; }
  const g = await q("SELECT id, full_name, phone, company_id FROM guards WHERE status = 'active' AND right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 9) = $1", [last]);
  if (g.length === 1) { const code = /\b\d{4}\b/.exec(words)?.[0]; if (code && await answerCheck(g[0], code, 'sms')) return { ok: true }; const { fromPhone } = await import('./portal.js'); await fromPhone(g[0], words); }
  return { ok: true };
}));

patrol.use(requireAuth);
const DESK = ['super_admin', 'company_admin', 'operations_manager', 'control_room'];
const VIEW = allow(...DESK, 'hr_officer', 'supervisor');
const siteOf = async (req, id) => { const s = isUuid(id) ? await one('SELECT * FROM sites WHERE id = $1', [id]) : null; const u = req.user; return s && (u.role === 'super_admin' || s.company_id === u.company_id) && (u.role !== 'supervisor' || s.supervisor_id === u.id) ? s : fail(404, 'Site not found.', 'not_found'); };
patrol.get('/patrol', VIEW, route(async req => {
  const c = companyFor(req, req.query.company_id) || fail(400, 'Choose a company.', 'choose_company'), sup = req.user.role === 'supervisor' ? req.user.id : null, days = Math.min(62, Math.max(1, Number(req.query.days) || 7));
  const own = 'SELECT id FROM sites WHERE company_id = $1 AND ($2::uuid IS NULL OR supervisor_id = $2)', manage = DESK.includes(req.user.role);
  const [sites, points, plans, rounds, hits, checks, r] = await Promise.all([
    q(`SELECT s.id, s.name, (SELECT COUNT(DISTINCT a.guard_id) FROM attendance_logs a WHERE a.site_id = s.id AND a.status = 'present' AND a.checked_out_at IS NULL AND a.checked_in_at > now() - interval '16 hours')::int AS on_post FROM sites s WHERE s.id IN (${own}) ORDER BY s.name`, [c, sup]),
    q(`SELECT id, site_id, name, place, code, device_phone, last_seen, sort${manage ? ', device_key' : ''} FROM patrol_points WHERE site_id IN (${own}) ORDER BY sort, name`, [c, sup]),
    q(`SELECT * FROM patrol_plans WHERE site_id IN (${own})`, [c, sup]),
    q(`SELECT r.*, s.name AS site_name FROM patrol_rounds r JOIN sites s ON s.id = r.site_id WHERE r.site_id IN (${own}) AND r.starts_at > now() - ($3 || ' days')::interval ORDER BY r.starts_at DESC LIMIT 5000`, [c, sup, String(days)]),
    q(`SELECT h.*, s.name AS site_name FROM patrol_hits h JOIN sites s ON s.id = h.site_id WHERE h.site_id IN (${own}) AND h.created_at > now() - ($3 || ' days')::interval ORDER BY h.created_at DESC LIMIT 5000`, [c, sup, String(days)]),
    q(`SELECT w.id, w.site_id, w.guard_id, w.reason, w.seconds, w.status, w.answered_name, w.answered_at, w.expires_at, w.created_at, s.name AS site_name, g.full_name AS guard_name FROM wake_checks w JOIN sites s ON s.id = w.site_id LEFT JOIN guards g ON g.id = w.guard_id WHERE w.site_id IN (${own}) AND w.created_at > now() - ($3 || ' days')::interval ORDER BY w.created_at DESC LIMIT 5000`, [c, sup, String(days)]),
    rulesFor(c),
  ]);
  return { sites, points, plans, rounds, hits, checks, defaults: r.patrol, sms_ready: smsReady, ussd_code: USSD_CODE, manage };
}));
const time = (v, name) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : fail(400, `${name} must look like 20:00.`));
const within = (v, lo, hi, name, empty = false) => { if (empty && (v === '' || v == null)) return null; const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : fail(400, `${name} must be from ${lo} to ${hi}.`); };
patrol.put('/patrol/sites/:id', allow(...DESK), route(async req => {
  const s = await siteOf(req, req.params.id), b = req.body || {}, p = b.plan || {};
  const plan = [!!p.is_on, time(p.from_time, 'The start'), time(p.to_time, 'The end'), within(p.every_minutes, 15, 720, 'Minutes between rounds'), within(p.grace_minutes, 5, 240, 'Minutes to finish a round', true), ['none', 'first', 'every'].includes(p.confirm_press) ? p.confirm_press : 'first', within(p.wake_minutes ?? 0, 0, 480, 'Minutes between wake checks'), within(p.answer_seconds, 30, 900, 'Seconds to answer', true)];
  const points = (Array.isArray(b.points) ? b.points : []).slice(0, 60).map((x, i) => ({ id: isUuid(x?.id) ? x.id : null, name: text(x?.name, 60) || fail(400, 'Every button needs a name.'), place: text(x?.place, 200), phone: text(x?.device_phone, 30), sort: i }));
  if (plan[0] && !points.length) fail(400, 'Add at least one button before you turn patrols on.');
  if ((plan[4] || 0) > plan[3]) fail(400, 'The time to finish a round cannot be longer than the time between rounds.');
  await tx(async t => {
    await t.q('DELETE FROM patrol_points WHERE site_id = $1 AND NOT (id = ANY($2))', [s.id, points.map(x => x.id).filter(Boolean)]);
    const used = new Set((await t.q('SELECT code FROM patrol_points WHERE site_id = $1', [s.id])).map(x => x.code));
    for (const x of points) {
      if (x.id) { if (!(await t.one('UPDATE patrol_points SET name = $2, place = $3, device_phone = $4, sort = $5 WHERE id = $1 AND site_id = $6 RETURNING id', [x.id, x.name, x.place, x.phone, x.sort, s.id]))) fail(404, 'Button not found.', 'not_found'); continue; }
      let code; do code = String(crypto.randomInt(100, 1000)); while (used.has(code)); used.add(code);
      await t.q('INSERT INTO patrol_points (company_id, site_id, name, place, device_phone, sort, code, device_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [s.company_id, s.id, x.name, x.place, x.phone, x.sort, code, crypto.randomBytes(16).toString('hex')]);
    }
    await t.q('INSERT INTO patrol_plans (site_id, company_id, is_on, from_time, to_time, every_minutes, grace_minutes, confirm_press, wake_minutes, answer_seconds) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (site_id) DO UPDATE SET is_on = EXCLUDED.is_on, from_time = EXCLUDED.from_time, to_time = EXCLUDED.to_time, every_minutes = EXCLUDED.every_minutes, grace_minutes = EXCLUDED.grace_minutes, confirm_press = EXCLUDED.confirm_press, wake_minutes = EXCLUDED.wake_minutes, answer_seconds = EXCLUDED.answer_seconds, updated_at = now()', [s.id, s.company_id, ...plan]);
  });
  record(req, 'Changed patrol', { entity: 'site', id: s.id, detail: `${s.name}: ${points.length} buttons, ${plan[0] ? `every ${plan[3]} minutes` : 'off'}`, company_id: s.company_id });
  return { ok: true };
}));
patrol.post('/patrol/points/:id/:what(test|new-key)', allow(...DESK), route(async req => {
  const p = isUuid(req.params.id) ? await one('SELECT * FROM patrol_points WHERE id = $1', [req.params.id]) : null;
  if (!p) fail(404, 'Button not found.', 'not_found');
  const s = await siteOf(req, p.site_id);
  if (req.params.what === 'test') return hit(p, { source: 'button' });
  record(req, 'Changed a patrol button address', { entity: 'site', id: s.id, detail: `${s.name}, ${p.name}`, company_id: s.company_id });
  return one('UPDATE patrol_points SET device_key = $2 WHERE id = $1 RETURNING id, device_key', [p.id, crypto.randomBytes(16).toString('hex')]);
}));
/** The control room asking "are you awake?" now. */
patrol.post('/patrol/check', allow(...DESK, 'supervisor'), route(async req => {
  const s = await siteOf(req, req.body?.site_id), people = await onPost(s.id), g = isUuid(req.body?.guard_id) ? people.find(p => p.id === req.body.guard_id) : null;
  if (req.body?.guard_id ? !g : !people.length) fail(409, 'Nobody is checked in there now.', 'nobody');
  for (const p of g ? [g] : people) await ask({ site: s, company_id: s.company_id, guard: p, reason: `Asked by ${req.user.full_name}` });
  return { ok: true, asked: g ? 1 : people.length };
}));
patrol.get('/patrol/mine', allow('guard'), route(async req => {
  const me = { id: req.user.id, full_name: req.user.full_name }, s = await dutySite(me.id);
  if (!s) return { points: [], round: null, check: null };
  const [points, round, check] = await Promise.all([q('SELECT id, name, place FROM patrol_points WHERE site_id = $1 ORDER BY sort, name', [s.id]), one("SELECT * FROM patrol_rounds WHERE site_id = $1 AND starts_at <= now() AND due_at > now() ORDER BY starts_at DESC LIMIT 1", [s.id]), waitingFor(me)]);
  const done = round ? (await q('SELECT DISTINCT point_id FROM patrol_hits WHERE site_id = $1 AND created_at >= $2', [s.id, round.starts_at])).map(x => x.point_id) : [];
  return { site: s.name, points, round, done, check, now: new Date().toISOString() };
}));
/** For points without a button: the 3-digit number posted there. */
export async function hitByCode(guard, code, source) {
  const s = await dutySite(guard.id), p = s && await one('SELECT * FROM patrol_points WHERE site_id = $1 AND code = $2', [s.id, String(code || '').trim()]);
  return p ? hit(p, { source, guard }) : fail(400, 'That is not a number from this site.', 'bad_code');
}
const me = async req => one('SELECT id, full_name, phone, company_id FROM guards WHERE id = $1', [req.user.id]);
patrol.post('/patrol/hit', allow('guard'), route(async req => hitByCode(await me(req), req.body?.code, 'app')));
patrol.post('/patrol/answer', allow('guard'), route(async req => (await answerCheck(await me(req), null, 'app')) || fail(409, 'That check has run out of time. The control room has been told.', 'expired')));

// ---- The clock ----
const local = ms => new Date(ms).toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T');
/** The round running now, worked out from the plan, so a restart never loses or repeats one. */
export function slotNow(plan, now = Date.now()) {
  const shown = Date.parse(`${local(now)}Z`), offset = shown - Math.floor(now / 1000) * 1000, dayStart = Math.floor(shown / 86400000) * 86400000;
  const at = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)), from = at(plan.from_time), to = at(plan.to_time), span = ((to - from + 1440) % 1440 || 1440) * 60000;
  for (const base of [dayStart, dayStart - 86400000]) { const start = base + from * 60000; if (shown >= start && shown < start + span) { const n = Math.floor((shown - start) / (plan.every_minutes * 60000)); return new Date(start + n * plan.every_minutes * 60000 - offset); } }
  return null;
}
export async function tick() {
  for (const c of await q("UPDATE wake_checks SET status = 'expired' WHERE status = 'waiting' AND expires_at <= now() RETURNING *")) {
    const s = await one('SELECT name FROM sites WHERE id = $1', [c.site_id]), g = c.guard_id ? await one('SELECT full_name, phone FROM guards WHERE id = $1', [c.guard_id]) : (await onPost(c.site_id)).map(p => ({ full_name: p.full_name, phone: p.phone }))[0];
    await raise({ company_id: c.company_id, site_id: c.site_id, guard_id: c.guard_id, from_name: g?.full_name || s?.name || 'Guard', phone: g?.phone, kind: 'no_answer', detail: `No answer within ${c.seconds} seconds at ${s?.name}. ${c.reason}.`, channel: 'system' });
    pulse(c.company_id, ['patrol']);
  }
  for (const r of await q("UPDATE patrol_rounds SET status = CASE WHEN hit >= points THEN 'done' WHEN hit > 0 THEN 'part' ELSE 'missed' END WHERE status = 'open' AND due_at <= now() RETURNING *")) {
    if (r.status === 'done') continue;
    const left = (await q('SELECT name FROM patrol_points p WHERE p.site_id = $1 AND NOT EXISTS (SELECT 1 FROM patrol_hits h WHERE h.point_id = p.id AND h.created_at BETWEEN $2 AND $3) ORDER BY sort', [r.site_id, r.starts_at, r.due_at])).map(p => p.name).join(', ');
    await q('UPDATE patrol_rounds SET missed = $2 WHERE id = $1', [r.id, left]);
    const s = await one('SELECT name FROM sites WHERE id = $1', [r.site_id]), people = await onPost(r.site_id);
    await raise({ company_id: r.company_id, site_id: r.site_id, guard_id: people.length === 1 ? people[0].id : null, from_name: people[0]?.full_name || s?.name || 'Site', phone: people[0]?.phone, kind: 'patrol_missed', detail: people.length ? `${r.status === 'part' ? `Round not finished at ${s.name}. Not visited: ${left}.` : `No patrol at ${s.name} since ${local(Date.parse(r.starts_at)).slice(11, 16)}.`}` : `No patrol at ${s.name}, and nobody is checked in there.`, channel: 'system' });
    pulse(r.company_id, ['patrol']);
  }
  for (const p of await q('SELECT p.*, s.name, (SELECT COUNT(*) FROM patrol_points x WHERE x.site_id = p.site_id)::int AS points FROM patrol_plans p JOIN sites s ON s.id = p.site_id JOIN companies c ON c.id = p.company_id WHERE p.is_on AND c.is_active IS NOT FALSE')) {
    const start = slotNow(p), site = { id: p.site_id, name: p.name };
    if (start && p.points) {
      const grace = Math.min(p.every_minutes, p.grace_minutes || (await rulesFor(p.company_id)).patrol.grace_minutes);
      // A plan turned on in the middle of a round starts with the next one, not with a miss.
      if (Date.now() < start.getTime() + grace * 60000 && new Date(p.updated_at) <= start) {
        const made = await one('INSERT INTO patrol_rounds (company_id, site_id, starts_at, due_at, points) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id', [p.company_id, p.site_id, start, new Date(start.getTime() + grace * 60000), p.points]);
        if (made) { for (const g of await onPost(p.site_id)) sms(g.phone, `AMINI: Anza doria ${p.name}. Bonyeza vitufe vyote ${p.points} ndani ya dakika ${grace}.`); pulse(p.company_id, ['patrol']); }
      }
    }
    if (start && p.wake_minutes) for (const g of await onPost(p.site_id)) {
      const last = await one('SELECT created_at FROM wake_checks WHERE guard_id = $1 ORDER BY created_at DESC LIMIT 1', [g.id]), since = last ? Date.now() - Date.parse(last.created_at) : Infinity;
      // Up to a fifth early or late, so nobody can set an alarm for it.
      const spread = 0.8 + (parseInt(crypto.createHash('md5').update(`${g.id}${last?.created_at || ''}`).digest('hex').slice(0, 4), 16) / 65535) * 0.4;
      const inAt = last ? 0 : Date.parse((await one("SELECT checked_in_at FROM attendance_logs WHERE guard_id = $1 AND status = 'present' ORDER BY checked_in_at DESC LIMIT 1", [g.id]))?.checked_in_at || 0);
      if (since >= p.wake_minutes * 60000 * spread && Date.now() - inAt >= p.wake_minutes * 60000 * spread) await ask({ site, company_id: p.company_id, guard: g, reason: 'Wake check', seconds: p.answer_seconds });
    }
  }
}
export function startPatrolClock() {
  let busy = false;
  setInterval(async () => { if (busy) return; busy = true; try { await tick(); } catch (e) { console.error('[patrol]', e.message); } finally { busy = false; } }, Number(process.env.PATROL_TICK_MS) || 5000).unref();
}
