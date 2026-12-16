import { Router } from 'express';
import { fail, one, q, route, tx } from './db.js';
import { allow, companyFor, forgetAccount, isPrivileged, record, requireAuth } from './auth.js';
import { today } from './field.js';
import { smsReady } from './sms.js';
import { mailReady } from './mail.js';
import { aiReady } from './ai.js';
import { ussdReady } from './ussd.js';
import { refused } from './schema.js';

export const sync = Router();

// ---- Telling other screens that something changed ----
const FEEDS = [[/^\/guards/, ['guards', 'blacklist', 'records', 'alerts']], [/^\/sites/, ['sites', 'guards']], [/^\/profiles/, ['profiles', 'sites', 'guards']], [/^\/(companies|plans|finance)/, ['companies']], [/^\/disciplinary\/records|^\/ops\/incidents/, ['records', 'guards', 'alerts', 'blacklist']],
  [/^\/disciplinary-codes/, ['codes']], [/^\/ops\/leave/, ['leave']], [/^\/ops\/attendance|^\/control\/mark/, ['attendance']], [/^\/control\/deploy/, ['guards']], [/^\/site-log/, ['log']], [/^\/client-reports/, ['reports', 'records', 'guards']], [/^\/announcements/, ['notices']], [/^\/resubmit/, ['edits', 'guards']], [/^\/inventory\/issue/, ['guards']], [/^\/ussd/, ['leave', 'attendance', 'records']], [/^\/payroll/, ['guards']], [/^\/public\/signup|^\/sync/, ['guards', 'profiles', 'sites', 'leave']]];
const versions = new Map(), started = Date.now();
const bump = (who, parts) => { const v = versions.get(who) || {}; for (const p of parts) v[p] = (v[p] || 0) + 1; versions.set(who, v); };
/** For changes that do not come from a request, such as a patrol button or the clock. */
export const pulse = (company_id, parts) => { bump('all', parts); if (company_id) bump(company_id, parts); };
export const watchChanges = (req, res, next) => {
  const path = req.path;
  if (req.method !== 'GET') res.on('finish', () => {
    if (res.statusCode >= 400 || path === '/guards/me/draft') return;
    const parts = FEEDS.find(([r]) => r.test(path))?.[1];
    if (!parts) return;
    bump('all', parts);
    // A platform change, a sign-up or a USSD call can concern any company.
    bump(req.user && !isPrivileged(req.user) && req.user.company_id && !/^\/guards/.test(path) ? req.user.company_id : 'everyone', parts);
  });
  next();
};
sync.use(requireAuth);
sync.get('/sync/versions', route(req => {
  const a = isPrivileged(req.user) ? versions.get('all') || {} : versions.get(req.user.company_id) || {}, b = isPrivileged(req.user) ? {} : versions.get('everyone') || {};
  return { started, v: Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, (a[k] || 0) + (b[k] || 0)])) };
}));

// ---- Data check ----
const COMPANY_ROLES = "('company_admin','hr_officer','company_hr','procurement','supervisor','control_room','reg_officer','finance','operations_manager','client')";
/**
 * Each check finds records that disagree. $1 is the company, or null for all of them.
 * "fix" runs only when someone presses the button. Without one, a person has to decide.
 */
