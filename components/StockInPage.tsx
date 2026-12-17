import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { formatTZS, humanize, notify, PageHeader } from './ui';
import { DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';
 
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
 
  useEffect(() => { api.get<InventoryItem[]>(`/inventory/items${companyId ? `?company_id=${companyId}` : ''}`).then(r => { if (r.data) setItems(r.data); else notify('error', r.error || 'Stock did not load.'); }); }, [companyId]);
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
    const filled = rows.map((r, i) => ({ ...r, row: i + 1, name: String(r.name || '').trim(), qty: Number(r.qty), unitCost: Number(r.unitCost) || 0 })).filter(r => r.name || rows.length === 1);
    const bad = filled.find(r => !r.name || !Number.isInteger(r.qty) || r.qty < 1 || r.unitCost < 0);
    if (bad) return setErrorMessage(`Row ${bad.row}: ${!bad.name ? 'enter the item name' : bad.unitCost < 0 ? 'the cost cannot be below 0' : 'the quantity must be a whole number above 0'}.`);
    setIsSyncing(true);
    const r = await api.post<{ items: InventoryItem[] }>('/inventory/stock-in', { company_id: companyId, items: filled.map(({ name, qty, unitCost, condition }) => ({ name, qty, unitCost, condition })) });
    setIsSyncing(false);
    if (!r.data) return setErrorMessage(r.error || 'The delivery was not saved. Your rows are still here.');
    const saved = new Map(r.data.items.map(i => [i.id, i]));
    setItems(prev => [...prev.map(i => saved.get(i.id) || i), ...[...saved.values()].filter(i => !prev.some(p => p.id === i.id))]);
    setErrorMessage(''); setRows([{ name: '', qty: 1, unitCost: 0, condition: 'new' }]);
    notify('success', 'Delivery saved to stock.');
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
        <FilterBar f={f} placeholder="Search item" onExport={() => exportCsv('stock', ['Item', 'In stock', 'Condition', 'Unit cost', 'Value'], f.filtered.map(i => [i.name, i.stock_quantity, humanize(i.condition), i.cost_per_unit, Number(i.stock_quantity) * Number(i.cost_per_unit)]))} />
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
