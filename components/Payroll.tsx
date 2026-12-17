import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Printer, RefreshCw, Settings2 } from 'lucide-react';
import { api } from '../services/api';
import { esc, printPage } from '../utils/print';
import { CompanyDetails, monthName, PayRules, Payslip, recentMonths, slipLines } from './money';
import { Badge, ConfirmModal, cx, EmptyState, formatDate, formatTZS, isoDay, Modal, notify, PageHeader, StatStrip, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface RunRow { id: string; month: string; status: 'draft' | 'approved' | 'paid'; people: number; gross: number; net: number; approved_by?: string; paid_on?: string }
interface Totals { people: number; gross: number; nssf: number; paye: number; equipment: number; deductions: number; net: number; employer_nssf: number; sdl: number; wcf: number; cost: number }
interface Run extends RunRow { slips: Payslip[]; totals: Totals; rules: PayRules; approved_at?: string }
interface Row { id: string; full_name: string; site_name?: string; days: number; planned: number; worked: number; absent: number; on_leave: number; unrecorded: number; has_left: boolean }
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const STATE = { draft: ['Draft', 'warn'], approved: ['Approved, not paid', 'info'], paid: ['Paid', 'good'] } as const;

export const payslipHtml = (s: Payslip, company: string, month: string) => `<section class="page"><div class="row"><div><h1>Payslip</h1><p>${esc(monthName(month))}</p></div><div class="n"><h2>${esc(company)}</h2></div></div>
<p><b>${esc(s.name)}</b>${s.job ? `, ${esc(s.job)}` : ''}</p>${s.nssf_number ? `<p>NSSF number: ${esc(s.nssf_number)}</p>` : ''}${s.bank_account ? `<p>Bank account: ${esc(s.bank_account)}</p>` : ''}
<table><thead><tr><th>Item</th><th class="n">TZS</th></tr></thead><tbody>${slipLines(s).map(([l, v, k]) => `<tr${k === 'sum' ? ' style="font-weight:bold"' : ''}><td>${esc(l)}</td><td class="n">${k === 'take' ? '-' : ''}${n(v)}</td></tr>`).join('')}</tbody></table>${s.note ? `<p style="margin-top:12px">${esc(s.note)}</p>` : ''}</section>`;

const Payroll: React.FC<{ companyId: string; companyName: string; role: string; onGuardsChanged: () => void }> = ({ companyId, companyName, role, onGuardsChanged }) => {
  const [view, setView] = useState<'runs' | 'days'>('runs');
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [month, setMonth] = useState(recentMonths(1)[0]);
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState(false);
  const mayApprove = role !== 'hr_officer';
  const load = useCallback(() => api.get<RunRow[]>(`/payroll?company_id=${companyId}`).then(r => { if (r.data) setRuns(r.data); else { setRuns([]); notify('error', r.error || 'Payroll did not load.'); } }), [companyId]);
  useEffect(() => { setRuns(null); setRun(null); load(); }, [load]);
  const open = async (id: string) => { setBusy(true); const r = await api.get<Run>(`/payroll/${id}`); setBusy(false); if (r.data) setRun(r.data); else notify('error', r.error || 'It did not open.'); };
  const start = async () => { setBusy(true); const r = await api.post<Run>('/payroll', { month, company_id: companyId }); setBusy(false); if (!r.data) return notify('error', r.error || 'It did not start.'); setRun(r.data); load(); };
  const done = new Set((runs || []).map(r => r.month));

  if (run) return <RunView run={run} companyName={companyName} mayApprove={mayApprove} onChange={r => { setRun(r); load(); }} onSalary={onGuardsChanged} onBack={() => setRun(null)} />;
  return (
    <div className="space-y-5">
      <PageHeader title="Payroll" description="Pay for every guard, worked out from their salary, shifts, absences and equipment debts.">
        {mayApprove && <button type="button" className="btn btn-secondary" onClick={() => setRules(true)}><Settings2 className="w-4 h-4" />Pay rules</button>}
      </PageHeader>
      <Tabs label="Payroll section" value={view} onChange={setView} items={[{ id: 'runs', label: 'Payrolls', count: runs?.length }, { id: 'days', label: 'Days worked' }]} />
      {view === 'days' ? <Timesheet companyId={companyId} /> : <>
        <div className="panel p-4 sm:p-5 flex flex-wrap items-end gap-3">
          <label className="grow max-w-xs"><span className="field-label">Month</span><select className="field" value={month} onChange={e => setMonth(e.target.value)}>{recentMonths().map(m => <option key={m} value={m}>{monthName(m)}{done.has(m) ? ', already made' : ''}</option>)}</select></label>
          {done.has(month) ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => open(runs!.find(r => r.month === month)!.id)}>Open {monthName(month)}</button>
            : <button type="button" className="btn btn-primary" disabled={busy || !runs} onClick={start}>{busy ? 'Working it out' : `Make payroll for ${monthName(month)}`}</button>}
          {month === recentMonths(1)[0] && <p className="text-slate-600 basis-full">This month is not over. Update the draft at the end of the month to include the last days.</p>}
        </div>
        {!runs ? <p role="status" className="py-10 text-center text-slate-600">Loading</p> : !runs.length ? <div className="panel"><EmptyState title="No payroll yet" hint="Choose a month and make the first one. Nothing is final until you approve it." /></div>
          : <ul className="panel divide-y divide-slate-200">{runs.map(r => <li key={r.id}><button type="button" className="w-full text-left px-4 sm:px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-1 hover:bg-slate-50 -outline-offset-2" onClick={() => open(r.id)}>
            <span className="font-semibold w-40">{monthName(r.month)}</span><Badge tone={STATE[r.status][1]}>{STATE[r.status][0]}</Badge><span className="text-slate-600 grow">{r.people} {r.people === 1 ? 'person' : 'people'}{r.paid_on ? `, paid ${formatDate(r.paid_on)}` : ''}</span><span className="tabular-nums font-semibold">{formatTZS(r.net)}</span></button></li>)}</ul>}
      </>}
      {rules && <RulesModal companyId={companyId} onClose={() => setRules(false)} />}
    </div>
  );
};