const CHECKS = [
  { key: 'staff_company', group: 'Accounts', title: 'Staff with no company', help: 'They can sign in but see nothing. Choose the company they work for.', platform: true, action: 'company',
    find: `SELECT p.id, p.full_name AS name, p.role || ', ' || p.email AS detail FROM profiles p LEFT JOIN users u ON u.id = p.id WHERE p.role IN ${COMPANY_ROLES} AND COALESCE(p.company_id, u.company_id) IS NULL AND p.is_active IS NOT FALSE AND $1::uuid IS NULL` },
  { key: 'guards_in_staff', group: 'Accounts', title: 'Guard accounts stored with staff', help: 'These sign-ins do not open anything. Moving them gives each person a guard account with the same email and password.', platform: true, button: 'Move to guards',
    find: `SELECT p.id, p.full_name AS name, p.email || CASE WHEN EXISTS (SELECT 1 FROM guards g WHERE lower(g.email) = lower(p.email)) THEN ', joins their guard record' ELSE ', becomes a draft application' END AS detail FROM profiles p WHERE p.role IN ('guard','applicant') AND $1::uuid IS NULL`,
    fix: async t => {
      const list = await t.q("SELECT p.id, p.full_name, p.phone, lower(p.email) AS email, COALESCE(u.password, p.password_hash) AS hash FROM profiles p LEFT JOIN users u ON u.id = p.id WHERE p.role IN ('guard','applicant')");
      for (const p of list) {
        const hash = String(p.hash || '').startsWith('$') ? p.hash : null;
        const g = await t.one('SELECT id FROM guards WHERE lower(email) = $1 ORDER BY (company_id IS NOT NULL) DESC, created_at DESC LIMIT 1', [p.email]);
        if (g) await t.q('UPDATE guards SET password_hash = COALESCE(password_hash, $2) WHERE id = $1', [g.id, hash]);
        else await t.q("INSERT INTO guards (full_name, email, phone, password_hash, status, performance_score, dossier_data) VALUES ($1,$2,$3,$4,'draft',100,'{\"signup_method\":\"moved\"}')", [p.full_name, p.email, p.phone, hash]);
        await t.q('DELETE FROM users WHERE id = $1', [p.id]); await t.q('DELETE FROM profiles WHERE id = $1', [p.id]);
      }
    } },
  { key: 'two_logins', group: 'Accounts', title: 'Staff shown with a different role or company than their sign-in', help: 'The sign-in decides what they can do. This makes Personnel show the same.', button: 'Match them',
    find: `SELECT p.id, p.full_name AS name, 'Shown as ' || p.role || ', signs in as ' || u.role AS detail FROM profiles p JOIN users u ON u.id = p.id WHERE (lower(u.role) <> lower(p.role) OR (p.company_id IS NULL AND u.company_id IS NOT NULL) OR (u.company_id IS NOT NULL AND u.company_id <> p.company_id)) AND p.role NOT IN ('guard','applicant') AND ($1::uuid IS NULL OR p.company_id = $1)`,
    fix: (t, c) => t.q(`UPDATE profiles p SET role = lower(u.role), company_id = COALESCE(p.company_id, u.company_id), updated_at = now() FROM users u WHERE u.id = p.id AND p.role NOT IN ('guard','applicant') AND (lower(u.role) <> lower(p.role) OR p.company_id IS NULL) AND ($1::uuid IS NULL OR p.company_id = $1)`, [c]).then(() => t.q('UPDATE users u SET company_id = p.company_id FROM profiles p WHERE p.id = u.id AND p.company_id IS NOT NULL AND u.company_id IS DISTINCT FROM p.company_id AND ($1::uuid IS NULL OR p.company_id = $1)', [c])) },
  { key: 'password_help', group: 'To decide', title: 'People who forgot their password', help: 'Set a new one in Personnel and tell them. Turn on SMS or email and they can do it themselves.', page: 'registry',
    find: `SELECT a.id, a.from_name AS name, a.detail, a.guard_id AS guard FROM field_alerts a WHERE a.kind = 'password_help' AND a.status = 'open' AND ($1::uuid IS NULL OR a.company_id = $1)`, button: 'Mark all as done',
    fix: (t, c, u) => t.q("UPDATE field_alerts SET status = 'closed', handled_by = $2, handled_name = $3, handled_at = now() WHERE kind = 'password_help' AND status = 'open' AND ($1::uuid IS NULL OR company_id = $1)", [c, u.id, u.full_name]) },
  { key: 'supervisor', group: 'Guards', title: 'Guards listed under the wrong supervisor', help: 'A guard reports to the supervisor of their site.', button: 'Match to the site',
    find: `SELECT g.id, g.full_name AS name, s.name || ', under ' || COALESCE(p.full_name, 'nobody') || ', should be ' || COALESCE(n.full_name, 'nobody') AS detail, g.id AS guard FROM guards g JOIN sites s ON s.id = g.current_site_id LEFT JOIN profiles p ON p.id = g.assigned_supervisor_id LEFT JOIN profiles n ON n.id = s.supervisor_id WHERE g.status = 'active' AND g.assigned_supervisor_id IS DISTINCT FROM s.supervisor_id AND ($1::uuid IS NULL OR g.company_id = $1)`,
    fix: (t, c) => t.q("UPDATE guards g SET assigned_supervisor_id = s.supervisor_id, updated_at = now() FROM sites s WHERE s.id = g.current_site_id AND g.status = 'active' AND g.assigned_supervisor_id IS DISTINCT FROM s.supervisor_id AND ($1::uuid IS NULL OR g.company_id = $1)", [c]) },
  { key: 'left_on_site', group: 'Guards', title: 'People still at a site though they are not working', help: 'Applicants, former guards and blacklisted guards should not count at a site.', button: 'Take them off',
    find: `SELECT g.id, g.full_name AS name, replace(g.status, '_', ' ') || ', at ' || COALESCE(s.name, 'a deleted site') AS detail, g.id AS guard FROM guards g LEFT JOIN sites s ON s.id = g.current_site_id WHERE g.status NOT IN ('active','interviewing') AND g.current_site_id IS NOT NULL AND ($1::uuid IS NULL OR g.company_id = $1)`,
    fix: (t, c) => t.q("UPDATE guards SET current_site_id = NULL, assigned_supervisor_id = NULL, updated_at = now() WHERE status NOT IN ('active','interviewing') AND current_site_id IS NOT NULL AND ($1::uuid IS NULL OR company_id = $1)", [c]) },
  { key: 'pool_company', group: 'Guards', title: 'Marketplace guards still tied to a company', help: 'Everyone in the marketplace should be free for any company to interview.', platform: true, button: 'Free them',
    find: `SELECT g.id, g.full_name AS name, 'Tied to ' || COALESCE(c.name, 'a deleted company') AS detail, g.id AS guard FROM guards g LEFT JOIN companies c ON c.id = g.company_id WHERE g.status IN ('marketplace','draft','pending_approval','improvement_required') AND g.company_id IS NOT NULL AND $1::uuid IS NULL`,
    fix: t => t.q("UPDATE guards SET company_id = NULL, current_site_id = NULL, assigned_supervisor_id = NULL, updated_at = now() WHERE status IN ('marketplace','draft','pending_approval','improvement_required') AND company_id IS NOT NULL") },
  { key: 'scores', group: 'Guards', title: 'Scores that do not match the incident records', help: 'A score is 100 minus the points on record. This does not blacklist anyone.', button: 'Work them out again',
    find: `SELECT g.id, g.full_name AS name, 'Shows ' || COALESCE(g.performance_score, 0) || '%, records say ' || x.n || '%' AS detail, g.id AS guard FROM guards g JOIN LATERAL (SELECT GREATEST(0, LEAST(100, 100 - COALESCE(SUM(d.penalty_points), 0)))::int AS n FROM disciplinary_records d WHERE d.guard_id = g.id) x ON true WHERE g.status <> 'blacklisted' AND COALESCE(g.performance_score, 0) <> x.n AND ($1::uuid IS NULL OR g.company_id = $1)`,
    fix: async (t, c) => { await t.q("SELECT set_config('app.allow_score_update', 'true', true)"); await t.q("UPDATE guards g SET performance_score = x.n FROM (SELECT b.id, GREATEST(0, LEAST(100, 100 - COALESCE(SUM(d.penalty_points), 0)))::int AS n FROM guards b LEFT JOIN disciplinary_records d ON d.guard_id = b.id GROUP BY b.id) x WHERE x.id = g.id AND g.status <> 'blacklisted' AND COALESCE(g.performance_score, 0) <> x.n AND ($1::uuid IS NULL OR g.company_id = $1)", [c]); } },
  { key: 'kin', group: 'Guards', title: 'Next of kin saved in the old place only', help: 'An older form kept these details elsewhere, so some pages show them as missing.', button: 'Copy them over',
    find: `SELECT g.id, g.full_name AS name, 'Next of kin: ' || COALESCE(NULLIF(g.kin_name, ''), k.full_name) AS detail, g.id AS guard FROM guards g LEFT JOIN LATERAL (SELECT full_name FROM next_of_kin n WHERE n.guard_id = g.id LIMIT 1) k ON true WHERE COALESCE(g.next_of_kin_name, '') = '' AND COALESCE(NULLIF(g.kin_name, ''), k.full_name) IS NOT NULL AND ($1::uuid IS NULL OR g.company_id = $1)`,
    fix: (t, c) => t.q("UPDATE guards g SET next_of_kin_name = x.a, next_of_kin_phone = COALESCE(NULLIF(g.next_of_kin_phone, ''), x.b), next_of_kin_relationship = COALESCE(NULLIF(g.next_of_kin_relationship, ''), x.c) FROM (SELECT b.id, COALESCE(NULLIF(b.kin_name, ''), k.full_name) AS a, COALESCE(NULLIF(b.kin_phone, ''), k.phone_number) AS b, COALESCE(NULLIF(b.kin_relationship, ''), k.relationship) AS c FROM guards b LEFT JOIN LATERAL (SELECT * FROM next_of_kin n WHERE n.guard_id = b.id LIMIT 1) k ON true) x WHERE x.id = g.id AND COALESCE(g.next_of_kin_name, '') = '' AND x.a IS NOT NULL AND ($1::uuid IS NULL OR g.company_id = $1)", [c]) },
  { key: 'shifts_gone', group: 'Field', title: 'Future shifts for people who no longer work there', help: 'These leave holes in the roster that look filled.', button: 'Remove the shifts',
    find: `SELECT r.guard_id::text AS id, COALESCE(MAX(g.full_name), 'Deleted guard') AS name, COUNT(*) || ' shifts from ' || MIN(r.shift_date) AS detail FROM rosters r LEFT JOIN guards g ON g.id = r.guard_id WHERE r.shift_date > '${'$TODAY'}' AND (g.id IS NULL OR g.status <> 'active' OR g.company_id IS DISTINCT FROM r.company_id) AND ($1::uuid IS NULL OR r.company_id = $1) GROUP BY r.guard_id`,
    fix: (t, c) => t.q("DELETE FROM rosters r WHERE r.shift_date > $2::date AND NOT EXISTS (SELECT 1 FROM guards g WHERE g.id = r.guard_id AND g.status = 'active' AND g.company_id = r.company_id) AND ($1::uuid IS NULL OR r.company_id = $1)", [c, today()]) },
  { key: 'leave_shifts', group: 'Field', title: 'Shifts planned during approved leave', help: 'Marks them as on leave, so the control room can find cover.', button: 'Mark as on leave',
    find: `SELECT r.id, g.full_name AS name, r.shift_date || ', ' || r.shift_type AS detail, g.id AS guard FROM rosters r JOIN guards g ON g.id = r.guard_id JOIN leave_requests l ON l.guard_id = r.guard_id AND l.status = 'approved' AND r.shift_date BETWEEN l.start_date AND l.end_date WHERE r.status = 'scheduled' AND r.shift_date >= '${'$TODAY'}' AND ($1::uuid IS NULL OR r.company_id = $1)`,
    fix: (t, c) => t.q("UPDATE rosters r SET status = 'on_leave', updated_at = now() FROM leave_requests l WHERE l.guard_id = r.guard_id AND l.status = 'approved' AND r.shift_date BETWEEN l.start_date AND l.end_date AND r.status = 'scheduled' AND r.shift_date >= $2::date AND ($1::uuid IS NULL OR r.company_id = $1)", [c, today()]) },
  { key: 'leave_gone', group: 'Field', title: 'Leave requests from people who no longer work here', help: 'Nobody needs to answer these.', button: 'Close them',
    find: `SELECT l.id, g.full_name AS name, l.start_date || ' to ' || l.end_date AS detail FROM leave_requests l JOIN guards g ON g.id = l.guard_id WHERE l.status = 'pending' AND g.status <> 'active' AND ($1::uuid IS NULL OR g.company_id = $1)`,
    fix: (t, c) => t.q("UPDATE leave_requests l SET status = 'rejected', decided_at = now(), updated_at = now() FROM guards g WHERE g.id = l.guard_id AND l.status = 'pending' AND g.status <> 'active' AND ($1::uuid IS NULL OR g.company_id = $1)", [c]) },
  { key: 'no_supervisor', group: 'To set up', title: 'Sites with no working supervisor', help: 'A guard can only be hired to a site that has one.', page: 'sites',
    find: `SELECT s.id, s.name, CASE WHEN s.supervisor_id IS NULL THEN 'No supervisor' ELSE COALESCE(p.full_name, 'A deleted account') || ' can no longer sign in' END AS detail FROM sites s LEFT JOIN profiles p ON p.id = s.supervisor_id WHERE (p.id IS NULL OR p.is_active IS FALSE OR p.role <> 'supervisor') AND ($1::uuid IS NULL OR s.company_id = $1)` },
  { key: 'no_posts', group: 'To set up', title: 'Sites without a number of guards needed', help: 'Set it in the Control room. The roster and the invoices both use it.', page: 'control',
    find: `SELECT s.id, s.name, 'Not set' AS detail FROM sites s WHERE NOT EXISTS (SELECT 1 FROM site_posts p WHERE p.site_id = s.id AND p.guards_needed > 0) AND ($1::uuid IS NULL OR s.company_id = $1)` },
  { key: 'no_client', group: 'To set up', title: 'Sites no client pays for', help: 'Link each site to a client and a price, and invoices make themselves.', page: 'clients',
    find: `SELECT s.id, s.name, CASE WHEN s.client_id IS NULL THEN 'No client' ELSE 'No price' END AS detail FROM sites s WHERE (s.client_id IS NULL OR s.rate_per_guard IS NULL) AND ($1::uuid IS NULL OR s.company_id = $1)` },
  { key: 'no_site', group: 'To set up', title: 'Active guards without a site', help: 'They cannot be put on the roster automatically.', page: 'sites',
    find: `SELECT g.id, g.full_name AS name, 'No site' AS detail, g.id AS guard FROM guards g WHERE g.status = 'active' AND (g.current_site_id IS NULL OR NOT EXISTS (SELECT 1 FROM sites s WHERE s.id = g.current_site_id AND s.company_id = g.company_id)) AND ($1::uuid IS NULL OR g.company_id = $1)` },
  { key: 'no_salary', group: 'To set up', title: 'Active guards without a salary', help: 'Payroll cannot be approved until everyone has one. Enter it on the payroll page.', page: 'payroll',
    find: `SELECT g.id, g.full_name AS name, 'No salary' AS detail, g.id AS guard FROM guards g WHERE g.status = 'active' AND COALESCE(g.agreed_salary, 0) = 0 AND ($1::uuid IS NULL OR g.company_id = $1)` },
  { key: 'contracts', group: 'To decide', title: 'Contracts that have ended or end within 30 days', help: 'Open the guard to see the contract.',
    find: `SELECT g.id, g.full_name AS name, CASE WHEN left(g.contract_end_date::text, 10) < '${'$TODAY'}' THEN 'Ended ' ELSE 'Ends ' END || left(g.contract_end_date::text, 10) AS detail, g.id AS guard FROM guards g WHERE g.status = 'active' AND g.contract_end_date::text ~ '^\\d{4}-' AND left(g.contract_end_date::text, 10) <= ('${'$TODAY'}'::date + 30)::text AND ($1::uuid IS NULL OR g.company_id = $1) ORDER BY g.contract_end_date::text` },
  { key: 'same_phone', group: 'To decide', title: 'Phone numbers used by more than one guard', help: 'USSD cannot tell who is calling, and messages may reach the wrong person.',
    find: `SELECT g.id, g.full_name AS name, g.phone AS detail, g.id AS guard FROM guards g JOIN (SELECT right(regexp_replace(phone, '\\D', '', 'g'), 9) AS n FROM guards WHERE length(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 9 AND ($1::uuid IS NULL OR company_id = $1) GROUP BY 1 HAVING COUNT(*) > 1) d ON right(regexp_replace(g.phone, '\\D', '', 'g'), 9) = d.n WHERE ($1::uuid IS NULL OR g.company_id = $1) ORDER BY d.n` },
  { key: 'kit_left', group: 'To decide', title: 'Equipment still with people who have left', help: 'Ask for it back, then record the return.', page: 'procurement',
    find: `SELECT c.guard_id::text AS id, COALESCE(MAX(g.full_name), 'Deleted guard') AS name, SUM(c.quantity) || ' items' AS detail FROM inventory_custody c LEFT JOIN guards g ON g.id = c.guard_id WHERE (g.id IS NULL OR g.status <> 'active' OR g.company_id IS DISTINCT FROM c.company_id) AND COALESCE(g.status, '') <> 'interviewing' AND ($1::uuid IS NULL OR c.company_id = $1) GROUP BY c.guard_id` },
];
const CHECKERS = allow('super_admin', 'company_admin', 'hr_officer', 'operations_manager');
const seen = (c, scope) => !(c.platform && scope);
const run = async (c, scope) => {
  try { const items = await q(`${c.find.replaceAll('$TODAY', today())}`, [scope]); return { items }; }
  catch (e) { console.error(`[check] ${c.key}:`, e.message); return { items: [], failed: true }; }
};
sync.get('/sync/check', CHECKERS, route(async req => {
  const scope = companyFor(req, req.query.company_id);
  const found = await Promise.all(CHECKS.filter(c => seen(c, scope)).map(async c => ({ c, ...(await run(c, scope)) })));
  return { checked: found.length, at: new Date().toISOString(), problems: found.filter(f => f.items.length || f.failed).map(({ c, items, failed }) => ({ key: c.key, group: c.group, title: c.title, help: c.help, button: c.fix ? c.button : null, action: c.action || null, page: c.page || null, failed, count: items.length, items: items.slice(0, 200) })) };
}));
sync.post('/sync/fix', CHECKERS, route(async req => {
  const scope = companyFor(req, req.body?.company_id), c = CHECKS.find(x => x.key === req.body?.key);
  if (!c?.fix || !seen(c, scope)) fail(400, 'This one needs a person to decide.');
  const before = (await run(c, scope)).items.length;
  await tx(t => c.fix(t, scope, req.user));
  const after = (await run(c, scope)).items.length;
  forgetAccount();
  record(req, 'Fixed records', { entity: 'data check', detail: `${c.title}: ${before - after}`, company_id: scope });
  return { fixed: before - after, left: after };
}));

