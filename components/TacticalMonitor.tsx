import React, { useEffect, useMemo } from 'react';
import { Site, Guard, AttendanceLog } from '../types';
import { cx, PageHeader } from './ui';
import { exportCsv, FilterBar, FilteredList, useDataFilter } from './ui/filters';

interface TacticalMonitorProps {
  sites: Site[];
  guards: Guard[];
  attendanceLogs: AttendanceLog[];
  onRefresh: () => void;
}

const TacticalMonitor: React.FC<TacticalMonitorProps> = ({ sites, guards, attendanceLogs, onRefresh }) => {
  useEffect(() => { onRefresh(); const t = setInterval(() => { if (document.visibilityState === 'visible') onRefresh(); }, 30000); return () => clearInterval(t); }, []);
  const siteStats = useMemo(() => {
    return sites.map(site => {
      const siteGuards = guards.filter(g => g.current_site_id === site.id && String((g as any)?.status || '').toLowerCase() === 'active');
      const siteLogs = attendanceLogs.filter(l => l.site_id === site.id);
      const latestLogs = siteGuards.map(g => siteLogs.filter(l => l.guard_id === g.id).sort((a, b) => new Date(b.checked_in_at).getTime() - new Date(a.checked_in_at).getTime())[0]);
      
      const presentGuards = latestLogs.filter(l => l && l.status === 'present' && !l.checked_out_at);
      const breachGuards = latestLogs.filter(l => l && l.status === 'rejected');
      
      return {
        ...site,
        activeCount: siteGuards.length,
        presentCount: presentGuards.length,
        breachCount: breachGuards.length,
        missingCount: siteGuards.length - presentGuards.length - breachGuards.length,
      };
    });
  }, [sites, guards, attendanceLogs]);

  const f = useDataFilter<(typeof siteStats)[number]>(siteStats, {
    id: 'monitor',
    search: s => s.name,
    facets: [{
      key: 'state', label: 'State', order: ['breach', 'missing', 'ok', 'empty'],
      get: s => [...(s.breachCount ? ['breach'] : []), ...(s.missingCount ? ['missing'] : []), ...(!s.activeCount ? ['empty'] : []), ...(s.activeCount && !s.breachCount && !s.missingCount ? ['ok'] : [])],
      format: v => ({ breach: 'Outside zone', missing: 'Not checked in', ok: 'All present', empty: 'No guards' } as Record<string, string>)[v],
    }],
    sorts: [
      { key: 'attention', label: 'Needs attention', get: s => s.breachCount * 100 + s.missingCount, desc: true },
      { key: 'name', label: 'Name', get: s => s.name },
      { key: 'guards', label: 'Guards deployed', get: s => s.activeCount, desc: true },
    ],
    pageSize: 12,
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Tactical monitor" description="Check-ins from the last 24 hours, at each guard's own site. Positions on the circle show in or out of the zone, not exact locations." />
      <FilterBar f={f} showSort placeholder="Search site" onExport={() => exportCsv('site-presence', ['Site', 'Guards', 'Present', 'Outside zone', 'Not checked in'], f.filtered.map(s => [s.name, s.activeCount, s.presentCount, s.breachCount, s.missingCount]))} />
      <FilteredList f={f} noun="sites" emptyTitle="No sites to monitor" emptyHint="Sites appear here once they are added.">
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
          {f.rows.map(site => (
            <article key={site.id} className="panel p-4 sm:p-5 flex items-center gap-5">
              <svg viewBox="-60 -60 120 120" className="w-32 h-32 shrink-0" role="img" aria-label={`${site.presentCount} in the zone, ${site.breachCount} outside, ${site.missingCount} not checked in`}>
                <circle r="42" className="fill-blue-50 stroke-primary" strokeWidth="1.5" />
                <circle r="22" className="fill-none stroke-blue-200" />
                <path d="M-42 0H42M0-42V42" className="stroke-blue-200" />
                <circle r="3" className="fill-ink" />
                {Array.from({ length: site.activeCount }).map((_, i) => {
                  const present = i < site.presentCount, breach = !present && i < site.presentCount + site.breachCount;
                  const a = (i * 137.5 * Math.PI) / 180, r = present ? 12 + (i * 5) % 24 : 52;
                  return <circle key={i} cx={Math.cos(a) * r} cy={Math.sin(a) * r} r="4.5" strokeWidth="1.5" className={present ? 'fill-emerald-600 stroke-white' : breach ? 'fill-red-600 stroke-white' : 'fill-white stroke-slate-500'} />;
                })}
              </svg>
              <div className="min-w-0 grow">
                <h2 className="text-lg truncate">{site.name}</h2>
                <p className="text-sm text-slate-600">{site.geofence_radius_meters} m zone</p>
                <dl className="mt-2.5 text-[15px] space-y-1">
                  {[['Deployed', site.activeCount, 'bg-primary-dark'], ['Present', site.presentCount, 'bg-emerald-600'], ['Outside zone', site.breachCount, 'bg-red-600'], ['Not checked in', site.missingCount, 'bg-white border border-slate-500']].map(([l, v, c]) => (
                    <div key={l as string} className="flex items-center gap-2"><span className={cx('w-2.5 h-2.5 rounded-full shrink-0', c as string)} /><dt className="grow text-slate-600">{l}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
                  ))}
                </dl>
              </div>
            </article>
          ))}
        </div>
      </FilteredList>
    </div>
  );
};

export default TacticalMonitor;
