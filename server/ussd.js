import crypto from 'crypto';
import bcrypt from 'bcrypt';
import express, { Router } from 'express';
import { HttpError, one, q, route } from './db.js';
import { allow, companyFor, hashPin, requireAuth, weakPin } from './auth.js';
import { askLeave, checkIn, checkOut, dutySite, raise, siteReport, today } from './field.js';
import { board, markShift, SHIFT } from './control.js';
import { answerCheck, hitByCode, waitingFor } from './patrol.js';
import { unreadFor } from './portal.js';
import { smsReady } from './sms.js';

/**
 * USSD for guards and supervisors with a basic phone.
 *
 * Give your gateway this address: https://api.amini.co.tz/api/ussd/<USSD_KEY>
 * It speaks the common format (Africa's Talking and others): a form post with sessionId, phoneNumber and text,
 * answered by plain text starting with CON (more to come) or END.
 * `text` holds everything typed so far, joined by *, so no session has to be remembered here.
 */
export const ussd = Router();

const L = {
  sw: {
    unknown: 'Namba hii haijasajiliwa. Wasiliana na control room ya kampuni yako.', twice: 'Namba hii ipo kwa zaidi ya mtu mmoja. Wasiliana na control room.', blocked: 'Huduma hii imesitishwa kwa namba yako. Wasiliana na ofisi.',
    pin: 'AMINI\nWeka PIN yako:', badPin: n => `PIN si sahihi. Umebaki na majaribio ${n}.`, locked: 'Umekosea PIN mara nyingi. Jaribu tena baada ya dakika 30.', noPin: 'Huna PIN bado. Omba HR ikuwekee PIN.',
    reg1: 'Karibu AMINI. Weka namba 4 za mwisho za NIDA yako:', regBad: 'Namba za NIDA si sahihi. Wasiliana na control room.', noNida: 'Huna PIN bado. Omba control room ikuwekee PIN.', reg2: 'Chagua PIN mpya ya namba 4:', reg3: 'Rudia PIN mpya:', regDiff: 'PIN hazifanani. Piga tena.', regWeak: 'PIN hiyo ni rahisi sana au si ya namba 4. Piga tena.', regOk: 'PIN imehifadhiwa. Piga tena kuingia.',
    shift: { day: 'Mchana', night: 'Usiku', swing: 'Jioni' }, noShift: 'Huna zamu leo', hello: 'Habari', other: 'English', back: '0 Rudi',
    guardMenu: ['1 Ingia kazini', '2 Toka kazini', '3 Zamu zangu', '4 Omba likizo', '5 Toa taarifa', '6 Ujumbe', '7 Doria', '8 DHARURA'],
    code: s => `${s}\nWeka namba ya kituo (namba 4 zilizobandikwa kituoni):`, badCode: 'Namba ya kituo si sahihi. Jaribu tena ukiwa kituoni.', inOk: (s, t) => `Umeingia kazini ${s} saa ${t}. Kazi njema.`, already: 'Tayari umeingia kazini.', noSite: 'Hujapangiwa kituo. Wasiliana na control room.', outOk: t => `Umetoka kazini saa ${t}. Asante.`, notIn: 'Hujaingia kazini bado.',
    shifts: 'Zamu zako:', noShifts: 'Huna zamu zilizopangwa.', lvDate: 'Likizo inaanza lini? Andika siku na mwezi, mfano 2512:', badDate: 'Tarehe si sahihi.', lvDays: 'Siku ngapi? (1-30)', badDays: 'Idadi ya siku si sahihi.', lvWhy: 'Sababu:\n1 Ugonjwa\n2 Msiba\n3 Familia\n4 Nyingine', why: ['Ugonjwa', 'Msiba', 'Familia', 'Nyingine'], lvSure: (a, b) => `Likizo ${a} hadi ${b}?\n1 Tuma\n0 Rudi`, lvOk: 'Ombi la likizo limetumwa. Utajulishwa.', lvClash: 'Tayari una ombi la likizo kwa siku hizo.',
    rpt: 'Nini kimetokea?', kinds: ['Wizi', 'Uharibifu', 'Mtu asiyejulikana', 'Moto', 'Mgonjwa au majeruhi', 'Nyingine'], rptOk: 'Taarifa imefika control room. Watakupigia.', sos: 'DHARURA: unahitaji msaada sasa hivi?\n1 Ndiyo, tuma\n0 Rudi', sosOk: 'Control room imejulishwa. Kaa mahali salama.', noNews: 'Hakuna ujumbe mpya.', awake: s => `Thibitisha uko macho.\n${s ? 'Weka namba iliyo kwenye SMS:' : '1 Niko macho'}`, awakeOk: 'Asante. Umethibitisha.', awakeLate: 'Muda umeisha au namba si sahihi. Control room imejulishwa.', point: 'Weka namba 3 za kituo cha doria:', pointOk: p => `${p} imeandikwa. Endelea na doria.`, pointBad: 'Namba ya doria si sahihi.', siteCode: 'Weka namba 4 zilizobandikwa kituoni kuthibitisha uko hapo:',
    supMenu: ['1 Hali ya vituo', '2 Thibitisha walinzi', '3 Omba mlinzi wa ziada', '8 DHARURA'], noSites: 'Huna kituo ulichopangiwa.', status: 'Zamu ya sasa:', here: 'wapo', nobody: 'Hakuna wa kuthibitisha sasa.', who: 'Chagua mlinzi:', mark: n => `${n}\n1 Yupo\n2 Hayupo`, markOk: 'Imehifadhiwa.', pickSite: 'Chagua kituo:', howMany: 'Walinzi wangapi? (1-9)', askOk: 'Ombi limefika control room.', wrong: 'Chaguo si sahihi.', more: '7 Zaidi', error: 'Imeshindikana kwa sasa. Jaribu tena.',
  },
  en: {
    unknown: 'This number is not registered. Call your company control room.', twice: 'This number belongs to more than one person. Call the control room.', blocked: 'This service is stopped for your number. Contact the office.',
    pin: 'AMINI\nEnter your PIN:', badPin: n => `Wrong PIN. ${n} tries left.`, locked: 'Too many wrong PINs. Try again in 30 minutes.', noPin: 'You have no PIN yet. Ask HR to set one.',
    reg1: 'Welcome to AMINI. Enter the last 4 digits of your NIDA number:', regBad: 'Those NIDA digits are not right. Call the control room.', noNida: 'You have no PIN yet. Ask the control room to set one.', reg2: 'Choose a new 4-digit PIN:', reg3: 'Repeat the new PIN:', regDiff: 'The PINs are different. Dial again.', regWeak: 'That PIN is too easy or not 4 digits. Dial again.', regOk: 'PIN saved. Dial again to sign in.',
    shift: { day: 'Day', night: 'Night', swing: 'Swing' }, noShift: 'No shift today', hello: 'Hello', other: 'Kiswahili', back: '0 Back',
    guardMenu: ['1 Check in', '2 Check out', '3 My shifts', '4 Ask for leave', '5 Report a problem', '6 Messages', '7 Patrol', '8 EMERGENCY'],
    code: s => `${s}\nEnter the site code (4 digits posted at the site):`, badCode: 'Wrong site code. Try again at the site.', inOk: (s, t) => `Checked in at ${s}, ${t}. Have a good shift.`, already: 'You are already checked in.', noSite: 'You have no site. Call the control room.', outOk: t => `Checked out at ${t}. Thank you.`, notIn: 'You have not checked in yet.',
    shifts: 'Your shifts:', noShifts: 'You have no shifts planned.', lvDate: 'When does leave start? Type day and month, for example 2512:', badDate: 'That date is not right.', lvDays: 'How many days? (1-30)', badDays: 'That number of days is not right.', lvWhy: 'Reason:\n1 Sick\n2 Funeral\n3 Family\n4 Other', why: ['Sick', 'Funeral', 'Family', 'Other'], lvSure: (a, b) => `Leave ${a} to ${b}?\n1 Send\n0 Back`, lvOk: 'Leave request sent. You will be told the answer.', lvClash: 'You already asked for leave on those days.',
    rpt: 'What happened?', kinds: ['Theft', 'Damage', 'Stranger on site', 'Fire', 'Sick or injured person', 'Other'], rptOk: 'The control room has your report. They will call you.', sos: 'EMERGENCY: do you need help now?\n1 Yes, send\n0 Back', sosOk: 'The control room has been told. Stay somewhere safe.', noNews: 'No new messages.', awake: s => `Show you are awake.\n${s ? 'Enter the number from the SMS:' : '1 I am awake'}`, awakeOk: 'Thank you. Confirmed.', awakeLate: 'Too late, or the number is wrong. The control room has been told.', point: 'Enter the 3 digits at the patrol point:', pointOk: p => `${p} recorded. Carry on.`, pointBad: 'That patrol number is not right.', siteCode: 'Enter the 4 digits posted at the site to show you are there:',
    supMenu: ['1 Site status', '2 Confirm guards', '3 Ask for another guard', '8 EMERGENCY'], noSites: 'You have no site.', status: 'Current shift:', here: 'here', nobody: 'No one to confirm now.', who: 'Choose a guard:', mark: n => `${n}\n1 Here\n2 Not here`, markOk: 'Saved.', pickSite: 'Choose a site:', howMany: 'How many guards? (1-9)', askOk: 'The control room has your request.', wrong: 'That is not a choice.', more: '7 More', error: 'That did not work. Try again.',
  },
};
// Reports are stored in English so every company reads the same words.
const KIND = [['Theft', 'high'], ['Damage', 'medium'], ['Stranger on site', 'high'], ['Fire', 'critical'], ['Sick or injured person', 'high'], ['Other problem', 'medium']];
const WHY = ['Sick', 'Funeral', 'Family', 'Other'];
const TZ = process.env.APP_TIMEZONE || 'Africa/Dar_es_Salaam';
const clock = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date());
const dm = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const con = s => `CON ${s}`.slice(0, 182), end = s => `END ${s}`.slice(0, 182); // one USSD screen is 182 characters
const first = n => String(n || '').split(/\s+/)[0].slice(0, 12);
const pageOf = (items, t, title, page) => { const size = 5, part = items.slice(page * size, page * size + size); return con([title, ...part.map((x, i) => `${i + 1} ${x.slice(0, 24)}`), items.length > (page + 1) * size ? t.more : null, t.back].filter(Boolean).join('\n')); };
/** Reads "7 7 2" as: next page, next page, second item. */
const choose = (items, path) => { let page = 0, i = 0; while (path[i] === '7' && items.length > (page + 1) * 5) { page++; i++; } const n = Number(path[i]); return { page, item: path[i] === undefined ? undefined : items[page * 5 + n - 1] && n <= 5 ? items[page * 5 + n - 1] : null, rest: path.slice(i + 1) }; };

