import React, { useEffect, useMemo, useState } from 'react';
import { Guard } from '../types';
import { api } from '../services/api';
import { Badge, formatDate, formatTZS, humanize, Initial, Modal, notify, PageHeader, StatStrip, StatusBadge, statusLabel, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';
import PickPerson from './ui/PickPerson';

type InventoryItem = {
  id: string;
  company_id?: string | null;
  name: string;
  cost_per_unit: number;
  stock_quantity: number;
  condition?: 'new' | 'good' | 'fair' | 'better' | 'bad' | 'worse' | null;
};

type InventoryCustody = {
  id: string;
  guard_id: string;
  guard_name?: string | null;
  item_id: string;
  quantity: number;
  issued_at?: string;
  condition_at_issue?: 'new' | 'good' | 'fair' | 'better' | 'bad' | 'worse' | null;
};

type InventoryLog = {
  id: string;
  action: 'restock' | 'issue' | 'return';
  guard_id?: string | null;
  item_id: string;
  quantity: number;
  return_condition?: 'good' | 'damaged' | 'lost' | 'bad' | 'worse' | null;
  amount_owed?: number | null;
  created_at: string;
  item_name?: string | null;
  guard_name?: string | null;
  payment_status?: 'paid' | 'unpaid' | 'n/a' | null;
  paid_at?: string | null;
};

interface ProcurementDashboardProps {
  guards: Guard[];
  companyId?: string;
  onGuardChanged: (id: string, updates: Partial<Guard>) => void;
}

const ProcurementDashboard: React.FC<ProcurementDashboardProps> = ({ guards, companyId, onGuardChanged }) => {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [custody, setCustody] = useState<InventoryCustody[]>([]);
  const [logs, setLogs] = useState<InventoryLog[]>([]);
  const [tab, setTab] = useState<'overview' | 'issue' | 'return' | 'liability'>('overview');
  const [restockOpen, setRestockOpen] = useState(false);
  const [restockItem, setRestockItem] = useState<InventoryItem | null>(null);
  const [restockQty, setRestockQty] = useState<number>(0);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueGuardId, setIssueGuardId] = useState<string>('');
  const [issueRows, setIssueRows] = useState<Array<{ itemId: string; qty: number; condition: 'new' | 'good' | 'fair' }>>([{ itemId: '', qty: 1, condition: 'new' }]);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnGuardId, setReturnGuardId] = useState<string | null>(null);
  const [returnRows, setReturnRows] = useState<Array<{ custodyId: string, returnCondition: 'good' | 'damaged' | 'lost' | 'bad' | 'worse' }>>([]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<InventoryItem | null>(null);

  useEffect(() => {
    Promise.all([api.get<InventoryItem[]>(`/inventory/items${companyId ? `?company_id=${companyId}` : ''}`), api.get<InventoryCustody[]>(`/inventory/custody${companyId ? `?company_id=${companyId}` : ''}`), api.get<InventoryLog[]>(`/inventory/logs${companyId ? `?company_id=${companyId}` : ''}`)]).then(([i, c, l]) => {
      setItems(i.data || []); setCustody(c.data || []); setLogs(l.data || []); setLoading(false);
      const failed = i.error || c.error || l.error;
      if (failed) notify('error', `Stock did not load: ${failed}`);
    });
  }, [companyId]);
  // The server answers with the rows it changed, so the page shows exactly what was saved.
  const applyItems = (changed: InventoryItem[]) => setItems(prev => prev.map(i => [...changed].reverse().find(c => c.id === i.id) || i));

  const issuedWithNames = useMemo(() => {
    return custody.map(c => {
      const g = guards.find(x => x.id === c.guard_id);
      const it = items.find(x => x.id === c.item_id);
      return { custody: c, guardName: g?.full_name || c.guard_name || 'Deleted guard', itemName: it?.name || 'Deleted item', cost: it?.cost_per_unit || 0 };
    });
  }, [custody, guards, items]);

  const liabilityRows = useMemo(() => {
    const unpaidFilter = (x: string | null | undefined) => String(x || '').toLowerCase() === 'unpaid';
    return logs
      .filter(l => l.action === 'return' && (unpaidFilter(l.payment_status) || String(l.payment_status || '').toLowerCase() === 'paid'))
      .map(l => {
        const g = guards.find(x => x.id === l.guard_id);
        const it = items.find(x => x.id === l.item_id);
        const unit = it?.cost_per_unit || 0;
        const qty = l.quantity || 0;
        const amount = (l.amount_owed != null ? l.amount_owed : unit * qty) || 0;
        return { id: l.id, guardName: g?.full_name || l.guard_name || 'Deleted guard', itemName: it?.name || l.item_name || 'Deleted item', condition: l.return_condition, amount, payment_status: l.payment_status, paid_at: l.paid_at };
      });
  }, [logs, guards, items]);

  const issuedByGuard = useMemo(() => {
    const map = new Map<string, { guardId: string; guardName: string; items: Array<{ name: string; qty: number }>; total: number; names: Set<string> }>();
    for (const row of issuedWithNames) {
      const gid = row.custody.guard_id;
      const gname = row.guardName;
      const itemName = row.itemName;
      const qty = row.custody.quantity;
      const unit = row.cost || 0;
      const line = (unit || 0) * (qty || 0);
      if (!map.has(gid)) {
        map.set(gid, { guardId: gid, guardName: gname, items: [], total: 0, names: new Set() });
      }
      const entry = map.get(gid)!;
      entry.items.push({ name: itemName, qty });
      entry.total += line;
      entry.names.add(itemName);
    }
    return Array.from(map.values())
      .map(e => ({ guardId: e.guardId, guardName: e.guardName, items: e.items, total: e.total, distinctCount: e.names.size }))
      .sort((a, b) => a.guardName.localeCompare(b.guardName));
  }, [issuedWithNames]);
  const recentIssuesByGuard = useMemo(() => {
    const byGuard = new Map<string, Array<{ itemName: string; qty: number; created_at: string }>>();
    for (const l of logs) {
      if (l.action !== 'issue' || !l.guard_id) continue;
      const gId = l.guard_id;
      const item = items.find(i => i.id === l.item_id);
      const name = item?.name || 'Unknown';
      if (!byGuard.has(gId)) byGuard.set(gId, []);
      byGuard.get(gId)!.push({ itemName: name, qty: l.quantity, created_at: l.created_at });
    }
    const result = new Map<string, Array<{ itemName: string; qty: number; created_at: string }>>();
    for (const [gid, arr] of byGuard.entries()) {
      const sorted = arr
        .slice()
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 3);
      result.set(gid, sorted);
    }
    return result;
  }, [logs, items]);
  const eligibleGuards = useMemo(() => {
    return guards.filter(g => {
      const s = String((g as any)?.status || '').toLowerCase();
      return s === 'interviewing' || s === 'active';
    });
  }, [guards]);

  const openRestock = (item: InventoryItem) => { setRestockItem(item); setRestockQty(0); setRestockOpen(true); };

  const confirmRestock = async () => {
    if (!restockItem || restockQty <= 0) return notify('error', 'Enter how many you received.');
    setIsSyncing(true);
    const r = await api.post<any>(`/inventory/items/${restockItem.id}/restock`, { quantity: restockQty });
    setIsSyncing(false);
    if (!r.data) return notify('error', r.error || 'Not saved.');
    applyItems([r.data.item]); setLogs(prev => [r.data.log, ...prev]);
    notify('success', `${restockQty} ${restockItem.name} added. ${r.data.item.stock_quantity} now in stock.`);
    setRestockOpen(false); setRestockItem(null);
  };

  const confirmIssue = async () => {
    const rows = issueRows.filter(r => r.itemId && r.qty > 0);
    if (!issueGuardId || !rows.length) return notify('error', 'Choose a guard and at least one item.');
    setIsSyncing(true);
    const r = await api.post<any>('/inventory/issue', { guard_id: issueGuardId, items: rows.map(x => ({ item_id: x.itemId, quantity: x.qty, condition: x.condition })) });
    setIsSyncing(false);
    if (!r.data) return notify('error', r.error || 'Not saved.');
    applyItems(r.data.items); setCustody(prev => [...r.data.custody, ...prev]); setLogs(prev => [...r.data.logs, ...prev]);
    if (r.data.activated) onGuardChanged(issueGuardId, { status: 'active' });
    notify(r.data.activation_note ? 'warning' : 'success', r.data.activated ? 'Equipment issued and the guard is now active.' : r.data.activation_note || 'Equipment issued.');
    setIssueOpen(false); setIssueRows([{ itemId: '', qty: 1, condition: 'new' }]); setIssueGuardId('');
  };

  const confirmReturn = async () => {
    const rows = returnRows.filter(r => r.custodyId);
    if (!rows.length) return notify('error', 'Choose at least one item.');
    if (new Set(rows.map(r => r.custodyId)).size !== rows.length) return notify('error', 'The same item is listed twice.');
    setIsSyncing(true);
    const r = await api.post<any>('/inventory/return', { items: rows.map(x => ({ custody_id: x.custodyId, condition: x.returnCondition })) });
    setIsSyncing(false);
    if (!r.data) return notify('error', r.error || 'Not saved.');
    applyItems(r.data.items); setCustody(prev => prev.filter(c => !r.data.returned.includes(c.id))); setLogs(prev => [...r.data.logs, ...prev]);
    const owed = r.data.logs.reduce((n: number, l: InventoryLog) => n + Number(l.amount_owed || 0), 0);
    notify(owed ? 'warning' : 'success', owed ? `Returned. ${formatTZS(owed)} is owed for damaged or lost items.` : 'Returned to stock.');
    setReturnOpen(false); setReturnGuardId(null); setReturnRows([]);
  };

  const stockState = (i: InventoryItem) => (Number(i.stock_quantity) <= 0 ? 'out' : Number(i.stock_quantity) < 10 ? 'low' : 'ok');
  const STOCK: Record<string, string> = { out: 'Out of stock', low: 'Low (under 10)', ok: 'In stock' };
  const money = (n: number) => formatTZS(n);

  const itemFilter = useDataFilter<InventoryItem>(items, {
    id: 'stock',
    search: i => i.name,
    facets: [
      { key: 'stock', label: 'Stock level', get: stockState, format: v => STOCK[v], order: ['out', 'low', 'ok'] },
      { key: 'condition', label: 'Condition', get: i => i.condition || 'unknown', format: humanize },
    ],
    sorts: [
      { key: 'name', label: 'Name', get: i => i.name },
      { key: 'qty', label: 'In stock', get: i => Number(i.stock_quantity) },
      { key: 'cost', label: 'Unit cost', get: i => Number(i.cost_per_unit), desc: true },
      { key: 'value', label: 'Stock value', get: i => Number(i.stock_quantity) * Number(i.cost_per_unit), desc: true },
    ],
  });
  const itemColumns: Column<InventoryItem>[] = [
    { key: 'name', header: 'Item', sort: 'name', mobile: 'title', cell: i => <span className="font-semibold">{i.name}</span> },
    { key: 'qty', header: 'In stock', sort: 'qty', align: 'right', cell: i => <span className="inline-flex items-center gap-2">{stockState(i) !== 'ok' && <Badge tone={stockState(i) === 'out' ? 'bad' : 'warn'}>{stockState(i) === 'out' ? 'Out' : 'Low'}</Badge>}<span className="font-semibold">{i.stock_quantity}</span></span> },
    { key: 'condition', header: 'Condition', cell: i => humanize(i.condition) || 'Not recorded' },
    { key: 'cost', header: 'Unit cost', sort: 'cost', align: 'right', cell: i => money(i.cost_per_unit) },
    { key: 'value', header: 'Stock value', sort: 'value', align: 'right', cell: i => money(Number(i.stock_quantity) * Number(i.cost_per_unit)) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: i => <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(i)}>Correct</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => openRestock(i)}>Restock</button></div> },
  ];

  type Issued = (typeof issuedByGuard)[number];
  const issuedFilter = useDataFilter<Issued>(issuedByGuard, {
    id: 'issued',
    search: g => `${g.guardName} ${g.items.map(i => i.name).join(' ')}`,
    facets: [{ key: 'item', label: 'Item', get: g => g.items.map(i => i.name) }],
    sorts: [{ key: 'name', label: 'Name', get: g => g.guardName }, { key: 'total', label: 'Value held', get: g => g.total, desc: true }, { key: 'count', label: 'Number of items', get: g => g.distinctCount, desc: true }],
  });
  const issuedColumns: Column<Issued>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3"><Initial name={g.guardName} /><span className="font-semibold">{g.guardName}</span></div> },
    { key: 'items', header: 'Holding', cell: g => g.items.map(i => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(', ') },
    { key: 'recent', header: 'Last issued', className: 'hidden lg:table-cell', cell: g => { const r = recentIssuesByGuard.get(g.guardId)?.[0]; return r ? `${r.itemName}, ${formatDate(r.created_at)}` : <span className="text-slate-500">No recent issue</span>; } },
    { key: 'count', header: 'Items', sort: 'count', align: 'right', cell: g => g.distinctCount },
    { key: 'total', header: 'Value held', sort: 'total', align: 'right', cell: g => money(g.total) },
  ];

  type Held = (typeof issuedWithNames)[number];
  const heldFilter = useDataFilter<Held>(issuedWithNames, {
    id: 'custody',
    search: r => `${r.guardName} ${r.itemName}`,
    facets: [{ key: 'item', label: 'Item', get: r => r.itemName }, { key: 'guard', label: 'Guard', get: r => r.guardName }],
    date: { label: 'Issued', get: r => r.custody.issued_at },
    sorts: [{ key: 'date', label: 'Date issued', get: r => r.custody.issued_at, desc: true }, { key: 'guard', label: 'Guard', get: r => r.guardName }, { key: 'item', label: 'Item', get: r => r.itemName }],
  });
  const startReturn = (c: InventoryCustody) => { setReturnGuardId(c.guard_id); setReturnRows([{ custodyId: c.id, returnCondition: 'good' }]); setReturnOpen(true); };
  const heldColumns: Column<Held>[] = [
    { key: 'item', header: 'Item', sort: 'item', mobile: 'title', cell: r => <span className="font-semibold">{r.itemName}</span> },
    { key: 'guard', header: 'Guard', sort: 'guard', cell: r => r.guardName },
    { key: 'qty', header: 'Quantity', align: 'right', cell: r => r.custody.quantity },
    { key: 'condition', header: 'Condition when issued', cell: r => humanize(r.custody.condition_at_issue) || 'Not recorded' },
    { key: 'date', header: 'Issued', sort: 'date', cell: r => formatDate(r.custody.issued_at) || 'Not recorded' },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => <button type="button" className="btn btn-secondary btn-sm" onClick={() => startReturn(r.custody)}>Return</button> },
  ];

  type Owed = (typeof liabilityRows)[number];
  const owedFilter = useDataFilter<Owed>(liabilityRows, {
    id: 'liability',
    search: r => `${r.guardName} ${r.itemName}`,
    facets: [
      { key: 'paid', label: 'Payment', get: r => r.payment_status || 'unpaid', format: statusLabel },
      { key: 'condition', label: 'Condition', get: r => r.condition, format: humanize },
      { key: 'item', label: 'Item', get: r => r.itemName },
    ],
    sorts: [{ key: 'amount', label: 'Amount', get: r => r.amount, desc: true }, { key: 'guard', label: 'Guard', get: r => r.guardName }, { key: 'item', label: 'Item', get: r => r.itemName }],
  });
  const markPaid = async (id: string) => {
    const r = await api.patch<InventoryLog>(`/inventory/logs/${id}`, { payment_status: 'paid' });
    if (!r.data) return notify('error', r.error || 'Not saved.');
    setLogs(prev => prev.map(l => (l.id === id ? { ...l, payment_status: 'paid', paid_at: r.data!.paid_at } : l)));
    notify('success', 'Marked as paid.');
  };
  const owedColumns: Column<Owed>[] = [
    { key: 'guard', header: 'Guard', sort: 'guard', mobile: 'title', cell: r => <div className="flex items-center gap-3"><Initial name={r.guardName} /><span className="font-semibold">{r.guardName}</span></div> },
    { key: 'item', header: 'Item', sort: 'item', cell: r => r.itemName },
    { key: 'condition', header: 'Returned as', cell: r => humanize(r.condition) || 'Not recorded' },
    { key: 'amount', header: 'Amount', sort: 'amount', align: 'right', cell: r => <span className="font-semibold">{money(r.amount)}</span> },
    { key: 'paid', header: 'Payment', cell: r => <StatusBadge status={r.payment_status || 'unpaid'} /> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => r.payment_status !== 'paid' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => markPaid(r.id)}>Mark as paid</button> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Procurement" description="Stock, equipment held by guards and money owed for losses.">
        <button type="button" className="btn btn-secondary" onClick={() => { setReturnGuardId(null); setReturnRows([]); setReturnOpen(true); }}>Return items</button>
        <button type="button" className="btn btn-primary" onClick={() => setIssueOpen(true)}>Issue equipment</button>
      </PageHeader>
      <StatStrip items={[
        { label: 'Stock value', value: <span className="text-2xl sm:text-[2rem]">{money(items.reduce((n, i) => n + Number(i.stock_quantity) * Number(i.cost_per_unit), 0))}</span> },
        { label: 'Low or out of stock', value: items.filter(i => stockState(i) !== 'ok').length, note: `of ${items.length} items` },
        { label: 'Items with guards', value: custody.reduce((n, c) => n + Number(c.quantity || 0), 0), note: `${issuedByGuard.length} guards` },
        { label: 'Owed for losses', value: <span className="text-2xl sm:text-[2rem]">{money(liabilityRows.filter(r => r.payment_status !== 'paid').reduce((n, r) => n + Number(r.amount), 0))}</span> },
      ]} />
      <Tabs label="Procurement section" value={tab} onChange={setTab} items={[
        { id: 'overview', label: 'Stock', count: items.length }, { id: 'issue', label: 'Issued by guard', count: issuedByGuard.length },
        { id: 'return', label: 'Held items', count: issuedWithNames.length }, { id: 'liability', label: 'Losses', count: liabilityRows.length },
      ]} />

      {tab === 'overview' && <>
        <FilterBar f={itemFilter} placeholder="Search item" onExport={() => exportCsv('stock', ['Item', 'In stock', 'Condition', 'Unit cost (TZS)', 'Stock value (TZS)'], itemFilter.filtered.map(i => [i.name, Number(i.stock_quantity), humanize(i.condition), Number(i.cost_per_unit), Number(i.stock_quantity) * Number(i.cost_per_unit)]))} />
        <DataTable f={itemFilter} columns={itemColumns} rowKey={i => i.id} noun="items" emptyTitle={loading ? 'Loading stock' : 'No stock recorded'} emptyHint="Use Stock In to record your first delivery." />
      </>}
      {tab === 'issue' && <>
        <FilterBar f={issuedFilter} placeholder="Search guard or item" onExport={() => exportCsv('issued-by-guard', ['Guard', 'Holding', 'Items', 'Value (TZS)'], issuedFilter.filtered.map(g => [g.guardName, g.items.map(i => `${i.name} x${i.qty}`).join('; '), g.distinctCount, g.total]))} />
        <DataTable f={issuedFilter} columns={issuedColumns} rowKey={g => g.guardId} noun="guards" emptyTitle="Nothing issued yet" emptyHint="Issue equipment to a guard to see it here." />
      </>}
      {tab === 'return' && <>
        <FilterBar f={heldFilter} placeholder="Search guard or item" onExport={() => exportCsv('held-items', ['Item', 'Guard', 'Quantity', 'Condition when issued', 'Issued'], heldFilter.filtered.map(r => [r.itemName, r.guardName, r.custody.quantity, humanize(r.custody.condition_at_issue), formatDate(r.custody.issued_at)]))} />
        <DataTable f={heldFilter} columns={heldColumns} rowKey={r => r.custody.id} noun="items" emptyTitle="No items held by guards" />
      </>}
      {tab === 'liability' && <>
        <FilterBar f={owedFilter} placeholder="Search guard or item" onExport={() => exportCsv('losses', ['Guard', 'Item', 'Returned as', 'Amount (TZS)', 'Payment'], owedFilter.filtered.map(r => [r.guardName, r.itemName, humanize(r.condition), Number(r.amount), statusLabel(r.payment_status)]))} />
        <DataTable f={owedFilter} columns={owedColumns} rowKey={r => r.id} noun="losses" emptyTitle="Nothing owed" emptyHint="Damaged or lost items that still need paying for are listed here." />
      </>}

      {restockOpen && restockItem && <Modal title={`Restock ${restockItem.name}`} description={`${restockItem.stock_quantity} in stock now`} onClose={() => setRestockOpen(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setRestockOpen(false)}>Cancel</button><button type="button" className="btn btn-primary" disabled={isSyncing || restockQty <= 0} onClick={confirmRestock}>Add to stock</button></>}>
        <label className="block"><span className="field-label">How many did you receive?</span><input type="number" min={1} className="field" value={restockQty || ''} onChange={e => setRestockQty(Math.floor(Number(e.target.value)) || 0)} /></label></Modal>}

      {issueOpen && <Modal title="Issue equipment" size="md" description="A guard waiting to start becomes active once they have a site and their equipment." onClose={() => setIssueOpen(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setIssueOpen(false)}>Cancel</button><button type="button" className="btn btn-primary" onClick={confirmIssue} disabled={isSyncing || !issueGuardId || !issueRows.some(r => r.itemId)}>{isSyncing ? 'Saving' : 'Issue equipment'}</button></>}>
        <div className="space-y-5">
          <PickPerson options={eligibleGuards.map(g => ({ id: g.id, label: g.full_name, detail: `${statusLabel(g.status)}${g.phone ? `, ${g.phone}` : ''}` }))} value={issueGuardId} onPick={setIssueGuardId} placeholder="Search guard" max={8} />
          {issueRows.map((row, idx) => { const set = (p: object) => setIssueRows(prev => prev.map((r, i) => (i === idx ? { ...r, ...p } : r))); const left = items.find(i => i.id === row.itemId)?.stock_quantity; return (
            <fieldset key={idx} className="grid grid-cols-2 sm:grid-cols-[minmax(0,2fr)_6rem_8rem_auto] gap-3 items-end">
              <label className="col-span-2 sm:col-span-1"><span className="field-label">Item</span><select className="field" value={row.itemId} onChange={e => set({ itemId: e.target.value })}><option value="">Choose an item</option>{items.map(i => <option key={i.id} value={i.id} disabled={i.stock_quantity <= 0}>{i.name} ({i.stock_quantity} left)</option>)}</select></label>
              <label><span className="field-label">Quantity</span><input type="number" min={1} max={left || undefined} className="field" value={row.qty || ''} onChange={e => set({ qty: Math.floor(Number(e.target.value)) || 0 })} /></label>
              <label><span className="field-label">Condition</span><select className="field" value={row.condition} onChange={e => set({ condition: e.target.value })}><option value="new">New</option><option value="good">Good</option><option value="fair">Fair</option></select></label>
              <button type="button" className="btn btn-ghost" disabled={issueRows.length === 1} onClick={() => setIssueRows(prev => prev.filter((_, i) => i !== idx))}>Remove</button>
              {left !== undefined && row.qty > left && <p role="alert" className="col-span-full text-red-700 text-[15px]">Only {left} left in stock.</p>}
            </fieldset>); })}
          <button type="button" className="btn btn-secondary" onClick={() => setIssueRows(prev => [...prev, { itemId: '', qty: 1, condition: 'new' }])}>Add another item</button>
        </div></Modal>}

      {returnOpen && <Modal title="Return items" size="md" onClose={() => setReturnOpen(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setReturnOpen(false)}>Cancel</button><button type="button" className="btn btn-primary" onClick={confirmReturn} disabled={isSyncing || !returnRows.some(r => r.custodyId)}>{isSyncing ? 'Saving' : 'Save return'}</button></>}>
        <div className="space-y-4">
          <label className="block"><span className="field-label">Guard</span><select className="field" value={returnGuardId || ''} onChange={e => { const id = e.target.value; setReturnGuardId(id || null); setReturnRows(custody.filter(c => c.guard_id === id).map(c => ({ custodyId: c.id, returnCondition: 'good' }))); }}><option value="">Choose a guard</option>{issuedByGuard.map(g => <option key={g.guardId} value={g.guardId}>{g.guardName}</option>)}</select></label>
          {returnRows.map((row, idx) => { const c = custody.find(x => x.id === row.custodyId), item = items.find(i => i.id === c?.item_id), bad = !['good'].includes(row.returnCondition); return (
            <div key={row.custodyId || idx} className="grid grid-cols-[minmax(0,1fr)_9rem_auto] gap-3 items-center border-t border-slate-200 pt-3">
              <p><span className="font-medium">{c?.quantity} {item?.name || 'item'}</span><span className="block text-sm text-slate-600">Given {formatDate(c?.issued_at)}{bad && item ? `. Charge ${formatTZS(Number(item.cost_per_unit) * (c?.quantity || 0))}` : ''}</span></p>
              <select aria-label={`Condition of ${item?.name}`} className="field" value={row.returnCondition} onChange={e => setReturnRows(prev => prev.map((r, i) => (i === idx ? { ...r, returnCondition: e.target.value as any } : r)))}><option value="good">Good</option><option value="damaged">Damaged</option><option value="lost">Lost</option></select>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReturnRows(prev => prev.filter((_, i) => i !== idx))}>Keep with guard</button>
            </div>); })}
        </div></Modal>}

      {editing && <CorrectModal item={editing} onClose={() => setEditing(null)} onSaved={i => { applyItems([i]); setEditing(null); }} />}
    </div>
  );
};

