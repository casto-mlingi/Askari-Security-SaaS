import { Router } from 'express';
import { day, fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { allow, companyFor, record, requireAuth } from './auth.js';
import { today } from './field.js';
import { overtimeMonth } from './rules.js';

export const finance = Router();
finance.use(requireAuth);
const PAY = allow('super_admin', 'company_admin', 'hr_officer', 'finance');
const BILL = allow('super_admin', 'company_admin', 'finance');
const needCompany = (req, v) => companyFor(req, v) || fail(400, 'Choose a company.', 'choose_company');
const money = (v, name = 'Amount') => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 && n <= 1e11 ? Math.round(n) : fail(400, `${name} must be 0 or more.`); };
const monthOf = v => (/^20\d{2}-(0[1-9]|1[0-2])$/.test(String(v || '')) ? String(v) : fail(400, 'Choose a month.'));
const mine = (req, r, what) => (r && (req.user.role === 'super_admin' || r.company_id === req.user.company_id) ? r : fail(404, `${what} not found.`, 'not_found'));
const byId = async (req, table, id, what) => mine(req, isUuid(id) ? await one(`SELECT * FROM ${table} WHERE id = $1`, [id]) : null, what);

// ---- Company details used on invoices and pay ----
/** Mainland Tanzania, unchanged by the Finance Act 2026. Each company can change them. */
export const RULES = { nssf_employee: 10, nssf_employer: 10, sdl: 3.5, sdl_from: 10, wcf: 0.5, deduct_absence: true, work_days: 26, equipment_cap: 25, paye: [[270000, 8], [520000, 20], [760000, 25], [1000000, 30]] };
const rulesOf = c => ({ ...RULES, ...(c?.pay_rules || {}) });
const DETAILS = 'id, name, contact_email, address, phone, tin, vrn, bank_details, charges_vat, pay_rules, plan, max_guards, monthly_fee, paid_until';
finance.get('/finance/company', PAY, route(async req => {
  const c = await one(`SELECT ${DETAILS} FROM companies WHERE id = $1`, [needCompany(req, req.query.company_id)]);
  return c ? { ...c, pay_rules: rulesOf(c) } : fail(404, 'Company not found.', 'not_found');
}));
finance.patch('/finance/company', BILL, route(async req => {
  const b = req.body || {}, id = needCompany(req, b.company_id);
  let rules = null;
  if (b.pay_rules) {
    const r = b.pay_rules, pct = (k, max = 100) => { const n = Number(r[k]); return Number.isFinite(n) && n >= 0 && n <= max ? n : fail(400, 'Every rate must be from 0 to 100.'); };
    const bands = (Array.isArray(r.paye) ? r.paye : []).map(x => [Number(x?.[0]), Number(x?.[1])]);
    if (bands.some((x, i) => !(x[0] >= 0) || !(x[1] >= 0 && x[1] <= 100) || (i && x[0] <= bands[i - 1][0]))) fail(400, 'PAYE bands must go up in order, with rates from 0 to 100.');
    rules = { nssf_employee: pct('nssf_employee'), nssf_employer: pct('nssf_employer'), sdl: pct('sdl'), sdl_from: Math.round(pct('sdl_from', 1000)), wcf: pct('wcf'), deduct_absence: !!r.deduct_absence, work_days: Math.min(31, Math.max(1, Math.round(pct('work_days', 31)))), equipment_cap: pct('equipment_cap'), paye: bands };
  }
  const has = k => Object.prototype.hasOwnProperty.call(b, k), now = await one('SELECT * FROM companies WHERE id = $1', [id]);
  if (!now) fail(404, 'Company not found.', 'not_found');
  const v = k => (has(k) ? text(b[k], 500) : now[k]);
  const c = await one(`UPDATE companies SET address=$2, phone=$3, tin=$4, vrn=$5, bank_details=$6, charges_vat=$7, pay_rules=COALESCE($8, pay_rules), updated_at=now() WHERE id=$1 RETURNING ${DETAILS}`,
    [id, v('address'), v('phone'), v('tin'), v('vrn'), v('bank_details'), has('charges_vat') ? !!b.charges_vat : now.charges_vat, rules]);
  record(req, rules ? 'Changed pay rules' : 'Changed company details', { entity: 'company', id, company_id: id });
  return { ...c, pay_rules: rulesOf(c) };
}));