async function findCaller(phone, companyId) {
  const last = String(phone || '').replace(/\D/g, '').slice(-9);
  if (last.length < 9) return [];
  const same = "right(regexp_replace(x.phone, '\\D', '', 'g'), 9) = $1";
  const [g, p] = await Promise.all([
    q(`SELECT x.*, c.is_active AS company_active FROM guards x JOIN companies c ON c.id = x.company_id WHERE ${same} AND x.status = 'active' AND ($2::uuid IS NULL OR x.company_id = $2)`, [last, companyId]),
    q(`SELECT x.*, c.is_active AS company_active FROM profiles x JOIN companies c ON c.id = x.company_id WHERE ${same} AND x.role = 'supervisor' AND x.is_active IS NOT FALSE AND ($2::uuid IS NULL OR x.company_id = $2)`, [last, companyId]),
  ]);
  return [...g.map(x => ({ ...x, kind: 'guards' })), ...p.map(x => ({ ...x, kind: 'profiles' }))];
}

export async function answer({ phone, text, companyId = null }) {
  const typed = String(text || '').split('*').map(s => s.trim()).filter(s => s !== '');
  const found = await findCaller(phone, companyId);
  if (!found.length) return end(L.sw.unknown);
  if (found.length > 1) return end(L.sw.twice);
  const me = found[0];
  let t = L[me.ussd_lang] || L.sw;
  if (me.company_active === false) return end(t.blocked);
  if (me.pin_locked_until && new Date(me.pin_locked_until) > new Date()) return end(t.locked);

  if (!me.ussd_pin) {
    if (me.kind === 'profiles') return end(t.noPin);
    const nida = String(me.nida_number || '').replace(/\D/g, '');
    if (nida.length < 8) return end(t.noNida);
    if (!typed.length) return con(t.reg1);
    if (typed[0] !== nida.slice(-4)) { await miss(me); return end(t.regBad); }
    if (typed.length === 1) return con(t.reg2);
    if (!/^\d{4}$/.test(typed[1]) || weakPin(typed[1])) return end(t.regWeak);
    if (typed.length === 2) return con(t.reg3);
    if (typed[1] !== typed[2]) return end(t.regDiff);
    await q('UPDATE guards SET ussd_pin = $2, pin_fails = 0 WHERE id = $1 AND ussd_pin IS NULL', [me.id, await hashPin(typed[1])]);
    return end(t.regOk);
  }

  if (!typed.length) return con(t.pin);
  if (!(await bcrypt.compare(typed[0], me.ussd_pin))) { const left = await miss(me); return end(left > 0 ? t.badPin(left) : t.locked); }
  if (me.pin_fails) await q(`UPDATE ${me.kind} SET pin_fails = 0 WHERE id = $1`, [me.id]);

  // "0" always returns to the main menu, so only what was typed after the last 0 matters.
  let path = typed.slice(1);
  path = path.slice(path.lastIndexOf('0') + 1);
  if (path[0] === '9') { const lang = t === L.sw ? 'en' : 'sw'; await q(`UPDATE ${me.kind} SET ussd_lang = $2 WHERE id = $1`, [me.id, lang]); return end(lang === 'en' ? 'Language changed to English. Dial again.' : 'Lugha imebadilishwa kuwa Kiswahili. Piga tena.'); }
  try { return me.kind === 'guards' ? await guardMenu(me, t, path) : await supervisorMenu(me, t, path); }
  catch (e) { if (!(e instanceof HttpError)) console.error('[ussd]', e); return end(({ already_checked_in: t.already, not_checked_in: t.notIn, no_site: t.noSite, conflict: t.lvClash, past: t.badDate, bad_code: t.pointBad })[e.code] || t.error); }
}
async function miss(me) {
  const r = await one(`UPDATE ${me.kind} SET pin_fails = COALESCE(pin_fails, 0) + 1, pin_locked_until = CASE WHEN COALESCE(pin_fails, 0) + 1 >= 5 THEN now() + interval '30 minutes' END WHERE id = $1 RETURNING pin_fails`, [me.id]);
  if (r.pin_fails >= 5) await q(`UPDATE ${me.kind} SET pin_fails = 0 WHERE id = $1`, [me.id]);
  return 5 - r.pin_fails;
}

