import React, { useState, useMemo } from 'react';
import { Plus } from 'lucide-react';
import { Guard, IncidentReport, DisciplinaryCode, Site, LeaveRequest, Profile, Company } from '../types';
import { suggestDisciplinaryPolicy, generateFormalDisciplinaryRecord } from '../services/ai';
import { Badge, ConfirmModal, formatDate, Initial, Modal, notify, PageHeader, ScoreBar, StatusBadge, statusLabel, Tabs } from './ui';
import { LEAVE_KIND, LeaveChecks } from './leave';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';
import PickPerson from './ui/PickPerson';

interface DisciplinaryManagerProps {
  guards: Guard[];
  profiles: Profile[];
  companies: Company[];
  incidents: IncidentReport[];
  disciplinaryCodes: DisciplinaryCode[];
  leaveRequests: LeaveRequest[];
  sites: Site[];
  userRole: string;
  companyId?: string;
  onUpdateLeaveStatus: (id: string, status: 'approved' | 'rejected') => void;
  onViewGuardAudit: (guard: Guard) => void;
  onAddPolicy: (policy: Partial<DisciplinaryCode>) => Promise<boolean>;
  onDeletePolicy: (code: string) => Promise<boolean>;
  onUpdatePolicy: (code: string, updates: Partial<DisciplinaryCode>) => Promise<boolean>;
  onSaveRecord: (guardId: string, r: { code: string; notes: string; points?: number }) => Promise<boolean>;
}

