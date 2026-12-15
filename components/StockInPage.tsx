import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { formatTZS, humanize, PageHeader } from './ui';
import { DataTable, FilterBar, useDataFilter } from './ui/filters';
 
type InventoryItem = {
  id: string;
  name: string;
  cost_per_unit: number;
  stock_quantity: number;
  condition?: 'new' | 'good' | 'better' | 'bad' | 'worse' | null;
};
 
type StockRow = {
  name: string;
  qty: number;
  unitCost: number;
  condition: 'new' | 'good' | 'better' | 'bad' | 'worse';
};
 
interface StockInProps {
  companyId: string;
}

const StockInPage: React.FC<StockInProps> = ({ companyId }) => {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [rows, setRows] = useState<StockRow[]>([{ name: '', qty: 1, unitCost: 0, condition: 'new' }]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [companyEquipmentNames, setCompanyEquipmentNames] = useState<string[]>([]);
  const storageKey = useMemo(() => `stock_in_rows:${companyId || 'anon'}`, [companyId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRows(parsed);
        }
      }
    } catch {}
  }, [storageKey]);
 
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(rows));
    } catch {}
  }, [rows, storageKey]);
 
  useEffect(() => {
    const load = async () => {
      try {
        const isUuid = !!companyId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId);
        if (isUuid) {
          const res = await api.get<InventoryItem[]>(`/inventory/items?company_id=${companyId}`);
          setItems((res.data || []) as any);
        } else {
          const res = await api.get<InventoryItem[]>(`/inventory/items`);
          setItems((res.data || []) as any);
        }
      } catch {
        const res = await api.get<InventoryItem[]>(`/inventory/items`);
        setItems((res.data || []) as any);
      }
    };
    load();
    return () => {};
  }, [companyId, companyEquipmentNames]);
 
  const grandTotal = useMemo(() => {
    return rows.reduce((sum, r) => sum + ((Number(r.qty) || 0) * (Number(r.unitCost) || 0)), 0);
  }, [rows]);
 
  const addRow = () => {
    setRows(prev => [...prev, { name: '', qty: 1, unitCost: 0, condition: 'new' }]);
  };
 
  const removeRow = (idx: number) => {
    setRows(prev => prev.filter((_, i) => i !== idx));
  };
 
  const confirmStockIn = async () => {
    console.log('🚀 Action Started: confirmStockIn');
    console.log('Checking Company ID:', companyId);
    if (!companyId) {
      alert('System Error: Company ID is missing. Please refresh.');
      console.error('❌ Validation Failed:', 'Missing companyId');
      return;
    }
    const normalized = rows
      .map(v => ({
      ...v,
        name: String(v.name || '').trim(),
        qty: Number(v.qty) || 0,
        unitCost: Number(String(v.unitCost).replace(/[^0-9.]/g, '')) || 0,
        condition: String(v.condition || '').toLowerCase() as any
      }))
      .filter(v => v.name && v.qty > 0 && v.unitCost >= 0);
    if (normalized.length === 0) {
      const invalids = rows.map((r, idx) => {
        const nameOk = String(r.name || '').trim() !== '';
        const qtyOk = Number(r.qty) > 0;
        const costOk = Number(String(r.unitCost).replace(/[^0-9.]/g, '')) >= 0;
        return !nameOk || !qtyOk || !costOk ? `Row ${idx + 1}: ${!nameOk ? 'Missing name' : ''} ${!qtyOk ? 'Invalid qty' : ''} ${!costOk ? 'Invalid unit cost' : ''}`.trim() : null;
      }).filter(Boolean).join(' • ');
      setErrorMessage(invalids || 'No valid rows to process');
      (window as any).showNotification?.('error', invalids || 'No valid rows');
      try { alert(invalids || 'No valid rows'); } catch {}
      console.warn('❌ Validation Failed:', invalids || 'No valid rows', { rows });
      return;
    }
    console.log('📦 Payload:', { companyId, items: normalized });
    setIsSyncing(true);
    try {
      await api.post('/inventory/stock-in', { company_id: companyId, items: normalized });
      const res = await api.get<InventoryItem[]>(`/inventory/items?company_id=${companyId}`);
      setItems((res.data || []) as any);
      setErrorMessage('');
      (window as any).showNotification?.('success', 'Stock updated');
    } catch (error) {
      console.error('Error during inventory update', error);
      setErrorMessage('Stock update failed');
      (window as any).showNotification?.('error', 'Stock update failed');
    }
    setIsSyncing(false);
    setRows([{ name: '', qty: 1, unitCost: 0, condition: 'new' }]);
    try {
      localStorage.removeItem(storageKey);
    } catch {}
  };
 
  const f = useDataFilter<InventoryItem>(items, {
    id: 'stock-in',
    search: i => i.name,
    facets: [{ key: 'condition', label: 'Condition', get: i => i.condition || 'unknown', format: humanize }],
    sorts: [{ key: 'name', label: 'Name', get: i => i.name }, { key: 'qty', label: 'In stock', get: i => Number(i.stock_quantity) }, { key: 'cost', label: 'Unit cost', get: i => Number(i.cost_per_unit), desc: true }],
  });
  const total = rows.reduce((n, r) => n + (Number(r.qty) || 0) * (Number(r.unitCost) || 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Stock in" description="Record a delivery. Each line is added to your stock." />
      {errorMessage && <p role="alert" className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3">{errorMessage}</p>}
      <div className="panel">
        <div>
          {rows.map((row, idx) => (
            <div
              key={idx}
              className="p-4 sm:px-5 border-b border-slate-200"
            >
              <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
                <div className="col-span-2 md:col-span-4">
                  <label htmlFor={`item-name-${idx}`} className="field-label">Item</label>
                  <input
                    id={`item-name-${idx}`}
                    name={`itemName-${idx}`}
                    value={row.name}
                    onChange={e => setRows(prev => prev.map((r, i) => i === idx ? { ...r, name: e.target.value } : r))}
                    placeholder="e.g., Baton, Boots, Reflector Jacket"
                    className="field"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`item-qty-${idx}`} className="field-label">Quantity</label>
                  <input
                    id={`item-qty-${idx}`}
                    name={`quantity-${idx}`}
                    type="number"
                    min={1}
                    value={row.qty}
                    onChange={e => setRows(prev => prev.map((r, i) => i === idx ? { ...r, qty: Number(e.target.value) || 1 } : r))}
                    placeholder="1"
                    className="field"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`item-unit-${idx}`} className="field-label">Unit cost (TZS)</label>
                  <input
                    id={`item-unit-${idx}`}
                    name={`unitCost-${idx}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={row.unitCost}
                    onChange={e => setRows(prev => prev.map((r, i) => i === idx ? { ...r, unitCost: Number(e.target.value) || 0 } : r))}
                    placeholder="0.00"
                    className="field"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`item-cond-${idx}`} className="field-label">Condition</label>
                  <select
                    id={`item-cond-${idx}`}
                    name={`condition-${idx}`}
                    value={row.condition}
                    onChange={e => setRows(prev => prev.map((r, i) => i === idx ? { ...r, condition: e.target.value as any } : r))}
                    className="field"
                  >
                    <option value="new">New</option>
                    <option value="good">Good</option>
                    <option value="better">Better</option>
                    <option value="bad">Bad</option>
                    <option value="worse">Worse</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <button
                    onClick={() => removeRow(idx)}
                    type="button" className="btn btn-ghost w-full"
                  >
                    Remove
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between mt-3">
                <span className="text-xs font-semibold text-slate-500">Line total</span>
                <span className="text-sm font-semibold">{formatTZS((Number(row.qty) || 0) * (Number(row.unitCost) || 0))}</span>
              </div>
            </div>
          ))}
          <div className="p-4 sm:px-5 flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-secondary" onClick={addRow}>Add another item</button>
            <p className="grow text-right">Total <strong className="font-display text-xl tabular-nums ml-1">{formatTZS(total)}</strong></p>
            <button type="button" className="btn btn-primary" disabled={isSyncing} onClick={confirmStockIn}>{isSyncing ? 'Saving' : 'Add to stock'}</button>
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-xl">Current stock</h2>
        <FilterBar f={f} placeholder="Search item" />
        <DataTable f={f} noun="items" rowKey={i => i.id} emptyTitle="No stock yet" emptyHint="Record a delivery above to start." columns={[
          { key: 'name', header: 'Item', sort: 'name', mobile: 'title', cell: i => <span className="font-semibold">{i.name}</span> },
          { key: 'qty', header: 'In stock', sort: 'qty', align: 'right', cell: i => i.stock_quantity },
          { key: 'cond', header: 'Condition', cell: i => humanize(i.condition) || 'Not recorded' },
          { key: 'cost', header: 'Unit cost', sort: 'cost', align: 'right', cell: i => formatTZS(i.cost_per_unit) },
        ]} />
      </section>
    </div>
  );
};

export default StockInPage;