async function guardMenu(me, t, [pick, ...path]) {
  if (pick === undefined) { const s = await dutySite(me.id); return con([`${t.hello} ${first(me.full_name)}. ${s?.roster_id ? `${t.shift[s.shift_type]}, ${s.name.slice(0, 20)}` : t.noShift}`, ...t.guardMenu, `9 ${t.other}`].join('\n')); }
  if (pick === '1') {
    const s = await dutySite(me.id);
    if (!s) return end(t.noSite);
    if (!path.length) return con(t.code(s.name.slice(0, 40)));
    if (path[0] !== s.check_in_code) return end(t.badCode);
    await checkIn({ guard: me, method: 'ussd' });
    return end(t.inOk(s.name, clock()));
  }
  if (pick === '2') { await checkOut(me.id, 'ussd'); return end(t.outOk(clock())); }
  if (pick === '3') {
    const rows = await q("SELECT r.shift_date, r.shift_type, s.name FROM rosters r LEFT JOIN sites s ON s.id = r.site_id WHERE r.guard_id = $1 AND r.shift_date >= $2 AND r.status <> 'on_leave' ORDER BY r.shift_date LIMIT 5", [me.id, today()]);
    return end(rows.length ? [t.shifts, ...rows.map(r => `${dm(r.shift_date)} ${t.shift[r.shift_type]} ${(r.name || '').slice(0, 16)}`)].join('\n') : t.noShifts);
  }
  if (pick === '4') {
    const [date, days, why, sure] = path;
    if (date === undefined) return con(t.lvDate);
    const m = /^(\d{2})(\d{2})$/.exec(date), now = today();
    let start = m && `${now.slice(0, 4)}-${m[2]}-${m[1]}`;
    if (start && start < now) start = `${Number(now.slice(0, 4)) + 1}${start.slice(4)}`; // a date already past means next year
    const real = start && !Number.isNaN(Date.parse(`${start}T00:00:00Z`)) && new Date(`${start}T00:00:00Z`).toISOString().slice(0, 10) === start;
    if (!real || Date.parse(start) - Date.parse(now) > 200 * 86400000) return end(t.badDate);
    if (days === undefined) return con(t.lvDays);
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 30) return end(t.badDays);
    const last = new Date(Date.parse(`${start}T00:00:00Z`) + (n - 1) * 86400000).toISOString().slice(0, 10);
    if (why === undefined) return con(t.lvWhy);
    if (!WHY[Number(why) - 1]) return end(t.wrong);
    if (sure === undefined) return con(t.lvSure(dm(start), dm(last)));
    if (sure !== '1') return end(t.wrong);
    await askLeave({ guardId: me.id, start, end: last, reason: `${WHY[Number(why) - 1]} (sent by USSD)`, category: ['sick', 'funeral', 'family', 'other'][Number(why) - 1], type: n > 7 ? 'long' : 'short' });
    return end(t.lvOk);
  }
  if (pick === '5') {
    if (!path.length) return con([t.rpt, ...t.kinds.map((k, i) => `${i + 1} ${k}`), t.back].join('\n'));
    const k = KIND[Number(path[0]) - 1];
    if (!k) return end(t.wrong);
    await siteReport({ guard: me, title: k[0], notes: 'Sent by USSD. Call the guard for details.', severity: k[1], channel: 'ussd' });
    return end(t.rptOk);
  }
  if (pick === '7') {
    if (await waitingFor(me)) { if (!path.length) return con(t.awake(smsReady)); if (!smsReady && path[0] !== '1') return end(t.wrong); return end((await answerCheck(me, path[0], 'ussd')) ? t.awakeOk : t.awakeLate); }
    if (!path.length) return con(t.point);
    return end(t.pointOk((await hitByCode(me, path[0], 'ussd')).point || ''));
  }
  if (pick === '6') { const m = await unreadFor(me); if (m) return end(`${first(m.sender_name)}: ${m.body || ''}`); const n = await one('SELECT title, content FROM announcements WHERE company_id IS NULL OR company_id = $1 ORDER BY created_at DESC LIMIT 1', [me.company_id]); return end(n ? `${n.title}\n${n.content}` : t.noNews); }
  if (pick === '8') {
    if (!path.length) return con(t.sos);
    if (path[0] !== '1') return end(t.wrong);
    const s = await dutySite(me.id);
    await raise({ company_id: me.company_id, site_id: s?.id, guard_id: me.id, from_name: me.full_name, phone: me.phone, kind: 'emergency', detail: 'Needs help now', channel: 'ussd' });
    return end(t.sosOk);
  }
  return end(t.wrong);
}

