import React, { useMemo, useState } from 'react';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Company, DisciplinaryCode, Guard, IncidentReport, LeaveRequest, Profile, Site, UserRole } from '../types';
import { cx, EmptyState, formatDate, Initial, PageHeader, ReasonModal, ScoreBar, statusOf, StatStrip } from './ui';
import { canOpen } from './navigation';

export interface RedAlert { guard_id: string; full_name: string; company_name: string | null; incident_description?: string | null }

interface DashboardProps {
  guards: Guard[];
  sites: Site[];
  incidents: IncidentReport[];
  disciplinaryCodes: DisciplinaryCode[];
  leaveRequests: LeaveRequest[];
  profiles: Profile[];
  companies: Company[];
  redAlerts: RedAlert[];
  userRole: UserRole | string | null;
  loading?: boolean;
  onOpenGuard: (guard: Guard) => void;
  onBlacklist: (guardId: string, reason: string) => Promise<boolean>;
  onNavigate: (tab: string) => void;
}

const DAY = 86400000;
const PERIODS = [{ days: 30, label: 'Last 30 days' }, { days: 90, label: 'Last 90 days' }, { days: 180, label: 'Last 6 months' }, { days: 365, label: 'Last 12 months' }];
const scoreOf = (g: Guard) => Number(g.performance_score ?? g.profile_score ?? 0);
const tile = (s: number) => (s >= 80 ? 'bg-primary' : s >= 50 ? 'bg-hivis' : 'bg-red-600');