const DisciplinaryManager: React.FC<DisciplinaryManagerProps> = ({ guards, profiles, incidents, disciplinaryCodes, leaveRequests, sites, userRole, onUpdateLeaveStatus, onViewGuardAudit, onAddPolicy, onDeletePolicy, onUpdatePolicy, onSaveRecord }) => {
  const [view, setView] = useState<'performance' | 'incidents' | 'leave' | 'policies'>('performance');

  const [recording, setRecording] = useState(false);
  const [policy, setPolicy] = useState<Partial<DisciplinaryCode> & { isNew?: boolean } | null>(null);
  const [removing, setRemoving] = useState<DisciplinaryCode | null>(null);
  const isPrivileged = ['super_admin', 'system_hr'].includes(userRole);

  const deployedGuards = useMemo(() => guards.filter(g =>
    String((g as any)?.status || '').toLowerCase() === 'active'
  ), [guards]);

  const guardById = useMemo(() => new Map(guards.map(g => [g.id, g] as const)), [guards]);
  const siteOf = (g?: Guard) => sites.find(s => s.id === g?.current_site_id);
  const siteName = (g?: Guard) => siteOf(g)?.name || 'Unassigned';
  const supervisorName = (g?: Guard) => profiles.find(p => p.id === siteOf(g)?.supervisor_id)?.full_name || 'None';
  const codeLabel = (code?: string) => disciplinaryCodes.find(c => c.code === code)?.label || (code === 'OTHER_REPORT' ? 'Other report' : code || 'Other report');
  const pointsOf = (i: IncidentReport) => Number(i.penalty_points ?? disciplinaryCodes.find(c => c.code === i.code)?.points ?? 0);

  const perf = useDataFilter<Guard>(deployedGuards, {
    id: 'performance',
    search: g => `${g.full_name} ${g.nida_number} ${siteName(g)}`,
    facets: [
      { key: 'score', label: 'Score', get: g => { const v = Number(g.performance_score || 0); return v >= 80 ? '80' : v >= 50 ? '50' : '0'; }, format: v => ({ '80': '80% and above', '50': '50 to 79%', '0': 'Below 50%' } as Record<string, string>)[v], order: ['0', '50', '80'] },
      { key: 'site', label: 'Site', get: siteName },
      { key: 'supervisor', label: 'Supervisor', get: supervisorName },
    ],
    sorts: [{ key: 'score', label: 'Score', get: g => Number(g.performance_score || 0) }, { key: 'name', label: 'Name', get: g => g.full_name }, { key: 'site', label: 'Site', get: siteName }],
  });
  const perfColumns: Column<Guard>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3"><Initial name={g.full_name} /><div><p className="font-semibold">{g.full_name}</p><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'site', header: 'Site', sort: 'site', cell: siteName },
    { key: 'supervisor', header: 'Supervisor', cell: supervisorName },
    { key: 'incidents', header: 'Incidents', align: 'right', cell: g => incidents.filter(i => i.guard_id === g.id).length },
    { key: 'score', header: 'Score', sort: 'score', cell: g => <ScoreBar value={g.performance_score} /> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: g => <button type="button" className="btn btn-secondary btn-sm" onClick={() => onViewGuardAudit?.(g)}>View dossier</button> },
  ];

  const inc = useDataFilter<IncidentReport>(incidents, {
    id: 'incidents',
    search: i => `${guardById.get(i.guard_id)?.full_name || ''} ${codeLabel(i.code)} ${i.notes || ''}`,
    facets: [
      { key: 'severity', label: 'Severity', get: i => i.severity, format: statusLabel, order: ['critical', 'high', 'medium', 'low'] },
      { key: 'type', label: 'Type', get: i => codeLabel(i.code) },
      { key: 'site', label: 'Site', get: i => siteName(guardById.get(i.guard_id)) },
    ],
    date: { label: 'Date', get: i => i.created_at },
    sorts: [{ key: 'date', label: 'Date', get: i => i.created_at, desc: true }, { key: 'points', label: 'Points', get: pointsOf, desc: true }, { key: 'guard', label: 'Guard', get: i => guardById.get(i.guard_id)?.full_name }],
  });
  const incColumns: Column<IncidentReport>[] = [
    { key: 'guard', header: 'Guard', sort: 'guard', mobile: 'title', cell: i => { const g = guardById.get(i.guard_id); return <div className="flex items-center gap-3"><Initial name={g?.full_name} /><div><p className="font-semibold">{g?.full_name || 'Unknown guard'}</p><p className="text-sm text-slate-600">{siteName(g)}</p></div></div>; } },
    { key: 'type', header: 'Type', cell: i => codeLabel(i.code) },
    { key: 'severity', header: 'Severity', cell: i => <StatusBadge status={i.severity} /> },
    { key: 'points', header: 'Points', sort: 'points', align: 'right', cell: i => <span className="font-semibold">−{pointsOf(i)}</span> },
    { key: 'date', header: 'Date', sort: 'date', className: 'whitespace-nowrap', cell: i => formatDate(i.created_at) },
    { key: 'notes', header: 'Report', className: 'max-w-sm', cell: i => i.notes ? <details><summary className="line-clamp-1 text-slate-700 list-none underline decoration-slate-300 underline-offset-4">{i.notes.slice(0, 60)}{i.notes.length > 60 ? '…' : ''}</summary><p className="mt-1.5 text-left whitespace-pre-wrap">{i.notes}</p></details> : <span className="text-slate-500">No report</span> },
  ];

  const leave = useDataFilter<LeaveRequest>(leaveRequests, {
    id: 'leave',
    search: r => `${guardById.get(r.guard_id)?.full_name || ''} ${r.reason}`,
    facets: [{ key: 'status', label: 'Status', get: r => r.status, format: statusLabel, order: ['pending', 'approved', 'rejected'] }, { key: 'level', label: 'Level', get: r => r.level || 'normal', format: v => (v === 'critical' ? 'Critical' : 'Not critical') }, { key: 'type', label: 'Kind', get: r => r.category || 'other', format: v => LEAVE_KIND[v] || v }, { key: 'auto', label: 'Answered by', get: r => (r.status === 'pending' ? undefined : r.is_auto ? 'rule' : 'person'), format: v => (v === 'rule' ? 'The rules' : 'A person') }],
    date: { label: 'Start date', get: r => r.start_date },
    sorts: [{ key: 'start', label: 'Start date', get: r => r.start_date }, { key: 'guard', label: 'Guard', get: r => guardById.get(r.guard_id)?.full_name }],
  });
  const leaveColumns: Column<LeaveRequest>[] = [
    { key: 'guard', header: 'Guard', sort: 'guard', mobile: 'title', cell: r => <div className="flex items-center gap-3"><Initial name={guardById.get(r.guard_id)?.full_name} /><span className="font-semibold">{guardById.get(r.guard_id)?.full_name || 'Unknown guard'}</span></div> },
    { key: 'type', header: 'Type', cell: r => <span className="flex flex-wrap gap-1.5 items-center">{LEAVE_KIND[r.category || 'other']}{r.level === 'critical' && <Badge tone="bad">Critical</Badge>}</span> },
    { key: 'dates', header: 'Dates', sort: 'start', cell: r => `${formatDate(r.start_date)} to ${formatDate(r.end_date)}` },
    { key: 'reason', header: 'Reason', className: 'max-w-sm', cell: r => <div>{r.reason}{r.status === 'pending' && <LeaveChecks checks={r.checks} />}</div> },
    { key: 'status', header: 'Status', cell: r => <div><StatusBadge status={r.status} />{r.is_auto && <span className="block text-sm text-slate-600">by the rules</span>}</div> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => r.status === 'pending' && <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => onUpdateLeaveStatus(r.id, 'rejected')}>Reject</button><button type="button" className="btn btn-primary btn-sm" onClick={() => onUpdateLeaveStatus(r.id, 'approved')}>Approve</button></div> },
  ];

  const codes = useDataFilter<DisciplinaryCode>(disciplinaryCodes, {
    id: 'policies', search: c => `${c.code} ${c.label} ${c.description || ''}`,
    facets: [{ key: 'owner', label: 'Made by', get: c => (c.company_id ? 'own' : 'standard'), format: v => (v === 'own' ? 'Your company' : 'AMINI standard') }, { key: 'state', label: 'State', get: c => (c.is_ai_generated && !c.is_approved ? 'draft' : 'on'), format: v => (v === 'draft' ? 'Waiting for approval' : 'In use') }],
    sorts: [{ key: 'label', label: 'Name', get: c => c.label }, { key: 'points', label: 'Points', get: c => c.points, desc: true }],
  });
  const codeColumns: Column<DisciplinaryCode>[] = [
    { key: 'label', header: 'Policy', sort: 'label', mobile: 'title', cell: c => <div className="max-w-xl"><p className="font-semibold">{c.label}</p>{c.description && <p className="text-sm text-slate-600">{c.description}</p>}</div> },
    { key: 'code', header: 'Code', cell: c => c.code },
    { key: 'points', header: 'Points lost', sort: 'points', align: 'right', cell: c => <span className="font-semibold">{c.points}</span> },
    { key: 'owner', header: 'Made by', cell: c => (c.company_id ? 'Your company' : 'AMINI standard') },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: c => (isPrivileged || c.company_id) && <div className="flex @min-[54rem]:justify-end gap-2">
      {c.is_ai_generated && !c.is_approved && <button type="button" className="btn btn-primary btn-sm" onClick={() => onUpdatePolicy(c.code, { is_approved: true })}>Approve</button>}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPolicy(c)}>Edit</button><button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setRemoving(c)}>Delete</button></div> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Disciplinary" description="Scores, incident records, leave and the points policy."><button type="button" className="btn btn-primary" onClick={() => setRecording(true)}><Plus className="w-4 h-4" />Record incident</button></PageHeader>
      <Tabs label="Disciplinary section" value={view} onChange={setView} items={[
        { id: 'performance', label: 'Performance', count: deployedGuards.length }, { id: 'incidents', label: 'Incidents', count: incidents.length },
        { id: 'leave', label: 'Leave requests', count: leaveRequests.length }, { id: 'policies', label: 'Policies', count: disciplinaryCodes.length },
      ]} />

      {view === 'performance' && <>
        <FilterBar f={perf} placeholder="Search guard or site" onExport={() => exportCsv('performance', ['Guard', 'NIDA number', 'Site', 'Supervisor', 'Incidents', 'Score %'], perf.filtered.map(g => [g.full_name, g.nida_number, siteName(g), supervisorName(g), incidents.filter(i => i.guard_id === g.id).length, g.performance_score ?? 0]))} />
        <DataTable f={perf} columns={perfColumns} rowKey={g => g.id} noun="guards" emptyTitle="No active guards" emptyHint="Scores appear once guards are deployed." />
      </>}

      {view === 'incidents' && <>
          <FilterBar f={inc} placeholder="Search guard, type or report" onExport={() => exportCsv('incidents', ['Guard', 'Site', 'Type', 'Severity', 'Points', 'Date', 'Report'], inc.filtered.map(i => [guardById.get(i.guard_id)?.full_name, siteName(guardById.get(i.guard_id)), codeLabel(i.code), statusLabel(i.severity), pointsOf(i), formatDate(i.created_at), i.notes]))} />
          <DataTable f={inc} columns={incColumns} rowKey={i => i.id} noun="incidents" emptyTitle="No incidents recorded" />
      </>}

      {view === 'leave' && <>
        <FilterBar f={leave} placeholder="Search guard or reason" onExport={() => exportCsv('leave-requests', ['Guard', 'Kind', 'Level', 'First day', 'Last day', 'Reason', 'Status', 'Answered by the rules'], leave.filtered.map(r => [guardById.get(r.guard_id)?.full_name, LEAVE_KIND[r.category || 'other'], r.level === 'critical' ? 'Critical' : 'Not critical', r.start_date, r.end_date, r.reason, statusLabel(r.status), r.is_auto ? 'Yes' : 'No']))} />
        <DataTable f={leave} columns={leaveColumns} rowKey={r => r.id} noun="requests" emptyTitle="No leave requests" emptyHint="Requests from guards appear here for you to approve or reject." />
      </>}

      {view === 'policies' && <>
        <FilterBar f={codes} placeholder="Search policy or code" onExport={() => exportCsv('points-policy', ['Policy', 'Code', 'Points lost', 'Made by', 'Description'], codes.filtered.map(c => [c.label, c.code, c.points, c.company_id ? 'Your company' : 'AMINI standard', c.description]))}><button type="button" className="btn btn-secondary" onClick={() => setPolicy({ isNew: true, points: 10 })}><Plus className="w-4 h-4" />Add policy</button></FilterBar>
        <DataTable f={codes} columns={codeColumns} rowKey={c => c.code} noun="policies" emptyTitle="No policies yet" />
      </>}

      {recording && <RecordModal guards={deployedGuards} codes={disciplinaryCodes} siteName={siteName} onSave={onSaveRecord} onClose={() => setRecording(false)} />}
      {policy && <PolicyModal policy={policy} onSave={p => (policy.isNew ? onAddPolicy(p) : onUpdatePolicy(policy.code!, p))} onClose={() => setPolicy(null)} />}
      {removing && <ConfirmModal title={`Delete “${removing.label}”?`} body="Incidents already recorded with it keep their points." confirmLabel="Delete policy" onConfirm={() => onDeletePolicy(removing.code)} onClose={() => setRemoving(null)} />}
    </div>
  );
};

