import crypto from 'crypto';
import { Router } from 'express';
import { fail, isUuid, one, q, route, text, tx, uuidOrNull } from './db.js';
import { roomForGuard } from './company.js';
import { allow, companyFor, forgetAccount, record, requireAuth } from './auth.js';

export const inventory = Router();
inventory.use(requireAuth);
const STORE = allow('super_admin', 'system_hr', 'company_admin', 'procurement');
const CONDITIONS = ['new', 'good', 'fair', 'better', 'bad', 'worse', 'damaged', 'lost'];
const condition = (v, fallback) => (CONDITIONS.includes(String(v || '').toLowerCase()) ? String(v).toLowerCase() : fallback);
const count = v => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= 100000 ? n : fail(400, 'Quantity must be a whole number above 0.'); };
const log = (t, l) => t.one('INSERT INTO inventory_logs (id, action, company_id, guard_id, item_id, item_name, quantity, return_condition, amount_owed, payment_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
  [crypto.randomUUID(), l.action, l.company_id, l.guard_id || null, l.item_id, l.item_name, l.quantity, l.return_condition || null, l.amount_owed ?? null, l.payment_status || null]);
const needCompany = (req, v) => companyFor(req, v) || fail(400, 'Choose a company.');

inventory.get('/inventory/items', STORE, route(req => q('SELECT * FROM inventory_items WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY name', [companyFor(req, req.query.company_id)])));
inventory.get('/inventory/custody', STORE, route(req => q('SELECT c.*, g.full_name AS guard_name FROM inventory_custody c LEFT JOIN guards g ON g.id = c.guard_id WHERE ($1::uuid IS NULL OR c.company_id = $1) ORDER BY c.issued_at DESC NULLS LAST', [companyFor(req, req.query.company_id)])));
inventory.get('/inventory/logs', STORE, route(req => q('SELECT l.*, g.full_name AS guard_name FROM inventory_logs l LEFT JOIN guards g ON g.id = l.guard_id WHERE ($1::uuid IS NULL OR l.company_id = $1) ORDER BY l.created_at DESC LIMIT 10000', [companyFor(req, req.query.company_id)])));
/** What the signed-in guard is holding and has returned. */
inventory.get('/inventory/mine', allow('guard', 'applicant'), route(async req => {
  const [held, returned] = await Promise.all([
    q('SELECT c.id, c.quantity, c.issued_at, c.condition_at_issue, i.name, i.cost_per_unit FROM inventory_custody c LEFT JOIN inventory_items i ON i.id::text = c.item_id::text WHERE c.guard_id = $1 ORDER BY c.issued_at DESC', [req.user.id]),
    q("SELECT l.id, l.quantity, l.return_condition, l.amount_owed, l.payment_status, l.created_at, COALESCE(i.name, l.item_name) AS name FROM inventory_logs l LEFT JOIN inventory_items i ON i.id::text = l.item_id::text WHERE l.guard_id = $1 AND l.action = 'return' ORDER BY l.created_at DESC", [req.user.id]),
  ]);
  return { held, returned };
}));