const CorrectModal: React.FC<{ item: InventoryItem; onClose: () => void; onSaved: (i: InventoryItem) => void }> = ({ item, onClose, onSaved }) => {
  const [v, setV] = useState({ name: item.name, stock_quantity: String(item.stock_quantity), cost_per_unit: String(item.cost_per_unit) });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = await api.patch<InventoryItem>(`/inventory/items/${item.id}`, { name: v.name, stock_quantity: Number(v.stock_quantity), cost_per_unit: Number(v.cost_per_unit) }); setBusy(false); if (!r.data) return notify('error', r.error || 'Not saved.'); notify('success', 'Item corrected.'); onSaved(r.data); };
  return <Modal title="Correct this item" description="Use this after a stock count. The change is kept in the activity log." onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="correct" className="btn btn-primary" disabled={busy}>Save</button></>}>
    <form id="correct" onSubmit={save} className="grid grid-cols-2 gap-4"><label className="col-span-2"><span className="field-label">Name</span><input required className="field" value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></label><label><span className="field-label">In stock</span><input required type="number" min={0} className="field" value={v.stock_quantity} onChange={e => setV({ ...v, stock_quantity: e.target.value })} /></label><label><span className="field-label">Unit cost (TZS)</span><input required type="number" min={0} className="field" value={v.cost_per_unit} onChange={e => setV({ ...v, cost_per_unit: e.target.value })} /></label></form></Modal>;
};

export default ProcurementDashboard;