const RecordModal: React.FC<{ guards: Guard[]; codes: DisciplinaryCode[]; siteName: (g?: Guard) => string; onSave: DisciplinaryManagerProps['onSaveRecord']; onClose: () => void }> = ({ guards, codes, siteName, onSave, onClose }) => {
  const [v, setV] = useState({ guardId: '', code: '', points: '', notes: '' });
  const [busy, setBusy] = useState('');
  const guard = guards.find(g => g.id === v.guardId);
  const points = v.points === '' ? codes.find(c => c.code === v.code)?.points ?? 0 : Number(v.points);
  const write = async () => {
    setBusy('ai');
    try { const r = await generateFormalDisciplinaryRecord(v.notes, codes); setV(x => ({ ...x, notes: String(r.formal_report || x.notes), code: codes.some(c => c.code === r.incident_code) ? r.incident_code : x.code })); } catch (e: any) { notify('error', e.message); }
    setBusy('');
  };
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy('save'); const ok = await onSave(v.guardId, { code: v.code, notes: v.notes, points }); setBusy(''); if (ok) onClose(); };
  return <Modal title="Record incident" size="md" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="record" className="btn btn-primary" disabled={!!busy || !v.guardId}>{busy === 'save' ? 'Saving' : 'Save incident'}</button></>}>
    <form id="record" onSubmit={save} className="space-y-4">
      <PickPerson options={guards.map(g => ({ id: g.id, label: g.full_name, detail: `${siteName(g)}, score ${Math.round(Number(g.performance_score || 0))}%` }))} value={v.guardId} onPick={guardId => setV({ ...v, guardId })} placeholder="Search guard" max={8} />
      <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3"><label><span className="field-label">Type</span><select required className="field" value={v.code} onChange={e => setV({ ...v, code: e.target.value, points: '' })}><option value="">Choose a type</option>{codes.filter(c => !c.is_ai_generated || c.is_approved).map(c => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label><label><span className="field-label">Points lost</span><input type="number" min={0} max={100} className="field" value={v.points === '' ? points : v.points} onChange={e => setV({ ...v, points: e.target.value })} /></label></div>
      <label className="block"><span className="field-label">What happened?</span><textarea required rows={5} className="field" value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} /></label>
      <button type="button" className="btn btn-secondary btn-sm" disabled={!v.notes || !!busy} onClick={write}>{busy === 'ai' ? 'Writing' : 'Write it formally with AI'}</button>
      {guard && <p className="text-slate-700">{guard.full_name}'s score goes from {Math.round(Number(guard.performance_score || 0))}% to {Math.max(0, Math.round(Number(guard.performance_score || 0)) - points)}%.{Number(guard.performance_score || 0) - points <= 5 && <strong className="text-red-700"> At 5% or less the guard is blacklisted automatically.</strong>}</p>}
    </form></Modal>;
};

