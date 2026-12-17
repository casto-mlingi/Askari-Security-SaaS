import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { DisciplinaryCode, Guard } from '../types';
import { Evidence, EvidencePicker } from './Evidence';
import { ago, Badge, cx, dateTime, Modal, notify, PageHeader, roleName, StatStrip, StatusBadge, statusLabel, useLive } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

export interface Step { who: string; who_role: string; action: string; note: string; evidence: string[]; for_client: boolean; created_at: string }
interface Report { id: string; number: number; client_name: string; site_id: string; site_name: string; supervisor_name?: string; guard_id?: string; guard_name?: string; title: string; detail: string; severity: string; happened_at?: string; evidence: string[]; status: string; sent_name: string; incident_id?: string; created_at: string; steps: Step[] }
const DID: Record<string, string> = { checked: 'checked it on site', confirmed: 'confirmed it', not_confirmed: 'could not confirm it', closed: 'closed it', note: 'wrote a note', reply: 'replied' };

export const Timeline: React.FC<{ steps: Step[]; staff?: boolean }> = ({ steps, staff }) => steps.length ? <ol className="space-y-4 border-l-2 border-slate-200 pl-4 ml-1">{steps.map((s, i) => <li key={i} className="relative"><span className="absolute -left-[1.4rem] top-1.5 w-2.5 h-2.5 rounded-full bg-primary" /><p><span className="font-semibold">{s.who}</span>, {roleName(s.who_role).toLowerCase()}, {DID[s.action] || s.action} <span className="text-slate-600">{ago(s.created_at)}</span>{staff && !s.for_client && <span className="ml-2"><Badge>Client does not see this</Badge></span>}</p><p className="whitespace-pre-wrap mt-0.5">{s.note}</p>{s.evidence?.length > 0 && <div className="mt-2"><Evidence files={s.evidence} /></div>}</li>)}</ol> : null;

const ClientReports: React.FC<{ companyId?: string; role: string; guards: Guard[]; codes: DisciplinaryCode[]; embedded?: boolean; onChanged: () => void }> = ({ companyId, role, guards, codes, embedded, onChanged }) => {
  const [rows, setRows] = useState<Report[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api.get<Report[]>(`/client-reports${companyId ? `?company_id=${companyId}` : ''}`).then(r => { setRows(o => r.data || o || []); if (r.error) notify('error', r.error); }), [companyId]);
  useEffect(() => { load(); }, [load]); useLive(['reports'], load);
  const f = useDataFilter<Report>(rows || [], { id: 'client-reports', search: r => `${r.number} ${r.title} ${r.client_name} ${r.site_name} ${r.guard_name || ''}`, facets: [{ key: 'status', label: 'Status', get: r => r.status, format: statusLabel, order: ['new', 'checked', 'confirmed', 'not_confirmed', 'closed'] }, { key: 'severity', label: 'Severity', get: r => r.severity, format: statusLabel, order: ['critical', 'high', 'medium', 'low'] }, { key: 'site', label: 'Site', get: r => r.site_name }, { key: 'client', label: 'Client', get: r => r.client_name }], date: { label: 'Date', get: r => r.created_at }, sorts: [{ key: 'date', label: 'Sent', get: r => r.created_at, desc: true }] });
  const cols: Column<Report>[] = [
    { key: 't', header: 'Report', mobile: 'title', cell: r => <div><p className="font-semibold">{r.title}</p><p className="text-sm text-slate-600">No. {r.number}, {r.client_name}</p></div> },
    { key: 'site', header: 'Site', cell: r => r.site_name }, { key: 'sev', header: 'Severity', cell: r => <StatusBadge status={r.severity} /> }, { key: 'st', header: 'Status', cell: r => <StatusBadge status={r.status} /> },
    { key: 'date', header: 'Sent', sort: 'date', cell: r => dateTime(r.created_at) }, { key: 'a', header: 'Actions', mobile: 'actions', align: 'right', cell: r => <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(r.id)}>Open</button> },
  ];
  if (!rows) return <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
  const n = (s: string) => rows.filter(r => r.status === s).length, current = rows.find(r => r.id === open);
  return <div className="space-y-5">
    {!embedded && <PageHeader title="Client reports" description="What clients saw at their sites. The supervisor checks on site, then the control room or operations manager decides." />}
    <StatStrip items={[{ label: 'New', value: n('new'), alert: n('new') > 0, note: 'Waiting for the supervisor' }, { label: 'Checked on site', value: n('checked'), note: 'Waiting for a decision' }, { label: 'Confirmed', value: n('confirmed') }, { label: 'Not confirmed', value: n('not_confirmed') }]} />
    <FilterBar f={f} placeholder="Search report, client, site or guard" onExport={() => exportCsv('client-reports', ['No.', 'Title', 'Client', 'Site', 'Guard', 'Severity', 'Status', 'Sent', 'Details', 'Outcome'], f.filtered.map(r => [r.number, r.title, r.client_name, r.site_name, r.guard_name, statusLabel(r.severity), statusLabel(r.status), dateTime(r.created_at), r.detail, r.steps[r.steps.length - 1]?.note]))} />
    <DataTable f={f} columns={cols} rowKey={r => r.id} noun="reports" emptyTitle="No reports from clients" emptyHint="Give a client a sign-in on the Clients page. What they send appears here and in the control room." />
    {current && <ReportModal r={current} role={role} guards={guards} codes={codes} onClose={() => setOpen(null)} onDone={() => { load(); onChanged(); }} />}
  </div>;
};