const RunView: React.FC<{ run: Run; companyName: string; mayApprove: boolean; onChange: (r: Run) => void; onSalary: () => void; onBack: () => void }> = ({ run, companyName, mayApprove, onChange, onSalary, onBack }) => {
  const [editing, setEditing] = useState<Payslip | 'new' | null>(null);
  const [ask, setAsk] = useState<'approved' | 'paid' | 'draft' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const isDraft = run.status === 'draft', T = run.totals, missing = run.slips.filter(s => !s.salary).length;
  const send = async (p: Promise<{ data?: Run; error?: string }>, ok: string) => { setBusy(true); const r = await p; setBusy(false); if (!r.data) { notify('error', r.error || 'That was not saved.'); return false; } notify('success', ok); onChange(r.data); return true; };
  const move = async () => {
    if (ask === 'delete') { const r = await api.delete(`/payroll/${run.id}`); if (r.error) return notify('error', r.error); notify('success', 'Draft deleted.'); onChange(run); return onBack(); }
    await send(api.patch<Run>(`/payroll/${run.id}`, { status: ask }), ask === 'approved' ? 'Approved. Guards can see their payslips.' : ask === 'paid' ? 'Marked as paid.' : 'Open for changes again.');
  };
  const f = useDataFilter<Payslip>(run.slips, {
    id: 'payslips', search: s => `${s.name} ${s.job || ''}`,
    facets: [{ key: 'look', label: 'Check', get: s => [!s.salary && 'salary', s.days_absent > 0 && 'absent', s.equipment > 0 && 'equipment', s.days_employed < s.days_in_month && 'part', !s.bank_account && 'bank', !s.nssf_number && 'nssf'].filter(Boolean) as string[], format: v => ({ salary: 'No salary', absent: 'Was absent', equipment: 'Pays for equipment', part: 'Part of the month', bank: 'No bank account', nssf: 'No NSSF number' }[v] || v) }],
    sorts: [{ key: 'name', label: 'Name', get: s => s.name }, { key: 'net', label: 'Net pay', get: s => s.net, desc: true }],
  });
  const cols: Column<Payslip>[] = [
    { key: 'name', header: 'Name', sort: 'name', mobile: 'title', cell: s => <div><p className="font-semibold">{s.name}</p><p className="text-sm text-slate-600">{s.days_employed < s.days_in_month ? `${s.days_employed} of ${s.days_in_month} days` : s.job}{s.days_absent > 0 && `, absent ${s.days_absent}`}</p></div> },
    { key: 'salary', header: 'Salary', align: 'right', cell: s => s.salary ? n(s.salary) : <Badge tone="bad">No salary</Badge> },
    { key: 'gross', header: 'Gross', align: 'right', cell: s => n(s.gross) }, { key: 'nssf', header: 'NSSF', align: 'right', cell: s => n(s.nssf) }, { key: 'paye', header: 'PAYE', align: 'right', cell: s => n(s.paye) },
    { key: 'other', header: 'Other', align: 'right', cell: s => n(s.equipment + s.deductions) },
    { key: 'net', header: 'Net pay', sort: 'net', align: 'right', cell: s => <span className="font-semibold">{n(s.net)}</span> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: s => <div className="flex @min-[54rem]:justify-end gap-2">{isDraft && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(s)}>{s.salary ? 'Change' : 'Enter salary'}</button>}<button type="button" className="btn btn-secondary btn-sm" onClick={() => printPage(`Payslip ${s.name} ${run.month}`, payslipHtml(s, companyName, run.month))}>Payslip</button></div> },
  ];
  return (
    <div className="space-y-5">
      <button type="button" className="btn btn-ghost -ml-3" onClick={onBack}><ArrowLeft className="w-4 h-4" />All payrolls</button>
      <PageHeader title={monthName(run.month)} description={run.approved_by ? `Approved by ${run.approved_by}${run.paid_on ? `, paid ${formatDate(run.paid_on)}` : ''}` : 'Draft. Only you and HR can see it.'}>
        {isDraft && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => send(api.post<Run>(`/payroll/${run.id}/refresh`), 'Updated from the latest shifts and salaries.')}><RefreshCw className="w-4 h-4" />Update</button>}
        <button type="button" className="btn btn-secondary" onClick={() => printPage(`Payslips ${run.month}`, run.slips.map(s => payslipHtml(s, companyName, run.month)).join(''))}><Printer className="w-4 h-4" />Print all payslips</button>
        {mayApprove && isDraft && <button type="button" className="btn btn-primary" disabled={busy || !!missing || !run.slips.length} onClick={() => setAsk('approved')}>Approve</button>}
        {mayApprove && run.status === 'approved' && <><button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setAsk('draft')}>Reopen</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAsk('paid')}>Mark as paid</button></>}
      </PageHeader>
      {missing > 0 && <p className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">{missing} {missing === 1 ? 'person has' : 'people have'} no salary yet. Enter it before you approve.</p>}
      <StatStrip items={[{ label: 'Pay out to people', value: n(T.net), note: `TZS, ${T.people} ${T.people === 1 ? 'person' : 'people'}` }, { label: 'PAYE and SDL to TRA', value: n(T.paye + T.sdl), note: T.sdl ? `SDL ${n(T.sdl)}` : `No SDL under ${run.rules.sdl_from} people` }, { label: 'To NSSF', value: n(T.nssf + T.employer_nssf), note: `${n(T.nssf)} from pay, ${n(T.employer_nssf)} from you` }, { label: 'Whole cost to the company', value: n(T.cost), note: `Includes WCF ${n(T.wcf)}` }]} />
      <FilterBar f={f} placeholder="Search name" onExport={() => exportCsv(`payroll-${run.month}`, ['Name', 'Job', 'Bank account', 'NSSF number', 'Salary', 'Days employed', 'Days absent', 'Absence', 'Overtime hours', 'Overtime', 'Extra pay', 'Gross', 'NSSF', 'PAYE', 'Equipment', 'Other deductions', 'Net pay', 'Note'], f.filtered.map(s => [s.name, s.job, s.bank_account, s.nssf_number, s.salary, s.days_employed, s.days_absent, s.absence, s.overtime_hours || 0, s.overtime || 0, s.additions, s.gross, s.nssf, s.paye, s.equipment, s.deductions, s.net, s.note]))}>
        {isDraft && <button type="button" className="btn btn-secondary" onClick={() => setEditing('new')}><Plus className="w-4 h-4" />Add office staff</button>}
      </FilterBar>
      <DataTable f={f} columns={cols} rowKey={s => s.id} noun="people" emptyTitle="Nobody to pay" emptyHint="Guards appear here once they are hired. You can also add office staff." />
      {isDraft && mayApprove && <button type="button" className="btn btn-ghost text-red-700!" onClick={() => setAsk('delete')}>Delete this draft</button>}
      {editing && <SlipModal run={run} slip={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(r, salary) => { onChange(r); if (salary) onSalary(); setEditing(null); }} />}
      {ask && <ConfirmModal danger={ask === 'delete'} title={{ approved: 'Approve this payroll?', paid: 'Mark as paid?', draft: 'Reopen this payroll?', delete: 'Delete this draft?' }[ask]} confirmLabel={{ approved: 'Approve', paid: 'Mark as paid', draft: 'Reopen', delete: 'Delete draft' }[ask]} onConfirm={move} onClose={() => setAsk(null)}
        body={{ approved: `${T.people} people, ${formatTZS(T.net)} in total. The figures lock and each guard can see their payslip.`, paid: `Do this after the money has left your account. AMINI does not send money. It will not be possible to change this payroll again${T.equipment ? `, and ${formatTZS(T.equipment)} comes off what guards owe for equipment` : ''}.`, draft: 'Guards will not see their payslips until you approve it again.', delete: 'You can make it again from the same records. Extra pay and deductions typed here are lost.' }[ask]} />}
    </div>
  );
};