// ---- Clients ----
const CLIENT = ['name', 'contact_name', 'phone', 'email', 'address', 'tin', 'vrn'];
finance.get('/clients', BILL, route(async req => {
  const c = needCompany(req, req.query.company_id);
  const [clients, sites] = await Promise.all([
    q(`SELECT c.*, COALESCE(i.owed, 0) AS owed, COALESCE(i.overdue, 0) AS overdue FROM clients c LEFT JOIN (SELECT client_id, SUM(total - paid) AS owed, SUM(total - paid) FILTER (WHERE due_date < $2) AS overdue FROM invoices WHERE status = 'sent' GROUP BY client_id) i ON i.client_id = c.id WHERE c.company_id = $1 ORDER BY c.name`, [c, today()]),
    q(`SELECT s.id, s.name, s.client_id, s.rate_per_guard, COALESCE(p.n, 0)::int AS posts, COALESCE(g.n, 0)::int AS guards FROM sites s
      LEFT JOIN (SELECT site_id, SUM(guards_needed) AS n FROM site_posts GROUP BY site_id) p ON p.site_id = s.id LEFT JOIN (SELECT current_site_id, COUNT(*) AS n FROM guards WHERE status = 'active' GROUP BY current_site_id) g ON g.current_site_id = s.id WHERE s.company_id = $1 ORDER BY s.name`, [c]),
  ]);
  return { clients, sites };
}));
/** Saves the client together with the sites they pay for and the price at each. */
async function saveClient(req, had) {
  const b = req.body || {}, company_id = had?.company_id || needCompany(req, b.company_id);
  const v = CLIENT.map(k => (b[k] === undefined && had ? had[k] : text(b[k], 300)));
  if (!v[0]) fail(400, 'Enter the client\'s name.');
  if (v[3] && !/^\S+@\S+\.\S+$/.test(v[3])) fail(400, 'Enter a valid email.');
  const row = await tx(async t => {
    const r = had ? await t.one('UPDATE clients SET name=$2, contact_name=$3, phone=$4, email=$5, address=$6, tin=$7, vrn=$8, is_active=$9, updated_at=now() WHERE id=$1 RETURNING *', [had.id, ...v, typeof b.is_active === 'boolean' ? b.is_active : had.is_active])
      : await t.one('INSERT INTO clients (company_id, name, contact_name, phone, email, address, tin, vrn) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [company_id, ...v]);
    if (Array.isArray(b.sites)) {
      await t.q('UPDATE sites SET client_id = NULL WHERE client_id = $1', [r.id]);
      for (const s of b.sites.slice(0, 500)) {
        const ok = isUuid(s?.id) && await t.one('UPDATE sites SET client_id = $2, rate_per_guard = $3 WHERE id = $1 AND company_id = $4 AND client_id IS NULL RETURNING id', [s.id, r.id, s.rate_per_guard === '' || s.rate_per_guard == null ? null : money(s.rate_per_guard, 'The price'), company_id]);
        if (!ok) fail(409, 'One of these sites already belongs to another client.', 'conflict');
      }
    }
    return r;
  });
  record(req, had ? 'Edited client' : 'Added client', { entity: 'client', id: row.id, detail: row.name, company_id });
  return row;
}
finance.post('/clients', BILL, route(async (req, res) => { const r = await saveClient(req, null); res.status(201); return r; }));
finance.patch('/clients/:id', BILL, route(async req => saveClient(req, await byId(req, 'clients', req.params.id, 'Client'))));
finance.delete('/clients/:id', BILL, route(async req => {
  const c = await byId(req, 'clients', req.params.id, 'Client');
  if (await one('SELECT 1 AS x FROM invoices WHERE client_id = $1 LIMIT 1', [c.id])) fail(409, 'This client has invoices. Mark them as a past client instead.', 'conflict');
  await tx(async t => { await t.q('UPDATE sites SET client_id = NULL WHERE client_id = $1', [c.id]); await t.q('DELETE FROM clients WHERE id = $1', [c.id]); });
  record(req, 'Deleted client', { entity: 'client', id: c.id, detail: c.name, company_id: c.company_id });
  return { ok: true };
}));

// ---- Invoices ----
const INVOICE = `SELECT i.*, c.name AS client_name, c.address AS client_address, c.tin AS client_tin, c.vrn AS client_vrn, c.contact_name, c.email AS client_email, (i.status = 'sent' AND i.due_date < $1::date) AS overdue,
  (SELECT COALESCE(json_agg(p ORDER BY p.paid_on, p.created_at), '[]') FROM invoice_payments p WHERE p.invoice_id = i.id) AS payments FROM invoices i JOIN clients c ON c.id = i.client_id`;
const invoiceRow = id => one(`${INVOICE} WHERE i.id = $2`, [today(), id]);
finance.get('/invoices', BILL, route(req => q(`${INVOICE} WHERE i.company_id = $2 ORDER BY i.issue_date DESC, i.number DESC LIMIT 5000`, [today(), needCompany(req, req.query.company_id)])));
const linesOf = raw => {
  const lines = (Array.isArray(raw) ? raw : []).slice(0, 200).map(l => ({ text: text(l?.text, 300) || fail(400, 'Every line needs a description.'), qty: money(l.qty, 'Quantity'), price: money(l.price, 'Price') }));
  return lines.length ? lines : fail(400, 'Add at least one line.');
};
const totals = (lines, rate) => { const subtotal = lines.reduce((n, l) => n + l.qty * l.price, 0), vat = Math.round(subtotal * rate / 100); return { subtotal, vat, total: subtotal + vat }; };
async function addInvoice(t, company, v) {
  await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`invoice${company.id}`]);
  const year = v.issue_date.slice(0, 4), last = await t.one("SELECT MAX(substring(number from '\\d+$')::int) AS n FROM invoices WHERE company_id = $1 AND number LIKE $2", [company.id, `INV-${year}-%`]);
  const s = totals(v.lines, v.vat_rate);
  return t.one('INSERT INTO invoices (company_id, client_id, number, month, issue_date, due_date, lines, vat_rate, subtotal, vat, total, notes) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12) RETURNING *',
    [company.id, v.client_id, `INV-${year}-${String((last?.n || 0) + 1).padStart(4, '0')}`, v.month || null, v.issue_date, v.due_date, JSON.stringify(v.lines), v.vat_rate, s.subtotal, s.vat, s.total, v.notes || null]);
}
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monthName = m => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** One draft for every client with a price, for guards promised at each of their sites. Never makes a second one for the same month. */
finance.post('/invoices/monthly', BILL, route(async req => {
  const b = req.body || {}, month = monthOf(b.month), company = await one('SELECT * FROM companies WHERE id = $1', [needCompany(req, b.company_id)]);
  const out = await tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`monthly${company.id}`]);
    const sites = await t.q(`SELECT s.name, s.client_id, s.rate_per_guard, c.name AS client, COALESCE((SELECT SUM(guards_needed) FROM site_posts WHERE site_id = s.id), 0)::int AS posts, (SELECT COUNT(*) FROM guards WHERE current_site_id = s.id AND status = 'active')::int AS guards,
      EXISTS (SELECT 1 FROM invoices i WHERE i.client_id = c.id AND i.month = $2 AND i.status <> 'void') AS done FROM sites s JOIN clients c ON c.id = s.client_id WHERE s.company_id = $1 AND c.is_active ORDER BY c.name, s.name`, [company.id, month]);
    const made = [], skipped = [], groups = new Map();
    for (const s of sites) groups.set(s.client_id, [...(groups.get(s.client_id) || []), s]);
    for (const [client_id, list] of groups) {
      if (list[0].done) { skipped.push({ client: list[0].client, why: 'Already has an invoice for this month' }); continue; }
      const lines = list.filter(s => s.rate_per_guard > 0 && (s.posts || s.guards)).map(s => ({ text: `Guarding at ${s.name}, ${monthName(month)}`, qty: s.posts || s.guards, price: Math.round(s.rate_per_guard) }));
      if (!lines.length) { skipped.push({ client: list[0].client, why: 'No price, or no guards set for their sites' }); continue; }
      made.push(await addInvoice(t, company, { client_id, month, issue_date: today(), due_date: addDays(today(), 30), lines, vat_rate: company.charges_vat ? 18 : 0 }));
    }
    return { made: made.length, skipped };
  });
  if (out.made) record(req, 'Made monthly invoices', { entity: 'invoice', detail: `${out.made} for ${monthName(month)}`, company_id: company.id });
  return out;
}));
finance.post('/invoices', BILL, route(async (req, res) => {
  const b = req.body || {}, client = await byId(req, 'clients', b.client_id, 'Client'), company = await one('SELECT * FROM companies WHERE id = $1', [client.company_id]);
  const issue_date = day(b.issue_date) || today(), due_date = day(b.due_date) || addDays(issue_date, 30);
  if (due_date < issue_date) fail(400, 'The due date is before the invoice date.');
  const i = await tx(t => addInvoice(t, company, { client_id: client.id, issue_date, due_date, lines: linesOf(b.lines), vat_rate: company.charges_vat ? 18 : 0, notes: text(b.notes, 1000) }));
  record(req, 'Made invoice', { entity: 'invoice', id: i.id, detail: `${i.number}, ${client.name}`, company_id: i.company_id });
  res.status(201);
  return invoiceRow(i.id);
}));
finance.patch('/invoices/:id', BILL, route(async req => {
  const b = req.body || {}, i = await byId(req, 'invoices', req.params.id, 'Invoice');
  if (b.status) {
    const from = { sent: ['draft'], void: ['draft', 'sent'], draft: ['sent'] }[b.status] || fail(400, 'Choose sent, draft or void.');
    if (!from.includes(i.status)) fail(409, `An invoice that is ${i.status} cannot be changed to ${b.status}.`, 'conflict');
    if (b.status !== 'sent' && i.paid > 0) fail(409, 'Money has been recorded on this invoice. Remove the payments first.', 'conflict');
    await q('UPDATE invoices SET status = $2, updated_at = now() WHERE id = $1', [i.id, b.status]);
    record(req, `Marked invoice as ${b.status}`, { entity: 'invoice', id: i.id, detail: i.number, company_id: i.company_id });
  } else {
    if (i.status !== 'draft') fail(409, 'This invoice has been sent. Change it back to a draft first.', 'conflict');
    const lines = linesOf(b.lines ?? i.lines), rate = b.charge_vat === undefined ? i.vat_rate : b.charge_vat ? 18 : 0, s = totals(lines, rate), issue = day(b.issue_date) || i.issue_date, due = day(b.due_date) || i.due_date;
    if (due < issue) fail(400, 'The due date is before the invoice date.');
    await q('UPDATE invoices SET lines=$2::jsonb, vat_rate=$3, subtotal=$4, vat=$5, total=$6, issue_date=$7, due_date=$8, notes=$9, updated_at=now() WHERE id=$1', [i.id, JSON.stringify(lines), rate, s.subtotal, s.vat, s.total, issue, due, b.notes === undefined ? i.notes : text(b.notes, 1000)]);
  }
  return invoiceRow(i.id);
}));
const settle = (t, id) => t.q("UPDATE invoices SET paid = p.n, status = CASE WHEN p.n >= total THEN 'paid' ELSE 'sent' END, updated_at = now() FROM (SELECT COALESCE(SUM(amount), 0) AS n FROM invoice_payments WHERE invoice_id = $1) p WHERE id = $1", [id]);
finance.post('/invoices/:id/payments', BILL, route(async req => {
  const i = await byId(req, 'invoices', req.params.id, 'Invoice'), amount = money(req.body?.amount) || fail(400, 'Enter the amount received.');
  await tx(async t => {
    const now = await t.one('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [i.id]);
    if (now.status !== 'sent') fail(409, now.status === 'paid' ? 'This invoice is already paid.' : 'Mark the invoice as sent first.', 'conflict');
    if (amount > now.total - now.paid) fail(400, `Only TZS ${(now.total - now.paid).toLocaleString('en-US')} is still owed.`);
    await t.q('INSERT INTO invoice_payments (invoice_id, amount, paid_on, method, reference, recorded_by) VALUES ($1,$2,$3,$4,$5,$6)', [i.id, amount, day(req.body.paid_on) || today(), text(req.body.method, 40), text(req.body.reference, 100), req.user.full_name]);
    await settle(t, i.id);
  });
  record(req, 'Recorded payment', { entity: 'invoice', id: i.id, detail: `${i.number}, TZS ${amount.toLocaleString('en-US')}`, company_id: i.company_id });
  return invoiceRow(i.id);
}));
finance.delete('/invoices/:id/payments/:payment', BILL, route(async req => {
  const i = await byId(req, 'invoices', req.params.id, 'Invoice');
  await tx(async t => { if (!(await t.one('DELETE FROM invoice_payments WHERE id = $1 AND invoice_id = $2 RETURNING id', [uuidOrNull(req.params.payment), i.id]))) fail(404, 'Payment not found.', 'not_found'); await settle(t, i.id); });
  record(req, 'Removed payment', { entity: 'invoice', id: i.id, detail: i.number, company_id: i.company_id });
  return invoiceRow(i.id);
}));

// ---- Payroll ----
export const payeOn = (taxable, bands) => Math.round(bands.reduce((sum, [from, rate], i) => sum + Math.max(0, Math.min(taxable, bands[i + 1]?.[0] ?? Infinity) - from) * rate / 100, 0));
/** Works out one payslip. Every figure on the page comes from here. */
export function payslip(p, r) {
  const basic = Math.round(p.salary * Math.min(1, p.days_employed / p.days_in_month));
  const absence = r.deduct_absence ? Math.min(basic, Math.round(p.salary / r.work_days * p.days_absent)) : 0;
  const gross = basic - absence + Number(p.overtime || 0) + p.additions, nssf = Math.round(gross * r.nssf_employee / 100), paye = payeOn(gross - nssf, r.paye);
  let left = Math.max(0, gross - nssf - paye), cap = Math.min(left, Math.floor(gross * r.equipment_cap / 100));
  const charges = p.charges.map(c => { const amount = Math.min(c.owed, cap); cap -= amount; return { ...c, amount }; }).filter(c => c.amount > 0 || c.owed > 0);
  const equipment = charges.reduce((n, c) => n + c.amount, 0);
  if (p.deductions > left - equipment) fail(400, `The deductions for ${p.name} are more than their pay.`);
  return { ...p, basic, absence, gross, nssf, paye, charges, equipment, net: left - equipment - p.deductions };
}
const SLIP = ['run_id', 'guard_id', 'name', 'job', 'nssf_number', 'bank_account', 'salary', 'days_in_month', 'days_employed', 'days_worked', 'days_absent', 'additions', 'deductions', 'charges', 'note', 'basic', 'absence', 'overtime', 'overtime_hours', 'gross', 'nssf', 'paye', 'equipment', 'net'];
const put = (t, p) => t.one(p.id ? `UPDATE payslips SET ${SLIP.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${SLIP.length + 1} RETURNING *` : `INSERT INTO payslips (${SLIP.join(', ')}) VALUES (${SLIP.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
  [...SLIP.map(k => (k === 'charges' ? JSON.stringify(p.charges) : p[k] ?? (k.startsWith('overtime') ? 0 : null))), ...(p.id ? [p.id] : [])]);
const daysIn = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate();

/** Days on post and days missed for everyone employed in a month. */
const timesheet = (t, company, month) => t.q(`
  WITH span AS (SELECT ($2 || '-01')::date AS a, (($2 || '-01')::date + interval '1 month' - interval '1 day')::date AS z),
  jobs AS (SELECT e.guard_id, SUM(LEAST(COALESCE(e.ended_on, z), z) - GREATEST(e.started_on, a) + 1)::int AS days, (array_agg(e.salary ORDER BY e.started_on DESC))[1] AS salary, bool_and(e.ended_on IS NOT NULL AND e.ended_on <= z) AS has_left
    FROM employments e, span WHERE e.company_id = $1 AND e.started_on <= z AND COALESCE(e.ended_on, z) >= a GROUP BY e.guard_id),
  shifts AS (SELECT r.guard_id, COUNT(*)::int AS planned, COUNT(*) FILTER (WHERE r.status = 'absent')::int AS absent, COUNT(*) FILTER (WHERE r.status = 'on_leave')::int AS on_leave,
      COUNT(*) FILTER (WHERE r.status NOT IN ('absent','on_leave') AND (r.status = 'present' OR EXISTS (SELECT 1 FROM attendance_logs l WHERE l.guard_id = r.guard_id AND l.site_id = r.site_id AND l.status = 'present' AND l.checked_in_at BETWEEN r.shift_date::timestamptz - interval '8 hours' AND r.shift_date::timestamptz + interval '30 hours')))::int AS worked,
      COUNT(*) FILTER (WHERE r.shift_date < $3::date)::int AS past
    FROM rosters r, span WHERE r.company_id = $1 AND r.shift_date BETWEEN a AND z GROUP BY r.guard_id)
  SELECT g.id, g.full_name, g.nssf_number, g.bank_account_number, s.name AS site_name, j.days, j.salary, j.has_left, COALESCE(x.planned, 0) AS planned, COALESCE(x.worked, 0) AS worked, COALESCE(x.absent, 0) AS absent, COALESCE(x.on_leave, 0) AS on_leave, GREATEST(0, COALESCE(x.past - x.worked - x.absent - x.on_leave, 0)) AS unrecorded
  FROM jobs j JOIN guards g ON g.id = j.guard_id LEFT JOIN shifts x ON x.guard_id = g.id LEFT JOIN sites s ON s.id = g.current_site_id AND s.company_id = $1 ORDER BY g.full_name`, [company, month, today()]);
finance.get('/timesheet', PAY, route(req => timesheet({ q }, needCompany(req, req.query.company_id), monthOf(req.query.month))));

const runFull = async id => {
  const [run, slips] = await Promise.all([one('SELECT * FROM payroll_runs WHERE id = $1', [id]), q('SELECT * FROM payslips WHERE run_id = $1 ORDER BY (guard_id IS NULL), name', [id])]);
  const sum = k => slips.reduce((n, s) => n + Number(s[k]), 0), gross = sum('gross'), r = run.rules, people = slips.filter(s => s.gross > 0).length;
  const employer_nssf = Math.round(gross * r.nssf_employer / 100), sdl = people >= r.sdl_from ? Math.round(gross * r.sdl / 100) : 0, wcf = Math.round(gross * r.wcf / 100);
  return { ...run, slips, totals: { people, gross, nssf: sum('nssf'), paye: sum('paye'), equipment: sum('equipment'), deductions: sum('deductions'), net: sum('net'), employer_nssf, sdl, wcf, cost: gross + employer_nssf + sdl + wcf } };
};
finance.get('/payroll', PAY, route(req => q(`SELECT r.*, COUNT(p.id)::int AS people, COALESCE(SUM(p.gross), 0) AS gross, COALESCE(SUM(p.net), 0) AS net FROM payroll_runs r LEFT JOIN payslips p ON p.run_id = r.id WHERE r.company_id = $1 GROUP BY r.id ORDER BY r.month DESC`, [needCompany(req, req.query.company_id)])));
/** A guard's own payslips, once the run is approved. */
finance.get('/payroll/mine', allow('guard', 'applicant'), route(req => q(`SELECT p.*, r.month, r.status, r.paid_on, c.name AS company_name FROM payslips p JOIN payroll_runs r ON r.id = p.run_id JOIN companies c ON c.id = r.company_id WHERE p.guard_id = $1 AND r.status <> 'draft' ORDER BY r.month DESC LIMIT 36`, [req.user.id])));
finance.get('/payroll/:id', PAY, route(async req => runFull((await byId(req, 'payroll_runs', req.params.id, 'Payroll')).id)));

/** Fills a draft from employment, shifts and equipment. Doing it again keeps what people typed. */
async function fill(t, run) {
  const days = daysIn(run.month), people = await timesheet(t, run.company_id, run.month), had = await t.q('SELECT * FROM payslips WHERE run_id = $1', [run.id]);
  const owed = await t.q("SELECT id::text, guard_id, item_name, (amount_owed - COALESCE(amount_paid, 0)) AS owed FROM inventory_logs WHERE company_id = $1 AND action = 'return' AND payment_status = 'unpaid' AND amount_owed > COALESCE(amount_paid, 0) ORDER BY created_at", [run.company_id]);
  const ot = await overtimeMonth(run.company_id, run.month, t), extra = new Map();
  if (ot.rules.on) for (const d of ot.rows) if (d.status === 'approved') { const x = extra.get(d.guard_id) || { hours: 0, pay: 0 }; x.hours += d.hours; x.pay += d.pay + d.night_pay; extra.set(d.guard_id, x); }
  for (const g of people) {
    const old = had.find(s => s.guard_id === g.id);
    await put(t, payslip({ ...(old || {}), run_id: run.id, guard_id: g.id, name: g.full_name, job: 'Security guard', nssf_number: g.nssf_number, bank_account: g.bank_account_number, salary: Number(g.salary || 0), days_in_month: days, days_employed: Math.min(days, g.days), days_worked: g.worked, days_absent: g.absent, overtime: extra.get(g.id)?.pay || 0, overtime_hours: extra.get(g.id)?.hours || 0, additions: old?.additions || 0, deductions: old?.deductions || 0, note: old?.note, charges: owed.filter(o => o.guard_id === g.id).map(o => ({ id: o.id, name: o.item_name, owed: Number(o.owed) })) }, run.rules));
  }
  await t.q('DELETE FROM payslips WHERE run_id = $1 AND guard_id IS NOT NULL AND NOT (guard_id = ANY($2))', [run.id, people.map(p => p.id)]);
  return had.length;
}
finance.post('/payroll', PAY, route(async (req, res) => {
  const b = req.body || {}, company_id = needCompany(req, b.company_id), month = monthOf(b.month);
  if (month > today().slice(0, 7)) fail(400, 'That month has not started.');
  const c = await one('SELECT * FROM companies WHERE id = $1', [company_id]);
  const run = await tx(async t => {
    await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [`payroll${company_id}`]);
    if (await t.one('SELECT 1 AS x FROM payroll_runs WHERE company_id = $1 AND month = $2', [company_id, month])) fail(409, 'This month already has a payroll.', 'conflict');
    const r = await t.one('INSERT INTO payroll_runs (company_id, month, rules) VALUES ($1,$2,$3::jsonb) RETURNING *', [company_id, month, JSON.stringify(rulesOf(c))]);
    await fill(t, r);
    // Office staff were typed in by hand, so carry them over from the month before.
    const before = await t.one('SELECT id FROM payroll_runs WHERE company_id = $1 AND month < $2 ORDER BY month DESC LIMIT 1', [company_id, month]);
    const days = daysIn(month);
    for (const s of before ? await t.q('SELECT * FROM payslips WHERE run_id = $1 AND guard_id IS NULL', [before.id]) : []) await put(t, payslip({ ...s, id: undefined, run_id: r.id, days_in_month: days, days_employed: days, days_worked: 0, days_absent: 0, overtime: 0, overtime_hours: 0, additions: 0, deductions: 0, note: null, charges: [] }, r.rules));
    return r;
  });
  record(req, 'Started payroll', { entity: 'payroll', id: run.id, detail: monthName(month), company_id });
  res.status(201);
  return runFull(run.id);
}));
const draft = async (req, t) => { const r = await byId(req, 'payroll_runs', req.params.id, 'Payroll'), now = await t.one('SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE', [r.id]); return now.status === 'draft' ? now : fail(409, 'This payroll is approved, so it cannot change.', 'conflict'); };
finance.post('/payroll/:id/refresh', PAY, route(async req => {
  const id = await tx(async t => { const r = await draft(req, t), c = await t.one('SELECT * FROM companies WHERE id = $1', [r.company_id]); r.rules = rulesOf(c); await t.q('UPDATE payroll_runs SET rules = $2::jsonb WHERE id = $1', [r.id, JSON.stringify(r.rules)]);
    await fill(t, r); for (const s of await t.q('SELECT * FROM payslips WHERE run_id = $1 AND guard_id IS NULL', [r.id])) await put(t, payslip(s, r.rules)); return r.id; });
  return runFull(id);
}));
finance.put('/payroll/:id/slips/:slip', PAY, route(async req => {
  const b = req.body || {};
  const id = await tx(async t => {
    const r = await draft(req, t), isNew = req.params.slip === 'new', days = daysIn(r.month);
    const s = isNew ? { run_id: r.id, guard_id: null, days_in_month: days, days_employed: days, days_worked: 0, days_absent: 0, charges: [], salary: 0, additions: 0, deductions: 0 } : await t.one('SELECT * FROM payslips WHERE id = $1 AND run_id = $2', [uuidOrNull(req.params.slip), r.id]) || fail(404, 'Payslip not found.', 'not_found');
    const count = (k, max) => (b[k] === undefined ? s[k] : Number.isInteger(Number(b[k])) && Number(b[k]) >= 0 && Number(b[k]) <= max ? Number(b[k]) : fail(400, `Days must be from 0 to ${max}.`));
    const n = { ...s, additions: b.additions === undefined ? s.additions : money(b.additions, 'Extra pay'), deductions: b.deductions === undefined ? s.deductions : money(b.deductions, 'Other deductions'), days_absent: count('days_absent', days), days_employed: count('days_employed', days), note: b.note === undefined ? s.note : text(b.note, 300) };
    if (!s.guard_id) Object.assign(n, { name: text(b.name ?? s.name, 120) || fail(400, 'Enter the name.'), job: text(b.job ?? s.job, 80), salary: money(b.salary ?? s.salary, 'Salary'), nssf_number: text(b.nssf_number ?? s.nssf_number, 40), bank_account: text(b.bank_account ?? s.bank_account, 60) });
    else if (b.salary !== undefined && Number(b.salary) !== Number(s.salary)) { // one salary everywhere: the guard's record is changed with it
      n.salary = money(b.salary, 'Salary');
      await t.q('UPDATE guards SET agreed_salary = $2, updated_at = now() WHERE id = $1 AND company_id = $3', [s.guard_id, n.salary, r.company_id]);
      await t.q('UPDATE employments SET salary = $2 WHERE id = (SELECT id FROM employments WHERE guard_id = $1 AND company_id = $3 ORDER BY started_on DESC LIMIT 1)', [s.guard_id, n.salary, r.company_id]);
    }
    await put(t, payslip(n, r.rules));
    return r.id;
  });
  return runFull(id);
}));
finance.delete('/payroll/:id/slips/:slip', PAY, route(async req => {
  const id = await tx(async t => { const r = await draft(req, t); if (!(await t.one('DELETE FROM payslips WHERE id = $1 AND run_id = $2 AND guard_id IS NULL RETURNING id', [uuidOrNull(req.params.slip), r.id]))) fail(400, 'Only people you added by hand can be removed.'); return r.id; });
  return runFull(id);
}));
finance.patch('/payroll/:id', BILL, route(async req => {
  const to = req.body?.status, r = await byId(req, 'payroll_runs', req.params.id, 'Payroll');
  await tx(async t => {
    const now = await t.one('SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE', [r.id]);
    if (to === 'approved' && now.status === 'draft') {
      const none = await t.one('SELECT COUNT(*)::int AS n FROM payslips WHERE run_id = $1 AND salary = 0', [r.id]), any = await t.one('SELECT 1 AS x FROM payslips WHERE run_id = $1 LIMIT 1', [r.id]);
      if (!any) fail(400, 'There is nobody to pay yet.');
      if (none.n) fail(400, `${none.n} ${none.n === 1 ? 'person has' : 'people have'} no salary. Enter it first.`);
      await t.q("UPDATE payroll_runs SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1", [r.id, req.user.full_name]);
    } else if (to === 'draft' && now.status === 'approved') await t.q("UPDATE payroll_runs SET status = 'draft', approved_by = NULL, approved_at = NULL WHERE id = $1", [r.id]);
    else if (to === 'paid' && now.status === 'approved') {
      await t.q("UPDATE payroll_runs SET status = 'paid', paid_on = $2 WHERE id = $1", [r.id, day(req.body.paid_on) || today()]);
      // What was taken from pay also comes off the equipment debt, so nobody is charged twice.
      for (const s of await t.q("SELECT charges FROM payslips WHERE run_id = $1 AND equipment > 0", [r.id])) for (const c of s.charges) if (c.amount > 0) await t.q("UPDATE inventory_logs SET amount_paid = LEAST(amount_owed, COALESCE(amount_paid, 0) + $2), payment_status = CASE WHEN COALESCE(amount_paid, 0) + $2 >= amount_owed THEN 'paid' ELSE payment_status END, paid_at = CASE WHEN COALESCE(amount_paid, 0) + $2 >= amount_owed THEN now() ELSE paid_at END WHERE id::text = $1 AND payment_status = 'unpaid'", [c.id, c.amount]);
    } else fail(409, `A payroll that is ${now.status} cannot be changed to ${to}.`, 'conflict');
  });
  record(req, to === 'paid' ? 'Marked payroll as paid' : to === 'approved' ? 'Approved payroll' : 'Reopened payroll', { entity: 'payroll', id: r.id, detail: monthName(r.month), company_id: r.company_id });
  return runFull(r.id);
}));
finance.delete('/payroll/:id', BILL, route(async req => {
  const r = await byId(req, 'payroll_runs', req.params.id, 'Payroll');
  if (!(await one("DELETE FROM payroll_runs WHERE id = $1 AND status = 'draft' RETURNING id", [r.id]))) fail(409, 'Only a draft can be deleted.', 'conflict');
  record(req, 'Deleted draft payroll', { entity: 'payroll', id: r.id, detail: monthName(r.month), company_id: r.company_id });
  return { ok: true };
}));

// ---- What each company pays AMINI ----
const SA = allow('super_admin');
finance.get('/plans', SA, route(() => q(`SELECT c.id, c.name, c.is_active, c.plan, c.max_guards, c.monthly_fee, c.paid_until, (SELECT COUNT(*)::int FROM guards g WHERE g.company_id = c.id AND g.status = 'active') AS guards,
  (SELECT COALESCE(json_agg(p ORDER BY p.paid_on DESC, p.created_at DESC), '[]') FROM company_payments p WHERE p.company_id = c.id) AS payments FROM companies c ORDER BY c.name`)));
finance.patch('/plans/:id', SA, route(async req => {
  const b = req.body || {}, limit = b.max_guards === '' || b.max_guards == null ? null : money(b.max_guards, 'The guard limit');
  const c = await one('UPDATE companies SET plan = $2, max_guards = $3, monthly_fee = $4, paid_until = $5, updated_at = now() WHERE id = $1 RETURNING id, name', [uuidOrNull(req.params.id), text(b.plan, 60), limit, b.monthly_fee === '' || b.monthly_fee == null ? null : money(b.monthly_fee, 'The fee'), day(b.paid_until)]);
  if (!c) fail(404, 'Company not found.', 'not_found');
  record(req, 'Changed company plan', { entity: 'company', id: c.id, detail: c.name, company_id: c.id });
  return { ok: true };
}));
finance.post('/plans/:id/payments', SA, route(async req => {
  const b = req.body || {}, months = Number(b.months);
  if (!Number.isInteger(months) || months < 1 || months > 36) fail(400, 'Months must be from 1 to 36.');
  const amount = money(b.amount) || fail(400, 'Enter the amount received.'), paid_on = day(b.paid_on) || today();
  const c = await tx(async t => {
    const c = await t.one('SELECT * FROM companies WHERE id = $1 FOR UPDATE', [uuidOrNull(req.params.id)]);
    if (!c) fail(404, 'Company not found.', 'not_found');
    const from = c.paid_until && c.paid_until > today() ? c.paid_until : today();
    const { until } = await t.one("SELECT ($1::date + ($2 || ' months')::interval)::date AS until", [from, String(months)]);
    await t.q('INSERT INTO company_payments (company_id, amount, months, paid_on, paid_until, reference, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [c.id, amount, months, paid_on, until, text(b.reference, 100), req.user.full_name]);
    await t.q('UPDATE companies SET paid_until = $2 WHERE id = $1', [c.id, until]);
    return c;
  });
  record(req, 'Recorded company payment', { entity: 'company', id: c.id, detail: `${c.name}, TZS ${amount.toLocaleString('en-US')}`, company_id: c.id });
  return { ok: true };
}));
