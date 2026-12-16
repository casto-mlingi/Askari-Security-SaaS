import crypto from 'crypto';
import { Router } from 'express';
import { fail, isUuid, one, q, route, text, tx, uuidOrNull } from "./db.js";
import { roomForGuard } from './company.js';
import { allow, companyFor, emailTaken, forgetAccount, isPrivileged, isSelfOnly, record, requireAuth, setPassword, hashPin } from './auth.js';

export const guards = Router();
guards.use(requireAuth);

const DOCS = ['nida_front_url', 'birth_cert_url', 'application_letter_url', 'residence_letter_url', 'medical_report_url', 'police_clearance_url', 'cv_url', 'previous_employer_letter_url', 'employment_contract_url', 'passport_photo_url', 'bank_account_form_url', 'guarantor_letter_url'];
const PERSONAL = ['full_name', 'phone', 'nida_number', 'dob', 'gender', 'next_of_kin_name', 'next_of_kin_phone', 'next_of_kin_relationship', 'kin_name', 'kin_phone', 'kin_relationship', 'physical_address',
  'emergency_contact', 'emergency_contact_name', 'emergency_contact_phone', 'bank_account_number', 'nssf_number', 'previous_experience', 'residence_lat', 'residence_lng', 'uniform_shirt_size', 'uniform_boot_size', 'profile_score', ...DOCS];
const JOB = ['current_site_id', 'assigned_supervisor_id', 'agreed_salary', 'contract_start_date', 'contract_end_date', 'has_signed_contract', 'employment_contract_url', 'current_shift'];
const STAFF = ['is_armed', 'weapon_qualification', 'security_training', 'security_level', 'education_level', 'leave_return_date', 'system_verification_status', 'email'];
const HR = ['company_admin', 'hr_officer', 'company_hr'];
const UUIDS = new Set(['current_site_id', 'assigned_supervisor_id', 'company_id']);
const NUMBERS = new Set(['agreed_salary', 'profile_score', 'residence_lat', 'residence_lng']);

const clean = (k, v) => {
  if (v === '' || v === undefined || v === null) return null;
  if (UUIDS.has(k)) return isUuid(v) ? v : fail(400, `${k} is not valid.`);
  if (NUMBERS.has(k)) { const n = Number(v); return Number.isFinite(n) ? n : fail(400, `${k} must be a number.`); }
  if (k === 'security_training') return JSON.stringify(Array.isArray(v) ? v : []);
  if (k === 'nida_number' || k === 'full_name') return String(v).trim() || null;
  return v;
};
const safeDossier = d => { if (!d || typeof d !== 'object') return {}; const { password_hash, ...rest } = d; return rest; };

/** What a viewer may see. Documents, bank and pay details stay inside the guard's own company. */
function present(g, user) {
  const { password_hash, username, _address, dossier_data, ussd_pin, pin_fails, pin_locked_until, ...row } = g;
  const own = user.id === g.id, same = !!g.company_id && g.company_id === user.company_id;
  const full = own || isPrivileged(user) || (same && HR.includes(user.role));
  const out = { ...row, dossier_data: safeDossier(dossier_data), security_training: row.security_training || dossier_data?.security_training || [], documents_present: DOCS.filter(k => row[k]), has_ussd_pin: !!ussd_pin };
  if (!full) {
    for (const k of ['bank_account_number', 'nssf_number', 'agreed_salary']) out[k] = null;
    if (!(same && ['supervisor', 'reg_officer'].includes(user.role))) for (const k of DOCS) if (k !== 'passport_photo_url') out[k] = null;
  }
  return { out, full: full || (same && ['supervisor', 'reg_officer'].includes(user.role)) };
}

/** Loads references, schooling and work history for many guards in one round trip each. */
async function withDetails(rows, user) {
  if (!rows.length) return [];
  const ids = rows.map(g => g.id);
  const [refs, schools, jobs] = await Promise.all([
    q('SELECT * FROM guarantors WHERE guard_id = ANY($1) ORDER BY created_at', [ids]),
    q('SELECT * FROM education_records WHERE guard_id = ANY($1) ORDER BY created_at', [ids]),
    q('SELECT * FROM work_experiences WHERE guard_id = ANY($1) ORDER BY created_at DESC', [ids]),
  ]);
  const by = list => list.reduce((m, r) => ((m[r.guard_id] ||= []).push(r), m), {});
  const R = by(refs), S = by(schools), J = by(jobs);
  return rows.map(g => {
    const { out, full } = present(g, user);
    const education_history = (S[g.id] || []).map(e => ({ ...e, year: e.year ?? (e.graduation_year != null ? String(e.graduation_year) : null), certificate_url: full ? e.certificate_url : null }));
    return {
      ...out, education_history, work_history: J[g.id] || [],
      guarantors: (R[g.id] || []).map(x => ({ ...x, name: x.full_name ?? x.name, ...(full ? {} : { id_copy_url: null, guarantor_letter_url: null, residence_letter_url: null }) })),
    };
  });
}