const SlipModal: React.FC<{ run: Run; slip: Payslip | null; onClose: () => void; onSaved: (r: Run, salaryChanged: boolean) => void }> = ({ run, slip, onClose, onSaved }) => {
  const person = !slip?.guard_id;
  const [v, setV] = useState({ name: slip?.name || '', job: slip?.job || '', salary: String(slip?.salary || ''), days_absent: String(slip?.days_absent || 0), additions: String(slip?.additions || ''), deductions: String(slip?.deductions || ''), note: slip?.note || '', nssf_number: slip?.nssf_number || '', bank_account: slip?.bank_account || '' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const body: any = { salary: v.salary || 0, days_absent: v.days_absent || 0, additions: v.additions || 0, deductions: v.deductions || 0, note: v.note, ...(person ? { name: v.name, job: v.job, nssf_number: v.nssf_number, bank_account: v.bank_account } : {}) };
    const r = await api.put<Run>(`/payroll/${run.id}/slips/${slip?.id || 'new'}`, body);
    setBusy(false); if (!r.data) return notify('error', r.error || 'That was not saved.');
    onSaved(r.data, !person && Number(v.salary) !== Number(slip?.salary));
  };
  const remove = async () => { const r = await api.delete<Run>(`/payroll/${run.id}/slips/${slip!.id}`); if (!r.data) return notify('error', r.error || 'Not removed.'); onSaved(r.data, false); };
  const num = (k: keyof typeof v, label: string, auto = false) => <label className="block"><span className="field-label">{label}</span><input className="field tabular-nums" inputMode="numeric" data-autofocus={auto || undefined} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value.replace(/\D/g, '') })} /></label>;
  const word = (k: keyof typeof v, label: string, required = false) => <label className="block"><span className="field-label">{label}</span><input className="field" required={required} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>;
  return <Modal title={slip ? slip.name : 'Add office staff'} description={monthName(run.month)} onClose={onClose} footer={<>{slip && person && <button type="button" className="btn btn-secondary mr-auto" onClick={remove}>Remove</button>}<button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="slip" className="btn btn-primary" disabled={busy}>Save</button></>}>
    <form id="slip" className="space-y-4" onSubmit={save}>
      {person && <div className="grid sm:grid-cols-2 gap-3">{word('name', 'Full name', true)}{word('job', 'Job')}{word('bank_account', 'Bank account')}{word('nssf_number', 'NSSF number')}</div>}
      {num('salary', 'Salary for a full month, TZS', !person)}
      {!person && <p className="text-slate-600 -mt-2">Changing the salary also changes it on the guard's record.</p>}
      <div className="grid grid-cols-2 gap-3">{num('additions', 'Extra pay, TZS')}{num('deductions', 'Other deductions, TZS')}</div>
      {!person && num('days_absent', 'Days absent')}
      {word('note', 'Note on the payslip')}
      {slip && slip.charges.length > 0 && <p className="px-4 py-3 rounded-lg bg-slate-50 border border-slate-200">Owes {formatTZS(slip.charges.reduce((a, c) => a + c.owed, 0))} for {slip.charges.map(c => c.name || 'equipment').join(', ')}. This payroll takes {formatTZS(slip.equipment)}, at most {run.rules.equipment_cap}% of gross pay.</p>}
    </form>
  </Modal>;
};