async function supervisorMenu(me, t, [pick, ...path]) {
  if (pick === undefined) return con([`${t.hello} ${first(me.full_name)}.`, ...t.supMenu, `9 ${t.other}`].join('\n'));
  if (pick === '8') {
    if (!path.length) return con(t.sos);
    if (path[0] !== '1') return end(t.wrong);
    await raise({ company_id: me.company_id, site_id: (await one('SELECT id FROM sites WHERE supervisor_id = $1 LIMIT 1', [me.id]))?.id, from_name: me.full_name, phone: me.phone, kind: 'emergency', detail: 'Supervisor needs help now', channel: 'ussd' });
    return end(t.sosOk);
  }
  const b = await board(me.company_id, today(), me.id);
  if (!b.sites.length) return end(t.noSites);
  // The shift that started most recently is the one running now.
  const now = clock(), current = Object.entries(SHIFT).filter(([, s]) => s.starts_at <= now).sort((a, z) => z[1].starts_at.localeCompare(a[1].starts_at))[0]?.[0] || 'day';
  if (pick === '1') return end([`${t.status} ${t.shift[current]}`, ...b.sites.slice(0, 6).map(s => { const x = s.shifts.find(y => y.type === current); return `${s.name.slice(0, 16)}: ${x.on_post}/${Math.max(x.needed, x.working)} ${t.here}`; })].join('\n'));
  if (pick === '2') {
    const waiting = b.sites.flatMap(s => s.shifts.flatMap(x => x.people)).filter(p => ['expected', 'late'].includes(p.state) && Date.parse(p.starts) < Date.now() + 2 * 3600000);
    if (!waiting.length) return end(t.nobody);
    const c = choose(waiting, path);
    if (c.item === undefined) return pageOf(waiting.map(p => p.name), t, t.who, c.page);
    if (!c.item) return end(t.wrong);
    if (!c.rest.length) return con(t.mark(c.item.name));
    if (!['1', '2'].includes(c.rest[0])) return end(t.wrong);
    const r = await one('SELECT * FROM rosters WHERE id = $1', [c.item.roster_id]);
    // USSD cannot see where a phone is, so the number posted at the gate stands in for being there.
    if (c.rest[0] === '1') { if (!c.rest[1]) return con(t.siteCode); if (c.rest[1] !== (await one('SELECT check_in_code FROM sites WHERE id = $1', [c.item.site_id]))?.check_in_code) return end(t.badCode); }
    await markShift(r, { id: c.item.guard_id }, c.rest[0] === '1' ? 'present' : 'absent', { id: me.id, full_name: me.full_name }, 'ussd');
    if (c.rest[0] === '2') await raise({ company_id: me.company_id, site_id: c.item.site_id, guard_id: c.item.guard_id, from_name: me.full_name, phone: me.phone, kind: 'cover_request', detail: `${c.item.name} did not arrive for the ${c.item.shift} shift`, channel: 'ussd' });
    return end(t.markOk);
  }
  if (pick === '3') {
    const c = b.sites.length === 1 ? { item: b.sites[0], rest: path, page: 0 } : choose(b.sites, path);
    if (c.item === undefined) return pageOf(b.sites.map(s => s.name), t, t.pickSite, c.page);
    if (!c.item) return end(t.wrong);
    if (!c.rest.length) return con(t.howMany);
    if (!/^[1-9]$/.test(c.rest[0])) return end(t.wrong);
    await raise({ company_id: me.company_id, site_id: c.item.id, from_name: me.full_name, phone: me.phone, kind: 'cover_request', detail: `Needs ${c.rest[0]} more guard${c.rest[0] === '1' ? '' : 's'} at ${c.item.name}`, channel: 'ussd' });
    return end(t.askOk);
  }
  return end(t.wrong);
}