const ReportModal: React.FC<{ r: Report; role: string; guards: Guard[]; codes: DisciplinaryCode[]; onClose: () => void; onDone: () => void }> = ({ r, role, guards, codes, onClose, onDone }) => {
  const [act, setAct] = useState('');
  const [v, setV] = useState({ note: '', evidence: [] as string[], for_client: false, code: '', guard: r.guard_id || '' });
  const [busy, setBusy] = useState(false);
  const sup = role === 'supervisor', done = ['confirmed', 'not_confirmed'].includes(r.status);
  const here = guards.filter(g => g.status === 'active' && (g.current_site_id === r.site_id || g.id === r.guard_id));
  const choices: Array<[string, string]> = [...(['new', 'checked'].includes(r.status) ? [['checked', 'Write what I found']] as Array<[string, string]> : []), ...(!sup && ['new', 'checked'].includes(r.status) ? [['confirmed', 'It happened'], ['not_confirmed', 'It did not happen']] as Array<[string, string]> : []), ...(!sup && done ? [['closed', 'Close it']] as Array<[string, string]> : []), ['note', 'Add a note']];
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const x = await api.post(`/client-reports/${r.id}/steps`, { action: act, note: v.note, evidence: v.evidence, for_client: ['confirmed', 'not_confirmed', 'closed'].includes(act) ? true : v.for_client, incident_code: act === 'confirmed' ? v.code : undefined, guard_id: v.guard || undefined }); setBusy(false); if (x.error) return notify('error', x.error); notify('success', act === 'confirmed' && v.code ? 'Confirmed. The incident is on the guard\'s record.' : 'Saved.'); setAct(''); setV({ ...v, note: '', evidence: [], code: '' }); onDone(); };
  return <Modal title={r.title} description={`No. ${r.number}. ${r.client_name}, ${r.site_name}`} size="md" onClose={onClose} footer={act ? <><button type="button" className="btn btn-secondary" onClick={() => setAct('')}>Back</button><button type="submit" form="step" className="btn btn-primary" disabled={busy || !v.note.trim()}>Save</button></> : <div className="flex flex-wrap justify-end gap-2">{choices.map(([a, l], i) => <button key={a} type="button" className={cx('btn', i === 0 && a !== 'note' ? 'btn-primary' : 'btn-secondary')} onClick={() => setAct(a)}>{l}</button>)}</div>}>
    {act ? <form id="step" className="space-y-4" onSubmit={send}>
      <label className="block"><span className="field-label">{{ checked: 'What did you find on site?', confirmed: 'What will you do about it? The client reads this', not_confirmed: 'Why not? The client reads this', closed: 'Last words to the client', note: 'Note' }[act]}</span><textarea data-autofocus rows={4} className="field" value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></label>
      {act === 'confirmed' && <div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="field-label">Guard</span><select className="field" value={v.guard} onChange={e => setV({ ...v, guard: e.target.value })}><option value="">Not about one guard</option>{here.map(g => <option key={g.id} value={g.id}>{g.full_name}</option>)}</select></label><label className="block"><span className="field-label">Put on the guard's record as</span><select className="field" disabled={!v.guard} value={v.code} onChange={e => setV({ ...v, code: e.target.value })}><option value="">Do not record</option>{codes.filter(c => c.points > 0).map(c => <option key={c.code} value={c.code}>{c.label} ({c.points} points)</option>)}</select></label></div>}
      <div><p className="field-label">Photos or files</p><EvidencePicker value={v.evidence} onChange={evidence => setV({ ...v, evidence })} /></div>
      {['checked', 'note'].includes(act) && <label className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={v.for_client} onChange={e => setV({ ...v, for_client: e.target.checked })} />Let the client see this</label>}
    </form> : <div className="space-y-5">
      <div className="flex flex-wrap gap-2"><StatusBadge status={r.status} /><StatusBadge status={r.severity} /></div>
      <p className="whitespace-pre-wrap">{r.detail}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1"><dt className="text-slate-600">Sent by</dt><dd>{r.sent_name}, {dateTime(r.created_at)}</dd>{r.happened_at && <><dt className="text-slate-600">Happened</dt><dd>{dateTime(r.happened_at)}</dd></>}{r.guard_name && <><dt className="text-slate-600">Guard</dt><dd>{r.guard_name}</dd></>}<dt className="text-slate-600">Supervisor</dt><dd>{r.supervisor_name || 'None'}</dd></dl>
      <Evidence files={r.evidence} /><Timeline steps={r.steps} staff />
    </div>}
  </Modal>;
};
export default ClientReports;
