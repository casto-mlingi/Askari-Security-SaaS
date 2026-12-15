import React, { useState, useMemo, useEffect, Fragment } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { X, CheckCircle, Trash2 } from 'lucide-react';
import { Guard, IncidentReport, DisciplinaryCode, Site, LeaveRequest, Profile, Company } from '../types';
// ✅ FIXED: Imported only once, using the correct relative path
import { suggestDisciplinaryPolicy, generateFormalDisciplinaryRecord } from '../services/ai';
import { api } from '../services/api';
import { formatDate, Initial, PageHeader, ScoreBar, StatusBadge, statusLabel, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface DisciplinaryManagerProps {
  guards: Guard[];
  profiles: Profile[];
  incidents: IncidentReport[];
  disciplinaryCodes: DisciplinaryCode[];
  leaveRequests: LeaveRequest[];
  sites?: Site[];
  onUpdateLeaveStatus: (id: string, status: 'approved' | 'rejected') => void;
  onViewGuardAudit?: (guard: Guard) => void;
  onAddPolicy?: (policy: DisciplinaryCode) => void;
  onDeletePolicy?: (code: string) => void;
  onUpdatePolicy?: (code: string, updates: Partial<DisciplinaryCode>) => void;
  onAfterSaveRecord?: (guardId: string, penaltyPoints: number) => void;
}

const DisciplinaryManager: React.FC<DisciplinaryManagerProps> = ({
  guards,
  profiles,
  incidents,
  disciplinaryCodes,
  leaveRequests,
  sites = [],
  onUpdateLeaveStatus,
  onViewGuardAudit,
  onAddPolicy,
  onDeletePolicy,
  onUpdatePolicy,
  onAfterSaveRecord
}) => {
  const [view, setView] = useState<'performance' | 'incidents' | 'leave' | 'policies'>('performance');

  // Policy Generation State
  const [policyDesc, setPolicyDesc] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedPolicy, setGeneratedPolicy] = useState<DisciplinaryCode | null>(null);

  // Policy Editing State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<DisciplinaryCode | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editPoints, setEditPoints] = useState(0);
  const [editDescription, setEditDescription] = useState('');
  const [roughNotes, setRoughNotes] = useState('');
  const [selectedGuardId, setSelectedGuardId] = useState('');
  const [formalPreview, setFormalPreview] = useState<{ formal_report: string; incident_code: string; penalty_points: number } | null>(null);
  const [isSavingRecord, setIsSavingRecord] = useState(false);
  const [formalReportText, setFormalReportText] = useState('');
  const [incidentCodeText, setIncidentCodeText] = useState('');
  const [penaltyPointsValue, setPenaltyPointsValue] = useState<number>(0);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [guardContext, setGuardContext] = useState<{ company?: Company | null; site?: Site | null; supervisor?: Profile | null }>({});

  useEffect(() => {
    const loadCompanies = async () => {
      try {
        const r = await api.get<Company[]>('/companies');
        setCompanies(r.data || []);
      } catch { }
    };
    loadCompanies();
  }, []);

  useEffect(() => {
    const g = guards.find(x => x.id === selectedGuardId);
    if (!g) {
      setGuardContext({});
      return;
    }
    const company = companies.find(c => c.id === g.company_id) || null;
    const site = sites.find(s => s.id === g.current_site_id || s.id === g.assigned_site_id) || null;
    const supervisor = profiles.find(p => p.id === (g.assigned_supervisor_id || site?.supervisor_id || '')) || null;
    setGuardContext({ company, site, supervisor });
  }, [selectedGuardId, companies, sites, profiles, guards]);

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
    facets: [{ key: 'status', label: 'Status', get: r => r.status, format: statusLabel, order: ['pending', 'approved', 'rejected'] }, { key: 'type', label: 'Type', get: r => r.type, format: v => (v === 'long' ? 'Long leave' : 'Short leave') }],
    date: { label: 'Start date', get: r => r.start_date },
    sorts: [{ key: 'start', label: 'Start date', get: r => r.start_date }, { key: 'guard', label: 'Guard', get: r => guardById.get(r.guard_id)?.full_name }],
  });
  const leaveColumns: Column<LeaveRequest>[] = [
    { key: 'guard', header: 'Guard', sort: 'guard', mobile: 'title', cell: r => <div className="flex items-center gap-3"><Initial name={guardById.get(r.guard_id)?.full_name} /><span className="font-semibold">{guardById.get(r.guard_id)?.full_name || 'Unknown guard'}</span></div> },
    { key: 'type', header: 'Type', cell: r => (r.type === 'long' ? 'Long leave' : 'Short leave') },
    { key: 'dates', header: 'Dates', sort: 'start', cell: r => `${formatDate(r.start_date)} to ${formatDate(r.end_date)}` },
    { key: 'reason', header: 'Reason', className: 'max-w-xs', cell: r => r.reason },
    { key: 'status', header: 'Status', cell: r => <StatusBadge status={r.status} /> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => r.status === 'pending' && <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => onUpdateLeaveStatus(r.id, 'rejected')}>Reject</button><button type="button" className="btn btn-primary btn-sm" onClick={() => onUpdateLeaveStatus(r.id, 'approved')}>Approve</button></div> },
  ];

  const handleGeneratePolicy = async () => {
    if (!policyDesc) return;
    setIsGenerating(true);
    try {
      const result = await suggestDisciplinaryPolicy(policyDesc);
      if (result) {
        setGeneratedPolicy(result);
      }
    } catch {
      // Ignore
    }
    setIsGenerating(false);
  };

  const pendingCodes = useMemo(() => disciplinaryCodes.filter(c => c.is_ai_generated && !c.is_approved), [disciplinaryCodes]);
  const activeCodes = useMemo(() => disciplinaryCodes.filter(c => !c.is_ai_generated || c.is_approved), [disciplinaryCodes]);
  const confirmPolicy = () => {
    if (generatedPolicy && onAddPolicy) {
      onAddPolicy(generatedPolicy);
      setGeneratedPolicy(null);
      setPolicyDesc('');
    }
  };

  const openEditModal = (policy: DisciplinaryCode) => {
    setEditingPolicy(policy);
    setEditLabel(policy.label);
    setEditPoints(policy.points);
    setEditDescription(policy.description || '');
    setIsEditModalOpen(true);
  };

  const handleSaveEdit = () => {
    if (editingPolicy && onUpdatePolicy) {
      onUpdatePolicy(editingPolicy.code, {
        label: editLabel,
        points: editPoints,
        description: editDescription,
      });
      setIsEditModalOpen(false);
      setEditingPolicy(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Disciplinary" description="Scores, incident records, leave and the points policy." />
      <Tabs label="Disciplinary section" value={view} onChange={setView} items={[
        { id: 'performance', label: 'Performance', count: deployedGuards.length }, { id: 'incidents', label: 'Incidents', count: incidents.length },
        { id: 'leave', label: 'Leave requests', count: leaveRequests.length }, { id: 'policies', label: 'Policies', count: activeCodes.length },
      ]} />

      {view === 'performance' && <>
        <FilterBar f={perf} placeholder="Search guard or site" onExport={() => exportCsv('performance', ['Guard', 'NIDA number', 'Site', 'Supervisor', 'Incidents', 'Score %'], perf.filtered.map(g => [g.full_name, g.nida_number, siteName(g), supervisorName(g), incidents.filter(i => i.guard_id === g.id).length, g.performance_score ?? 0]))} />
        <DataTable f={perf} columns={perfColumns} rowKey={g => g.id} noun="guards" emptyTitle="No active guards" emptyHint="Scores appear once guards are deployed." />
      </>}

      {view === 'incidents' && (
        <div className="space-y-5">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
            <h3 className="text-lg font-semibold text-slate-900 tracking-tight mb-4">Record an incident</h3>
            {selectedGuardId && (
              <div className="mb-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-semibold text-slate-600">
                <div>Company: <span className="text-slate-900">{guardContext.company?.name || '—'}</span></div>
                <div>Site: <span className="text-slate-900">{guardContext.site?.name || '—'}</span></div>
                <div>Supervisor: <span className="text-slate-900">{guardContext.supervisor?.full_name || '—'}</span></div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <select value={selectedGuardId} onChange={e => setSelectedGuardId(e.target.value)} className="h-11 px-4 bg-white border border-slate-300 rounded-lg font-medium text-xs">
                <option value="">Select Guard</option>
                {guards.map(g => (
                  <option key={g.id} value={g.id}>{g.full_name}</option>
                ))}
              </select>
              <button
                onClick={async () => {
                  if (!roughNotes || !selectedGuardId) return;
                  const result = await generateFormalDisciplinaryRecord(roughNotes, disciplinaryCodes);
                  const data = (result && (result.formal_report || result.incident_code)) ? result : (result?.data || {});
                  const fr = String(data.formal_report || '');
                  const ic = String(data.incident_code || '');
                  const pts = typeof data.penalty_points === 'number' ? data.penalty_points : Number(data.penalty_points || 0);
                  setFormalReportText(fr);
                  setIncidentCodeText(ic);
                  setPenaltyPointsValue(pts);
                  setFormalPreview({ formal_report: fr, incident_code: ic, penalty_points: pts });
                }}
                className="h-12 px-6 bg-slate-900 text-white rounded-xl text-xs font-semibold"
              >
                Generate with AI
              </button>
              <button
                onClick={async () => {
                  if (!formalPreview || !selectedGuardId) return;
                  setIsSavingRecord(true);
                  let companyId = 'f2ffa67e-c5fc-4cb5-a81f-7cb0074eff4b';
                  try {
                    const parsed = JSON.parse(localStorage.getItem('amini_user') || 'null');
                    companyId = parsed?.company_id || companyId;
                  } catch { }
                  const payload = {
                    guard_id: selectedGuardId,
                    company_id: companyId,
                    formal_report: formalReportText,
                    penalty_points: penaltyPointsValue <= 0 ? penaltyPointsValue : -Math.abs(penaltyPointsValue),
                    incident_code: incidentCodeText,
                    rough_notes: roughNotes
                  };
                  await api.post('/disciplinary/records', payload);
                  try {
                    const pts = Math.abs(penaltyPointsValue <= 0 ? penaltyPointsValue : -Math.abs(penaltyPointsValue));
                    onAfterSaveRecord?.(selectedGuardId, pts);
                  } catch { }
                  setIsSavingRecord(false);
                  setFormalPreview(null);
                  setRoughNotes('');
                  setSelectedGuardId('');
                  setFormalReportText('');
                  setIncidentCodeText('');
                  setPenaltyPointsValue(0);
                }}
                disabled={isSavingRecord}
                className="h-11 px-6 bg-emerald-600 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
              >
                {isSavingRecord ? 'Saving...' : 'Save to Record'}
              </button>
            </div>
            <textarea
              value={roughNotes}
              onChange={e => setRoughNotes(e.target.value)}
              placeholder="Enter Rough Field Notes..."
              className="w-full h-28 mt-4 px-4 py-3 bg-white border border-slate-200 rounded-xl font-medium"
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
              <textarea
                value={formalReportText}
                onChange={e => setFormalReportText(e.target.value)}
                placeholder="Formal Report (AI will fill this)"
                className="md:col-span-2 w-full h-28 px-4 py-3 bg-white border border-slate-200 rounded-xl font-medium"
              />
              <div className="space-y-3">
                <input
                  type="text"
                  value={incidentCodeText}
                  onChange={e => setIncidentCodeText(e.target.value)}
                  placeholder="Incident Code (e.g., S.1)"
                  className="w-full h-12 px-4 bg-white border border-slate-200 rounded-xl font-medium text-xs"
                />
                <input
                  type="number"
                  value={penaltyPointsValue}
                  onChange={e => setPenaltyPointsValue(Number(e.target.value || 0))}
                  placeholder="Penalty Points (negative)"
                  className="w-full h-12 px-4 bg-white border border-slate-200 rounded-xl font-medium text-xs"
                />
              </div>
            </div>
            {formalPreview && (
              <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                <p className="text-xs font-medium text-slate-500">Formal Report</p>
                <pre className="text-xs whitespace-pre-wrap text-slate-800">{formalPreview.formal_report}</pre>
                <div className="mt-2 flex items-center gap-3">
                  <span className="px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold">{formalPreview.incident_code}</span>
                  <span className="px-2 py-1 rounded bg-red-50 text-red-700 border border-red-200 text-xs font-semibold">-{formalPreview.penalty_points} PTS</span>
                </div>
              </div>
            )}
          </div>
          <FilterBar f={inc} placeholder="Search guard, type or report" onExport={() => exportCsv('incidents', ['Guard', 'Site', 'Type', 'Severity', 'Points', 'Date', 'Report'], inc.filtered.map(i => [guardById.get(i.guard_id)?.full_name, siteName(guardById.get(i.guard_id)), codeLabel(i.code), statusLabel(i.severity), pointsOf(i), formatDate(i.created_at), i.notes]))} />
          <DataTable f={inc} columns={incColumns} rowKey={i => i.id} noun="incidents" emptyTitle="No incidents recorded" />
        </div>
      )}

      {view === 'leave' && <>
        <FilterBar f={leave} placeholder="Search guard or reason" />
        <DataTable f={leave} columns={leaveColumns} rowKey={r => r.id} noun="requests" emptyTitle="No leave requests" emptyHint="Requests from guards appear here for you to approve or reject." />
      </>}

      {view === 'policies' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-5">
            <div className="bg-slate-900 rounded-2xl p-6 text-white shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-40 h-40 bg-primary/20 rounded-full -mr-20 -mt-20 blur-3xl"></div>
              <h3 className="text-xl font-semibold mb-6 relative z-10">Draft a policy with AI</h3>
              <div className="space-y-4 relative z-10">
                <textarea
                  value={policyDesc}
                  onChange={e => setPolicyDesc(e.target.value)}
                  placeholder="Describe the misconduct to generate a policy code (e.g. 'Sleeping during night shift')..."
                  className="w-full h-32 p-4 bg-white/10 border border-white/10 rounded-lg text-sm font-medium outline-none focus:bg-white/20 transition-all placeholder:text-white/30"
                />
                <button
                  onClick={handleGeneratePolicy}
                  disabled={isGenerating || !policyDesc}
                  className="w-full py-2.5 bg-primary text-white font-semibold text-sm rounded-lg hover:bg-primary-light transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isGenerating ? 'Drafting' : 'Draft policy'}
                </button>
              </div>
            </div>

            {generatedPolicy && (
              <div className="bg-white p-6 rounded-2xl border border-primary/20 shadow-xl animate-in slide-in-from-top-4">
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">Generated Code</p>
                    <h4 className="text-xl font-semibold text-slate-900 tracking-tight">{generatedPolicy.code}</h4>
                  </div>
                  <span className="text-xl font-semibold text-red-600 tabular-nums">-{generatedPolicy.points} PTS</span>
                </div>
                <p className="text-sm font-medium text-slate-600 mb-2">{generatedPolicy.label}</p>
                <p className="text-xs text-slate-500 mb-6">{generatedPolicy.description}</p>
                <div className="flex gap-3">
                  <button onClick={() => setGeneratedPolicy(null)} className="flex-1 py-2.5 bg-slate-100 text-slate-500 font-semibold text-sm rounded-lg hover:bg-slate-200">Discard</button>
                  <button onClick={confirmPolicy} className="flex-1 py-2.5 bg-primary text-white font-semibold text-sm rounded-lg hover:bg-primary-dark">Activate Policy</button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-5 w-full">
            {pendingCodes.length > 0 && (
              <div className="bg-white rounded-2xl border border-primary/20 shadow-xl overflow-hidden animate-in slide-in-from-bottom-4">
                <div className="p-6 border-b border-primary/10 bg-primary/5">
                  <h3 className="text-lg font-semibold text-primary flex items-center gap-3">
                    <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                    Pending AI Approvals
                  </h3>
                </div>
                <div className="divide-y divide-primary/5 max-h-[400px] overflow-y-auto custom-scrollbar">
                  {pendingCodes.map(code => (
                    <div key={code.code} className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 group hover:bg-primary/5 transition-colors">
                      <div className="flex-grow">
                        <div className="flex items-center gap-3">
                          <span className="font-semibold text-slate-900 tracking-tight">{code.code}</span>
                          <span className="text-sm font-semibold text-white bg-red-600 px-2 py-0.5 rounded cursor-pointer hover:bg-red-700 transition-colors shadow-sm" onClick={() => openEditModal(code)}>
                            -{code.points} PTS
                          </span>
                        </div>
                        <p className="text-xs font-medium text-slate-500 mt-1">{code.label}</p>
                        {code.description && <p className="text-xs text-slate-500 mt-0.5 max-w-sm">{code.description}</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {onUpdatePolicy && (
                          <button onClick={() => onUpdatePolicy(code.code, { is_approved: true })} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-all flex items-center gap-2">
                            <CheckCircle className="w-3.5 h-3.5" /> Approve
                          </button>
                        )}
                        {onDeletePolicy && (
                          <button onClick={() => onDeletePolicy(code.code)} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-lg transition-all flex items-center gap-2">
                            <Trash2 className="w-3.5 h-3.5" /> Reject
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex-grow">
              <div className="p-6 border-b border-slate-100">
                <h3 className="text-lg font-semibold text-slate-900">Active Disciplinary Codes</h3>
              </div>
              <div className="divide-y divide-slate-50 max-h-[500px] overflow-y-auto custom-scrollbar">
                {activeCodes.map(code => (
                  <div key={code.code} className="p-6 flex items-center justify-between group hover:bg-slate-50 transition-colors">
                    <div className="flex-grow">
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-slate-900 tracking-tight">{code.code}</span>
                        <span className="text-sm font-semibold text-white bg-red-600 px-2 py-0.5 rounded cursor-pointer hover:bg-red-700 transition-colors shadow-sm" onClick={() => openEditModal(code)}>
                          -{code.points} Pts
                        </span>
                      </div>
                      <p className="text-xs font-medium text-slate-500 mt-1">{code.label}</p>
                      {code.description && <p className="text-xs text-slate-500 mt-0.5 max-w-sm">{code.description}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onUpdatePolicy && (
                        <button onClick={() => openEditModal(code)} className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-primary transition-colors">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L15.232 5.232z" /></svg>
                        </button>
                      )}
                      {onDeletePolicy && (
                        <button onClick={() => onDeletePolicy(code.code)} className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-red-500 transition-colors">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Policy Modal (Full-Screen Headless UI Dialog) */}
      <Transition appear show={isEditModalOpen && !!editingPolicy} as={Fragment}>
        <Dialog as="div" className="relative z-[9999] font-sans" onClose={() => setIsEditModalOpen(false)}>
          <Transition.Child
            as={Fragment}
            enter="ease-out duration-300"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="ease-in duration-200"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
          >
            <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm" aria-hidden="true" />
          </Transition.Child>

          <div className="fixed inset-0 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4 text-center sm:p-6">
              <Transition.Child
                as={Fragment}
                enter="ease-out duration-300"
                enterFrom="opacity-0 scale-95"
                enterTo="opacity-100 scale-100"
                leave="ease-in duration-200"
                leaveFrom="opacity-100 scale-100"
                leaveTo="opacity-0 scale-95"
              >
                <Dialog.Panel className="w-full max-w-2xl transform overflow-hidden rounded-2xl bg-white text-left align-middle shadow-2xl transition-all">

                  {/* Header */}
                  <div className="bg-ink p-6 text-white relative">
                    <button
                      onClick={() => setIsEditModalOpen(false)}
                      className="absolute top-6 right-6 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors focus:outline-none"
                    >
                      <X className="w-5 h-5" />
                    </button>
                    <Dialog.Title as="h3" className="text-2xl font-semibold">
                      Edit policy
                    </Dialog.Title>
                  </div>

                  {/* Body */}
                  <form onSubmit={(e) => { e.preventDefault(); handleSaveEdit(); }} className="p-6 space-y-5">
                    <div className="p-6 bg-slate-100 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 border border-slate-200">
                      <div>
                        <p className="text-xs font-semibold text-slate-500 mb-1">System Code</p>
                        <p className="text-xl font-semibold text-slate-900 tracking-tight">{editingPolicy?.code}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-semibold text-slate-500 mb-1">Origin</p>
                        <span className={`px-2 py-1 rounded text-xs font-semibold ${editingPolicy?.is_ai_generated ? 'bg-primary text-white' : 'bg-slate-800 text-white'}`}>
                          {editingPolicy?.is_ai_generated ? 'AI Generated' : 'System Default'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-slate-700">Policy Label</label>
                      <input value={editLabel} onChange={e => setEditLabel(e.target.value)} required className="w-full h-11 px-3.5 bg-white border border-slate-300 shadow-sm rounded-lg font-medium outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all text-slate-900" />
                    </div>

                    <div className="space-y-2 relative">
                      <label className="text-sm font-semibold text-primary flex items-center gap-2">
                        Points deducted
                      </label>
                      <input type="number" value={editPoints} onChange={e => setEditPoints(Number(e.target.value))} required min="0" max="100" className="w-full h-11 px-3.5 bg-white border border-red-200 shadow-sm rounded-lg font-semibold text-2xl text-red-600 outline-none focus:border-red-500 focus:ring-4 focus:ring-red-100 transition-all tabular-nums" />
                      <div className="absolute right-6 top-[3.2rem] text-sm font-semibold text-slate-400">PTS</div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-slate-700">Formal Description</label>
                      <textarea value={editDescription} onChange={e => setEditDescription(e.target.value)} rows={3} className="w-full p-6 bg-white border border-slate-300 shadow-sm rounded-lg font-medium outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all text-slate-600 resize-none leading-relaxed" />
                    </div>

                    <div className="flex gap-4 pt-4 border-t border-slate-100">
                      <button type="button" onClick={() => setIsEditModalOpen(false)} className="flex-1 py-2.5 bg-slate-100 text-slate-500 font-semibold text-sm rounded-lg hover:bg-slate-200 transition-all">Cancel</button>
                      <button type="submit" className="flex-1 py-2.5 bg-primary text-white font-semibold text-sm rounded-lg hover:bg-primary-dark hover:shadow-primary/20 hover:-translate-y-0.5 transition-all">
                        Save changes
                      </button>
                    </div>
                  </form>

                </Dialog.Panel>
              </Transition.Child>
            </div>
          </div>
        </Dialog>
      </Transition>
    </div>
  );
};

export default DisciplinaryManager;