const Timesheet: React.FC<{ companyId: string }> = ({ companyId }) => {
  const [month, setMonth] = useState(recentMonths(1)[0]);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { let off = false; setRows(null); api.get<Row[]>(`/timesheet?month=${month}&company_id=${companyId}`).then(r => { if (off) return; setRows(r.data || []); if (r.error) notify('error', r.error); }); return () => { off = true; }; }, [month, companyId]);
  const f = useDataFilter<Row>(rows || [], { id: 'timesheet', search: r => `${r.full_name} ${r.site_name || ''}`, facets: [{ key: 'site', label: 'Site', get: r => r.site_name || 'No site' }], sorts: [{ key: 'name', label: 'Name', get: r => r.full_name }, { key: 'worked', label: 'Days worked', get: r => r.worked, desc: true }, { key: 'absent', label: 'Days absent', get: r => r.absent, desc: true }] });
  const cols: Column<Row>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: r => <div><p className="font-semibold">{r.full_name}</p><p className="text-sm text-slate-600">{r.has_left ? 'Left this month' : r.site_name || 'No site'}</p></div> },
    { key: 'planned', header: 'Shifts planned', align: 'right', cell: r => r.planned }, { key: 'worked', header: 'Worked', sort: 'worked', align: 'right', cell: r => r.worked }, { key: 'absent', header: 'Absent', sort: 'absent', align: 'right', cell: r => <span className={cx(r.absent > 0 && 'text-red-700 font-semibold')}>{r.absent}</span> }, { key: 'leave', header: 'On leave', align: 'right', cell: r => r.on_leave },
    { key: 'unrecorded', header: 'Not recorded', align: 'right', cell: r => r.unrecorded },
  ];
  return <div className="space-y-4">
    <label className="block max-w-xs"><span className="field-label">Month</span><select className="field" value={month} onChange={e => setMonth(e.target.value)}>{recentMonths().map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>
    <FilterBar f={f} placeholder="Search guard or site" onExport={() => exportCsv(`days-worked-${month}`, ['Guard', 'Site', 'Days employed', 'Shifts planned', 'Worked', 'Absent', 'On leave', 'Not recorded'], f.filtered.map(r => [r.full_name, r.site_name, r.days, r.planned, r.worked, r.absent, r.on_leave, r.unrecorded]))} />
    {rows ? <DataTable f={f} columns={cols} rowKey={r => r.id} noun="guards" emptyTitle="Nobody was employed that month" /> : <p role="status" className="py-10 text-center text-slate-600">Loading</p>}
    <p className="text-slate-600">"Not recorded" means the shift has passed and nobody checked the guard in or marked them away. It is not taken from pay.</p>
  </div>;
};

