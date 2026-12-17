import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Eraser, Info, UsersRound } from 'lucide-react';
import { Guard, LeaveRequest, Profile, Roster, Site, UserRole } from '../types';
import { api } from '../services/api';
import { exportList } from '../utils/export';
import DeployModal from './DeployModal';
import { cx, humanize, isoDay, Modal, notify, PageHeader, Tabs } from './ui';
import { ExportMenu, FilterBar, FilteredList, useDataFilter } from './ui/filters';

type Shift = 'day' | 'swing' | 'night';
interface Post { site_id: string; shift_type: Shift; guards_needed: number; starts_at: string; hours?: number | null }
const ORDER: Shift[] = ['day', 'swing', 'night'], HOURS = { day: 12, swing: 8, night: 12 };
const LOOK: Record<Shift, string> = { day: 'bg-blue-100 text-blue-950', swing: 'bg-amber-100 text-amber-950', night: 'bg-primary-dark text-white' };
const MARK: Record<string, string> = { present: 'bg-emerald-500', absent: 'bg-red-600' };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const at = (d: string) => new Date(`${d}T12:00`);
const pretty = (d: string) => at(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/**
 * The duty register: one row for each guard, one column for each day, and a count of guards for each shift under it.
 * Choose a shift, then click or drag across the days.
 */
const RosterManager: React.FC<{ guards: Guard[]; sites: Site[]; currentUser: Profile; userRole: UserRole | string | null; companyId?: string; companyName?: string; leave?: LeaveRequest[]; onChanged?: () => void }> = ({ leave = [], guards, sites, currentUser, userRole, companyId, companyName, onChanged }) => {
  const role = String(userRole || '').toLowerCase(), supervisor = role === 'supervisor', mayDeploy = ['super_admin', 'company_admin', 'operations_manager', 'hr_officer', 'control_room'].includes(role);
  const [span, setSpan] = useState<'week' | 'two' | 'month'>('week');
  const [from, setFrom] = useState(isoDay());
  const [siteId, setSiteId] = useState('');
  const [brush, setBrush] = useState<Shift | 'clear' | 'look'>('look');
  const [rosters, setRosters] = useState<Map<string, Roster>>(new Map());
  const [posts, setPosts] = useState<Post[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'saving'>('loading');
  const [drag, setDrag] = useState<{ guard: string; from: number; to: number } | null>(null);
  const [looking, setLooking] = useState<{ g: Guard; date: string; r?: Roster; off?: boolean } | null>(null);
  const [notSaved, setNotSaved] = useState<Array<{ name: string; date: string; why: string }>>([]);
  const [deploying, setDeploying] = useState(false);
  const dragRef = useRef(drag); dragRef.current = drag;
  const days = useMemo(() => { const start = span === 'month' ? `${from.slice(0, 7)}-01` : from, n = span === 'week' ? 7 : span === 'two' ? 14 : new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0).getDate(); return Array.from({ length: n }, (_, i) => addDays(start, i)); }, [from, span]);
  const start = days[0], end = days[days.length - 1], today = isoDay(), q = companyId ? `&company_id=${companyId}` : '';

  const load = useCallback(async () => {
    setState('loading');
    // One day either side, to see a night shift just before or after the dates shown.
    const [r, p] = await Promise.all([api.get<Roster[]>(`/rosters?start=${addDays(start, -7)}&end=${addDays(end, 1)}`), api.get<Post[]>(`/site-posts?x=1${q}`)]);
    if (r.data) setRosters(new Map(r.data.map(x => [`${x.guard_id}:${x.shift_date}`, x]))); else notify('error', r.error || 'The roster did not load.');
    if (p.data) setPosts(p.data);
    setState('ready');
  }, [start, end, q]);
  useEffect(() => { load(); }, [load]);

  const mySites = useMemo(() => new Set(sites.filter(s => !supervisor || s.supervisor_id === currentUser?.id).map(s => s.id)), [sites, supervisor, currentUser?.id]);
  const postOf = useMemo(() => new Map(posts.map(p => [`${p.site_id}:${p.shift_type}`, p])), [posts]);
  /** A site on three 8-hour shifts uses A, B and C. Others use D, E and N. */
  const eight = useCallback((site?: string) => { const l = posts.filter(p => p.site_id === site && p.guards_needed > 0); return l.length > 0 && l.every(p => (p.hours || HOURS[p.shift_type]) <= 8); }, [posts]);
  const code = (s: Shift, site?: string) => (eight(site) ? { day: 'A', swing: 'B', night: 'C' } : { day: 'D', swing: 'E', night: 'N' })[s];
  const hoursOf = (r: Roster) => postOf.get(`${r.site_id}:${r.shift_type}`)?.hours || HOURS[r.shift_type as Shift];
  const at_ = (g: string, d: string) => rosters.get(`${g}:${d}`);
  /** Approved leave shows on the sheet even where no shift was planned. */
  const away = useMemo(() => { const m = new Map<string, LeaveRequest[]>(); for (const l of leave) if (l.status === 'approved' && l.end_date >= start && l.start_date <= end) m.set(l.guard_id, [...(m.get(l.guard_id) || []), l]); return m; }, [leave, start, end]);
  const offOn = (g: string, d: string) => at_(g, d)?.status === 'on_leave' || !!away.get(g)?.some(l => l.start_date.slice(0, 10) <= d && l.end_date.slice(0, 10) >= d);
  const siteName = (id?: string) => sites.find(s => s.id === id)?.name || 'No site';

  const people = useMemo(() => guards.filter(g => g.status === 'active' && (!companyId || g.company_id === companyId)).filter(g => {
    const covering = days.some(d => { const r = at_(g.id, d); return r && (siteId ? r.site_id === siteId : supervisor && mySites.has(r.site_id)); });
    return siteId ? g.current_site_id === siteId || covering : !supervisor || mySites.has(g.current_site_id || '') || covering;
  }), [guards, companyId, rosters, days, siteId, supervisor, mySites]);
  /** What a careful planner would question. */
  const worries = useCallback((g: Guard) => {
    const out: string[] = []; let run = 0, nights = 0;
    for (let i = -7; i < days.length; i++) {
      const d = addDays(start, i), r = at_(g.id, d), on = r && r.status !== 'on_leave', next = at_(g.id, addDays(d, 1));
      run = on ? run + 1 : 0; nights = on && r!.shift_type === 'night' ? nights + 1 : 0;
      if (i < -1) continue;
      if (on && r!.shift_type === 'night' && next && next.status !== 'on_leave' && next.shift_type !== 'night') out.push(`Day shift straight after a night, ${pretty(addDays(d, 1))}`);
      if (run === 7 && i >= 0) out.push(`7 days without rest by ${pretty(d)}`);
      if (nights === 7 && i >= 0) out.push(`7 nights in a row by ${pretty(d)}`);
    }
    return out;
  }, [rosters, days, start]);
  const rows = useMemo(() => people.map(g => {
    const list = days.map(d => at_(g.id, d)).filter(r => r && r.status !== 'on_leave') as Roster[];
    return { g, day: list.filter(r => r.shift_type !== 'night').length, night: list.filter(r => r.shift_type === 'night').length, total: list.length, hours: list.reduce((n, r) => n + hoursOf(r), 0), worries: worries(g) };
  }), [people, days, rosters, posts, worries]);
  type Row = (typeof rows)[number];
  const f = useDataFilter<Row>(rows, {
    id: 'roster', search: r => `${r.g.full_name} ${siteName(r.g.current_site_id)} ${r.g.phone || ''}`,
    facets: [{ key: 'site', label: 'Post', get: r => siteName(r.g.current_site_id) }, { key: 'shift', label: 'Shift', get: r => { const s = [...new Set(days.map(d => at_(r.g.id, d)?.shift_type).filter(Boolean))] as string[]; return s.length ? s : ['none']; }, format: v => ({ none: 'No shifts', swing: 'Evening' } as any)[v] || humanize(v) }, { key: 'check', label: 'Check', get: r => (r.worries.length ? 'yes' : 'no'), format: v => (v === 'yes' ? 'Needs a look' : 'Fine') }, { key: 'grade', label: 'Grade', get: r => r.g.security_level, format: humanize }],
    sorts: [{ key: 'name', label: 'Name', get: r => r.g.full_name }, { key: 'post', label: 'Post', get: r => siteName(r.g.current_site_id) }, { key: 'total', label: 'Duty days', get: r => r.total, desc: true }, { key: 'night', label: 'Nights', get: r => r.night, desc: true }, { key: 'hours', label: 'Hours', get: r => r.hours, desc: true }],
  });

  /** Guards planned against guards needed, for the sites on show. */
  const shownSites = siteId ? new Set([siteId]) : mySites;
  const heads = useMemo(() => ORDER.map(s => ({ shift: s, needed: posts.filter(p => p.shift_type === s && shownSites.has(p.site_id)).reduce((n, p) => n + p.guards_needed, 0), days: days.map(d => { let n = 0; rosters.forEach(r => { if (r.shift_date === d && r.shift_type === s && !['on_leave', 'absent'].includes(r.status) && shownSites.has(r.site_id)) n++; }); return n; }) })).filter(h => h.needed || h.days.some(Boolean)), [rosters, posts, days, siteId, mySites]);
  const gaps = heads.reduce((n, h) => n + h.days.filter((x, i) => days[i] >= today && x < h.needed).length, 0);

  const paint = async (g: Guard, list: string[]) => {
    const shift_type = brush === 'clear' ? null : (brush as Shift), items = list.filter(d => { const r = at_(g.id, d); return shift_type ? r?.shift_type !== shift_type || (siteId && r?.site_id !== siteId) : !!r; }).map(shift_date => ({ guard_id: g.id, shift_date, shift_type, site_id: siteId || undefined }));
    if (!items.length) return;
    const before = new Map(rosters), next = new Map(rosters);
    for (const it of items) { const k = `${g.id}:${it.shift_date}`, old = next.get(k); if (old && old.status !== 'scheduled') continue; if (!shift_type) next.delete(k); else next.set(k, { ...(old || { id: k, guard_id: g.id, status: 'scheduled' } as any), shift_date: it.shift_date, shift_type, site_id: siteId || old?.site_id || g.current_site_id } as Roster); }
    setRosters(next); setState('saving');
    const r = await api.post<{ saved: Roster[]; removed: string[]; problems: Array<{ name: string; date: string; why: string; guard_id: string }> }>('/rosters/bulk', { items });
    setState('ready');
    if (!r.data) { setRosters(before); return notify('error', r.error || 'The shifts were not saved.'); }
    setRosters(now => { const m = new Map(now); for (const s of r.data!.saved) m.set(`${s.guard_id}:${s.shift_date}`, s); for (const p of r.data!.problems) { const k = `${p.guard_id}:${p.date}`, old = before.get(k); if (old) m.set(k, old); else m.delete(k); } return m; });
    if (r.data.problems.length) setNotSaved(r.data.problems);
  };
  useEffect(() => {
    const up = () => { const d = dragRef.current; if (!d) return; setDrag(null); const row = rows.find(r => r.g.id === d.guard); if (row) paint(row.g, days.slice(Math.min(d.from, d.to), Math.max(d.from, d.to) + 1)); };
    window.addEventListener('pointerup', up); return () => window.removeEventListener('pointerup', up);
  });
  const copy = async () => { setState('saving'); const r = await api.post<{ added: number }>('/rosters/copy', { start, days: days.length === 14 ? 14 : 7, site_id: siteId || undefined, company_id: companyId }); setState('ready'); if (!r.data) return notify('error', r.error || 'Nothing was copied.'); notify(r.data.added ? 'success' : 'info', r.data.added ? `${r.data.added} shifts copied.` : 'Nothing to copy. Those days already have shifts.'); if (r.data.added) setFrom(addDays(start, days.length)); };

  const cellText = (g: Guard, d: string) => { const r = at_(g.id, d); return offOn(g.id, d) ? 'L' : !r ? '' : code(r.shift_type as Shift, r.site_id); };
  const exportRegister = () => {
    const list = f.filtered, label = siteId ? siteName(siteId) : 'All sites', head = ['No.', 'Guard', 'Post', 'Grade', ...days.map(d => `${at(d).getDate()} ${at(d).toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2)}`), 'Day', 'Night', 'Duty days', 'Hours'];
    const body: Array<Array<string | number>> = list.map((r, i) => [i + 1, r.g.full_name, siteName(r.g.current_site_id), humanize(r.g.security_level), ...days.map(d => cellText(r.g, d) || (r.total ? 'O' : '')), r.day, r.night, r.total, r.hours]);
    const counts = heads.map(h => ['', `${h.shift === 'swing' ? 'Evening' : humanize(h.shift)} guards`, h.needed ? `${h.needed} needed` : '', '', ...h.days, '', '', '', '']);
    const fill = (row: number, col: number) => { const i = col - 4; if (i < 0 || i >= days.length) return undefined; if (row >= list.length) { const h = heads[row - list.length]; return h && h.days[i] < h.needed ? 7 : undefined; } const r = at_(list[row].g.id, days[i]); return offOn(list[row].g.id, days[i]) ? 6 : !r ? undefined : { day: 3, night: 4, swing: 5 }[r.shift_type as Shift]; };
    exportList('duty-roster', head, [...body, ...counts], { title: `Duty roster, ${label}, ${pretty(start)} to ${pretty(end)} ${end.slice(0, 4)}`, fills: fill, notes: ['D day, N night, E evening. Sites with 8-hour shifts use A morning, B evening, C night. L on leave, O off.', 'Red numbers are shifts with fewer guards than the site needs. This is the plan. Attendance is kept separately.'] }).catch(() => notify('error', 'The file was not made. Try again.'));
  };
  const tools: Array<[typeof brush, string, string]> = [['look', 'Details', ''], ['day', 'Day', LOOK.day], ['swing', 'Evening', LOOK.swing], ['night', 'Night', LOOK.night], ['clear', 'Rub out', '']];
  const small = days.length > 14;

  return (
    <div className="space-y-5">
      <PageHeader title="Roster" description={siteId && eight(siteId) ? 'This site works three 8-hour shifts: A morning, B evening, C night.' : 'Who works where, each day. Choose a shift, then click or drag across the days.'}>
        {mayDeploy && <button type="button" className="btn btn-primary" onClick={() => setDeploying(true)}><UsersRound className="w-4 h-4" />Deploy guards</button>}
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs<'week' | 'two' | 'month'> label="Days shown" value={span} onChange={setSpan} items={[{ id: 'week', label: 'Week' }, { id: 'two', label: '2 weeks' }, { id: 'month', label: 'Month' }]} />
        <div className="flex items-center"><button type="button" className="btn btn-secondary btn-icon rounded-r-none!" aria-label="Earlier" onClick={() => setFrom(span === 'month' ? addDays(start, -1) : addDays(start, -days.length))}><ChevronLeft className="w-4 h-4" /></button><button type="button" className="btn btn-secondary rounded-none! -mx-px tabular-nums" title="Back to today" onClick={() => setFrom(today)}>{span === 'month' ? at(start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : `${pretty(start)} to ${pretty(end)}`}</button><button type="button" className="btn btn-secondary btn-icon rounded-l-none!" aria-label="Later" onClick={() => setFrom(addDays(end, 1))}><ChevronRight className="w-4 h-4" /></button></div>
        <select aria-label="Site" value={siteId} onChange={e => setSiteId(e.target.value)} className="field w-auto! max-w-full"><option value="">{supervisor ? 'All my sites' : 'All sites'}</option>{sites.filter(s => mySites.has(s.id)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {span !== 'month' && <button type="button" className="btn btn-secondary" disabled={state !== 'ready'} onClick={copy}><Copy className="w-4 h-4" />Copy to next {span === 'two' ? '2 weeks' : 'week'}</button>}
      </div>
      <FilterBar f={f} showSort placeholder="Search guard or post"><ExportMenu onExport={exportRegister} disabled={!f.filtered.length} label="Export roster" /></FilterBar>
      <div className="sticky top-0 z-30 panel px-3 py-2.5 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Shift to put down">
        {tools.map(([id, label, look]) => <button key={id} type="button" aria-pressed={brush === id} onClick={() => setBrush(id)} className={cx('min-h-10 px-3 rounded-lg border font-semibold inline-flex items-center gap-2', brush === id ? 'border-primary ring-2 ring-primary bg-white' : 'border-slate-300 bg-white hover:bg-slate-50')}>{id === 'look' ? <Info className="w-4 h-4" /> : id === 'clear' ? <Eraser className="w-4 h-4" /> : <span className={cx('w-6 h-6 rounded grid place-items-center text-sm', look)}>{code(id as Shift, siteId)}</span>}{label}</button>)}
        <p className="text-[15px] text-slate-600 ml-auto" role="status">{state === 'saving' ? 'Saving' : state === 'loading' ? 'Loading' : gaps ? <span className="text-red-700 font-medium">{gaps} {gaps === 1 ? 'shift is' : 'shifts are'} short of guards</span> : heads.some(h => h.needed) ? 'Every shift has enough guards' : 'Set the guards each site needs in the Control room'}</p>
      </div>
      <FilteredList f={f} noun="guards" emptyTitle="No guards to schedule" emptyHint="Guards appear here once they are hired and have a site.">
        <div className={cx('panel overflow-x-auto', state === 'loading' && 'opacity-60')} aria-busy={state === 'loading'}>
          <table className={cx('w-full border-separate border-spacing-0 select-none', small ? 'text-sm' : 'text-[15px]')}>
            <thead><tr>
              <th scope="col" className="sticky left-0 z-20 bg-slate-50 border-b border-r border-slate-200 text-left px-3 h-14 text-sm font-semibold text-slate-600 min-w-36 sm:min-w-52">Guard and post</th>
              {days.map(d => { const we = [0, 6].includes(at(d).getDay()); return <th key={d} scope="col" className={cx('border-b border-slate-200 text-center text-sm font-semibold', small ? 'min-w-9' : days.length > 7 ? 'min-w-11' : 'min-w-14', d === today ? 'bg-hivis/30 text-slate-900' : we ? 'bg-slate-100 text-slate-600' : 'bg-slate-50 text-slate-600')}>{at(d).toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, small ? 2 : 3)}<span className="block font-medium tabular-nums">{at(d).getDate()}</span></th>; })}
              {['Day', 'Night', 'Days', 'Hours'].map(h => <th key={h} scope="col" className="bg-slate-50 border-b border-l border-slate-200 px-2 text-sm font-semibold text-slate-600 text-right">{h}</th>)}
            </tr></thead>
            <tbody>{f.rows.map(({ g, day, night, total, hours, worries: w }) => <tr key={g.id}>
              <th scope="row" className="sticky left-0 z-10 bg-white border-b border-r border-slate-200 text-left px-3 py-1.5 font-normal"><p className="font-semibold leading-tight">{g.full_name}</p><p className="text-sm text-slate-600 leading-tight">{siteName(g.current_site_id)}{g.security_level ? `, ${humanize(g.security_level).toLowerCase()}` : ''}</p>{w.length > 0 && <p className="text-sm text-amber-800 leading-tight" title={w.join('\n')}>{w[0]}{w.length > 1 ? ` and ${w.length - 1} more` : ''}</p>}</th>
              {days.map((d, i) => {
                const r = at_(g.id, d), s = r?.shift_type as Shift | undefined, onLeave = offOn(g.id, d), inDrag = drag?.guard === g.id && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to), preview = inDrag && !['look', 'clear'].includes(brush) ? (brush as Shift) : null, elsewhere = r && r.site_id !== g.current_site_id;
                return <td key={d} className="border-b border-slate-200 p-0.5"><button type="button" style={{ touchAction: 'pan-x pan-y' }}
                  aria-label={`${g.full_name}, ${pretty(d)}: ${onLeave ? 'on leave' : s ? `${s === 'swing' ? 'evening' : s}${elsewhere ? ` at ${siteName(r!.site_id)}` : ''}${r!.status !== 'scheduled' ? `, ${r!.status}` : ''}` : 'off'}`}
                  onPointerDown={e => { if (brush === 'look' || e.pointerType === 'touch') return; e.preventDefault(); setDrag({ guard: g.id, from: i, to: i }); }} onPointerEnter={() => { if (drag && drag.guard === g.id && drag.to !== i) setDrag({ ...drag, to: i }); }}
                  onClick={e => { if (brush === 'look') setLooking({ g, date: d, r, off: onLeave }); else if (e.detail === 0 || (e.nativeEvent as PointerEvent).pointerType === 'touch') paint(g, [d]); }}
                  className={cx('relative w-full rounded-md grid place-items-center font-semibold', small ? 'h-9' : 'h-11', inDrag && 'ring-2 ring-primary', preview ? LOOK[preview] : inDrag && brush === 'clear' ? 'bg-white text-slate-400' : onLeave ? 'bg-slate-200 text-slate-700' : s ? LOOK[s] : 'text-slate-300 hover:bg-slate-100')}>
                  {preview ? code(preview, siteId || g.current_site_id) : onLeave ? 'L' : s ? code(s, r!.site_id) : '·'}
                  {r && MARK[r.status] && <span className={cx('absolute top-1 right-1 w-2 h-2 rounded-full ring-1 ring-white', MARK[r.status])} />}{elsewhere && !onLeave && <span className="absolute bottom-0.5 inset-x-1 h-0.5 rounded bg-hivis" />}</button></td>; })}
              <td className="border-b border-l border-slate-200 px-2 text-right tabular-nums">{day}</td><td className="border-b border-l border-slate-200 px-2 text-right tabular-nums">{night}</td><td className="border-b border-l border-slate-200 px-2 text-right tabular-nums font-semibold">{total}</td><td className="border-b border-l border-slate-200 px-2 text-right tabular-nums">{hours}</td>
            </tr>)}</tbody>
            {heads.length > 0 && <tfoot>{heads.map(h => <tr key={h.shift} className="bg-slate-50"><th scope="row" className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 text-left px-3 py-2 font-semibold">{h.shift === 'swing' ? 'Evening' : humanize(h.shift)} guards{h.needed > 0 && <span className="block text-sm font-normal text-slate-600">{h.needed} needed</span>}</th>{h.days.map((n, i) => <td key={i} className={cx('text-center tabular-nums font-semibold', n < h.needed ? 'bg-red-100 text-red-800' : 'text-slate-700')}>{n}</td>)}<td colSpan={4} /></tr>)}</tfoot>}
          </table>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600"><span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-500" />Came</span><span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-red-600" />Absent</span><span className="flex items-center gap-1.5"><span className="w-4 h-0.5 bg-hivis" />Covering at another site</span><span>L On leave</span></div>
      </FilteredList>
      {looking && <CellModal {...looking} sites={sites.filter(s => mySites.has(s.id))} siteName={siteName} onClose={() => setLooking(null)} onDone={r => { const k = `${looking.g.id}:${looking.date}`; setRosters(m => { const n = new Map(m); if (r) n.set(k, r); else n.delete(k); return n; }); setLooking(null); }} />}
      {notSaved.length > 0 && <Modal title="Some shifts were not changed" onClose={() => setNotSaved([])} footer={<button type="button" data-autofocus className="btn btn-primary" onClick={() => setNotSaved([])}>Done</button>}><ul className="divide-y divide-slate-200">{notSaved.slice(0, 40).map((p, i) => <li key={i} className="py-2"><span className="font-medium">{p.name}, {pretty(p.date)}</span><span className="block text-slate-600">{p.why}</span></li>)}</ul></Modal>}
      {deploying && <DeployModal guards={guards.filter(g => g.status === 'active' && (!companyId || g.company_id === companyId))} sites={sites} siteId={siteId} onClose={() => setDeploying(false)} onDone={() => { load(); onChanged?.(); }} />}
      {companyName && <span className="sr-only">{companyName}</span>}
    </div>
  );
};

const CellModal: React.FC<{ g: Guard; date: string; r?: Roster; off?: boolean; sites: Site[]; siteName: (id?: string) => string; onClose: () => void; onDone: (r: Roster | null) => void }> = ({ g, date, r, off, sites, siteName, onClose, onDone }) => {
  const [shift, setShift] = useState<string>(r?.shift_type || 'day'), [site, setSite] = useState(r?.site_id || g.current_site_id || ''), [busy, setBusy] = useState(false);
  const fixed = off;
  const send = async (status: string = r?.status === 'absent' ? 'scheduled' : r?.status || 'scheduled') => { setBusy(true); const x = await api.post<Roster>('/rosters', { guard_id: g.id, shift_date: date, shift_type: shift, site_id: site, status }); setBusy(false); if (!x.data) return notify('error', x.error || 'The shift was not saved.'); onDone(x.data); };
  const remove = async () => { setBusy(true); const x = await api.delete(`/rosters/${r!.id}`); setBusy(false); if (x.error) return notify('error', x.error); onDone(null); };
  return <Modal title={g.full_name} description={at(date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} onClose={onClose} footer={fixed ? <button type="button" className="btn btn-primary" onClick={onClose}>Done</button> : <>{r && <button type="button" className="btn btn-ghost text-red-700! mr-auto" disabled={busy} onClick={remove}>Take off shift</button>}<button type="button" className="btn btn-primary" disabled={busy || !site || r?.status === 'present'} onClick={() => send()}>{r ? 'Save' : 'Add shift'}</button></>}>
    {fixed ? <p>On approved leave. The control room can find cover for this shift.</p> : r?.status === 'present' ? <p>Checked in at {siteName(r.site_id)}. A shift that has been worked cannot be changed here.</p> : <div className="space-y-4">
      <label className="block"><span className="field-label">Shift</span><select className="field" value={shift} onChange={e => setShift(e.target.value)}><option value="day">Day</option><option value="swing">Evening</option><option value="night">Night</option></select></label>
      <label className="block"><span className="field-label">Site</span><select className="field" value={site} onChange={e => setSite(e.target.value)}><option value="">Choose a site</option>{!sites.some(s => s.id === site) && site && <option value={site}>{siteName(site)}</option>}{sites.map(s => <option key={s.id} value={s.id}>{s.name}{s.id === g.current_site_id ? ', usual site' : ''}</option>)}</select></label>
      {r && date <= isoDay() && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => send(r.status === 'absent' ? 'scheduled' : 'absent')}>{r.status === 'absent' ? 'Undo absent' : 'Mark absent'}</button>}
    </div>}</Modal>;
};
export default RosterManager;