// ---- System page ----
sync.get('/system', allow('super_admin'), route(async () => {
  const [columns, sizes, db, keys] = await Promise.all([
    q("SELECT table_name, column_name, data_type, is_nullable = 'NO' AS required FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position"),
    q("SELECT relname AS name, GREATEST(0, reltuples)::bigint::int AS about FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND relkind = 'r'"),
    one('SELECT pg_database_size(current_database())::float8 AS bytes, current_setting(\'server_version\') AS version'),
    q(`SELECT DISTINCT tc.relname AS table_name, a.attname AS column_name, rc.relname AS points_to FROM pg_constraint k JOIN pg_class tc ON tc.oid = k.conrelid JOIN pg_class rc ON rc.oid = k.confrelid JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey) WHERE k.contype = 'f'`),
  ]);
  const tables = [...new Set(columns.map(c => c.table_name))].map(name => ({ name, rows: sizes.find(s => s.name === name)?.about ?? null, columns: columns.filter(c => c.table_name === name).map(c => ({ name: c.column_name, type: c.data_type, required: c.required, points_to: keys.find(k => k.table_name === name && k.column_name === c.column_name)?.points_to || null })) }));
  const secret = String(process.env.JWT_SECRET || '');
  return { tables, size: db.bytes, version: db.version, running_since: new Date(started).toISOString(), refused,
    services: [
      { name: 'Sign-in secret', on: secret.length >= 16 && secret !== 'dev-secret', help: 'Set JWT_SECRET on the server.' },
      { name: 'Text messages', on: smsReady, help: 'Set AT_USERNAME and AT_API_KEY for shift messages and password codes.' },
      { name: 'Email', on: mailReady, help: 'Set EMAIL_HOST, EMAIL_USER and EMAIL_PASS for password codes and alerts.' },
      { name: 'USSD', on: ussdReady, help: 'Set USSD_KEY when you have a code from a provider.' },
      { name: 'AI help', on: aiReady, help: 'Set the AI key to use the AI features.' },
    ] };
}));
