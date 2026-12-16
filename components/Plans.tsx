import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { Badge, formatDate, formatTZS, isoDay, Modal, notify, PageHeader, StatStrip } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface Plan { id: string; name: string; is_active: boolean; plan?: string; max_guards?: number | null; monthly_fee?: number | null; paid_until?: string | null; guards: number; payments: Array<{ id: string; amount: number; months: number; paid_on: string; paid_until: string; reference?: string; recorded_by?: string }> }
export const planState = (until?: string | null) => (!until ? 'none' : until < isoDay() ? 'late' : until <= isoDay(Date.now() + 14 * 86400000) ? 'soon' : 'ok');
const LABEL = { none: ['No plan date', 'neutral'], late: ['Payment late', 'bad'], soon: ['Ends soon', 'warn'], ok: ['Paid up', 'good'] } as const;
const digits = (s: string) => s.replace(/\D/g, '');

const Plans: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const [rows, setRows] = useState<Plan[] | null>(null);
  const [open, setOpen] = useState<{ p: Plan; mode: 'plan' | 'pay' } | null>(null);
  const load = useCallback(() => api.get<Plan[]>('/plans').then(r => { setRows(r.data || []); if (r.error) notify('error', r.error); }), []);
  useEffect(() => { load(); }, [load]);
  const f = useDataFilter<Plan>(rows || [], { id: 'plans', search: p => `${p.name} ${p.plan || ''}`, facets: [{ key: 'state', label: 'Payment', get: p => planState(p.paid_until), format: v => LABEL[v as keyof typeof LABEL][0] }], sorts: [{ key: 'name', label: 'Company', get: p => p.name }, { key: 'until', label: 'Paid until', get: p => p.paid_until }, { key: 'guards', label: 'Guards', get: p => p.guards, desc: true }] });
  const cols: Column<Plan>[] = [
    { key: 'name', header: 'Company', sort: 'name', mobile: 'title', cell: p => <div><p className="font-semibold">{p.name}</p><p className="text-sm text-slate-600">{p.plan || 'No plan name'}{!p.is_active && ', suspended'}</p></div> },
    { key: 'guards', header: 'Active guards', sort: 'guards', cell: p => <span className={p.max_guards != null && p.guards >= p.max_guards ? 'text-red-700 font-semibold' : ''}>{p.guards}{p.max_guards != null ? ` of ${p.max_guards}` : ', no limit'}</span> },
    { key: 'fee', header: 'Monthly fee', align: 'right', cell: p => (p.monthly_fee ? formatTZS(p.monthly_fee) : 'Not set') },
    { key: 'until', header: 'Paid until', sort: 'until', cell: p => <span className="inline-flex flex-wrap items-center gap-2">{p.paid_until && formatDate(p.paid_until)}<Badge tone={LABEL[planState(p.paid_until)][1]}>{LABEL[planState(p.paid_until)][0]}</Badge></span> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: p => <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen({ p, mode: 'plan' })}>Change plan</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen({ p, mode: 'pay' })}>Record payment</button></div> },
  ];
  if (!rows) return <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
  const month = isoDay().slice(0, 7), got = rows.flatMap(r => r.payments).filter(p => p.paid_on.startsWith(month)).reduce((a, p) => a + p.amount, 0), active = rows.filter(r => r.is_active);
  return <div className="space-y-5">
    <PageHeader title="Plans and payments" description="What each security company pays to use AMINI, and how many guards it covers." />
    <StatStrip items={[{ label: 'Expected each month', value: active.reduce((a, r) => a + (r.monthly_fee || 0), 0).toLocaleString('en-US'), note: 'TZS' }, { label: 'Received this month', value: got.toLocaleString('en-US'), note: 'TZS' }, { label: 'Late', value: active.filter(r => planState(r.paid_until) === 'late').length, alert: active.some(r => planState(r.paid_until) === 'late'), note: 'Companies past their date' }, { label: 'Active guards', value: active.reduce((a, r) => a + r.guards, 0), note: `In ${active.length} ${active.length === 1 ? 'company' : 'companies'}` }]} />
    <FilterBar f={f} placeholder="Search company" onExport={() => exportCsv('plans', ['Company', 'Plan', 'Active guards', 'Guard limit', 'Monthly fee', 'Paid until'], f.filtered.map(p => [p.name, p.plan, p.guards, p.max_guards, p.monthly_fee, p.paid_until]))} />
    <DataTable f={f} columns={cols} rowKey={p => p.id} noun="companies" emptyTitle="No companies yet" />
    <p className="text-slate-600">A late payment shows a notice to the company's administrator. It never locks anyone out. To stop access, suspend the company on the Companies page.</p>
    {open && <PlanModal {...open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); onChanged(); }} />}
  </div>;
};

