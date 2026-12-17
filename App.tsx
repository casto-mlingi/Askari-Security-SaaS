import React, { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Layout from './components/Layout';
import Auth from './components/Auth';
import { canOpen, getNavItems, homeOf, ONE_COMPANY } from './components/navigation';
import { FindItem } from './components/QuickFind';
import { NotificationManager } from './components/Notification';
import { formatDate, humanize, isoDay, notify, useLive } from './components/ui';
import { presetFilter } from './components/ui/filters';
import { api, session } from './services/api';
import type { ChatKind } from './components/Chat';
import { setOwner } from './utils/export';
import { Announcement, ApiResponse, AttendanceLog, Company, DisciplinaryCode, DisciplinaryRecord, Guard, IncidentReport, LeaveRequest, Profile, ResubmitRequest, Site, UserRole } from './types';

// Each page is downloaded the first time it is opened, so signing in stays quick.
const RosterPage = lazy(() => import('./components/RosterManager'));
const Dashboard = lazy(() => import('./components/Dashboard'));
const ControlRoom = lazy(() => import('./components/ControlRoom'));
const UssdDesk = lazy(() => import('./components/UssdDesk'));
const Notices = lazy(() => import('./components/Notices'));
const ActivityLog = lazy(() => import('./components/ActivityLog'));
const IntakeManager = lazy(() => import('./components/IntakeManager'));
const VettingWorkflow = lazy(() => import('./components/VettingWorkflow'));
const ProcurementDashboard = lazy(() => import('./components/ProcurementDashboard'));
const StockInPage = lazy(() => import('./components/StockInPage'));
const BlacklistManager = lazy(() => import('./components/BlacklistManager'));
const OperationsEngine = lazy(() => import('./components/OperationsEngine'));
const SiteManager = lazy(() => import('./components/SiteManager'));
const TacticalMonitor = lazy(() => import('./components/TacticalMonitor'));
const DisciplinaryManager = lazy(() => import('./components/DisciplinaryManager'));
const PersonnelRegistry = lazy(() => import('./components/PersonnelRegistry'));
const CompanyRegistry = lazy(() => import('./components/CompanyRegistry'));
const Payroll = lazy(() => import('./components/Payroll'));
const Clients = lazy(() => import('./components/Clients'));
const Plans = lazy(() => import('./components/Plans'));
const DataCheck = lazy(() => import('./components/DataCheck'));
const Access = lazy(() => import('./components/Access'));
const SystemPage = lazy(() => import('./components/SystemPage'));
const InterviewReport = lazy(() => import('./components/InterviewReport'));
const ApplicantDashboard = lazy(() => import('./components/ApplicantDashboard'));
const GuardOperations = lazy(() => import('./components/GuardOperations'));
const GuardProfile = lazy(() => import('./components/GuardProfile'));
const Messages = lazy(() => import('./components/Chat'));
const ChatModal = lazy(() => import('./components/Chat').then(m => ({ default: m.ChatModal })));
const Patrols = lazy(() => import('./components/Patrols'));
const ClientReports = lazy(() => import('./components/ClientReports'));
const SiteLog = lazy(() => import('./components/SiteLog'));
const Overtime = lazy(() => import('./components/Overtime'));
const ClientPortal = lazy(() => import('./components/ClientPortal'));
const NoticeBoard = lazy(() => import('./components/NoticeBoard'));
const WaitForApproval = lazy(() => import('./components/WaitForApproval'));
const ForensicDisclosure = lazy(() => import('./components/ForensicDisclosure'));

const PAGES: Record<string, () => Promise<unknown>> = {
  'overview': () => import('./components/Dashboard'),
  'control': () => import('./components/ControlRoom'),
  'ussd': () => import('./components/UssdDesk'),
  'notices': () => import('./components/Notices'),
  'activity': () => import('./components/ActivityLog'),
  'intake': () => import('./components/IntakeManager'),
  'vetting': () => import('./components/VettingWorkflow'),
  'procurement': () => import('./components/ProcurementDashboard'),
  'stock-in': () => import('./components/StockInPage'),
  'blacklisted': () => import('./components/BlacklistManager'),
  'operations': () => import('./components/OperationsEngine'),
  'sites': () => import('./components/SiteManager'),
  'tactical-monitor': () => import('./components/TacticalMonitor'),
  'disciplinary': () => import('./components/DisciplinaryManager'),
  'registry': () => import('./components/PersonnelRegistry'),
  'companies': () => import('./components/CompanyRegistry'),
  'interview-report': () => import('./components/InterviewReport'),
  'wait-approval': () => import('./components/WaitForApproval'),
  'roster': () => import('./components/RosterManager'),
  'payroll': () => import('./components/Payroll'),
  'clients': () => import('./components/Clients'),
  'invoices': () => import('./components/Clients'),
  'data-check': () => import('./components/DataCheck'),
  'access': () => import('./components/Access'),
  'application-status': () => import('./components/ApplicantDashboard'),
  'profile-update': () => import('./components/IntakeManager'),
  'messages': () => import('./components/Chat'),
  'patrols': () => import('./components/Patrols'),
  'client-reports': () => import('./components/ClientReports'),
  'site-log': () => import('./components/SiteLog'),
  'overtime': () => import('./components/Overtime'),
  'client-home': () => import('./components/ClientPortal'),
  'notice-board': () => import('./components/NoticeBoard'),
};

interface Account { id: string; full_name: string; role: string; email: string; company_id?: string | null }
interface Data {
  guards: Guard[]; sites: Site[]; profiles: Profile[]; companies: Company[]; records: DisciplinaryRecord[]; codes: DisciplinaryCode[];
  leave: LeaveRequest[]; attendance: AttendanceLog[]; notices: Announcement[]; edits: ResubmitRequest[]; blacklist: Guard[]; alerts: any[];
}
const EMPTY: Data = { guards: [], sites: [], profiles: [], companies: [], records: [], codes: [], leave: [], attendance: [], notices: [], edits: [], blacklist: [], alerts: [] };
const ALL = Object.keys(EMPTY) as Array<keyof Data>;
const savedAccount = (): Account | null => { try { return session.token() ? JSON.parse(localStorage.getItem('amini_user') || 'null') : null; } catch { return null; } };
const Loading = () => <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
const PARTS: Record<keyof Data, (role: string) => string | null> = {
  guards: r => (r === 'guard' || r === 'applicant' ? '/guards' : '/guards?view=list'),
  sites: () => '/sites', profiles: () => '/profiles', companies: () => '/companies',
  records: r => (r === 'applicant' ? null : '/disciplinary/records'), codes: () => '/disciplinary-codes',
  leave: r => (r === 'applicant' ? null : '/ops/leave-requests'), attendance: r => (r === 'applicant' ? null : '/ops/attendance?hours=24'),
  notices: () => '/announcements', edits: r => (['super_admin', 'system_hr', 'applicant'].includes(r) ? '/resubmit-requests' : null),
  blacklist: r => (canOpen(r, 'blacklisted') ? '/guards/blacklisted' : null), alerts: r => (['super_admin', 'system_hr'].includes(r) ? '/admin/alerts/high-incidents' : null),
};
const PART_NAMES: Record<keyof Data, string> = { guards: 'guards', sites: 'sites', profiles: 'staff', companies: 'companies', records: 'incidents', codes: 'points policy', leave: 'leave requests', attendance: 'check-ins', notices: 'announcements', edits: 'edit requests', blacklist: 'blacklist', alerts: 'incident alerts' };

const App: React.FC = () => {
  const [account, setAccount] = useState<Account | null>(savedAccount);
  const [tab, showTab] = useState(() => homeOf(savedAccount()?.role));
  // The page you are on stays until the next one is ready, instead of flashing a loading message.
  const setTab = useCallback((t: string) => startTransition(() => showTab(t)), []);
  const [full, setData] = useState<Data>(EMPTY);
  const [picked, setPicked] = useState(() => { try { return sessionStorage.getItem('amini_company') || ''; } catch { return ''; } });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [endedNote, setEndedNote] = useState('');
  const [openedGuard, setOpenedGuard] = useState<Guard | null>(null);
  const [intakeGuard, setIntakeGuard] = useState<Guard | null>(null);
  const [unread, setUnread] = useState(0);
  const [chatTo, setChatTo] = useState<{ kind: ChatKind; id: string; title: string } | null>(null);
  const lastLoad = useRef(0);
  const who = useRef(account?.id);
  who.current = account?.id;

  const role = String(account?.role || '').toLowerCase();
  const userRole = role as UserRole;
  const companyId = account?.company_id || undefined;
  // A super admin can look at one company at a time. Every page then shows only that company.
  const only = role === 'super_admin' && full.companies.some(c => c.id === picked) ? picked : '';
  const data = useMemo<Data>(() => {
    if (!only) return full;
    const own = new Set(full.guards.filter(g => g.company_id === only).map(g => g.id)), sites = full.sites.filter(s => s.company_id === only), here = new Set(sites.map(s => s.id)), name = full.companies.find(c => c.id === only)?.name;
    return { ...full, sites, guards: full.guards.filter(g => own.has(g.id) || g.status === 'marketplace'), profiles: full.profiles.filter(p => p.company_id === only), records: full.records.filter(r => own.has(r.guard_id)), codes: full.codes.filter(c => !c.company_id || c.company_id === only),
      leave: full.leave.filter(l => own.has(l.guard_id)), attendance: full.attendance.filter(a => here.has(a.site_id)), notices: full.notices.filter(n => !n.company_id || n.company_id === only), blacklist: full.blacklist.filter(g => g.company_id === only), alerts: full.alerts.filter(a => a.company_name === name) };
  }, [full, only]);
  const workId = companyId || only || (full.companies.length === 1 ? full.companies[0].id : undefined);
  const pickCompany = (id: string) => { setPicked(id); try { sessionStorage.setItem('amini_company', id); } catch { } };
  const isGuard = role === 'guard', isApplicant = role === 'applicant', isClient = role === 'client';
  const workName = full.companies.find(c => c.id === workId)?.name;
  useEffect(() => { setOwner(workName || 'AMINI'); }, [workName]);
  const privileged = role === 'super_admin' || role === 'system_hr';

  const change = useCallback(<K extends keyof Data>(key: K, fn: (now: Data[K]) => Data[K]) => setData(d => ({ ...d, [key]: fn(d[key]) })), []);
  const patchGuard = useCallback((id: string, u: Partial<Guard> | null) => change('guards', list => (u === null ? list.filter(g => g.id !== id) : list.map(g => (g.id === id ? { ...g, ...u } : g)))), [change]);
  const addGuard = useCallback((g: Guard) => change('guards', list => [g, ...list.filter(x => x.id !== g.id)]), [change]);

  const load = useCallback(async (parts: Array<keyof Data> = ALL) => {
    const id = account?.id;
    if (!id) return;
    const results = await Promise.all(parts.map(async k => { const p = role === 'client' ? null : PARTS[k](role); return [k, p ? await api.get<any[]>(p) : { data: [] }] as [keyof Data, ApiResponse<any[]>]; }));
    if (who.current !== id) return; // someone else signed in while this was loading
    setData(d => ({ ...d, ...Object.fromEntries(results.filter(([, r]) => r.data).map(([k, r]) => [k, r.data])) }));
    const failed = results.filter(([, r]) => r.error);
    if (parts === ALL) { setLoadError(failed.length ? `Could not load ${failed.map(([k]) => PART_NAMES[k]).join(', ')}. ${failed[0][1].error}` : ''); setLoading(false); lastLoad.current = Date.now(); }
  }, [account?.id, role]);

  const signIn = useCallback((s: { token: string; file_token?: string; user: Account }) => {
    session.save(s);
    try { localStorage.setItem('amini_user', JSON.stringify(s.user)); } catch { }
    setEndedNote(''); setData(EMPTY); setLoading(true); setOpenedGuard(null); setIntakeGuard(null);
    setTab(homeOf(String(s.user.role).toLowerCase()));
    setAccount(s.user);
  }, []);
  const signOut = useCallback((note = '') => {
    session.clear();
    setAccount(null); setData(EMPTY); setLoading(true); setOpenedGuard(null); setIntakeGuard(null); setEndedNote(note);
  }, []);

  // Opening the app again: renew the session first, so a role change or a closed account takes effect.
  // Once the first page is up, fetch the others in the background so they open at once, even if the signal drops.
  useEffect(() => {
    if (loading || !account || (navigator as any).connection?.saveData) return;
    const t = setTimeout(() => getNavItems(role, account as any).forEach(i => PAGES[i.tab]?.().catch(() => { })), 1200);
    return () => clearTimeout(t);
  }, [loading, account?.id, role]);
  const renewed = useRef(false);
  useEffect(() => {
    if (!account) return;
    let off = false;
    (async () => {
      if (!renewed.current) {
        renewed.current = true;
        const r = await api.post<any>('/auth/refresh');
        if (off) return;
        if (r.data) {
          session.save(r.data);
          try { localStorage.setItem('amini_user', JSON.stringify(r.data.user)); } catch { }
          if (r.data.user.role !== account.role || r.data.user.company_id !== account.company_id) { setTab(homeOf(r.data.user.role)); setAccount(r.data.user); return; }
        } else if (r.status === 401) return signOut('Your session has ended. Sign in again.');
      }
      load();
    })();
    return () => { off = true; };
  }, [account?.id, account?.role, account?.company_id]);

  useEffect(() => {
    const ended = () => signOut('Your session has ended. Sign in again.');
    const back = () => { if (document.visibilityState === 'visible' && lastLoad.current && Date.now() - lastLoad.current > 60000) load(); };
    window.addEventListener('amini:session-ended', ended);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('amini:session-ended', ended); document.removeEventListener('visibilitychange', back); };
  }, [signOut, load]);

  // Someone else's change reaches this screen within 20 seconds. Only the lists that changed are fetched again.
  useEffect(() => {
    if (!account || loading) return;
    let last: { started: number; v: Record<string, number> } | null = null, off = false;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await api.get<{ started: number; v: Record<string, number> }>('/sync/versions');
      if (off || !r.data) return;
      const before = last; last = r.data;
      if (!before) return;
      if (before.started !== r.data.started) return load();
      const changed = Object.keys(r.data.v).filter(k => (r.data!.v[k] || 0) !== (before.v[k] || 0));
      if (changed.length) window.dispatchEvent(new CustomEvent('amini:changed', { detail: changed }));
      const parts = ALL.filter(k => changed.includes(k));
      if (parts.length) load(parts);
    };
    look();
    const t = setInterval(look, 20000);
    return () => { off = true; clearInterval(t); };
  }, [account?.id, loading, load]);

  const countUnread = useCallback(() => { if (!account || role === 'applicant' || role === 'system_hr' || (role === 'super_admin' && !workId)) return setUnread(0); api.get<{ n: number }>(`/chat/unread${role === 'super_admin' ? `?company_id=${workId}` : ''}`).then(r => { if (r.data) setUnread(r.data.n); }); }, [account?.id, role, workId]);
  useEffect(() => { if (!loading) countUnread(); }, [loading, countUnread, tab]);
  useLive(['chat'], countUnread);

  /** Runs a change on the server and only shows it as done once the server has said yes. */
  const act = useCallback(async <T,>(request: Promise<ApiResponse<T>>, done: string | null, after?: (out: T) => void): Promise<boolean> => {
    const r = await request;
    if (r.error || r.data === undefined) { notify('error', r.error || 'That was not saved. Try again.'); return false; }
    after?.(r.data);
    if (done) notify('success', done);
    return true;
  }, []);

  // ---- What each person sees ----
  const me = isGuard || isApplicant ? data.guards.find(g => g.id === account?.id) : undefined;
  const user = useMemo(() => (me ? ({ ...me, role, email: me.email || account?.email } as any) : account) as any, [me, account, role]);
  const companyGuards = useMemo(() => (privileged ? data.guards : data.guards.filter(g => g.company_id === companyId || g.status === 'marketplace')), [data.guards, privileged, companyId]);
  const toIncident = (r: DisciplinaryRecord): IncidentReport => ({
    id: r.id, guard_id: r.guard_id, site_id: r.site_id, site_name: r.site_name, title: r.title, code: r.incident_code || 'OTHER_REPORT', notes: r.formal_report || '', evidence_url: r.evidence_url || '',
    penalty_points: Math.abs(r.penalty_points || 0), severity: r.severity || (r.penalty_points >= 20 ? 'critical' : r.penalty_points >= 15 ? 'high' : r.penalty_points >= 10 ? 'medium' : 'low'), reported_by: r.reported_by_name, is_site_report: !!r.is_site_report, created_at: r.created_at,
  });
  const reports = useMemo(() => data.records.map(toIncident), [data.records]);
  const incidents = useMemo(() => reports.filter(r => !r.is_site_report), [reports]);
  const siteReports = useMemo(() => reports.filter(r => r.is_site_report), [reports]);
  const pendingLeave = data.leave.filter(l => l.status === 'pending').length;
  const alertCount = canOpen(role, 'control') && role !== 'supervisor' ? pendingLeave : data.alerts.length;

  const openGuard = useCallback(async (g: { id: string }) => { const r = await api.get<Guard>(`/guards/${g.id}`); if (r.data) setOpenedGuard(r.data); else notify('error', r.error || 'The guard could not be opened.'); }, []);

  const findItems = useMemo<FindItem[]>(() => {
    if (isGuard || isApplicant || isClient) return [];
    const siteName = new Map(data.sites.map(s => [s.id, s.name])), company = new Map(data.companies.map(c => [c.id, c.name]));
    const jump = (page: string, list: string, q: string) => () => { presetFilter(list, { q }); setTab(page); };
    return [
      ...companyGuards.map(g => ({ id: g.id, title: g.full_name || 'Guard', detail: [g.nida_number, g.phone, siteName.get(g.current_site_id || '')].filter(Boolean).join(', '), kind: 'Guard' as const, open: () => { openGuard(g); } })),
      ...(canOpen(role, 'sites') ? data.sites.map(s => ({ id: s.id, title: s.name, detail: company.get(s.company_id) || '', kind: 'Site' as const, open: jump('sites', 'sites', s.name) })) : []),
      ...(canOpen(role, 'registry') ? data.profiles.map(p => ({ id: p.id, title: p.full_name, detail: [humanize(p.role), p.phone, p.email].filter(Boolean).join(', '), kind: 'Staff' as const, open: jump('registry', 'staff', p.full_name) })) : []),
      ...(canOpen(role, 'companies') ? data.companies.map(c => ({ id: c.id, title: c.name, detail: c.contact_email || '', kind: 'Company' as const, open: jump('companies', 'companies', c.name) })) : []),
    ];
  }, [companyGuards, data.sites, data.profiles, data.companies, role, openGuard, isGuard, isApplicant, isClient]);

  // ---- Changes shared by several pages ----
  const lockGuard = (id: string, company: string, notes: string, schedule?: { date: string; location: string }) => act(
    api.patch<Guard>(`/guards/${id}`, { status: 'interviewing', company_id: company, dossier_data: { interviewer_notes: notes, interview_schedule: schedule?.date ? schedule : null, interview_source: privileged ? 'sys_hr' : 'company_hr', interview_locked_at: new Date().toISOString() } }),
    'Applicant called for interview.', g => patchGuard(id, g));

  const finalize = async (id: string, result: 'pass' | 'fail' | 'blacklisted', terms?: any, reason?: string): Promise<boolean> => {
    if (result === 'pass') {
      const ok = await act(api.patch<Guard>(`/guards/${id}`, { status: 'active', current_site_id: terms.siteId, assigned_supervisor_id: terms.supervisorId || null, agreed_salary: Number(terms.salary), contract_start_date: terms.startDate || null, contract_end_date: terms.endDate || null, employment_contract_url: terms.contractUrl || null, has_signed_contract: !!terms.contractUrl }),
        'Guard hired and active.', g => patchGuard(id, g));
      if (ok) await api.post('/interview-logs', { guard_id: id, outcome: 'passed', interview_date: terms.interviewDate || null, comments: { interview_notes: terms.interviewNotes || null }, deployment_contract_url: terms.contractUrl || null });
      return ok;
    }
    const why = reason || 'Not given';
    if (result === 'blacklisted') return blacklist(id, why);
    const ok = await act(api.patch<Guard>(`/guards/${id}`, { status: 'marketplace' }), 'Applicant returned to the marketplace.', g => patchGuard(id, g));
    if (ok) api.post('/interview-logs', { guard_id: id, outcome: 'failed', comments: { rejection_reason: why } });
    return ok;
  };
  const blacklist = (id: string, reason: string) => act(api.post(`/guards/${id}/blacklist`, { reason }), 'Guard blacklisted.', () => {
    patchGuard(id, { status: 'blacklisted', performance_score: 0, current_site_id: undefined, assigned_supervisor_id: undefined });
    change('alerts', a => a.filter(x => x.guard_id !== id));
    load(['blacklist', 'records']);
  });
  const reinstate = (id: string) => act(api.post(`/guards/${id}/reinstate`), 'Guard reinstated. They are in the marketplace again.', () => { patchGuard(id, { status: 'marketplace', company_id: undefined, performance_score: 100 }); change('blacklist', b => b.filter(g => g.id !== id)); });
  const reportIncident = (guardId: string, r: { code: string; notes: string; points?: number; evidence_url?: string; site_id?: string }) => act(
    api.post<any>('/disciplinary/records', { guard_id: guardId, incident_type: r.code, description: r.notes, penalty_points: r.points, evidence_url: r.evidence_url, site_id: r.site_id }), null, out => {
      change('records', list => [out.data, ...list]);
      patchGuard(guardId, { performance_score: out.guard.performance_score, status: out.guard.status });
      notify(out.guard.status === 'blacklisted' ? 'warning' : 'success', out.guard.status === 'blacklisted' ? 'Incident saved. The score fell to 5% or less, so the guard is now blacklisted.' : `Incident saved. Score is now ${Math.round(out.guard.performance_score)}%.`);
      if (out.guard.status === 'blacklisted') load(['blacklist']);
    });
  const decideLeave = (id: string, status: 'approved' | 'rejected') => act(api.patch<LeaveRequest>(`/ops/leave-requests/${id}`, { status }), status === 'approved' ? 'Leave approved. Their shifts on those days now need cover.' : 'Leave rejected.', r => change('leave', l => l.map(x => (x.id === id ? { ...x, ...r } : x))));
  const intakeDone = (g: Guard) => { addGuard(g); if (isApplicant) { setTab('application-status'); load(['edits']); } else if (intakeGuard) { setIntakeGuard(null); setTab('registry'); } };

  if (!account) return <NotificationManager><Auth onSession={signIn} note={endedNote} /></NotificationManager>;

  const mine = role === 'company_admin' ? full.companies.find(c => c.id === companyId) : undefined, today = isoDay();
  const planNote = !mine?.paid_until ? '' : mine.paid_until < today ? `Your AMINI plan ended on ${formatDate(mine.paid_until)}. Contact AMINI to renew it.` : mine.paid_until <= isoDay(Date.now() + 14 * 86400000) ? `Your AMINI plan ends on ${formatDate(mine.paid_until)}.` : '';

  const desk = ['super_admin', 'company_admin', 'operations_manager', 'hr_officer', 'control_room'].includes(role);
  const companySites = data.sites.filter(s => !workId || s.company_id === workId), hired = companyGuards.filter(g => g.company_id === workId);
  const page = () => {
    if (isClient) return <ClientPortal tab={getNavItems(role, user).some(p => p.tab === tab) ? tab : 'client-home'} myId={account.id} onNavigate={setTab} />;
    if (isGuard && tab === 'messages') return <Messages desk={false} myId={account.id} />;
    if (isApplicant || isGuard) {
      if (!me) return loading ? <Loading /> : <div className="panel p-8 text-center"><p>{loadError || 'Your record could not be loaded.'}</p><button type="button" className="btn btn-primary mt-4" onClick={() => load()}>Try again</button></div>;
      const site = data.sites.find(s => s.id === me.current_site_id);
      if (isGuard) return tab === 'overview' ? <GuardProfile guard={me} incidents={incidents} />
        : <GuardOperations guard={me} site={site} sites={data.sites} supervisor={data.profiles.find(p => p.id === site?.supervisor_id)} announcements={data.notices} leaveRequests={data.leave} attendance={data.attendance} onChanged={parts => load(parts)} />;
      if (tab === 'profile-update') return <IntakeManager key={me.updated_at} guards={data.guards} userRole={userRole} onComplete={intakeDone} isApplicantFlow applicantData={me} />;
      if (tab === 'notice-board') return <NoticeBoard guard={me} announcements={data.notices} />;
      return <ApplicantDashboard guard={me} requests={data.edits} onContinue={() => setTab('profile-update')} onRequestEdit={reason => act(api.post<ResubmitRequest>('/resubmit-requests', { reason }), 'Request sent to HR.', r => change('edits', l => [r, ...l]))} />;
    }
    if (tab === 'intake-edit' && intakeGuard) return <IntakeManager key={intakeGuard.id} guards={data.guards} userRole={userRole} onComplete={intakeDone} isApplicantFlow applicantData={intakeGuard} />;
    if (!canOpen(role, tab)) return <p className="panel p-8 text-center text-slate-600">Your role cannot open this page.</p>;
    const staffUser = user as Profile;
    if (ONE_COMPANY.includes(tab) && !workId) return <section className="panel p-6 sm:p-8 max-w-xl"><h1 className="text-2xl">Which company?</h1><p className="mt-1 text-slate-600">This page works on one company at a time. You can change it at the top of the screen.</p>
      <div className="mt-4 flex flex-wrap gap-2">{full.companies.map(c => <button key={c.id} type="button" className="btn btn-secondary" onClick={() => pickCompany(c.id)}>{c.name}</button>)}{!full.companies.length && <button type="button" className="btn btn-primary" onClick={() => setTab('companies')}>Add a company first</button>}</div></section>;
    switch (tab) {
      case 'overview': return <Dashboard guards={companyGuards} sites={data.sites} incidents={incidents} disciplinaryCodes={data.codes} leaveRequests={data.leave} profiles={data.profiles} companies={data.companies} redAlerts={data.alerts} userRole={userRole} loading={loading} onOpenGuard={openGuard} onNavigate={setTab} onBlacklist={blacklist} />;
      case 'control': return <ControlRoom key={only} role={role} companies={data.companies} companyId={companyId || only || undefined} onOpenGuard={openGuard} onLeaveChanged={() => load(['leave'])} onNavigate={setTab} onMessage={setChatTo} guards={companyGuards} allSites={data.sites} codes={data.codes} unread={unread} onChanged={() => load(['guards', 'records'])} />;
      case 'messages': return <Messages key={workId} desk={desk} companyId={role === 'super_admin' ? workId : undefined} myId={account.id} />;
      case 'patrols': return <Patrols key={workId} companyId={workId} />;
      case 'client-reports': return <ClientReports key={workId} companyId={workId} role={role} guards={hired} codes={data.codes} onChanged={() => load(['records', 'guards'])} />;
      case 'site-log': return <SiteLog key={workId} companyId={workId} sites={role === 'supervisor' ? companySites.filter(s => s.supervisor_id === account.id) : companySites} />;
      case 'overtime': return <Overtime key={workId} companyId={workId!} role={role} />;
      case 'ussd': return <UssdDesk guards={companyGuards.filter(g => g.company_id && g.status === 'active')} profiles={data.profiles} sites={data.sites} companies={data.companies} role={role} companyId={companyId} onGuardChanged={patchGuard} />;
      case 'notices': return <Notices notices={data.notices} companies={data.companies} role={role} onPost={(title, content, company) => act(api.post<Announcement>('/announcements', { title, content, company_id: company }), 'Notice posted.', a => change('notices', l => [a, ...l]))} onDelete={id => act(api.delete(`/announcements/${id}`), 'Notice deleted.', () => change('notices', l => l.filter(a => a.id !== id)))} />;
      case 'activity': return <ActivityLog isSuperAdmin={role === 'super_admin'} />;
      case 'intake': return <IntakeManager guards={companyGuards} userRole={userRole} onComplete={intakeDone} onImported={() => load(['guards'])} sites={data.sites} profiles={data.profiles} companies={data.companies} incidents={incidents} disciplinaryCodes={data.codes} onLock={lockGuard} onFinalize={finalize} currentUser={staffUser} />;
      case 'wait-approval': return <WaitForApproval guards={companyGuards} onOpenDossier={openGuard}
        onApprove={id => act(api.post(`/guards/${id}/approve`), 'Approved. They are in the marketplace.', () => patchGuard(id, { status: 'marketplace', company_id: undefined }))}
        onRequestEdit={(id, reason) => act(api.post(`/guards/${id}/request-improvement`, { reason }), 'The applicant can now change their application.', () => patchGuard(id, { status: 'improvement_required' }))} />;
      case 'vetting': return <VettingWorkflow guards={companyGuards} sites={data.sites} profiles={data.profiles} companies={data.companies} incidents={incidents} disciplinaryCodes={data.codes} onLock={lockGuard} onFinalize={finalize} onGuardChanged={patchGuard} currentUser={staffUser} resubmitRequests={data.edits.filter(r => r.status === 'pending')}
        onResubmitDecision={(requestId, guardId, status) => { act(api.patch<ResubmitRequest>(`/resubmit-requests/${requestId}`, { status }), status === 'approved' ? 'Allowed. The applicant can edit again.' : 'Request rejected.', r => { change('edits', l => l.map(x => (x.id === requestId ? r : x))); if (status === 'approved') patchGuard(guardId, { status: 'draft' }); }); }} />;
      case 'interview-report': return <InterviewReport guards={companyGuards} companyId={companyId || only || undefined} />;
      case 'procurement': return <ProcurementDashboard key={workId} guards={companyGuards} companyId={workId} onGuardChanged={patchGuard} />;
      case 'stock-in': return <StockInPage key={workId} companyId={workId as string} />;
      case 'operations': return <OperationsEngine guards={companyGuards} sites={data.sites} incidents={incidents} siteReports={siteReports} attendance={data.attendance} disciplinaryCodes={data.codes} currentUser={staffUser} onReportIncident={reportIncident} onAttendance={() => load(['attendance'])} onMessage={desk ? setChatTo : undefined} />;
      case 'roster': return <RosterPage key={workId} guards={companyGuards} sites={companySites} currentUser={staffUser} userRole={userRole} companyId={workId} companyName={workName} leave={data.leave} onChanged={() => load(['guards'])} />;
      case 'tactical-monitor': return <TacticalMonitor sites={data.sites} guards={companyGuards} attendanceLogs={data.attendance} onRefresh={() => load(['attendance'])} />;
      case 'disciplinary': return <DisciplinaryManager guards={companyGuards} profiles={data.profiles} companies={data.companies} incidents={incidents} disciplinaryCodes={data.codes} leaveRequests={data.leave} sites={data.sites} userRole={userRole} companyId={companyId} onUpdateLeaveStatus={decideLeave} onViewGuardAudit={openGuard} onSaveRecord={reportIncident}
        onAddPolicy={p => act(api.post<DisciplinaryCode>('/disciplinary-codes', p), 'Policy added.', c => change('codes', l => [...l, c]))}
        onUpdatePolicy={(code, u) => act(api.patch<DisciplinaryCode>(`/disciplinary-codes/${encodeURIComponent(code)}`, u), 'Policy saved.', c => change('codes', l => l.map(x => (x.code === code ? c : x))))}
        onDeletePolicy={code => act(api.delete(`/disciplinary-codes/${encodeURIComponent(code)}`), 'Policy deleted.', () => change('codes', l => l.filter(x => x.code !== code)))} />;
      case 'sites': return <SiteManager sites={data.sites} profiles={data.profiles} guards={data.guards} companies={data.companies} userRole={userRole}
        onSave={(id, values) => act(id ? api.patch<Site>(`/sites/${id}`, values) : api.post<Site>('/sites', { ...values, company_id: values.company_id || companyId }), id ? 'Site saved.' : 'Site added.', s => change('sites', l => (id ? l.map(x => (x.id === id ? s : x)) : [s, ...l])))}
        onDelete={id => act(api.delete(`/sites/${id}`), 'Site deleted.', () => change('sites', l => l.filter(s => s.id !== id)))}
        onNewCode={id => act(api.post<Site>(`/sites/${id}/new-code`), 'New code made. Post it at the site.', s => change('sites', l => l.map(x => (x.id === id ? s : x))))}
        onMoveGuard={(id, siteId) => act(api.patch<Guard>(`/guards/${id}`, { current_site_id: siteId || null }), siteId ? 'Guard moved.' : 'Guard removed from the site.', g => patchGuard(id, g))} />;
      case 'blacklisted': return <BlacklistManager guards={data.blacklist} incidents={incidents} disciplinaryCodes={data.codes} companies={data.companies} canReinstate={privileged} onReinstateGuard={reinstate} />;
      case 'registry': return <PersonnelRegistry profiles={data.profiles} guards={data.guards} companies={data.companies} sites={data.sites} currentUser={staffUser} onViewGuardAudit={openGuard} onGuardChanged={patchGuard} onBlacklist={blacklist}
        onUpdateStaff={(id, u) => { change('profiles', l => ((u as any).deleted ? l.filter(p => p.id !== id) : l.map(p => (p.id === id ? { ...p, ...u } : p)))); if ((u as any).deleted) load(['sites', 'guards']); }}
        onAddStaff={p => change('profiles', l => [p as Profile, ...l])} onOpenIntakeEditor={g => { setIntakeGuard(g); setTab('intake-edit'); }} />;
      case 'companies': return <CompanyRegistry companies={data.companies} profiles={data.profiles} guards={data.guards} incidents={incidents} onAddCompany={c => change('companies', l => [c as Company, ...l])} onAddStaff={p => change('profiles', l => [p as Profile, ...l])}
        onUpdateCompany={(id, u) => change('companies', l => l.map(c => (c.id === id ? { ...c, ...u } : c)))}
        onToggleActive={id => { const c = data.companies.find(x => x.id === id); if (c) act(api.patch<Company>(`/companies/${id}`, { is_active: !c.is_active }), c.is_active ? 'Company suspended. Its people cannot sign in.' : 'Company active again.', n => change('companies', l => l.map(x => (x.id === id ? n : x)))); }} />;
      case 'payroll': return <Payroll key={workId} companyId={workId!} companyName={data.companies.find(c => c.id === workId)?.name || ''} role={role} onGuardsChanged={() => load(['guards'])} />;
      case 'clients': case 'invoices': return <Clients key={`${workId}${tab}`} companyId={workId!} tab={tab} />;
      case 'plans': return <Plans onChanged={() => load(['companies'])} />;
      case 'data-check': return <DataCheck key={only} companyId={only || undefined} companies={data.companies} pages={new Map(getNavItems(userRole, user).map(p => [p.tab, p.label]))} onOpenGuard={openGuard} onNavigate={setTab} onFixed={() => load()} />;
      case 'access': return <Access profiles={data.profiles} superAdmin={role === 'super_admin'} />;
      case 'system': return <SystemPage />;
      default: return null;
    }
  };

  return (
    <NotificationManager>
      <Layout activeTab={tab} setActiveTab={t => { setIntakeGuard(null); setTab(t); }} userRole={userRole} currentUser={user} companyName={data.companies.find(c => c.id === companyId)?.name} unreadAlertsCount={alertCount} unreadMessages={unread} companies={role === 'super_admin' ? full.companies : undefined} company={only} onCompany={pickCompany} onAlerts={() => setTab(canOpen(role, 'control') && role !== 'super_admin' ? 'control' : 'overview')} findItems={findItems}
        onLogout={() => { api.post('/auth/logout'); signOut(); }}>
        {loadError && !isGuard && !isApplicant && !isClient && <div role="alert" className="mb-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900 flex flex-wrap items-center justify-between gap-3"><span>Some information did not load. {loadError}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => load()}>Try again</button></div>}
        {planNote && <p className="mb-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">{planNote}</p>}
        <Suspense fallback={<Loading />}>
          {page()}
          {openedGuard && <ForensicDisclosure guard={openedGuard} incidents={reports} disciplinaryCodes={data.codes} currentUser={user} onClose={() => setOpenedGuard(null)}
            onTerminate={() => { setOpenedGuard(null); load(['guards', 'leave']); }} />}
          {chatTo && <ChatModal to={chatTo} companyId={role === 'super_admin' ? workId : undefined} myId={account.id} onClose={() => { setChatTo(null); countUnread(); }} />}
        </Suspense>
      </Layout>
    </NotificationManager>
  );
};
export default App;