// Gateways sometimes send the same step twice. The second one gets the same answer instead of a second check-in.
const recent = new Map();
async function once(key, fn) {
  const hit = recent.get(key);
  if (hit) return hit.reply;
  const reply = fn();
  recent.set(key, { reply, at: Date.now() });
  if (recent.size > 5000) for (const [k, v] of recent) if (Date.now() - v.at > 120000) recent.delete(k);
  return reply;
}

export const ussdReady = (process.env.USSD_KEY || '').length >= 16;
ussd.post('/ussd/simulate', requireAuth, allow('super_admin', 'company_admin', 'hr_officer', 'control_room'), route(async req => {
  const reply = await answer({ phone: req.body?.phone, text: req.body?.text, companyId: companyFor(req, req.body?.company_id) });
  return { more: reply.startsWith('CON'), message: reply.slice(4) };
}));
ussd.post('/ussd/:key', express.urlencoded({ extended: false }), (req, res) => {
  const key = process.env.USSD_KEY || '';
  const given = crypto.createHash('sha256').update(req.params.key).digest(), want = crypto.createHash('sha256').update(key).digest();
  if (key.length < 16 || !crypto.timingSafeEqual(given, want)) return res.status(404).type('text').send('Not found');
  const b = req.body || {}, phone = b.phoneNumber || b.msisdn || b.MSISDN, text = b.text ?? b.input ?? '', session = b.sessionId || b.session_id || '';
  once(`${session}|${phone}|${text}`, () => answer({ phone, text })).catch(e => { console.error('[ussd]', e); return end(L.sw.error); }).then(reply => res.type('text/plain').send(reply));
});