const PlanModal: React.FC<{ p: Plan; mode: 'plan' | 'pay'; onClose: () => void; onSaved: () => void }> = ({ p, mode, onClose, onSaved }) => {
  const [v, setV] = useState<Record<string, string>>({ plan: p.plan || '', max_guards: String(p.max_guards ?? ''), monthly_fee: String(p.monthly_fee ?? ''), paid_until: p.paid_until || '', months: '1', amount: String(p.monthly_fee ?? ''), paid_on: isoDay(), reference: '' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = mode === 'plan' ? await api.patch(`/plans/${p.id}`, v) : await api.post(`/plans/${p.id}/payments`, v); setBusy(false); if (r.error) return notify('error', r.error); notify('success', mode === 'plan' ? 'Plan saved.' : 'Payment saved.'); onSaved(); };
  const f = (k: string, label: string, props: any = {}, num = false) => <label className="block"><span className="field-label">{label}</span><input className="field" value={v[k]} onChange={e => setV({ ...v, [k]: num ? digits(e.target.value) : e.target.value })} {...(num ? { inputMode: 'numeric' } : {})} {...props} /></label>;
  return <Modal title={mode === 'plan' ? 'Change plan' : 'Record payment'} description={p.name} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="plan" className="btn btn-primary" disabled={busy}>{mode === 'plan' ? 'Save plan' : 'Save payment'}</button></>}>
    <form id="plan" className="space-y-4" onSubmit={save}>
      {mode === 'plan' ? <>{f('plan', 'Plan name', { placeholder: 'Standard' })}<div className="grid grid-cols-2 gap-3">{f('max_guards', 'Most active guards', { placeholder: 'No limit' }, true)}{f('monthly_fee', 'Monthly fee, TZS', {}, true)}</div>{f('paid_until', 'Paid until', { type: 'date' })}<p className="text-slate-600">When the company reaches its limit, it cannot hire another guard. Guards already working are not affected.</p></>
        : <><div className="grid grid-cols-2 gap-3"><label className="block"><span className="field-label">Months</span><input className="field" required inputMode="numeric" value={v.months} onChange={e => { const m = digits(e.target.value); setV({ ...v, months: m, amount: p.monthly_fee ? String(p.monthly_fee * Number(m || 0)) : v.amount }); }} /></label>{f('amount', 'Amount received, TZS', { required: true }, true)}</div><div className="grid grid-cols-2 gap-3">{f('paid_on', 'Date', { type: 'date', max: isoDay(), required: true })}{f('reference', 'Reference')}</div></>}
    </form>
    {mode === 'pay' && p.payments.length > 0 && <section className="mt-5"><h3 className="text-lg">Earlier payments</h3><ul className="divide-y divide-slate-200">{p.payments.slice(0, 12).map(x => <li key={x.id} className="py-2 flex justify-between gap-3"><span>{formatDate(x.paid_on)}{x.reference ? `, ${x.reference}` : ''}<span className="block text-sm text-slate-600">{x.months} {x.months === 1 ? 'month' : 'months'}, to {formatDate(x.paid_until)}</span></span><span className="tabular-nums font-semibold">{formatTZS(x.amount)}</span></li>)}</ul></section>}
  </Modal>;
};
export default Plans;
