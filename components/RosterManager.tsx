import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Guard, Profile, Site, UserRole, Roster } from '../types';
import { ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import { api } from '../services/api';
import { cx, humanize, Initial, notify, PageHeader } from './ui';
import { exportCsv, FilterBar, FilteredList, useDataFilter } from './ui/filters';

type ShiftType = 'day' | 'night' | 'swing';
type StatusType = 'scheduled' | 'present' | 'absent' | 'on_leave';

function fmt(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function rangeDays(start: Date, days: number) {
  const out: Date[] = [];
  for (let i = 0; i < days; i++) {
    const t = new Date(start);
    t.setDate(start.getDate() + i);
    out.push(t);
  }
  return out;
}

interface RosterManagerProps {
  guards: Guard[];
  sites: Site[];
  currentUser: Profile;
  userRole: UserRole | string | null;
}

const RosterManager: React.FC<RosterManagerProps> = ({ guards, sites, currentUser, userRole }) => {
  const role = String(userRole || '').toLowerCase();
  const isSupervisor = role === 'supervisor', isAdmin = !isSupervisor;
  const companyId = currentUser?.company_id || undefined;
  const [siteId, setSiteId] = useState<string | undefined>();
  const [anchorDate, setAnchorDate] = useState<Date>(() => { const n = new Date(); n.setHours(0, 0, 0, 0); return n; });
  const [daysCount, setDaysCount] = useState(7);
  const days = useMemo(() => rangeDays(anchorDate, daysCount), [anchorDate, daysCount]);
  const [rosters, setRosters] = useState<Roster[]>([]);
  const [loading, setLoading] = useState(false);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const start = fmt(days[0]), end = fmt(days[days.length - 1]);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await api.get<Roster[]>(`/rosters?start=${start}&end=${end}`);
    setLoading(false);
    if (r.data) setRosters(r.data); else notify('error', r.error || 'The roster did not load.');
  }, [start, end]);
  useEffect(() => { load(); }, [load]);

  const rosterByKey = useMemo(() => new Map(rosters.map(r => [`${r.guard_id}:${r.shift_date}`, r])), [rosters]);
  // A supervisor runs several sites at most, and also sees guards sent to cover there.
  const mySites = useMemo(() => new Set(sites.filter(s => s.supervisor_id === currentUser?.id).map(s => s.id)), [sites, currentUser?.id]);
  const guardsForView = useMemo(() => {
    const covering = new Set(rosters.filter(r => (isSupervisor ? mySites.has(r.site_id) : r.site_id === siteId)).map(r => r.guard_id));
    return guards.filter(g => g.status === 'active' && (!companyId || g.company_id === companyId)
      && (isSupervisor ? mySites.has(g.current_site_id || '') || covering.has(g.id) : !siteId || g.current_site_id === siteId || covering.has(g.id)));
  }, [guards, companyId, isSupervisor, mySites, siteId, rosters]);

  const onAssign = async (guardId: string, date: string, shift: ShiftType, status: StatusType = 'scheduled') => {
    const key = `${guardId}:${date}`, before = rosterByKey.get(key);
    setAssigning(key);
    const r = await api.post<Roster>('/rosters', { guard_id: guardId, shift_date: date, shift_type: shift, status, site_id: before?.site_id });
    setAssigning(null);
    if (!r.data) return notify('error', r.error || 'The shift was not saved.');
    setRosters(list => [...list.filter(x => !(x.guard_id === guardId && x.shift_date === date)), r.data!]);
  };
  const onClear = async (r: Roster) => {
    const key = `${r.guard_id}:${r.shift_date}`;
    setAssigning(key);
    const res = await api.delete(`/rosters/${r.id}`);
    setAssigning(null);
    if (res.error) return notify('error', res.error);
    setRosters(list => list.filter(x => x.id !== r.id));
  };
  const onStatus = (guardId: string, date: string, status: StatusType) => { const r = rosterByKey.get(`${guardId}:${date}`); if (r) onAssign(guardId, date, r.shift_type as ShiftType, status); };
  const copy = async () => {
    setCopying(true);
    const r = await api.post<{ added: number }>('/rosters/copy', { start, days: daysCount, site_id: siteId });
    setCopying(false);
    if (!r.data) return notify('error', r.error || 'Nothing was copied.');
    notify(r.data.added ? 'success' : 'info', r.data.added ? `${r.data.added} shifts copied to the next ${daysCount} days.` : 'Nothing to copy. Those days already have shifts.');
    if (r.data.added) move(daysCount);
  };

  const siteName = (id?: string) => sites.find(s => s.id === id)?.name || 'Unassigned';
  const shiftsOf = (g: Guard) => days.map(d => rosterByKey.get(`${g.id}:${fmt(d)}`)).filter(Boolean) as Roster[];
  const f = useDataFilter<Guard>(guardsForView, {
    id: 'roster',
    search: g => `${g.full_name} ${siteName(g.current_site_id)}`,
    facets: [
      { key: 'site', label: 'Guard site', get: g => siteName(g.current_site_id) },
      { key: 'shift', label: 'Shift', get: g => { const r = shiftsOf(g); return r.length ? r.map(x => x.shift_type) : ['none']; }, format: v => (v === 'none' ? 'No shifts' : humanize(v)), order: ['day', 'night', 'swing', 'none'] },
      { key: 'attendance', label: 'Attendance', get: g => shiftsOf(g).map(x => x.status), format: humanize },
    ],
    sorts: [
      { key: 'name', label: 'Name', get: g => g.full_name },
      { key: 'shifts', label: 'Number of shifts', get: g => shiftsOf(g).length },
    ],
  });
  const today = fmt(new Date());
  const range = `${days[0].toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${days[days.length - 1].toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const move = (n: number) => setAnchorDate(d => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  const SHIFT: Record<string, string> = { day: 'bg-blue-50 border-blue-300 text-blue-900', night: 'bg-primary-dark border-primary-dark text-white', swing: 'bg-amber-50 border-amber-300 text-amber-900' };
  const MARK: Record<string, string> = { present: 'bg-emerald-600', absent: 'bg-red-600', on_leave: 'bg-amber-500' };

  const renderCell = (g: Guard, d: Date) => {
    const dateStr = fmt(d);
    const key = `${g.id}:${dateStr}`;
    const r = rosterByKey.get(key);
    const order: ShiftType[] = ['day', 'night', 'swing'];
    const next = order[(order.indexOf((r?.shift_type as ShiftType) || 'swing') + 1) % 3];
    return (
      <div className="space-y-1">
        <button type="button" disabled={assigning === key} onClick={() => onAssign(g.id, dateStr, next)} title={`Change to ${next}`}
          aria-label={`${g.full_name}, ${dateStr}: ${r ? `${r.shift_type}, ${humanize(r.status)}` : 'no shift'}. Change to ${next}`}
          className={cx('w-full min-h-10 px-1.5 rounded-md border text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50', r ? SHIFT[r.shift_type] : 'border-dashed border-slate-300 text-slate-500 hover:bg-slate-100')}>
          {r ? <>{MARK[r.status] && <span className={cx('w-2 h-2 rounded-full ring-1 ring-white', MARK[r.status])} title={humanize(r.status)} />}{humanize(r.shift_type)}</> : 'Add'}
        </button>
        {r && r.site_id !== g.current_site_id && <p className="text-xs text-slate-700 truncate" title={siteName(r.site_id)}>At {siteName(r.site_id)}</p>}
        {r && r.status === 'scheduled' && <button type="button" disabled={assigning === key} onClick={() => onClear(r)} className="w-full min-h-7 text-sm text-slate-600 hover:text-red-700 inline-flex items-center justify-center gap-1" aria-label={`Remove shift for ${g.full_name} on ${dateStr}`}><X className="w-3.5 h-3.5" />Remove</button>}
        {isSupervisor && r && dateStr <= today && (
          <select aria-label={`Attendance for ${g.full_name} on ${dateStr}`} className="field px-1.5! min-h-9! text-sm! pr-6! bg-position-[right_4px_center]!" value={r.status} onChange={e => onStatus(g.id, dateStr, e.target.value as StatusType)}>
            {['scheduled', 'present', 'absent', 'on_leave'].map(v => <option key={v} value={v}>{humanize(v)}</option>)}
          </select>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Roster" description="Select a shift to change it: day, then night, then swing.">
        {isAdmin && <select aria-label="Show shifts at" value={siteId || ''} onChange={e => setSiteId(e.target.value || undefined)} className="field w-auto! max-w-full">
          <option value="">All sites</option>
          {sites.filter(s => !companyId || s.company_id === companyId).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>}
        <select aria-label="Days shown" value={daysCount} onChange={e => setDaysCount(Number(e.target.value))} className="field w-auto!"><option value={7}>7 days</option><option value={14}>14 days</option><option value={28}>28 days</option></select>
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Earlier" onClick={() => move(-daysCount)}><ChevronLeft className="w-4 h-4" /></button>
          <button type="button" className="btn btn-secondary tabular-nums" title="Back to today" onClick={() => { const n = new Date(); n.setHours(0, 0, 0, 0); setAnchorDate(n); }}>{range}</button>
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Later" onClick={() => move(daysCount)}><ChevronRight className="w-4 h-4" /></button>
        </div>
        <button type="button" className="btn btn-secondary" disabled={copying || !rosters.length} onClick={copy}><Copy className="w-4 h-4" />{copying ? 'Copying' : `Copy to next ${daysCount} days`}</button>
      </PageHeader>
      <FilterBar f={f} showSort placeholder="Search guard or site" onExport={() => exportCsv('roster', ['Guard', 'Site', ...days.map(fmt)], f.filtered.map(g => [g.full_name, siteName(g.current_site_id), ...days.map(d => { const r = rosterByKey.get(`${g.id}:${fmt(d)}`); return r ? `${humanize(r.shift_type)} (${humanize(r.status)})` : ''; })]))} />
      <FilteredList f={f} noun="guards" emptyTitle="No guards to schedule" emptyHint="Guards appear here once they are hired and assigned.">
        <div className={cx('panel overflow-hidden', loading && 'opacity-60')} aria-busy={loading}>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-[15px]">
              <thead><tr>
                <th scope="col" className="sticky left-0 z-10 bg-slate-50 border-b border-r border-slate-200 text-left px-4 h-14 text-sm font-semibold text-slate-600 min-w-52">Guard</th>
                {days.map(d => <th key={fmt(d)} scope="col" className={cx('border-b border-slate-200 px-1 text-sm font-semibold min-w-24', fmt(d) === today ? 'bg-hivis/25 text-slate-900' : 'bg-slate-50 text-slate-600')}>{d.toLocaleDateString('en-GB', { weekday: 'short' })}<span className="block font-medium">{d.getDate()} {d.toLocaleDateString('en-GB', { month: 'short' })}</span></th>)}
              </tr></thead>
              <tbody>{f.rows.map(g => <tr key={g.id}>
                <th scope="row" className="sticky left-0 z-10 bg-white border-b border-r border-slate-200 text-left px-4 py-2 font-normal"><p className="font-semibold">{g.full_name}</p><p className="text-sm text-slate-600">{siteName(g.current_site_id)}</p></th>
                {days.map(d => <td key={fmt(d)} className="border-b border-slate-200 p-1.5 align-top">{renderCell(g, d)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <ul className="md:hidden divide-y divide-slate-200">
            {f.rows.map(g => <li key={g.id} className="p-4">
              <div className="flex items-center gap-3"><Initial name={g.full_name} /><div><p className="font-semibold">{g.full_name}</p><p className="text-sm text-slate-600">{siteName(g.current_site_id)}</p></div></div>
              <div className="grid grid-cols-3 gap-2 mt-3">{days.map(d => <div key={fmt(d)}><p className={cx('text-sm mb-1', fmt(d) === today ? 'font-semibold text-slate-900' : 'text-slate-600')}>{fmt(d) === today ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</p>{renderCell(g, d)}</div>)}</div>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-3 text-sm text-slate-600 border-t border-slate-200 md:border-t-0">
            {[['bg-emerald-600', 'Present'], ['bg-red-600', 'Absent'], ['bg-amber-500', 'On leave']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className={cx('w-2 h-2 rounded-full', c)} />{l}</span>)}
          </div>
        </div>
      </FilteredList>
    </div>
  );
};

export default RosterManager;