const Dashboard: React.FC<DashboardProps> = ({ guards, sites, incidents, disciplinaryCodes, leaveRequests, profiles, companies, redAlerts, userRole, loading, onOpenGuard, onBlacklist, onNavigate }) => {
  const isSuperAdmin = userRole === UserRole.SUPER_ADMIN;
  const [days, setDays] = useState(90);
  const [companyId, setCompanyId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [allSites, setAllSites] = useState(false);
  const [toBlacklist, setToBlacklist] = useState<RedAlert | null>(null);

  const siteChoices = useMemo(() => sites.filter(s => !companyId || s.company_id === companyId), [sites, companyId]);
  const guardById = useMemo(() => new Map(guards.map(g => [g.id, g])), [guards]);
  const active = useMemo(() => guards.filter(g => statusOf(g) === 'active' && (!companyId || g.company_id === companyId) && (!siteId || g.current_site_id === siteId)), [guards, companyId, siteId]);

  const inPeriod = useMemo(() => {
    const now = Date.now();
    const scoped = incidents.filter(i => {
      if (!companyId && !siteId) return true;
      const g = guardById.get(i.guard_id);
      return !!g && (!companyId || g.company_id === companyId) && (!siteId || g.current_site_id === siteId);
    });
    const between = (from: number, to: number) => scoped.filter(i => { const t = new Date(i.created_at).getTime(); return t > now - from * DAY && t <= now - to * DAY; });
    return { current: between(days, 0), previous: between(days * 2, days) };
  }, [incidents, guardById, companyId, siteId, days]);

  const coverage = useMemo(() => siteChoices.filter(s => !siteId || s.id === siteId).map(s => {
    const onSite = active.filter(g => g.current_site_id === s.id).sort((a, b) => scoreOf(a) - scoreOf(b));
    const supervisor = profiles.find(p => p.id === s.supervisor_id);
    return { site: s, onSite, supervisor, gaps: [!onSite.length && 'No guards', !supervisor && 'No supervisor'].filter(Boolean) as string[] };
  }).sort((a, b) => b.gaps.length - a.gaps.length || a.onSite.length - b.onSite.length || a.site.name.localeCompare(b.site.name)), [siteChoices, siteId, active, profiles]);
  const withGaps = coverage.filter(c => c.gaps.length);
  const rows = gapsOnly ? withGaps : coverage;

  const buckets = useMemo(() => {
    const size = days <= 30 ? 3 : days <= 90 ? 7 : days <= 180 ? 15 : 30;
    const n = Math.ceil(days / size);
    const end = Date.now();
    return Array.from({ length: n }, (_, k) => {
      const to = end - (n - 1 - k) * size * DAY, from = to - size * DAY;
      return { from: new Date(from + DAY), to: new Date(to), count: inPeriod.current.filter(i => { const t = new Date(i.created_at).getTime(); return t > from && t <= to; }).length };
    });
  }, [inPeriod, days]);
  const peak = Math.max(1, ...buckets.map(b => b.count));
  const byType = useMemo(() => {
    const m = new Map<string, number>();
    inPeriod.current.forEach(i => { const c = i.code || 'OTHER_REPORT'; m.set(c, (m.get(c) || 0) + 1); });
    return [...m].map(([code, count]) => ({ label: disciplinaryCodes.find(c => c.code === code)?.label || (code === 'OTHER_REPORT' ? 'Other report' : code), count })).sort((a, b) => b.count - a.count).slice(0, 5);
  }, [inPeriod, disciplinaryCodes]);

  const lowest = useMemo(() => [...active].filter(g => scoreOf(g) < 80).sort((a, b) => scoreOf(a) - scoreOf(b)).slice(0, 6), [active]);
  const unassigned = siteId ? 0 : active.filter(g => !g.current_site_id).length;
  const pendingLeave = leaveRequests.filter(r => r.status === 'pending' && (!(companyId || siteId) || active.some(g => g.id === r.guard_id))).length;
  const change = inPeriod.current.length - inPeriod.previous.length;
  const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  if (loading && !guards.length && !sites.length) return <div role="status" className="panel"><p className="py-16 text-center text-slate-600">Loading your guards and sites</p></div>;

  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" description={withGaps.length ? `${withGaps.length} of ${coverage.length} sites need attention.` : coverage.length ? 'Every site has guards and a supervisor.' : undefined}>
        {isSuperAdmin && <select aria-label="Company" className="field w-auto! max-w-full" value={companyId} onChange={e => { setCompanyId(e.target.value); setSiteId(''); }}>
          <option value="">All companies</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>}
        <select aria-label="Site" className="field w-auto! max-w-full" value={siteId} onChange={e => setSiteId(e.target.value)}>
          <option value="">All sites</option>{siteChoices.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Period" className="field w-auto!" value={days} onChange={e => setDays(Number(e.target.value))}>{PERIODS.map(p => <option key={p.days} value={p.days}>{p.label}</option>)}</select>
      </PageHeader>

      {isSuperAdmin && redAlerts.length > 0 && (
        <section className="bg-white border border-red-300 rounded-2xl overflow-hidden" aria-label="High-risk guards">
          <h2 className="flex items-center gap-2 px-4 sm:px-5 py-3 bg-red-50 text-red-900 text-lg"><TriangleAlert className="w-5 h-5" aria-hidden="true" />High-risk guards in the last 30 days</h2>
          <ul className="divide-y divide-slate-200">
            {redAlerts.map(a => (
              <li key={a.guard_id} className="px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="grow min-w-48"><p className="font-semibold">{a.full_name}</p><p className="text-[15px] text-slate-600">{[a.company_name || 'No company', a.incident_description || 'Recent incident'].join(', ')}</p></div>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!guardById.has(a.guard_id)} onClick={() => onOpenGuard(guardById.get(a.guard_id)!)}>Review details</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => setToBlacklist(a)}>Blacklist</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <StatStrip items={[
        { label: 'Active guards', value: active.length, note: unassigned ? `${unassigned} not assigned to a site` : active.length ? 'All assigned to a site' : 'Nobody is hired yet. Start in Vetting' },
        { label: 'Sites covered', value: <>{coverage.length - withGaps.length}<span className="text-slate-500 text-xl"> / {coverage.length}</span></>, note: 'Guards and supervisor in place', alert: withGaps.length > 0 && withGaps.length === coverage.length },
        { label: 'Incidents', value: inPeriod.current.length, note: change === 0 ? 'Same as the period before' : `${Math.abs(change)} ${change > 0 ? 'more' : 'fewer'} than the period before` },
        { label: 'Leave to decide', value: pendingLeave, note: pendingLeave ? 'Waiting for an answer' : 'Nothing waiting' },
      ]} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-5 items-start">
        <section className="panel" aria-labelledby="coverage">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 pt-4 pb-3">
            <div><h2 id="coverage" className="text-xl">Site coverage</h2><p className="text-[15px] text-slate-600">One block per guard. Select a block to open the guard.</p></div>
            <label className="flex items-center gap-2 min-h-10 text-[15px] font-medium"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={gapsOnly} onChange={e => setGapsOnly(e.target.checked)} />Only sites with gaps</label>
          </div>
          <ul className="border-t border-slate-200 divide-y divide-slate-200">
            {(allSites ? rows : rows.slice(0, 8)).map(({ site, onSite, supervisor, gaps }) => (
              <li key={site.id} className={cx('grid grid-cols-1 sm:grid-cols-[13rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-3', gaps.length > 0 && 'bg-red-50/50')}>
                <div className="min-w-0">
                  <p className="font-semibold truncate">{site.name}</p>
                  <p className="text-sm text-slate-600 truncate">{supervisor ? supervisor.full_name : <span className="text-red-700 font-medium">No supervisor</span>}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                  {onSite.map(g => <button key={g.id} type="button" onClick={() => onOpenGuard(g)} aria-label={`${g.full_name}, score ${scoreOf(g)}%`} title={`${g.full_name}, ${scoreOf(g)}%`} className={cx('w-8 h-8 sm:w-7 sm:h-7 rounded-[5px] hover:ring-2 ring-offset-1 ring-ink', tile(scoreOf(g)))} />)}
                  {!onSite.length && <span className="text-[15px] text-red-700 font-medium">No guards on this site</span>}
                  {onSite.length > 0 && <span className="ml-1.5 text-[15px] text-slate-600 tabular-nums">{onSite.length}</span>}
                </div>
              </li>
            ))}
            {!rows.length && <li><EmptyState title={gapsOnly && coverage.length ? 'No gaps' : 'No sites yet'} hint={gapsOnly && coverage.length ? 'Every site shown has guards and a supervisor.' : 'Add a site to see its coverage here.'} /></li>}
          </ul>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 sm:px-5 py-3 border-t border-slate-200 text-sm text-slate-600">
            {[['bg-primary', '80% and above'], ['bg-hivis', '50 to 79%'], ['bg-red-600', 'Below 50%']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className={cx('w-3 h-3 rounded-[3px]', c)} />{l}</span>)}
            {rows.length > 8 && <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => setAllSites(v => !v)}>{allSites ? 'Show fewer' : `Show all ${rows.length}`}</button>}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-5">
          <section className="panel p-4 sm:p-5" aria-labelledby="incidents">
            <div className="flex items-center justify-between gap-2"><h2 id="incidents" className="text-xl">Incidents</h2>{canOpen(userRole as string, 'disciplinary') && <button type="button" className="btn btn-ghost btn-sm -mr-2" onClick={() => onNavigate('disciplinary')}>Open records<ArrowRight className="w-4 h-4" /></button>}</div>
            {inPeriod.current.length ? <>
              <div className="relative flex items-end gap-0.5 h-36 mt-4 border-b border-slate-300">
                <span className="absolute -top-2.5 left-0 text-sm text-slate-600 tabular-nums pointer-events-none">{peak}</span>
                {buckets.map((b, i) => {
                  const text = `${day(b.from)} to ${day(b.to)}: ${b.count} incident${b.count === 1 ? '' : 's'}`;
                  return <div key={i} tabIndex={0} role="img" aria-label={text} className="group relative flex-1 h-full flex items-end justify-center">
                    <div className="w-full max-w-6 bg-primary group-hover:bg-primary-dark rounded-t-[4px]" style={{ height: `${(b.count / peak) * 88}%`, minHeight: b.count ? 3 : 0 }} />
                    <span className={cx('hidden group-hover:block group-focus:block absolute z-10 bottom-full -mb-4 px-2.5 py-1.5 rounded-md bg-ink text-white text-sm whitespace-nowrap pointer-events-none', i < buckets.length / 3 ? 'left-0' : i > (buckets.length * 2) / 3 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>{text}</span>
                  </div>;
                })}
              </div>
              <div className="flex justify-between text-sm text-slate-600 mt-1.5"><span>{day(buckets[0].from)}</span><span>Today</span></div>
              <ul className="mt-5 space-y-2.5">
                {byType.map(t => <li key={t.label} className="text-[15px]">
                  <div className="flex justify-between gap-3"><span className="truncate">{t.label}</span><span className="tabular-nums font-medium">{t.count}</span></div>
                  <div className="h-1.5 mt-1 rounded-full bg-slate-100"><div className="h-full rounded-full bg-primary" style={{ width: `${(t.count / byType[0].count) * 100}%` }} /></div>
                </li>)}
              </ul>
            </> : <EmptyState title="No incidents in this period" hint="Choose a longer period to look further back." />}
          </section>

          <section className="panel" aria-labelledby="review">
            <div className="px-4 sm:px-5 pt-4 pb-2"><h2 id="review" className="text-xl">Guards to review</h2><p className="text-[15px] text-slate-600">Lowest scores under 80%</p></div>
            {lowest.length ? <ul className="divide-y divide-slate-200 border-t border-slate-200">
              {lowest.map(g => <li key={g.id}><button type="button" onClick={() => onOpenGuard(g)} className="w-full flex items-center gap-3 px-4 sm:px-5 py-2.5 text-left hover:bg-slate-50 -outline-offset-2 last:rounded-b-2xl">
                <Initial name={g.full_name} />
                <span className="grow min-w-0"><span className="block font-medium truncate">{g.full_name}</span><span className="block text-sm text-slate-600 truncate">{sites.find(s => s.id === g.current_site_id)?.name || 'No site'}{g.contract_end_date ? `, contract ends ${formatDate(g.contract_end_date)}` : ''}</span></span>
                <ScoreBar value={scoreOf(g)} />
              </button></li>)}
            </ul> : <EmptyState title="No guards under 80%" />}
          </section>
        </div>
      </div>

      {toBlacklist && <ReasonModal danger title={`Blacklist ${toBlacklist.full_name}?`} body="They are removed from their site straight away and no company can hire them until they are reinstated." confirmLabel="Blacklist" onConfirm={reason => onBlacklist(toBlacklist.guard_id, reason)} onClose={() => setToBlacklist(null)} />}
    </div>
  );
};

export default Dashboard;