// A locked interview goes back to the marketplace after three days. Checked every ten minutes, not on every page view.
export async function releaseStaleInterviews() {
  await q(`UPDATE guards SET status = 'marketplace', company_id = NULL, updated_at = now(), dossier_data = COALESCE(dossier_data, '{}'::jsonb) || jsonb_build_object('interview_timeout', now())
    WHERE status = 'interviewing' AND updated_at < now() - interval '3 days'`).catch(e => console.warn('[interviews]', e.message));
}

guards.get('/guards', route(async req => {
  const u = req.user;
  let rows;
  if (isSelfOnly(u)) rows = await q('SELECT * FROM guards WHERE id = $1', [u.id]);
  else if (isPrivileged(u)) rows = await q('SELECT * FROM guards ORDER BY created_at DESC');
  else if (!u.company_id) rows = [];
  else if ([...HR, 'reg_officer'].includes(u.role)) rows = await q("SELECT * FROM guards WHERE company_id = $1 OR status = 'marketplace' ORDER BY created_at DESC", [u.company_id]);
  else rows = await q('SELECT * FROM guards WHERE company_id = $1 ORDER BY created_at DESC', [u.company_id]);
  const nida = text(req.query.nida_number);
  if (nida) rows = rows.filter(g => g.nida_number === nida);
  return req.query.view === 'list' ? slimList(rows, u) : withDetails(rows, u);
}));

/** Everything the tables and filters need, without empty fields or full histories. About a third of the size. */
async function slimList(rows, user) {
  if (!rows.length) return [];
  const extra = new Map((await q(`SELECT g.id, (SELECT COUNT(*)::int FROM guarantors x WHERE x.guard_id = g.id) AS refs, (SELECT json_agg(json_build_object('level', e.level) ORDER BY e.created_at) FROM education_records e WHERE e.guard_id = g.id) AS edu FROM guards g WHERE g.id = ANY($1)`, [rows.map(g => g.id)])
    .catch(e => { console.error('[error] guard list extras:', e.message); return []; })).map(r => [r.id, r])); // the list still opens without them
  return rows.map(g => {
    const { out } = present(g, user), x = extra.get(g.id);
    const keep = Object.fromEntries(Object.entries(out).filter(([k, v]) => v !== null && v !== '' && !(k.endsWith('_url') && k !== 'passport_photo_url')));
    return { ...keep, guarantor_count: x?.refs || 0, education_history: x?.edu || [], guarantors: [], work_history: [], partial: true };
  });
}

guards.get('/guards/blacklisted', route(async req => {
  const u = req.user;
  if (isSelfOnly(u)) return [];
  const rows = await q(`SELECT g.*, (SELECT COUNT(*)::int FROM disciplinary_records d WHERE d.guard_id = g.id AND d.penalty_points > 0) AS incident_count
    FROM guards g WHERE g.status = 'blacklisted' ${isPrivileged(u) ? '' : 'AND g.company_id = $1'} ORDER BY g.updated_at DESC`, isPrivileged(u) ? [] : [companyFor(req)]);
  return rows.map(g => present(g, u).out);
}));

guards.get('/guards/check-nida/:nida', route(async req => {
  const digits = String(req.params.nida).replace(/\D/g, '');
  if (!digits) fail(400, 'Enter a NIDA number.');
  // A person correcting their own application is not a duplicate of themselves.
  return { exists: !!(await one("SELECT 1 AS x FROM guards WHERE regexp_replace(COALESCE(nida_number, ''), '\\D', '', 'g') = $1 AND ($2::uuid IS NULL OR id <> $2) LIMIT 1", [digits, isSelfOnly(req.user) ? req.user.id : uuidOrNull(req.query.except)])) };
}));

async function load(req, id = req.params.id) {
  const u = req.user;
  const g = isUuid(id) ? await one('SELECT * FROM guards WHERE id = $1', [id]) : null;
  const same = g?.company_id && g.company_id === u.company_id;
  const ok = g && (isSelfOnly(u) ? g.id === u.id : isPrivileged(u) || same || (g.status === 'marketplace' && [...HR, 'reg_officer'].includes(u.role)));
  return ok ? { g, same } : fail(404, 'Guard not found.', 'not_found');
}

guards.get('/guards/:id', route(async req => {
  const { g } = await load(req);
  const [full] = await withDetails([g], req.user);
  const seeIncidents = isPrivileged(req.user) || (g.company_id && g.company_id === req.user.company_id) || g.id === req.user.id;
  const incidents = seeIncidents ? await q('SELECT * FROM disciplinary_records WHERE guard_id = $1 AND penalty_points >= 0 ORDER BY created_at DESC', [g.id]) : [];
  return { ...full, education: full.education_history, incidents };
}));
guards.get('/guards/:id/guarantors', route(async req => (await withDetails([(await load(req)).g], req.user))[0].guarantors));
guards.get('/guards/:id/education_records', route(async req => (await withDetails([(await load(req)).g], req.user))[0].education_history));