inventory.post('/inventory/stock-in', STORE, route(async req => {
  const company_id = needCompany(req, req.body?.company_id);
  const rows = (Array.isArray(req.body?.items) ? req.body.items : []).filter(i => text(i?.name)).slice(0, 200).map(i => ({ name: text(i.name, 120), quantity: count(i.qty ?? i.quantity), cost: Math.max(0, Number(i.unitCost ?? i.unit_price) || 0), condition: condition(i.condition, 'good') }));
  if (!rows.length) fail(400, 'Add at least one item with a name and quantity.');
  const items = await tx(async t => {
    const out = [];
    for (const r of rows) {
      await t.q('SELECT pg_advisory_xact_lock(hashtext($1))', [company_id + r.name.toLowerCase()]);
      const had = await t.one('SELECT id FROM inventory_items WHERE company_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1', [company_id, r.name]);
      const item = had
        ? await t.one('UPDATE inventory_items SET stock_quantity = stock_quantity + $2, cost_per_unit = CASE WHEN $3::numeric > 0 THEN $3::numeric ELSE cost_per_unit END, condition = $4, updated_at = now() WHERE id = $1 RETURNING *', [had.id, r.quantity, r.cost, r.condition])
        : await t.one('INSERT INTO inventory_items (id, company_id, name, stock_quantity, cost_per_unit, condition) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [crypto.randomUUID(), company_id, r.name, r.quantity, r.cost, r.condition]);
      await log(t, { action: 'stock_in', company_id, item_id: item.id, item_name: item.name, quantity: r.quantity, return_condition: r.condition, amount_owed: r.cost });
      out.push(item);
    }
    return out;
  });
  record(req, 'Received stock', { entity: 'stock', detail: rows.map(r => `${r.quantity} ${r.name}`).join(', '), company_id });
  return { ok: true, items };
}));

const itemFor = async (t, req, id) => {
  const i = await t.one('SELECT * FROM inventory_items WHERE id::text = $1 FOR UPDATE', [String(id)]);
  return i && (['super_admin', 'system_hr'].includes(req.user.role) || i.company_id === req.user.company_id) ? i : fail(404, 'Item not found.', 'not_found');
};
inventory.post('/inventory/items/:id/restock', STORE, route(async req => {
  const n = count(req.body?.quantity);
  const r = await tx(async t => {
    const i = await itemFor(t, req, req.params.id);
    const item = await t.one('UPDATE inventory_items SET stock_quantity = stock_quantity + $2, updated_at = now() WHERE id = $1 RETURNING *', [i.id, n]);
    return { item, log: await log(t, { action: 'restock', company_id: i.company_id, item_id: i.id, item_name: i.name, quantity: n }) };
  });
  record(req, 'Restocked', { entity: 'stock', id: r.item.id, detail: `${n} ${r.item.name}`, company_id: r.item.company_id });
  return r;
}));
inventory.patch('/inventory/items/:id', STORE, route(async req => {
  const b = req.body || {};
  return tx(async t => {
    const i = await itemFor(t, req, req.params.id);
    const stock = b.stock_quantity === undefined ? i.stock_quantity : Number.isInteger(Number(b.stock_quantity)) && Number(b.stock_quantity) >= 0 ? Number(b.stock_quantity) : fail(400, 'Stock must be 0 or more.');
    const item = await t.one('UPDATE inventory_items SET name = $2, cost_per_unit = $3, stock_quantity = $4, condition = $5, updated_at = now() WHERE id = $1 RETURNING *', [i.id, text(b.name, 120) || i.name, b.cost_per_unit === undefined ? i.cost_per_unit : Math.max(0, Number(b.cost_per_unit) || 0), stock, condition(b.condition, i.condition)]);
    record(req, 'Corrected stock item', { entity: 'stock', id: i.id, detail: `${item.name}: ${i.stock_quantity} to ${stock}`, company_id: i.company_id });
    return item;
  });
}));

/** Issues every item in one step: either all of it is saved or none of it. */
inventory.post('/inventory/issue', STORE, route(async req => {
  const b = req.body || {}, rows = (Array.isArray(b.items) ? b.items : []).filter(i => i?.item_id).slice(0, 50);
  if (!isUuid(b.guard_id) || !rows.length) fail(400, 'Choose a guard and at least one item.');
  const r = await tx(async t => {
    const g = await t.one('SELECT * FROM guards WHERE id = $1 FOR UPDATE', [b.guard_id]);
    const all = ['super_admin', 'system_hr'].includes(req.user.role);
    if (!g?.company_id || (!all && g.company_id !== req.user.company_id)) fail(404, 'This guard does not work for your company.', 'not_found');
    const out = { items: [], custody: [], logs: [], activated: false, activation_note: null };
    for (const row of [...rows].sort((a, z) => String(a.item_id).localeCompare(String(z.item_id)))) {
      const n = count(row.quantity ?? row.qty), i = await itemFor(t, req, row.item_id);
      if (i.company_id !== g.company_id) fail(400, 'That item belongs to another company.');
      if (i.stock_quantity < n) fail(409, `Only ${i.stock_quantity} ${i.name} left in stock.`, 'not_enough_stock');
      out.items.push(await t.one('UPDATE inventory_items SET stock_quantity = stock_quantity - $2, updated_at = now() WHERE id = $1 RETURNING *', [i.id, n]));
      out.custody.push(await t.one('INSERT INTO inventory_custody (company_id, guard_id, item_id, quantity, issued_at, condition_at_issue) VALUES ($1,$2,$3,$4,now(),$5) RETURNING *', [g.company_id, g.id, i.id, n, condition(row.condition, 'good')]));
      out.logs.push(await log(t, { action: 'issue', company_id: g.company_id, guard_id: g.id, item_id: i.id, item_name: i.name, quantity: n, payment_status: 'n/a' }));
    }
    if (g.status === 'interviewing') {
      if (g.current_site_id && g.assigned_supervisor_id) { await roomForGuard(t, g.company_id); await t.q("UPDATE guards SET status = 'active', hired_at = COALESCE(hired_at, now()), updated_at = now() WHERE id = $1", [g.id]); out.activated = true; }
      else out.activation_note = 'Equipment issued. HR still needs to choose a site and supervisor before this guard is active.';
    }
    out.name = g.full_name; out.company_id = g.company_id;
    return out;
  });
  forgetAccount(b.guard_id);
  record(req, 'Issued equipment', { entity: 'guard', id: b.guard_id, detail: `${r.name}: ${r.logs.map(l => `${l.quantity} ${l.item_name}`).join(', ')}`, company_id: r.company_id });
  return r;
}));

inventory.post('/inventory/return', STORE, route(async req => {
  const rows = (Array.isArray(req.body?.items) ? req.body.items : []).filter(i => isUuid(i?.custody_id)).slice(0, 50);
  if (!rows.length) fail(400, 'Choose at least one item to return.');
  const r = await tx(async t => {
    const out = { items: [], returned: [], logs: [] };
    for (const row of rows) {
      const c = await t.one('DELETE FROM inventory_custody WHERE id = $1 RETURNING *', [row.custody_id]);
      if (!c) fail(409, 'One of these items was already returned.', 'conflict');
      const i = await itemFor(t, req, c.item_id), state = condition(row.condition, 'good');
      const usable = ['new', 'good', 'better', 'fair'].includes(state);
      out.items.push(usable ? await t.one('UPDATE inventory_items SET stock_quantity = stock_quantity + $2, updated_at = now() WHERE id = $1 RETURNING *', [i.id, c.quantity]) : i);
      out.logs.push(await log(t, { action: 'return', company_id: c.company_id, guard_id: c.guard_id, item_id: i.id, item_name: i.name, quantity: c.quantity, return_condition: state, amount_owed: usable ? 0 : Number(i.cost_per_unit || 0) * c.quantity, payment_status: usable ? 'n/a' : 'unpaid' }));
      out.returned.push(c.id);
    }
    return out;
  });
  record(req, 'Returned equipment', { entity: 'guard', id: r.logs[0].guard_id, detail: r.logs.map(l => `${l.quantity} ${l.item_name} (${l.return_condition})`).join(', '), company_id: r.logs[0].company_id });
  return r;
}));

inventory.patch('/inventory/logs/:id', STORE, route(async req => {
  const all = ['super_admin', 'system_hr'].includes(req.user.role);
  const l = await one("UPDATE inventory_logs SET payment_status = 'paid', amount_paid = amount_owed, paid_at = now() WHERE id::text = $1 AND payment_status = 'unpaid' AND ($2::boolean OR company_id = $3) RETURNING *", [String(req.params.id), all, uuidOrNull(req.user.company_id)]);
  if (!l) fail(404, 'No unpaid charge found.', 'not_found');
  record(req, 'Marked a loss as paid', { entity: 'guard', id: l.guard_id, detail: `${l.item_name || 'Item'}, TZS ${Number(l.amount_owed || 0).toLocaleString('en-US')}`, company_id: l.company_id });
  return l;
}));