const PolicyModal: React.FC<{ policy: Partial<DisciplinaryCode> & { isNew?: boolean }; onSave: (p: Partial<DisciplinaryCode>) => Promise<boolean>; onClose: () => void }> = ({ policy, onSave, onClose }) => {
  const [v, setV] = useState({ code: policy.code || '', label: policy.label || '', description: policy.description || '', points: String(policy.points ?? 10) });
  const [busy, setBusy] = useState('');
  const draft = async () => { setBusy('ai'); try { const r = await suggestDisciplinaryPolicy(v.label); setV({ code: String(r.code || v.code), label: String(r.label || v.label), description: String(r.description || ''), points: String(Math.abs(Number(r.points) || 10)) }); } catch (e: any) { notify('error', e.message); } setBusy(''); };
  return <Modal title={policy.isNew ? 'Add policy' : 'Edit policy'} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="policy" className="btn btn-primary" disabled={!!busy}>{policy.isNew ? 'Add policy' : 'Save policy'}</button></>}>
    <form id="policy" className="space-y-4" onSubmit={async e => { e.preventDefault(); setBusy('save'); const ok = await onSave({ ...(policy.isNew ? { code: v.code } : {}), label: v.label, description: v.description, points: Number(v.points) }); setBusy(''); if (ok) onClose(); }}>
      <label className="block"><span className="field-label">What is not allowed?</span><input required className="field" placeholder="Sleeping on night duty" value={v.label} onChange={e => setV({ ...v, label: e.target.value })} /></label>
      {policy.isNew && <button type="button" className="btn btn-secondary btn-sm" disabled={!v.label || !!busy} onClick={draft}>{busy === 'ai' ? 'Drafting' : 'Draft the rest with AI'}</button>}
      <div className="grid grid-cols-2 gap-3">{policy.isNew && <label><span className="field-label">Short code</span><input required maxLength={40} className="field" placeholder="SLEEP" value={v.code} onChange={e => setV({ ...v, code: e.target.value.toUpperCase().replace(/[^A-Z0-9._-]/g, '') })} /></label>}<label><span className="field-label">Points lost</span><input required type="number" min={0} max={100} className="field" value={v.points} onChange={e => setV({ ...v, points: e.target.value })} /></label></div>
      <label className="block"><span className="field-label">Description</span><textarea rows={3} className="field" value={v.description} onChange={e => setV({ ...v, description: e.target.value })} /></label>
    </form></Modal>;
};

export default DisciplinaryManager;