const RulesModal: React.FC<{ companyId: string; onClose: () => void }> = ({ companyId, onClose }) => {
  const [r, setR] = useState<PayRules | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<CompanyDetails>(`/finance/company?company_id=${companyId}`).then(x => { if (x.data) setR(x.data.pay_rules); else { notify('error', x.error || 'The rules did not load.'); onClose(); } }); }, []);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const x = await api.patch('/finance/company', { company_id: companyId, pay_rules: r }); setBusy(false); if (x.error) return notify('error', x.error); notify('success', 'Saved. Drafts use the new rules after you update them.'); onClose(); };
  const num = (k: keyof PayRules, label: string) => <label className="block"><span className="field-label">{label}</span><input type="number" step="any" min="0" required className="field tabular-nums" value={String((r as any)[k])} onChange={e => setR({ ...r!, [k]: e.target.value } as any)} /></label>;
  return <Modal title="Pay rules" size="md" description="Set to the Tanzania Mainland rates for 2026/27. Check with your accountant when the law changes." onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="rules" className="btn btn-primary" disabled={!r || busy}>Save rules</button></>}>
    {!r ? <p role="status">Loading</p> : <form id="rules" className="space-y-5" onSubmit={save}>
      <fieldset><legend className="text-lg font-display font-semibold mb-2">PAYE each month</legend><div className="space-y-2">{r.paye.map((b, i) => <div key={i} className="grid grid-cols-2 gap-3">{['Pay above, TZS', 'Rate, %'].map((l, j) => <label key={j} className="block"><span className={cx('field-label', i > 0 && 'sr-only')}>{l}</span><input type="number" step="any" min="0" required className="field tabular-nums" value={b[j]} onChange={e => setR({ ...r, paye: r.paye.map((x, k) => (k === i ? (j ? [x[0], e.target.value as any] : [e.target.value as any, x[1]]) : x)) })} /></label>)}</div>)}</div></fieldset>
      <div className="grid sm:grid-cols-2 gap-3">{num('nssf_employee', 'NSSF from pay, %')}{num('nssf_employer', 'NSSF from the company, %')}{num('sdl', 'SDL, %')}{num('sdl_from', 'SDL applies from this many people')}{num('wcf', 'WCF, %')}{num('equipment_cap', 'Most taken for equipment, % of gross')}</div>
      <label className="flex items-start gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] mt-0.5 accent-primary" checked={r.deduct_absence} onChange={e => setR({ ...r, deduct_absence: e.target.checked })} /><span>Take pay for days marked absent</span></label>
      {r.deduct_absence && num('work_days', 'Divide the salary by this many days for one day away')}
    </form>}
  </Modal>;
};
export default Payroll;