async function refreshReadiness(t, id) {
  await t.q(`UPDATE guards g SET readiness_score = GREATEST(1,
      (CASE WHEN g.full_name <> '' AND g.nida_number IS NOT NULL AND g.phone IS NOT NULL AND g.dob IS NOT NULL THEN 25 ELSE 0 END)
    + (CASE WHEN EXISTS (SELECT 1 FROM education_records e WHERE e.guard_id = g.id) THEN 25 ELSE 0 END)
    + (CASE WHEN (SELECT COUNT(*) FROM guarantors x WHERE x.guard_id = g.id) >= 2 THEN 25 ELSE 0 END)
    + (CASE WHEN COALESCE(g.application_letter_url, g.nida_front_url, g.birth_cert_url, g.residence_letter_url, g.medical_report_url, g.police_clearance_url, g.cv_url, g.passport_photo_url) IS NOT NULL THEN 25 ELSE 0 END)) WHERE g.id = $1`, [id]);
}

const LEVELS = new Set(['primary', 'secondary', 'advanced', 'nta4_5', 'military', 'college', 'university']);
/** Replaces the lists that were sent. A list that was not sent is left as it is. */
async function saveLists(t, id, body) {
  const insertMany = async (table, cols, rows) => {
    if (!rows.length) return;
    const v = rows.map((_, i) => `(${cols.map((__, j) => `$${i * cols.length + j + 1}`).join(',')})`).join(',');
    await t.q(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${v}`, rows.flat());
  };
  const education = body.education_records ?? body.education_history;
  if (Array.isArray(education)) {
    const rows = education.filter(e => e && (e.level || e.institution_name || e.certificate_url)).slice(0, 20).map(e => {
      const raw = e.graduation_year ?? e.year ?? e.completion_year;
      const year = raw === undefined || raw === null || raw === '' ? null : Number(String(raw).slice(0, 4));
      if (year !== null && !(year >= 1940 && year <= new Date().getFullYear() + 1)) fail(400, 'Graduation year must be a 4-digit year.');
      const level = String(e.level || '').toLowerCase();
      return [id, text(e.institution_name, 200), level ? (LEVELS.has(level) ? level : 'advanced') : null, year, text(e.certificate_url)];
    });
    await t.q('DELETE FROM education_records WHERE guard_id = $1', [id]);
    await insertMany('education_records', ['guard_id', 'institution_name', 'level', 'graduation_year', 'certificate_url'], rows);
  }
  if (Array.isArray(body.guarantors)) {
    const rows = body.guarantors.filter(g => text(g?.full_name || g?.name)).slice(0, 5).map(g => {
      if (g.phone && !/^\+?\d[\d\- ]{7,}$/.test(String(g.phone).trim())) fail(400, `The phone number of ${g.full_name || g.name} is not valid.`);
      return [id, text(g.full_name || g.name, 120), text(g.occupation, 120), text(g.relationship, 60), text(g.phone, 30), text(g.id_copy_url), text(g.guarantor_letter_url || g.letter_url), text(g.residence_letter_url)];
    });
    await t.q('DELETE FROM guarantors WHERE guard_id = $1', [id]);
    await insertMany('guarantors', ['guard_id', 'full_name', 'occupation', 'relationship', 'phone', 'id_copy_url', 'guarantor_letter_url', 'residence_letter_url'], rows);
  }
  const work = body.work_history ?? body.work_experience;
  if (Array.isArray(work)) {
    await t.q('DELETE FROM work_experiences WHERE guard_id = $1', [id]);
    await insertMany('work_experiences', ['id', 'guard_id', 'company_name', 'role', 'start_date', 'end_date', 'recommendation_letter_url'],
      work.filter(w => text(w?.company_name)).slice(0, 20).map(w => [crypto.randomUUID(), id, text(w.company_name, 200), text(w.role, 120), text(w.start_date, 20), text(w.end_date, 20), text(w.recommendation_letter_url)]));
  }
  const kin = { name: text(body.kin_name || body.next_of_kin_name, 120), phone: text(body.kin_phone || body.next_of_kin_phone, 30), rel: text(body.kin_relationship || body.next_of_kin_relationship, 60) };
  if (kin.name && kin.phone && kin.rel) {
    await t.q('DELETE FROM next_of_kin WHERE guard_id = $1', [id]);
    await t.q('INSERT INTO next_of_kin (guard_id, full_name, phone_number, relationship) VALUES ($1,$2,$3,$4)', [id, kin.name, kin.phone, kin.rel]);
  }
  await refreshReadiness(t, id);
}

const pick = (body, keys) => Object.fromEntries(keys.filter(k => Object.prototype.hasOwnProperty.call(body, k)).map(k => [k, clean(k, body[k])]));
async function update(t, id, fields, dossier, where = '') {
  const keys = Object.keys(fields);
  const set = keys.map((k, i) => `"${k}" = $${i + 1}`);
  const values = keys.map(k => fields[k]);
  // The dossier is merged. Replacing it used to wipe the guard's password and earlier HR notes.
  if (dossier && Object.keys(dossier).length) { values.push(JSON.stringify(dossier)); set.push(`dossier_data = COALESCE(dossier_data, '{}'::jsonb) || $${values.length}::jsonb`); }
  values.push(id);
  return t.one(`UPDATE guards SET ${[...set, 'updated_at = now()'].join(', ')} WHERE id = $${values.length} ${where} RETURNING *`, values);
}
async function checkDuplicate(t, nida, exceptId) {
  if (nida && await t.one("SELECT 1 AS x FROM guards WHERE regexp_replace(COALESCE(nida_number, ''), '\\D', '', 'g') = $1 AND ($2::uuid IS NULL OR id <> $2) LIMIT 1", [String(nida).replace(/\D/g, ''), exceptId || null])) fail(409, 'A guard with this NIDA number is already registered.', 'conflict');
}

guards.post('/guards', route(async req => {
  const u = req.user, b = req.body || {};
  if (isSelfOnly(u)) return submitApplication(req, b);
  if (![...HR, 'reg_officer', 'super_admin', 'system_hr'].includes(u.role)) fail(403, 'Your role cannot register guards.', 'forbidden');
  const fields = { ...pick(b, PERSONAL), ...pick(b, STAFF) };
  if (!fields.full_name || !fields.nida_number) fail(400, 'Full name and NIDA number are required.');
  if (fields.email && await emailTaken(String(fields.email).toLowerCase())) fail(409, 'This email already has an account.', 'conflict');
  fields.status = isPrivileged(u) ? (['draft', 'pending_approval', 'marketplace'].includes(b.status) ? b.status : 'marketplace') : 'interviewing';
  fields.company_id = isPrivileged(u) ? null : u.company_id;
  const dossier = { ...safeDossier(b.dossier_data), ...(isPrivileged(u) ? {} : { interview_source: 'company_hr', interview_locked_at: new Date().toISOString() }) };
  const guard = await tx(async t => {
    await checkDuplicate(t, fields.nida_number);
    const keys = Object.keys(fields);
    const g = await t.one(`INSERT INTO guards (${keys.map(k => `"${k}"`).join(',')}, performance_score, dossier_data) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}, 100, $${keys.length + 1}::jsonb) RETURNING id`, [...keys.map(k => fields[k]), JSON.stringify(dossier)]);
    await saveLists(t, g.id, b);
    return t.one('SELECT * FROM guards WHERE id = $1', [g.id]);
  });
  record(req, 'Registered guard', { entity: 'guard', id: guard.id, detail: guard.full_name });
  return (await withDetails([guard], u))[0];
}));

/** A list from a spreadsheet. Each row is saved on its own, so one bad row never stops the rest. */
guards.post('/guards/bulk', allow('super_admin', 'system_hr', 'reg_officer', ...HR), route(async req => {
  const rows = Array.isArray(req.body?.guards) ? req.body.guards.slice(0, 2000) : [];
  if (!rows.length) fail(400, 'The list is empty.');
  const u = req.user, results = [], digits = rows.map(r => String(r?.nida_number || '').replace(/\D/g, '')), emails = rows.map(r => String(r?.email || '').toLowerCase().trim()).filter(Boolean);
  const known = new Set((await q("SELECT regexp_replace(nida_number, '\\D', '', 'g') AS n FROM guards WHERE regexp_replace(COALESCE(nida_number, ''), '\\D', '', 'g') = ANY($1)", [digits])).map(r => r.n));
  const taken = new Set((await q('SELECT lower(email) AS e FROM (SELECT email FROM profiles UNION ALL SELECT email FROM users UNION ALL SELECT email FROM guards) a WHERE lower(email) = ANY($1)', [emails])).map(r => r.e));
  const dossier = JSON.stringify(isPrivileged(u) ? { imported: true } : { imported: true, interview_source: 'company_hr', interview_locked_at: new Date().toISOString() });
  for (const [i, r] of rows.entries()) {
    const name = text(r?.full_name, 120), nida = digits[i], email = String(r?.email || '').toLowerCase().trim() || null, line = r?.line ?? i + 1;
    const problem = !name ? 'No name' : nida.length !== 20 ? 'NIDA must have 20 digits' : known.has(nida) ? 'Already registered' : email && taken.has(email) ? 'This email already has an account' : null;
    if (problem) { results.push({ line, ok: false, problem }); continue; }
    try {
      await q(`INSERT INTO guards (full_name, nida_number, phone, dob, gender, email, status, company_id, performance_score, readiness_score, dossier_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,100,$9,$10::jsonb)`,
        [name, nida, text(r.phone, 30), /^\d{4}-\d{2}-\d{2}$/.test(r.dob || '') ? r.dob : null, ['male', 'female'].includes(r.gender) ? r.gender : null, email, isPrivileged(u) ? 'marketplace' : 'interviewing', isPrivileged(u) ? null : u.company_id, r.phone && r.dob ? 25 : 1, dossier]);
      known.add(nida); if (email) taken.add(email); results.push({ line, ok: true });
    } catch (e) { results.push({ line, ok: false, problem: e.code === '23505' ? 'Already registered' : 'Some of the details are not valid' }); }
  }
  const n = results.filter(r => r.ok).length;
  if (n) record(req, 'Imported guards', { entity: 'guard', detail: `${n} from a list` });
  return { results };
}));

async function submitApplication(req, b) {
  const { g } = await load(req, req.user.id);
  if (!['draft', 'improvement_required'].includes(g.status) && !g.dossier_data?.allow_edit) fail(409, 'Your application is already with HR. Ask for permission to change it.', 'locked');
  const fields = pick(b, PERSONAL);
  if (!(fields.full_name || g.full_name) || !(fields.nida_number || g.nida_number)) fail(400, 'Full name and NIDA number are required.');
  const guard = await tx(async t => {
    await checkDuplicate(t, fields.nida_number, g.id);
    await update(t, g.id, { ...fields, ...(Array.isArray(b.security_training) ? pick(b, ['security_training']) : {}), status: 'pending_approval', company_id: null },
      { ...safeDossier(b.dossier_data), allow_edit: false, intake_locked: true, improvement_reason: null, intake_submitted_at: new Date().toISOString() });
    await saveLists(t, g.id, b);
    return t.one('SELECT * FROM guards WHERE id = $1', [g.id]);
  });
  forgetAccount(g.id);
  return (await withDetails([guard], req.user))[0];
}

/** Keeps an unfinished application on the server, so it can be continued on another phone. */
guards.post('/guards/me/draft', allow('applicant'), route(async req => {
  const { g } = await load(req, req.user.id);
  if (!['draft', 'improvement_required'].includes(g.status) && !g.dossier_data?.allow_edit) fail(409, 'Your application is already with HR.', 'locked');
  const b = req.body || {};
  const fields = pick(b, PERSONAL.filter(k => k !== 'profile_score'));
  if (!fields.full_name) delete fields.full_name;
  await tx(async t => { await checkDuplicate(t, fields.nida_number, g.id); await update(t, g.id, fields, safeDossier(b.dossier_data)); await saveLists(t, g.id, b); });
  return { ok: true, saved_at: new Date().toISOString() };
}));

guards.patch('/guards/:id', route(async req => {
  const u = req.user, b = { ...(req.body || {}) };
  if ('site_id' in b) b.current_site_id = b.site_id;
  if ('supervisor_id' in b) b.assigned_supervisor_id = b.supervisor_id;
  if ('address' in b && !('physical_address' in b)) b.physical_address = b.address;
  const { g, same } = await load(req);
  const status = b.status ? String(b.status).toLowerCase() : null;
  if (status === 'blacklisted') fail(400, 'Use the blacklist action and give a reason.', 'use_blacklist');
  let fields = {}, where = '';

  if (isPrivileged(u)) {
    fields = pick(b, [...PERSONAL, ...JOB, ...STAFF, 'company_id']);
    if (status) fields.status = status;
  } else if ([...HR, 'reg_officer'].includes(u.role)) {
    fields = same ? pick(b, [...PERSONAL, ...JOB, ...STAFF]) : pick(b, JOB);
    if (u.role === 'reg_officer') for (const k of JOB) delete fields[k];
    if (status && status !== g.status) {
      if (!['interviewing', 'active', 'marketplace'].includes(status) || (u.role === 'reg_officer' && status === 'active')) fail(403, 'Your role cannot make this change.', 'forbidden');
      fields.status = status;
    }
    if (fields.status === 'marketplace') Object.assign(fields, { company_id: null, current_site_id: null, assigned_supervisor_id: null });
    else if (!same) {
      if (!fields.status) fail(403, 'Lock this guard for interview first.', 'forbidden');
      fields.company_id = u.company_id;
      where = "AND status = 'marketplace'"; // two companies cannot take the same guard
    }
  } else if (u.role === 'procurement') {
    if (status !== 'active') fail(403, 'Your role cannot edit guards.', 'forbidden');
    fields = { status };
  } else if (['control_room', 'operations_manager'].includes(u.role) && same) {
    fields = pick(b, ['current_site_id', 'current_shift', 'phone']);
    if (!Object.keys(fields).length) fail(403, 'Your role can only change a guard\'s site, shift or phone.', 'forbidden');
  } else if (u.role === 'supervisor') {
    fields = pick(b, ['current_shift']);
    if (!Object.keys(fields).length) fail(403, 'Your role cannot edit guards.', 'forbidden');
  } else if (!isSelfOnly(u)) fail(403, 'Your role cannot edit guards.', 'forbidden');
  else {
    const editable = g.status === 'draft' || g.status === 'improvement_required' || g.dossier_data?.allow_edit;
    fields = pick(b, editable ? PERSONAL : ['phone', 'physical_address', 'emergency_contact', 'emergency_contact_name', 'emergency_contact_phone', 'passport_photo_url']);
    if (editable && ['submitted_application', 'pending_approval'].includes(status)) fields.status = 'pending_approval';
  }
  if (fields.full_name === null) delete fields.full_name;
  if (fields.email && await emailTaken(String(fields.email).toLowerCase(), g.id)) fail(409, 'This email already has an account.', 'conflict');

  const company = 'company_id' in fields ? fields.company_id : g.company_id;
  if (fields.current_site_id) {
    const s = await one('SELECT company_id, supervisor_id FROM sites WHERE id = $1', [fields.current_site_id]);
    if (!s || (company && s.company_id !== company)) fail(400, 'That site belongs to another company.');
    if (!fields.assigned_supervisor_id) fields.assigned_supervisor_id = s.supervisor_id; // the guard follows the site's supervisor
  } else if ('current_site_id' in fields && !('assigned_supervisor_id' in b)) fields.assigned_supervisor_id = null;
  if (fields.status === 'active') {
    if (!(fields.current_site_id ?? g.current_site_id) || !(fields.assigned_supervisor_id ?? g.assigned_supervisor_id)) fail(400, 'Choose a site that has a supervisor before activating this guard.', 'active_requires_site_and_supervisor');
    if (!g.hired_at || g.status !== 'active') fields.hired_at = new Date();
  }
  const guard = await tx(async t => {
    if (fields.nida_number) await checkDuplicate(t, fields.nida_number, g.id);
    if (fields.status === 'active' && g.status !== 'active') await roomForGuard(t, company);
    const row = await update(t, g.id, fields, isSelfOnly(u) ? {} : safeDossier(b.dossier_data), where);
    if (!row) fail(409, 'Another company has just taken this guard.', 'conflict');
    if (['education_records', 'education_history', 'guarantors', 'work_history', 'next_of_kin_name', 'kin_name'].some(k => k in b) && (same || isPrivileged(u) || isSelfOnly(u))) await saveLists(t, g.id, b);
    return t.one('SELECT * FROM guards WHERE id = $1', [g.id]);
  });
  forgetAccount(g.id);
  if (fields.status && fields.status !== g.status) record(req, `Changed status from ${g.status} to ${fields.status}`, { entity: 'guard', id: g.id, detail: g.full_name, company_id: company || g.company_id });
  else if ('current_site_id' in fields && fields.current_site_id !== g.current_site_id) record(req, fields.current_site_id ? 'Moved guard to another site' : 'Removed guard from site', { entity: 'guard', id: g.id, detail: g.full_name });
  return (await withDetails([guard], u))[0];
}));

guards.post('/guards/:id/approve', allow('super_admin', 'system_hr'), route(async req => {
  const g = await one("UPDATE guards SET status = 'marketplace', company_id = NULL, updated_at = now() WHERE id = $1 AND status IN ('pending_approval','submitted_application') RETURNING id, full_name", [uuidOrNull(req.params.id)]);
  if (!g) fail(404, 'This applicant is not waiting for approval.', 'not_found');
  record(req, 'Approved applicant', { entity: 'guard', id: g.id, detail: g.full_name });
  return { ok: true, id: g.id };
}));

guards.post('/guards/:id/request-improvement', allow('super_admin', 'system_hr'), route(async req => {
  const reason = text(req.body?.reason, 1000) || fail(400, 'Say what needs to change.');
  const note = { id: crypto.randomUUID(), author_id: req.user.id, note: reason, created_at: new Date().toISOString() };
  const g = await one(`UPDATE guards SET status = 'improvement_required', updated_at = now(), dossier_data = COALESCE(dossier_data, '{}'::jsonb)
      || jsonb_build_object('intake_locked', false, 'allow_edit', true, 'improvement_reason', $2::text, 'hr_private_notes', COALESCE(dossier_data->'hr_private_notes', '[]'::jsonb) || $3::jsonb)
    WHERE id = $1 AND status IN ('pending_approval','submitted_application','improvement_required') RETURNING id, full_name`, [uuidOrNull(req.params.id), reason, JSON.stringify([note])]);
  if (!g) fail(404, 'This applicant is not waiting for approval.', 'not_found');
  record(req, 'Asked applicant for changes', { entity: 'guard', id: g.id, detail: `${g.full_name}: ${reason}` });
  return { ok: true, id: g.id };
}));

guards.post('/guards/:id/blacklist', allow('super_admin', 'system_hr', ...HR), route(async req => {
  const reason = text(req.body?.reason, 1000) || fail(400, 'Give a reason for blacklisting.');
  const { g, same } = await load(req);
  if (!same && !isPrivileged(req.user)) fail(403, 'You can only blacklist guards from your own company.', 'forbidden');
  if (g.status === 'blacklisted') return { ok: true };
  await tx(async t => {
    // The score is always 100 minus recorded points, so a blacklist is an incident worth whatever is left.
    await t.q(`INSERT INTO disciplinary_records (guard_id, company_id, formal_report, penalty_points, incident_code, reported_by, reported_by_name, severity)
      SELECT $1, $2, $3, GREATEST(0, 100 - COALESCE(SUM(penalty_points), 0)), 'BLACKLIST', $4, $5, 'critical' FROM disciplinary_records WHERE guard_id = $1`, [g.id, g.company_id, reason, req.user.id, req.user.full_name]);
    await update(t, g.id, { status: 'blacklisted', current_site_id: null, assigned_supervisor_id: null }, { rejection_reason: reason });
  });
  forgetAccount(g.id);
  record(req, 'Blacklisted guard', { entity: 'guard', id: g.id, detail: `${g.full_name}: ${reason}`, company_id: g.company_id });
  return { ok: true };
}));

guards.post('/guards/:id/reinstate', allow('super_admin', 'system_hr'), route(async req => {
  const { g } = await load(req);
  if (g.status !== 'blacklisted') fail(409, 'This guard is not blacklisted.');
  await tx(async t => {
    await t.q(`INSERT INTO disciplinary_records (guard_id, company_id, formal_report, penalty_points, incident_code, reported_by, reported_by_name)
      SELECT $1, NULL, $2, -COALESCE(SUM(penalty_points), 0), 'REINSTATED', $3, $4 FROM disciplinary_records WHERE guard_id = $1`, [g.id, text(req.body?.reason, 1000) || 'Reinstated', req.user.id, req.user.full_name]);
    await t.q("SELECT set_config('app.allow_score_update', 'true', true)");
    await update(t, g.id, { status: 'marketplace', company_id: null, performance_score: 100 }, { rejection_reason: null });
  });
  record(req, 'Reinstated guard', { entity: 'guard', id: g.id, detail: g.full_name });
  return { ok: true };
}));

guards.post('/guards/:id/terminate', allow('super_admin', 'system_hr', ...HR), route(async req => {
  const reason = text(req.body?.reason, 1000) || fail(400, 'Give a reason for ending the contract.');
  const { g, same } = await load(req);
  if (!g.company_id || (!same && !isPrivileged(req.user))) fail(403, 'This guard does not work for your company.', 'forbidden');
  const held = await one('SELECT COALESCE(SUM(quantity), 0)::int AS n FROM inventory_custody WHERE guard_id = $1 AND company_id = $2', [g.id, g.company_id]);
  await tx(async t => {
    const c = await t.one('SELECT name FROM companies WHERE id = $1', [g.company_id]);
    await t.q("INSERT INTO work_experiences (id, guard_id, company_name, role, start_date, end_date) VALUES ($1,$2,$3,'Security guard',$4,to_char(now(),'YYYY-MM-DD'))", [crypto.randomUUID(), g.id, c?.name || 'Former employer', g.contract_start_date || new Date(g.hired_at || g.created_at).toISOString().slice(0, 10)]);
    await update(t, g.id, { status: 'marketplace', company_id: null, current_site_id: null, assigned_supervisor_id: null, agreed_salary: null, contract_start_date: null, contract_end_date: null, has_signed_contract: false });
    await t.q('DELETE FROM rosters WHERE guard_id = $1 AND shift_date > CURRENT_DATE', [g.id]);
    await t.q("INSERT INTO interview_logs (id, guard_id, interviewer_id, company_id, outcome, comments) VALUES ($1,$2,$3,$4,'terminated',$5)", [crypto.randomUUID(), g.id, req.user.id, g.company_id, JSON.stringify({ termination_reason: reason })]);
  });
  forgetAccount(g.id);
  record(req, 'Ended contract', { entity: 'guard', id: g.id, detail: `${g.full_name}: ${reason}`, company_id: g.company_id });
  return { success: true, items_still_held: held.n };
}));

guards.post('/guards/:id/reset-password', allow('super_admin', 'system_hr', ...HR), route(async req => {
  const { g, same } = await load(req);
  if (!same && !isPrivileged(req.user)) fail(403, 'This guard does not work for your company.', 'forbidden');
  if (!g.email) fail(400, 'Add an email address to this guard first. They sign in with it.');
  await setPassword(g.id, req.body?.new_password, true);
  record(req, 'Set a guard\'s password', { entity: 'guard', id: g.id, detail: g.full_name });
  return { ok: true };
}));

guards.post('/guards/:id/ussd-pin', allow('super_admin', 'system_hr', 'control_room', 'operations_manager', ...HR), route(async req => {
  const { g, same } = await load(req);
  if (!same && !isPrivileged(req.user)) fail(403, 'This guard does not work for your company.', 'forbidden');
  // An empty PIN clears it, and the guard chooses a new one the next time they dial.
  await q('UPDATE guards SET ussd_pin = $2, pin_fails = 0, pin_locked_until = NULL WHERE id = $1', [g.id, req.body?.pin ? await hashPin(req.body.pin) : null]);
  record(req, req.body?.pin ? 'Set a USSD PIN' : 'Cleared a USSD PIN', { entity: 'guard', id: g.id, detail: g.full_name });
  return { ok: true };
}));

guards.delete('/guards/:id', allow('super_admin'), route(async req => {
  const g = await one('DELETE FROM guards WHERE id = $1 RETURNING id, full_name, company_id', [uuidOrNull(req.params.id)]);
  if (!g) fail(404, 'Guard not found.', 'not_found');
  forgetAccount(g.id);
  record(req, 'Deleted guard', { entity: 'guard', id: g.id, detail: g.full_name, company_id: g.company_id });
  return { ok: true };
}));

// ---- Interviews ----
guards.get('/interview-logs', allow('super_admin', 'system_hr', 'reg_officer', ...HR), route(async req => {
  const c = companyFor(req, req.query.company_id);
  return q(`SELECT l.*, g.full_name AS guard_name, g.nida_number AS guard_nida FROM interview_logs l LEFT JOIN guards g ON g.id = l.guard_id ${c ? 'WHERE l.company_id = $1' : ''} ORDER BY l.created_at DESC LIMIT 5000`, c ? [c] : []);
}));
guards.post('/interview-logs', allow('super_admin', 'system_hr', 'reg_officer', ...HR), route(async req => {
  const b = req.body || {};
  const g = isUuid(b.guard_id) ? await one('SELECT id, company_id, status FROM guards WHERE id = $1', [b.guard_id]) : null;
  if (!g) fail(404, 'Guard not found.', 'not_found');
  const c = companyFor(req, b.company_id);
  if (!isPrivileged(req.user) && g.company_id && g.company_id !== c) fail(403, 'This guard is with another company.', 'forbidden');
  const when = b.interview_date && !Number.isNaN(Date.parse(b.interview_date)) ? b.interview_date : null;
  const comments = b.comments == null ? null : typeof b.comments === 'string' ? JSON.stringify({ note: b.comments }) : JSON.stringify(b.comments);
  return one('INSERT INTO interview_logs (id, guard_id, interviewer_id, company_id, outcome, comments, score, interview_date, interview_notes, deployment_contract_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
    [crypto.randomUUID(), g.id, req.user.id, c, text(b.outcome, 30), comments, Number.isFinite(b.score) ? Math.round(b.score) : null, when, text(b.interview_notes ?? b.comments?.interview_notes), text(b.deployment_contract_url)]);
}));

// ---- Requests to change a submitted application ----
guards.get('/resubmit-requests', route(async req => {
  const u = req.user;
  if (isSelfOnly(u)) return q('SELECT * FROM resubmit_requests WHERE guard_id = $1 ORDER BY created_at DESC', [u.id]);
  if (!isPrivileged(u)) return [];
  const id = uuidOrNull(req.query.guard_id);
  return q(`SELECT r.*, g.full_name AS guard_name FROM resubmit_requests r LEFT JOIN guards g ON g.id = r.guard_id ${id ? 'WHERE r.guard_id = $1' : ''} ORDER BY r.created_at DESC LIMIT 1000`, id ? [id] : []);
}));
guards.post('/resubmit-requests', allow('applicant', 'guard'), route(async req => {
  const reason = text(req.body?.reason, 1000) || fail(400, 'Say what you need to change.');
  if (await one("SELECT 1 AS x FROM resubmit_requests WHERE guard_id = $1 AND status = 'pending'", [req.user.id])) fail(409, 'You already have a request waiting for HR.', 'conflict');
  return one("INSERT INTO resubmit_requests (guard_id, reason, status) VALUES ($1, $2, 'pending') RETURNING *", [req.user.id, reason]);
}));
guards.patch('/resubmit-requests/:id', allow('super_admin', 'system_hr'), route(async req => {
  const status = ['approved', 'rejected'].includes(req.body?.status) ? req.body.status : fail(400, 'Choose approve or reject.');
  return tx(async t => {
    const r = await t.one("UPDATE resubmit_requests SET status = $1, decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $3 AND status = 'pending' RETURNING *", [status, req.user.id, uuidOrNull(req.params.id)]);
    if (!r) fail(409, 'This request was already answered.', 'conflict');
    if (status === 'approved') await t.q("UPDATE guards SET status = 'draft', updated_at = now(), dossier_data = COALESCE(dossier_data, '{}'::jsonb) || '{\"allow_edit\": true, \"intake_locked\": false}'::jsonb WHERE id = $1 AND company_id IS NULL AND status <> 'blacklisted'", [r.guard_id]);
    return r;
  });
}));
