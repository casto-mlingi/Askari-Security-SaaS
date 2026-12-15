import React, { useEffect, useMemo, useState } from 'react';
import { Guard } from '../types';
import { api } from '../services/api';
import { Badge, formatDate, formatTZS, humanize, Initial, PageHeader, StatStrip, StatusBadge, statusLabel, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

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
  payment_status?: 'paid' | 'unpaid' | 'n/a' | null;
  paid_at?: string | null;
};

interface ProcurementDashboardProps {
  guards: Guard[];
  companyId?: string;
  equipment?: any[];
  onIssueKit?: (guardId: string, itemQuantities: Record<string, number>, signature: string) => void;
}

const ProcurementDashboard: React.FC<ProcurementDashboardProps> = ({ guards, companyId }) => {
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

  const returnGuardCustody = useMemo(() => {
    return custody.filter(c => c.guard_id === returnGuardId);
  }, [custody, returnGuardId]);
  const [isSyncing, setIsSyncing] = useState(false);
  const issueDraftKey = useMemo(() => `procurement_issue_draft:${companyId || 'anon'}`, [companyId]);
  const restockDraftKey = useMemo(() => `procurement_restock_qty:${companyId || 'anon'}`, [companyId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(issueDraftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { issueGuardId?: string; issueRows?: Array<{ itemId: string; qty: number; condition?: 'new' | 'good' | 'fair' }> };
        if (parsed && Array.isArray(parsed.issueRows)) {
          setIssueRows(parsed.issueRows.map(r => ({ itemId: r.itemId, qty: r.qty, condition: r.condition || 'new' })));
        }
        if (parsed && typeof parsed.issueGuardId === 'string') {
          setIssueGuardId(parsed.issueGuardId);
        }
      }
    } catch {}
  }, [issueDraftKey]);

  useEffect(() => {
    try {
      const payload = { issueGuardId, issueRows };
      localStorage.setItem(issueDraftKey, JSON.stringify(payload));
    } catch {}
  }, [issueGuardId, issueRows, issueDraftKey]);

  useEffect(() => {
    try {
      if (restockItem?.id) {
        const raw = localStorage.getItem(`${restockDraftKey}:${restockItem.id}`);
        if (raw) {
          const qty = Number(JSON.parse(raw));
          if (!Number.isNaN(qty)) setRestockQty(qty);
        }
      }
    } catch {}
  }, [restockItem, restockDraftKey]);

  useEffect(() => {
    try {
      if (restockItem?.id) {
        localStorage.setItem(`${restockDraftKey}:${restockItem.id}`, JSON.stringify(restockQty));
      }
    } catch {}
  }, [restockItem, restockQty, restockDraftKey]);

  useEffect(() => {
    const load = async () => {
      let itemsFinal: any[] = [];
      let custodyData: any[] = [];
      let logsData: any[] = [];
      try {
        const TENANT_COMPANY_ID = 'f2ffa67e-c5fc-4cb5-a81f-7cb0074eff4b';
        let effectiveCompanyId = companyId || TENANT_COMPANY_ID;
        if (!companyId) {
          try {
            const parsed = JSON.parse(localStorage.getItem('amini_user') || 'null');
            effectiveCompanyId = parsed?.company_id || TENANT_COMPANY_ID;
          } catch {
            effectiveCompanyId = TENANT_COMPANY_ID;
          }
        }
        const itemsRes = await api.get('/inventory/items?company_id=' + effectiveCompanyId);
        itemsFinal = (itemsRes.data as any[]) || [];
        const custodyRes = await api.get('/inventory/custody?company_id=' + effectiveCompanyId);
        custodyData = (custodyRes.data as any[]) || [];
        const logsRes = await api.get('/inventory/logs?company_id=' + effectiveCompanyId);
        logsData = (logsRes.data as any[]) || []
      } catch (e) {
        itemsFinal = itemsFinal || [];
        custodyData = custodyData || [];
        logsData = logsData || [];
      }
      const allowedGuardIds = new Set((guards || []).map(g => g.id));
      const filteredCustody = (custodyData || []).filter(c => allowedGuardIds.has(c.guard_id));
      const filteredLogs = (logsData || []).filter(l => !l.guard_id || allowedGuardIds.has(l.guard_id));
      setItems(itemsFinal || []);
      setCustody(filteredCustody || []);
      setLogs(filteredLogs || []);
    };
    load();
  }, [companyId, guards]);

  const issuedWithNames = useMemo(() => {
    return custody.map(c => {
      const g = guards.find(x => x.id === c.guard_id);
      const it = items.find(x => x.id === c.item_id);
      return { custody: c, guardName: g?.full_name || 'Unknown', itemName: it?.name || 'Unknown', cost: it?.cost_per_unit || 0 };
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
        return { id: l.id, guardName: g?.full_name || 'Unknown Guard', itemName: it?.name || 'Unknown Item', condition: l.return_condition, amount, payment_status: l.payment_status, paid_at: l.paid_at };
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

  const guardsWithCustody = useMemo(() => {
    const guardsMap = new Map<string, Guard>();
    for (const c of custody) {
      if (!guardsMap.has(c.guard_id)) {
        const g = guards.find(x => x.id === c.guard_id);
        if (g) guardsMap.set(g.id, g);
      }
    }
    return Array.from(guardsMap.values()).sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [custody, guards]);
  const hiredCount = useMemo(() => eligibleGuards.length, [eligibleGuards]);
  const openRestock = (item: InventoryItem) => {
    setRestockItem(item);
    setRestockQty(0);
    setRestockOpen(true);
  };

  const confirmRestock = async () => {
    console.log('🚀 Action Started: confirmRestock');
    if (!restockItem || restockQty <= 0) {
      console.warn('❌ Validation Failed:', 'Missing restockItem or invalid restockQty', { restockItem, restockQty });
      return;
    }
    console.log('📦 Payload:', { itemId: restockItem.id, addQty: restockQty });
    setIsSyncing(true);
    const newQty = restockItem.stock_quantity + restockQty;
    await api.patch('/inventory/items/' + restockItem.id, { stock_quantity: newQty });
    await api.post('/inventory/logs', {
      action: 'restock',
      company_id: companyId,
      item_id: restockItem.id,
      quantity: restockQty,
      created_at: new Date().toISOString(),
    });
    setItems(prev => prev.map(i => i.id === restockItem.id ? { ...i, stock_quantity: newQty } : i));
    setLogs(prev => [{ id: `log-${Date.now()}`, action: 'restock', item_id: restockItem.id, quantity: restockQty, created_at: new Date().toISOString() } as InventoryLog, ...prev]);
    setIsSyncing(false);
    setRestockOpen(false);
    setRestockItem(null);
    setRestockQty(0);
    try {
      if (restockItem?.id) {
        localStorage.removeItem(`${restockDraftKey}:${restockItem.id}`);
      }
    } catch {}
  };

  const confirmIssue = async () => {
    console.log('🚀 Action Started: confirmIssue');
    const rows = issueRows.filter(r => r.itemId && r.qty > 0);
    if (!issueGuardId || rows.length === 0) {
      console.warn('❌ Validation Failed:', 'Missing issueGuardId or no valid rows', { issueGuardId, issueRows });
      return;
    }
    const TENANT_COMPANY_ID = 'f2ffa67e-c5fc-4cb5-a81f-7cb0074eff4b';
    let effectiveCompanyId = TENANT_COMPANY_ID;
    try {
      const parsed = JSON.parse(localStorage.getItem('amini_user') || 'null');
      effectiveCompanyId = parsed?.company_id || TENANT_COMPANY_ID;
    } catch {
      effectiveCompanyId = TENANT_COMPANY_ID;
    }
    console.log('📦 Payload:', { issueGuardId, rows: rows.map(r => ({ ...r, company_id: effectiveCompanyId })), companyId: effectiveCompanyId });
    setIsSyncing(true);
    for (const row of rows) {
      const item = items.find(i => i.id === row.itemId);
      const qtyNum = parseInt(String(row.qty), 10) || 0;
      if (!item || qtyNum > item.stock_quantity) {
        setIsSyncing(false);
        return;
      }
      const newQty = item.stock_quantity - qtyNum;
      await api.patch('/inventory/items/' + item.id, { stock_quantity: newQty });
      console.log('Final Payload with Company ID:', { company_id: effectiveCompanyId, guard_id: issueGuardId, item_id: item.id, quantity: qtyNum, condition_at_issue: row.condition });
      const inserted = await api.post('/inventory/custody', {
        company_id: effectiveCompanyId,
        guard_id: issueGuardId,
        item_id: item.id,
        quantity: qtyNum,
        issued_at: new Date().toISOString(),
        condition_at_issue: row.condition,
      });
      console.log('Final Payload with Company ID:', { company_id: effectiveCompanyId, guard_id: issueGuardId, item_id: item.id, quantity: qtyNum, action: 'issue', payment_status: 'n/a' });
      await api.post('/inventory/logs', {
        action: 'issue',
        company_id: effectiveCompanyId,
        guard_id: issueGuardId,
        item_id: item.id,
        quantity: qtyNum,
        payment_status: 'n/a',
        created_at: new Date().toISOString(),
      });
      setItems(prev => prev.map(i => i.id === item.id ? { ...i, stock_quantity: newQty } : i));
      if (inserted.data) setCustody(prev => [inserted.data as any, ...prev]);
      setLogs(prev => [{ id: `log-${Date.now()}`, action: 'issue', guard_id: issueGuardId, item_id: item.id, quantity: qtyNum, payment_status: 'n/a', created_at: new Date().toISOString() } as InventoryLog, ...prev]);
    }
    try {
      const selectedGuard = guards.find(g => g.id === issueGuardId);
      const s = String((selectedGuard as any)?.status || '').toLowerCase();
      if (s === 'interviewing') {
        await api.patch('/guards/' + issueGuardId, { status: 'active' });
        (window as any).showNotification?.('success', 'Tools issued and guard activated.');
      } else {
        (window as any).showNotification?.('success', 'Tools issued.');
      }
    } catch (e) {
      console.error('Activation failed', e);
      (window as any).showNotification?.('error', 'Issued tools saved. Activation skipped or failed.');
    }
    setIsSyncing(false);
    setIssueOpen(false);
    setIssueRows([{ itemId: '', qty: 1, condition: 'new' }]);
    setIssueGuardId('');
    try {
      localStorage.removeItem(issueDraftKey);
    } catch {}
  };

  const confirmReturn = async () => {
    console.log('🚀 Action Started: confirmReturn');
    const validRows = returnRows.filter(r => r.custodyId);
    if (!returnGuardId || validRows.length === 0) {
      console.warn('❌ Validation Failed:', 'Missing returnGuardId or valid returnRows', { returnGuardId, returnRows });
      return;
    }

    const TENANT_COMPANY_ID = 'f2ffa67e-c5fc-4cb5-a81f-7cb0074eff4b';
    let effectiveCompanyId = TENANT_COMPANY_ID;
    try {
      const parsed = JSON.parse(localStorage.getItem('amini_user') || 'null');
      effectiveCompanyId = parsed?.company_id || TENANT_COMPANY_ID;
    } catch {
      effectiveCompanyId = TENANT_COMPANY_ID;
    }

    setIsSyncing(true);

    for (const row of validRows) {
      const custItem = returnGuardCustody.find(c => c.id === row.custodyId);
      if (!custItem) continue;

      const item = items.find(i => i.id === custItem.item_id);
      if (!item) continue;

      let updateStock = item.stock_quantity;
      if (row.returnCondition === 'good') updateStock = item.stock_quantity + custItem.quantity;
      await api.patch('/inventory/items/' + item.id, { stock_quantity: updateStock });
      
      const badOrWorse = row.returnCondition === 'bad' || row.returnCondition === 'worse';
      const amount = (row.returnCondition === 'damaged' || row.returnCondition === 'lost' || badOrWorse) ? item.cost_per_unit * custItem.quantity : 0;
      const paymentStatus = row.returnCondition === 'good' ? 'n/a' : 'unpaid';
      
      const logRes = await api.post('/inventory/logs', {
        action: 'return',
        company_id: effectiveCompanyId,
        guard_id: custItem.guard_id,
        item_id: item.id,
        quantity: custItem.quantity,
        return_condition: row.returnCondition,
        amount_owed: amount,
        payment_status: paymentStatus,
        created_at: new Date().toISOString(),
      });
      await api.delete('/inventory/custody/' + custItem.id);

      setItems(prev => prev.map(i => i.id === item.id ? { ...i, stock_quantity: updateStock } : i));
      setCustody(prev => prev.filter(c => c.id !== custItem.id));
      if ((logRes as any)?.data) {
        setLogs(prev => [((logRes as any).data as InventoryLog), ...prev]);
      } else {
        setLogs(prev => [{ id: `log-${Date.now()}`, action: 'return', guard_id: custItem.guard_id, item_id: item.id, quantity: custItem.quantity, return_condition: row.returnCondition, amount_owed: amount, payment_status: paymentStatus, created_at: new Date().toISOString() } as InventoryLog, ...prev]);
      }
    }

    setIsSyncing(false);
    setReturnOpen(false);
    setReturnGuardId(null);
    setReturnRows([]);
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
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: i => <button type="button" className="btn btn-secondary btn-sm" onClick={() => openRestock(i)}>Restock</button> },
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
    const TENANT_COMPANY_ID = 'f2ffa67e-c5fc-4cb5-a81f-7cb0074eff4b';
    const paid_at = new Date().toISOString();
    const res = await api.patch<InventoryLog>('/inventory/logs/' + id, { payment_status: 'paid', paid_at, company_id: TENANT_COMPANY_ID });
    if (res.error) { (window as any).showNotification?.('error', `Payment not saved: ${res.error}`); return; }
    setLogs(prev => prev.map(l => (l.id === id ? { ...l, payment_status: 'paid', paid_at } : l)));
    (window as any).showNotification?.('success', 'Marked as paid.');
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
        <button type="button" className="btn btn-primary" onClick={() => setIssueOpen(true)}>Issue and activate</button>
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
        <DataTable f={itemFilter} columns={itemColumns} rowKey={i => i.id} noun="items" emptyTitle="No stock recorded" emptyHint="Use Stock In to record your first delivery." />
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

      {restockOpen && (
        <div className="fixed inset-0 z-[1200] bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-white/20 overflow-hidden">
            <div className="p-6 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
              <h3 className="text-lg font-semibold text-slate-900 tracking-tight">Restock</h3>
              <button onClick={() => setRestockOpen(false)} className="w-8 h-8 bg-white border border-slate-200 rounded-full">✕</button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm font-medium text-slate-600">{restockItem?.name}</p>
              <input type="number" min={1} value={restockQty} onChange={e => setRestockQty(Number(e.target.value) || 0)} className="w-full h-11 px-4 bg-white border border-slate-300 rounded-lg" />
              <button onClick={confirmRestock} disabled={isSyncing} className="w-full py-2.5 bg-emerald-600 text-white font-semibold text-sm rounded-lg">{isSyncing ? 'Processing...' : 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}

      {issueOpen && (
        <div className="fixed inset-0 z-[1200] bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-white/20 overflow-hidden">
            <div className="p-6 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
              <h3 className="text-lg font-semibold text-slate-900 tracking-tight">Issue Tools & Activate</h3>
              <button onClick={() => setIssueOpen(false)} className="w-8 h-8 bg-white border border-slate-200 rounded-full">✕</button>
            </div>
            <div className="p-6 space-y-4">
              <label htmlFor="issue-guard" className="text-sm font-semibold text-slate-700">Guard</label>
              <select id="issue-guard" name="issueGuard" value={issueGuardId} onChange={e => setIssueGuardId(e.target.value)} className="w-full h-11 px-4 bg-white border border-slate-300 rounded-lg">
                <option value="">Select Guard</option>
                {eligibleGuards.map(g => {
                  const s = String((g as any)?.status || '').toLowerCase();
                  const statusLabel = s === 'active' ? 'Active' : (s === 'interviewing' ? 'Interviewing' : s || 'unknown');
                  return <option key={g.id} value={g.id}>{g.full_name} ({statusLabel})</option>;
                })}
              </select>
              <div className="space-y-3">
                {issueRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-start">
                    <div>
                      <label htmlFor={`issue-item-${idx}`} className="text-sm font-semibold text-slate-700">Item</label>
                      <select id={`issue-item-${idx}`} name={`issueItem-${idx}`} value={row.itemId} onChange={e => setIssueRows(prev => prev.map((r, i) => i === idx ? { ...r, itemId: e.target.value } : r))} className="w-full h-11 px-4 bg-white border border-slate-300 rounded-lg">
                      <option value="">Item</option>
                      {items.map(i => <option key={i.id} value={i.id}>{i.name} ({i.stock_quantity})</option>)}
                      </select>
                      <p className="text-xs font-medium text-slate-500 mt-1">
                        In Stock: {items.find(i => i.id === row.itemId)?.stock_quantity ?? 0}
                      </p>
                    </div>
                    <div>
                      <label htmlFor={`issue-qty-${idx}`} className="text-sm font-semibold text-slate-700">Quantity</label>
                      <input id={`issue-qty-${idx}`} name={`issueQty-${idx}`} type="number" min={1} value={row.qty} onChange={e => setIssueRows(prev => prev.map((r, i) => i === idx ? { ...r, qty: Number(e.target.value) || 1 } : r))} className="w-full h-11 px-4 bg-white border border-slate-300 rounded-lg" />
                    </div>
                    <div>
                      <label htmlFor={`issue-cond-${idx}`} className="text-sm font-semibold text-slate-700">Condition</label>
                      <select id={`issue-cond-${idx}`} name={`issueCond-${idx}`} value={row.condition} onChange={e => setIssueRows(prev => prev.map((r, i) => i === idx ? { ...r, condition: e.target.value as 'new' | 'good' | 'fair' } : r))} className="w-full h-11 px-4 bg-white border border-slate-300 rounded-lg">
                        <option value="new">New</option>
                        <option value="good">Good</option>
                        <option value="fair">Fair</option>
                      </select>
                    </div>
                    <button onClick={() => setIssueRows(prev => prev.filter((_, i) => i !== idx))} className="h-11 bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold">Remove</button>
                  </div>
                ))}
                <button onClick={() => setIssueRows(prev => [...prev, { itemId: '', qty: 1, condition: 'new' }])} className="w-full py-2 bg-slate-50 text-slate-900 border border-slate-200 rounded-lg text-sm font-semibold">Add Item</button>
              </div>
              <button onClick={confirmIssue} disabled={isSyncing || !issueGuardId} className="w-full py-2.5 bg-primary text-white font-semibold text-sm rounded-lg">{isSyncing ? 'Processing...' : 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}

      {returnOpen && (
        <div className="fixed inset-0 z-[1200] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-white/20 overflow-hidden">
            <div className="px-6 py-5 bg-primary flex justify-between items-center text-white">
              <h3 className="text-[13px] font-semibold">Return Items</h3>
              <button onClick={() => setReturnOpen(false)} className="text-white hover:text-white/80 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"></path></svg>
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="mb-4">
                <label className="text-sm font-semibold text-slate-700 mb-1 block">Select Guard</label>
                <select 
                  value={returnGuardId || ''} 
                  onChange={e => {
                     const gid = e.target.value;
                     setReturnGuardId(gid ? gid : null);
                     setReturnRows(gid ? [{ custodyId: '', returnCondition: 'good' }] : []);
                  }}
                  className="w-full h-12 px-4 bg-white border border-slate-200 rounded-xl text-sm font-medium"
                >
                  <option value="">Select a guard to view their issued items...</option>
                  {guardsWithCustody.map(g => (
                    <option key={g.id} value={g.id}>{g.full_name}</option>
                  ))}
                </select>
              </div>

              {returnGuardId && (
                <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
                  {returnRows.map((row, idx) => {
                    const selectedCustody = returnGuardCustody.find(c => c.id === row.custodyId);
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-3 items-end p-4 bg-slate-50 border border-slate-100 rounded-xl">
                        <div className="col-span-12 md:col-span-6">
                          <label className="text-sm font-semibold text-slate-700 mb-1 block">Item to Return</label>
                          <select 
                            value={row.custodyId} 
                            onChange={e => setReturnRows(prev => prev.map((r, i) => i === idx ? { ...r, custodyId: e.target.value } : r))} 
                            className="w-full h-12 px-4 bg-white border border-slate-200 rounded-xl text-sm"
                          >
                            <option value="">Select Item</option>
                            {returnGuardCustody.map(c => {
                              const iName = items.find(itm => itm.id === c.item_id)?.name || 'Unknown';
                              return <option key={c.id} value={c.id}>{iName} ({c.quantity} issued)</option>;
                            })}
                          </select>
                          <p className="text-xs font-medium text-slate-500 mt-2 ml-2">
                            Condition at Issue: {selectedCustody?.condition_at_issue || 'Unknown'}
                          </p>
                        </div>
                        <div className="col-span-12 md:col-span-4">
                          <label className="text-sm font-semibold text-slate-700 mb-1 block">Return Condition</label>
                          <select 
                            value={row.returnCondition} 
                            onChange={e => setReturnRows(prev => prev.map((r, i) => i === idx ? { ...r, returnCondition: e.target.value as any } : r))} 
                            className="w-full h-12 px-4 bg-white border border-slate-200 rounded-xl text-sm"
                          >
                            <option value="good">Good</option>
                            <option value="damaged">Damaged</option>
                            <option value="lost">Lost</option>
                            <option value="bad">Bad</option>
                            <option value="worse">Worse</option>
                          </select>
                        </div>
                        <div className="col-span-12 md:col-span-2">
                          <button 
                            onClick={() => setReturnRows(prev => prev.filter((_, i) => i !== idx))}
                            disabled={returnRows.length === 1}
                            className="w-full h-11 bg-white border border-slate-200 text-slate-500 hover:text-red-500 hover:bg-red-50 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {returnRows.length < returnGuardCustody.length && (
                    <button 
                      onClick={() => {
                        const unusedCustody = returnGuardCustody.find(c => !returnRows.some(r => r.custodyId === c.id));
                        setReturnRows(prev => [...prev, { custodyId: unusedCustody?.id || '', returnCondition: 'good' }]);
                      }} 
                      className="w-full py-2.5 border border-dashed border-slate-200 text-slate-500 hover:text-primary hover:border-primary hover:bg-blue-50 rounded-lg text-sm font-semibold transition-colors"
                    >
                      + Add Another Item
                    </button>
                  )}
                </div>
              )}
              <button 
                onClick={() => confirmReturn()} 
                disabled={isSyncing || returnRows.filter(r => r.custodyId).length === 0} 
                className="w-full py-2.5 mt-2 bg-primary text-white font-semibold text-sm rounded-lg hover:bg-primary-dark disabled:bg-slate-300 transition-colors"
               >
                {isSyncing ? 'Processing...' : `Confirm Return${returnRows.length > 1 ? 's' : ''}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProcurementDashboard;
