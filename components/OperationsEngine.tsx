import React, { useState, useMemo } from 'react';
import { Guard, Site, DisciplinaryCode, IncidentReport, Profile, AttendanceLog } from '../types';
import FileUploader from './FileUploader';
import { analyzeIncident } from '../services/ai';
import { api, fileUrl } from '../services/api';
import ForensicDisclosure from './ForensicDisclosure';
import AvatarImage from './AvatarImage';
import { AlertTriangle, Zap } from 'lucide-react';
import { Badge, formatDate, formatTime, Initial, Modal, notify, PageHeader, ScoreBar, StatusBadge, statusLabel, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface OperationsEngineProps {
  guards: Guard[];
  sites: Site[];
  incidents: IncidentReport[];
  siteReports: IncidentReport[];
  attendance: AttendanceLog[];
  onReportIncident: (guardId: string, r: { code: string; notes: string; points?: number; evidence_url?: string; site_id?: string }) => Promise<boolean>;
  onAttendance: () => void;
  disciplinaryCodes: DisciplinaryCode[];
  currentUser?: Profile;
}

const OperationsEngine: React.FC<OperationsEngineProps> = ({
  guards,
  sites,
  incidents,
  siteReports,
  attendance,
  onReportIncident,
  onAttendance,
  disciplinaryCodes,
  currentUser,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedGuardId, setSelectedGuardId] = useState<string>('');
  const [panelTab, setPanelTab] = useState<'operations' | 'incidents' | 'reports'>('operations');
  const [detailGuard, setDetailGuard] = useState<Guard | null>(null);

  // Incident Form State
  const [incidentCode, setIncidentCode] = useState('');
  const [incidentNotes, setIncidentNotes] = useState(''); // Formal notes
  const [roughNotes, setRoughNotes] = useState(''); // Input for AI
  const [evidence1, setEvidence1] = useState('');
  const [evidence2, setEvidence2] = useState('');
  const [evidence3, setEvidence3] = useState('');
  const [selectedSiteId, setSelectedSiteId] = useState('');

  const [isSyncing, setIsSyncing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const activeGuards = useMemo(() => {
    const base = guards
      .filter(g => String((g as any)?.status || '').toLowerCase() === 'active')
      .filter(g => (typeof g.performance_score === 'number' ? g.performance_score : 0) > 5);
    if (currentUser?.role === 'supervisor') {
      const allowedSiteIds = new Set(sites.filter(s => s.supervisor_id === currentUser.id).map(s => s.id));
      return base.filter(g => g.current_site_id && allowedSiteIds.has(g.current_site_id));
    }
    return base;
  }, [guards, sites, currentUser]);
  const incidentByGuard = useMemo(() => {
    return activeGuards.map(g => {
      const items = incidents.filter(i => i.guard_id === g.id);
      const points = items.reduce((acc, i) => {
        return acc + (i.penalty_points || 0);
      }, 0);
      return { guard: g, count: items.length, points };
    });
  }, [incidents, activeGuards]);

  const handleAnalyze = async () => {
    if (!roughNotes) return;
    setIsAnalyzing(true);
    try {
      const r = await analyzeIncident(roughNotes, disciplinaryCodes.map(c => ({ code: c.code, label: c.label, points: c.points })));
      if (disciplinaryCodes.some(c => c.code === r.recommended_code)) setIncidentCode(r.recommended_code);
      setIncidentNotes(String(r.formal_notes || roughNotes));
    } catch (e: any) { notify('error', e.message); }
    setIsAnalyzing(false);
  };

  const handleSubmit = async () => {
    if (isSyncing) return;
    const photos = [evidence1, evidence2, evidence3].filter(Boolean);
    setIsSyncing(true);
    const ok = await onReportIncident(selectedGuardId, { code: incidentCode, notes: incidentNotes + (photos.length > 1 ? `\n\nMore photos: ${photos.slice(1).join(', ')}` : ''), evidence_url: photos[0], site_id: selectedSiteId || undefined });
    setIsSyncing(false);
    if (!ok) return; // keep what was typed, so nothing has to be written twice
    setIsModalOpen(false);
    resetForm();
  };
  const latest = useMemo(() => { const m = new Map<string, AttendanceLog>(); attendance.filter(a => a.status === 'present').forEach(a => { if (!m.has(a.guard_id)) m.set(a.guard_id, a); }); return m; }, [attendance]);
  const onPost = (g: Guard) => { const a = latest.get(g.id); return a && !a.checked_out_at ? a : undefined; };
  const clock = async (g: Guard) => {
    const r = await api.post(onPost(g) ? '/ops/attendance/checkout' : '/ops/attendance', { guard_id: g.id });
    if (r.error) return notify('error', r.error);
    notify('success', `${g.full_name} is checked ${onPost(g) ? 'out' : 'in'}.`); onAttendance();
  };

  const resetForm = () => {
    setSelectedGuardId('');
    setIncidentCode('');
    setIncidentNotes('');
    setRoughNotes('');
    setEvidence1('');
    setEvidence2('');
    setEvidence3('');
    setSelectedSiteId('');
  };
  const siteName = (g?: Guard) => sites.find(x => x.id === g?.current_site_id)?.name || 'Unassigned';
  const codeLabel = (code?: string) => disciplinaryCodes.find(c => c.code === code)?.label || 'Other report';
  const openGuard = async (g: Guard) => { const res = await api.get<Guard>(`/guards/${g.id}`); if (res.data) setDetailGuard(res.data); else notify('error', res.error || 'The file did not open.'); };
  const report = (g?: Guard) => { setSelectedGuardId(g?.id || ''); setSelectedSiteId(g?.current_site_id || ''); setIsModalOpen(true); };

  type Row = (typeof incidentByGuard)[number];
  const roster = useDataFilter<Row>(incidentByGuard, {
    id: 'operations',
    search: r => `${r.guard.full_name} ${r.guard.nida_number} ${r.guard.phone || ''} ${siteName(r.guard)}`,
    facets: [
      { key: 'site', label: 'Site', get: r => siteName(r.guard) },
      { key: 'post', label: 'Checked in', get: r => (onPost(r.guard) ? 'yes' : 'no'), format: v => (v === 'yes' ? 'On post' : 'Not checked in') },
      { key: 'score', label: 'Score', get: r => { const v = Number(r.guard.performance_score || 0); return v >= 80 ? '80' : v >= 50 ? '50' : '0'; }, format: v => ({ '80': '80% and above', '50': '50 to 79%', '0': 'Below 50%' } as Record<string, string>)[v], order: ['0', '50', '80'] },
      { key: 'incidents', label: 'Incidents', get: r => (r.count ? 'yes' : 'no'), format: v => (v === 'yes' ? 'Has incidents' : 'No incidents') },
    ],
    sorts: [
      { key: 'name', label: 'Name', get: r => r.guard.full_name },
      { key: 'site', label: 'Site', get: r => siteName(r.guard) },
      { key: 'score', label: 'Score', get: r => Number(r.guard.performance_score || 0) },
      { key: 'incidents', label: 'Incidents', get: r => r.count, desc: true },
    ],
  });
  const rosterColumns: Column<Row>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: ({ guard: g }) => <div className="flex items-center gap-3"><AvatarImage filename={g.passport_photo_url} alt={g.full_name} className="w-9 h-9 rounded-lg object-cover" /><div><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => openGuard(g)}>{g.full_name}</button><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'site', header: 'Site', sort: 'site', cell: r => siteName(r.guard) },
    { key: 'phone', header: 'Phone', cell: r => r.guard.phone ? <a className="text-primary-dark hover:underline tabular-nums whitespace-nowrap" href={`tel:${r.guard.phone}`}>{r.guard.phone}</a> : 'Not given' },
    { key: 'post', header: 'Checked in', cell: r => { const a = onPost(r.guard); return a ? <Badge tone="good">{`Since ${formatTime(a.checked_in_at)}`}</Badge> : <span className="text-slate-600">No</span>; } },
    { key: 'incidents', header: 'Incidents', sort: 'incidents', align: 'right', cell: r => r.count },
    { key: 'score', header: 'Score', sort: 'score', cell: r => <ScoreBar value={r.guard.performance_score} /> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: r => <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => clock(r.guard)}>{onPost(r.guard) ? 'Check out' : 'Check in'}</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => report(r.guard)}>Report</button></div> },
  ];

  const known = useMemo(() => incidents.filter(i => guards.some(g => g.id === i.guard_id)), [incidents, guards]);
  const guardOf = (i: IncidentReport) => guards.find(g => g.id === i.guard_id);
  const log = useDataFilter<IncidentReport>(known, {
    id: 'operations-incidents',
    search: i => `${guardOf(i)?.full_name || ''} ${codeLabel(i.code)} ${i.notes || ''}`,
    facets: [
      { key: 'severity', label: 'Severity', get: i => i.severity, format: statusLabel, order: ['critical', 'high', 'medium', 'low'] },
      { key: 'type', label: 'Type', get: i => codeLabel(i.code) },
      { key: 'site', label: 'Site', get: i => i.site_name || siteName(guardOf(i)) },
    ],
    date: { label: 'Date', get: i => i.created_at },
    sorts: [{ key: 'date', label: 'Date', get: i => i.created_at, desc: true }, { key: 'points', label: 'Points', get: i => Number(i.penalty_points || 0), desc: true }],
  });
  const logColumns: Column<IncidentReport>[] = [
    { key: 'guard', header: 'Guard', mobile: 'title', cell: i => <div className="flex items-center gap-3"><Initial name={guardOf(i)?.full_name} /><div><p className="font-semibold">{guardOf(i)?.full_name}</p><p className="text-sm text-slate-600">{i.site_name || siteName(guardOf(i))}</p></div></div> },
    { key: 'type', header: 'Type', cell: i => codeLabel(i.code) },
    { key: 'severity', header: 'Severity', cell: i => <StatusBadge status={i.severity || 'low'} /> },
    { key: 'points', header: 'Points', sort: 'points', align: 'right', cell: i => <span className="font-semibold">−{i.penalty_points || 0}</span> },
    { key: 'date', header: 'Date', sort: 'date', className: 'whitespace-nowrap', cell: i => `${formatDate(i.created_at)}, ${new Date(i.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` },
    { key: 'notes', header: 'Report', className: 'max-w-sm', cell: i => i.notes || <span className="text-slate-500">No report</span> },
  ];
  const rep = useDataFilter<IncidentReport>(siteReports, {
    id: 'site-reports', search: i => `${i.title || ''} ${i.notes || ''} ${i.reported_by || ''} ${i.site_name || ''}`,
    facets: [{ key: 'severity', label: 'Severity', get: i => i.severity, format: statusLabel, order: ['critical', 'high', 'medium', 'low'] }, { key: 'site', label: 'Site', get: i => i.site_name }],
    date: { label: 'Date', get: i => i.created_at }, sorts: [{ key: 'date', label: 'Date', get: i => i.created_at, desc: true }],
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Operations" description="Your guards, who is checked in, and what happened on site.">
        <button type="button" className="btn btn-primary" onClick={() => report()}><AlertTriangle className="w-4 h-4" />Report incident</button>
      </PageHeader>
      <Tabs label="Operations section" value={panelTab} onChange={setPanelTab} items={[{ id: 'operations', label: 'Guards', count: activeGuards.length }, { id: 'incidents', label: 'Incidents', count: known.length }, { id: 'reports', label: 'Site reports', count: siteReports.length }]} />
      {panelTab === 'operations' ? <>
        <FilterBar f={roster} placeholder="Search guard, phone or site" onExport={() => exportCsv('operations', ['Guard', 'NIDA number', 'Phone', 'Site', 'Incidents', 'Points', 'Score %'], roster.filtered.map(r => [r.guard.full_name, r.guard.nida_number, r.guard.phone, siteName(r.guard), r.count, r.points, r.guard.performance_score ?? 0]))} />
        <DataTable f={roster} columns={rosterColumns} rowKey={r => r.guard.id} noun="guards" emptyTitle="No guards on duty" emptyHint="Active guards at your sites appear here." />
      </> : panelTab === 'reports' ? <>
        <FilterBar f={rep} placeholder="Search report, guard or site" onExport={() => exportCsv('site-reports', ['Title', 'From', 'Site', 'Severity', 'Date', 'Report'], rep.filtered.map(i => [i.title, i.reported_by, i.site_name, statusLabel(i.severity), formatDate(i.created_at), i.notes]))} />
        <DataTable f={rep} noun="reports" rowKey={i => i.id} emptyTitle="No site reports yet" emptyHint="Problems that guards report from the app or by USSD appear here." columns={[
          { key: 'title', header: 'Report', mobile: 'title', cell: i => <div><p className="font-semibold">{i.title || 'Site report'}</p><p className="text-sm text-slate-600 whitespace-pre-wrap">{i.notes}</p></div> },
          { key: 'from', header: 'From', cell: i => i.reported_by || 'Guard' }, { key: 'site', header: 'Site', cell: i => i.site_name || 'Not given' },
          { key: 'severity', header: 'Severity', cell: i => <StatusBadge status={i.severity} /> },
          { key: 'photo', header: 'Photo', cell: i => i.evidence_url ? <a className="text-primary-dark underline" target="_blank" rel="noreferrer" href={fileUrl(i.evidence_url)}>Open</a> : 'None' },
          { key: 'date', header: 'Sent', sort: 'date', className: 'whitespace-nowrap', cell: i => `${formatDate(i.created_at)}, ${formatTime(i.created_at)}` },
        ]} />
      </> : <>
        <FilterBar f={log} placeholder="Search guard, type or report" onExport={() => exportCsv('operations-incidents', ['Guard', 'Site', 'Type', 'Severity', 'Points', 'Date', 'Report'], log.filtered.map(i => [guardOf(i)?.full_name, i.site_name || siteName(guardOf(i)), codeLabel(i.code), statusLabel(i.severity), i.penalty_points || 0, formatDate(i.created_at), i.notes]))} />
        <DataTable f={log} columns={logColumns} rowKey={i => i.id} noun="incidents" emptyTitle="No incidents recorded" />
      </>}

      {isModalOpen && (
        <Modal title="Report incident" size="md" onClose={() => setIsModalOpen(false)} footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setIsModalOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={isSyncing || !selectedGuardId || !incidentCode || !incidentNotes} onClick={handleSubmit}>{isSyncing ? 'Saving' : 'Save incident'}</button>
        </>}>
          <div className="space-y-5">
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="block"><span className="field-label">Guard</span><select className="field" value={selectedGuardId} onChange={e => { setSelectedGuardId(e.target.value); const g = guards.find(x => x.id === e.target.value); if (g?.current_site_id) setSelectedSiteId(g.current_site_id); }}><option value="">Choose a guard</option>{activeGuards.map(g => <option key={g.id} value={g.id}>{g.full_name}</option>)}</select></label>
              <label className="block"><span className="field-label">Site</span><select className="field" value={selectedSiteId} onChange={e => setSelectedSiteId(e.target.value)}><option value="">Choose a site</option>{sites.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            </div>
            <div>
              <label className="block"><span className="field-label">What happened?</span><textarea rows={3} className="field" placeholder="Guard found asleep at the gate at 03:00" value={roughNotes} onChange={e => setRoughNotes(e.target.value)} /></label>
              <button type="button" className="btn btn-secondary btn-sm mt-2" disabled={!roughNotes || isAnalyzing} onClick={handleAnalyze}><Zap className="w-4 h-4" />{isAnalyzing ? 'Writing the report' : 'Write the report with AI'}</button>
            </div>
            <label className="block"><span className="field-label">Incident type</span><select className="field" value={incidentCode} onChange={e => setIncidentCode(e.target.value)}><option value="">Choose a type</option>{disciplinaryCodes.map(c => <option key={c.code} value={c.code}>{c.label} ({c.points} points)</option>)}</select></label>
            <label className="block"><span className="field-label">Formal report</span><textarea rows={4} className="field" value={incidentNotes} onChange={e => setIncidentNotes(e.target.value)} /></label>
            <div>
              <p className="field-label">Photos, if you have them</p>
              <div className="grid grid-cols-3 gap-3">
                <FileUploader label="Main" fileUrl={evidence1} onUpload={setEvidence1} onRemove={() => setEvidence1('')} className="!h-28" />
                <FileUploader label="Wider view" fileUrl={evidence2} onUpload={setEvidence2} onRemove={() => setEvidence2('')} className="!h-28" />
                <FileUploader label="Extra" fileUrl={evidence3} onUpload={setEvidence3} onRemove={() => setEvidence3('')} className="!h-28" />
              </div>
            </div>
            {selectedGuardId && <div className="border-t border-slate-200 pt-4">
              <h3 className="text-base mb-1">Earlier incidents</h3>
              <ul className="divide-y divide-slate-200 text-[15px]">
                {incidents.filter(i => i.guard_id === selectedGuardId).slice(0, 3).map(i => <li key={i.id} className="py-2 flex justify-between gap-3"><span>{codeLabel(i.code)}, {formatDate(i.created_at)}</span><span className="tabular-nums">−{i.penalty_points || 0}</span></li>)}
                {!incidents.some(i => i.guard_id === selectedGuardId) && <li className="py-2 text-slate-600">None recorded</li>}
              </ul>
            </div>}
          </div>
        </Modal>
      )}
      {detailGuard && <ForensicDisclosure guard={detailGuard} incidents={incidents} disciplinaryCodes={disciplinaryCodes} onClose={() => setDetailGuard(null)} />}
    </div>
  );
};

export default OperationsEngine;
