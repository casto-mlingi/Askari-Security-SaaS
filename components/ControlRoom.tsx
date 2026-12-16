import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Phone, Plus, Settings2, Siren, WandSparkles } from 'lucide-react';
import { Company } from '../types';
import { api } from '../services/api';
import { Badge, cx, EmptyState, formatDate, formatTime, isoDay, Modal, notify, PageHeader, ReasonModal, StatStrip, Tabs } from './ui';
import { FilterBar, FilteredList, useDataFilter } from './ui/filters';
import PickPerson, { PickOption } from './ui/PickPerson';

type ShiftType = 'day' | 'swing' | 'night';
type State = 'expected' | 'on_post' | 'finished' | 'late' | 'no_show' | 'absent' | 'on_leave';
interface Person { roster_id: string; guard_id: string; name: string; phone?: string; site_id: string; shift: ShiftType; state: State; starts: string; is_cover: boolean; checked_in_at?: string | null; checked_out_at?: string | null; method?: string | null }
interface Shift { type: ShiftType; needed: number; starts_at: string; hours: number; people: Person[]; working: number; on_post: number; gap: number; over: boolean }
interface SiteRow { id: string; name: string; supervisor_id?: string; supervisor_name?: string; supervisor_phone?: string; check_in_code?: string; shifts: Shift[]; has_posts: boolean }
interface Free { id: string; full_name: string; phone?: string; current_site_id?: string; site_name?: string; yesterday?: ShiftType; tomorrow?: ShiftType; shifts_in_week: number }
interface Leave { id: string; guard_id: string; guard_name: string; phone?: string; site_name?: string; start_date: string; end_date: string; reason: string; shifts_affected: number }
interface Alert { id: string; kind: 'emergency' | 'report' | 'cover_request' | 'outside_zone' | 'password_help'; from_name: string; phone?: string; site_id?: string; site_name?: string; detail: string; channel: string; status: 'open' | 'closed'; handled_name?: string; note?: string; created_at: string }
interface Board { date: string; today: string; server_time: string; sms_ready: boolean; sites: SiteRow[]; free: Free[]; leave: Leave[]; alerts: Alert[] }
interface Slot { site: { id: string; name: string }; shift: ShiftType; date: string }

const SHIFT_NAME: Record<ShiftType, string> = { day: 'Day', swing: 'Swing', night: 'Night' };
const STATE: Record<State, { label: string; look: string }> = {
  on_post: { label: 'On post', look: 'bg-primary border-primary text-white' },
  finished: { label: 'Finished', look: 'bg-blue-50 border-blue-200 text-primary-dark' },
  expected: { label: 'Expected', look: 'bg-white border-slate-400 text-slate-900' },
  late: { label: 'Late', look: 'bg-hivis border-hivis text-slate-900' },
  no_show: { label: 'Did not come', look: 'bg-red-700 border-red-700 text-white' },
  absent: { label: 'Absent', look: 'bg-red-700 border-red-700 text-white' },
  on_leave: { label: 'On leave', look: 'bg-slate-100 border-slate-300 text-slate-600 line-through' },
};
const KIND: Record<Alert['kind'], string> = { emergency: 'Emergency', report: 'Site report', cover_request: 'Needs a guard', outside_zone: 'Outside the zone', password_help: 'Forgot password' };
const HOW: Record<string, string> = { gps: 'by phone location', ussd: 'by USSD', manual: 'marked by staff' };
const short = (n: string) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0]; };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/** Two short tones, so an emergency is noticed when nobody is looking at the screen. */
const sound = () => { try { const c = new AudioContext(); [0, 0.25].forEach(t => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g).connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.16); }); setTimeout(() => c.close(), 900); } catch { } };

const ControlRoom: React.FC<{ role: string; companies: Company[]; companyId?: string; onOpenGuard: (g: { id: string }) => void; onLeaveChanged: () => void; onNavigate: (tab: string) => void }> = ({ role, companies, companyId, onOpenGuard, onLeaveChanged, onNavigate }) => {
  const isSuperAdmin = role === 'super_admin', desk = role !== 'supervisor';
  const [company, setCompany] = useState(companyId || (companies.length === 1 ? companies[0].id : ''));
  const [date, setDate] = useState(isoDay());
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'sites' | 'leave' | 'alerts'>('sites');
  const [slot, setSlot] = useState<Slot | null>(null);
  const [person, setPerson] = useState<{ p: Person; site: SiteRow } | null>(null);
  const [posts, setPosts] = useState<SiteRow | null>(null);
  const [filling, setFilling] = useState(false);
  const [toCover, setToCover] = useState<Slot[]>([]);
  const [enterLeave, setEnterLeave] = useState(false);
  const [closing, setClosing] = useState<Alert | null>(null);
  const known = useRef<Set<string> | null>(null);
  const asked = useRef('');

  const load = useCallback(async () => {
    if (!company) return;
    const key = `${company}|${date}`;
    asked.current = key;
    const r = await api.get<Board>(`/control/board?date=${date}&company_id=${company}`);
    if (asked.current !== key) return; // a newer day was chosen while this was loading
    if (!r.data) return setError(r.error || 'The board did not load.');
    setError(''); setBoard(r.data);
    const open = r.data.alerts.filter(a => a.status === 'open' && a.kind === 'emergency');
    if (known.current && open.some(a => !known.current!.has(a.id))) { sound(); notify('error', `Emergency: ${open[0].from_name}${open[0].site_name ? ` at ${open[0].site_name}` : ''}`); }
    known.current = new Set(open.map(a => a.id));
  }, [company, date]);
  useEffect(() => {
    known.current = null;
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15000);
    return () => clearInterval(t);
  }, [load]);

  const save = async (request: Promise<{ data?: any; error?: string }>, done?: string) => { const r = await request; if (r.error) { notify('error', r.error); return null; } if (done) notify('success', done); await load(); return r.data; };
  const isToday = date === (board?.today || isoDay()), past = date < (board?.today || isoDay());
  const sites = board?.sites || [];
  const openAlerts = (board?.alerts || []).filter(a => a.status === 'open');
  const sum = (fn: (s: Shift) => number) => sites.reduce((n, s) => n + s.shifts.reduce((m, x) => m + fn(x), 0), 0);
  const count = (...states: State[]) => sum(x => x.people.filter(p => states.includes(p.state)).length);
  const needed = sum(x => x.needed), gaps = sum(x => (x.over ? 0 : x.gap));

  const stateOf = (s: SiteRow) => {
    const people = s.shifts.flatMap(x => x.people), out: string[] = [];
    if (s.shifts.some(x => x.gap && !x.over)) out.push('gap');
    if (people.some(p => ['late', 'no_show', 'absent'].includes(p.state))) out.push('late');
    if (!s.has_posts) out.push('unset');
    return out.length ? out : ['ok'];
  };
  const f = useDataFilter<SiteRow>(sites, {
    id: 'control', pageSize: 25,
    search: s => `${s.name} ${s.supervisor_name || ''} ${s.shifts.flatMap(x => x.people.map(p => p.name)).join(' ')}`,
    facets: [
      { key: 'state', label: 'State', get: stateOf, order: ['gap', 'late', 'unset', 'ok'], format: v => ({ gap: 'Short of guards', late: 'Late or missing', unset: 'Guards needed not set', ok: 'Covered' } as Record<string, string>)[v] },
      { key: 'supervisor', label: 'Supervisor', get: s => s.supervisor_name || 'None' },
    ],
    sorts: [{ key: 'attention', label: 'Needs attention', desc: true, get: s => s.shifts.reduce((n, x) => n + (x.over ? 0 : x.gap * 2) + x.people.filter(p => ['late', 'no_show', 'absent'].includes(p.state)).length, 0) }, { key: 'name', label: 'Name', get: s => s.name }],
  });

  const decide = async (l: Leave, status: 'approved' | 'rejected') => {
    const r = await save(api.patch(`/ops/leave-requests/${l.id}`, { status }), status === 'approved' ? `${l.guard_name}'s leave is approved.` : `${l.guard_name}'s leave is rejected.`);
    if (!r) return;
    onLeaveChanged();
    const name = (id: string) => sites.find(s => s.id === id)?.name || 'Site';
    if (r.to_cover?.length) setToCover(c => [...c, ...r.to_cover.filter((x: any) => x.shift_date >= (board?.today || '')).map((x: any) => ({ site: { id: x.site_id, name: name(x.site_id) }, shift: x.shift_type, date: x.shift_date }))]);
  };
  const mark = async (p: Person, status: 'present' | 'absent' | 'scheduled') => { const ok = await save(api.post('/control/mark', { roster_id: p.roster_id, status }), status === 'present' ? `${p.name} is marked on post.` : status === 'absent' ? `${p.name} is marked absent.` : 'Mark removed.'); if (ok) setPerson(null); };

  const header = <PageHeader title="Control room" description={board ? `${longDay(date)}. Updated ${formatTime(board.server_time)}.` : undefined}>
    {isSuperAdmin && <select aria-label="Company" className="field w-auto! max-w-full" value={company} onChange={e => { setCompany(e.target.value); setBoard(null); }}><option value="">Choose a company</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
    <div className="flex items-center">
      <button type="button" className="btn btn-secondary btn-icon rounded-r-none!" aria-label="Day before" onClick={() => setDate(addDays(date, -1))}><ChevronLeft className="w-4 h-4" /></button>
      <input type="date" aria-label="Day" className="field w-auto! rounded-none! border-x-0!" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
      <button type="button" className="btn btn-secondary btn-icon rounded-l-none!" aria-label="Day after" onClick={() => setDate(addDays(date, 1))}><ChevronRight className="w-4 h-4" /></button>
    </div>
    {!isToday && <button type="button" className="btn btn-secondary" onClick={() => setDate(board?.today || isoDay())}>Today</button>}
    {desk && !past && <button type="button" className="btn btn-primary" onClick={() => setFilling(true)}><WandSparkles className="w-4 h-4" />Fill the roster</button>}
  </PageHeader>;

  if (!company) return <div className="space-y-5">{header}<div className="panel"><EmptyState title="Choose a company" hint="The control room shows one company at a time." /></div></div>;
  if (!board) return <div className="space-y-5">{header}<div className="panel p-12 text-center text-slate-600" role={error ? 'alert' : 'status'}>{error || 'Loading the board'}{error && <div className="mt-3"><button type="button" className="btn btn-secondary" onClick={load}>Try again</button></div>}</div></div>;

  return (
    <div className="space-y-5">
      {header}
      {error && <p role="alert" className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900">The board is not updating: {error}</p>}

      {openAlerts.filter(a => a.kind === 'emergency').map(a => (
        <section key={a.id} role="alert" className="rounded-2xl bg-red-700 text-white p-4 sm:p-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Siren className="w-8 h-8 shrink-0" aria-hidden="true" />
          <div className="grow min-w-56"><p className="font-display font-semibold text-xl">{a.from_name} needs help{a.site_name ? ` at ${a.site_name}` : ''}</p><p>{formatTime(a.created_at)}, sent by {a.channel === 'ussd' ? 'USSD' : 'the app'}. {a.detail}</p></div>
          {a.phone && <a href={`tel:${a.phone}`} className="btn bg-white text-red-800"><Phone className="w-4 h-4" />{a.phone}</a>}
          <button type="button" className="btn border-white! text-white hover:bg-white/10" onClick={() => setClosing(a)}>Close alert</button>
        </section>
      ))}

      <StatStrip items={[
        { label: isToday ? 'On post now' : 'Came to work', value: isToday ? count('on_post') : count('on_post', 'finished'), note: needed ? `${needed} guards needed over the day` : 'Set how many guards each site needs' },
        { label: 'Short of guards', value: gaps, note: gaps ? 'Places with nobody down for them' : 'Every place has someone', alert: gaps > 0 },
        { label: 'Late or missing', value: count('late', 'no_show', 'absent'), note: `${count('expected')} still expected`, alert: count('late', 'no_show', 'absent') > 0 },
        { label: 'Free guards', value: desk ? board.free.length : sites.length, note: desk ? 'No shift and no leave that day' : 'Sites you run' },
      ]} />

      {toCover.length > 0 && <section className="panel border-amber-400! p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3"><h2 className="text-lg">Shifts that need cover because of leave</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => setToCover([])}>Dismiss</button></div>
        <ul className="mt-2 divide-y divide-slate-200">{toCover.map((c, i) => <li key={i} className="py-2 flex flex-wrap items-center justify-between gap-2"><span>{c.site.name}, {SHIFT_NAME[c.shift].toLowerCase()} shift, {formatDate(c.date)}</span><button type="button" className="btn btn-primary btn-sm" onClick={() => setSlot(c)}>Find cover</button></li>)}</ul>
      </section>}

      {desk && <Tabs label="Control room section" value={view} onChange={setView} items={[{ id: 'sites', label: 'Sites and shifts', count: sites.length }, { id: 'leave', label: 'Leave requests', count: board.leave.length }, { id: 'alerts', label: 'Messages from the field', count: openAlerts.length }]} />}

      {view === 'sites' && <>
        <FilterBar f={f} showSort placeholder="Search site, supervisor or guard" />
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-slate-600">
          {(['on_post', 'expected', 'late', 'absent', 'on_leave', 'finished'] as State[]).map(s => <span key={s} className="inline-flex items-center gap-1.5"><span className={cx('w-4 h-4 rounded border', STATE[s].look)} />{STATE[s].label}</span>)}
          <span className="inline-flex items-center gap-1.5"><span className="w-4 h-4 rounded border border-dashed border-red-600 bg-red-50" />Nobody yet</span>
        </div>
        <FilteredList f={f} noun="sites" emptyTitle="No sites yet" emptyHint={desk ? 'Add a site first, then set how many guards it needs.' : 'Sites you supervise appear here.'}>
          <ul className="panel divide-y divide-slate-200">
            {f.rows.map(s => (
              <li key={s.id} className="p-4 sm:p-5 grid xl:grid-cols-[15rem_minmax(0,1fr)] gap-x-6 gap-y-3">
                <div className="flex xl:block items-start justify-between gap-3">
                  <div className="min-w-0"><h2 className="text-lg truncate">{s.name}</h2>
                    <p className="text-[15px] text-slate-600">{s.supervisor_name ? <>{s.supervisor_name}{s.supervisor_phone && <>, <a className="text-primary-dark underline underline-offset-2" href={`tel:${s.supervisor_phone}`}>call</a></>}</> : <span className="text-red-700 font-medium">No supervisor</span>}</p></div>
                  {desk && role !== 'hr_officer' && <button type="button" className="btn btn-ghost btn-sm xl:-ml-2.5 xl:mt-1 shrink-0" onClick={() => setPosts(s)}><Settings2 className="w-4 h-4" />Guards needed</button>}
                </div>
                <div className="grid md:grid-cols-2 2xl:grid-cols-3 gap-x-6 gap-y-4">
                  {s.shifts.filter(x => x.needed || x.people.length).map(x => (
                    <section key={x.type} aria-label={`${s.name}, ${SHIFT_NAME[x.type]} shift`}>
                      <p className="text-[15px] mb-1.5"><span className="font-semibold">{SHIFT_NAME[x.type]}</span> <span className="text-slate-600">from {x.starts_at}</span> <span className={cx('tabular-nums font-medium ml-1', x.gap && !x.over ? 'text-red-700' : 'text-slate-700')}>{x.over ? `${x.people.filter(p => p.state === 'finished' || p.state === 'on_post').length} of ${x.needed || x.people.length} came` : x.needed ? `${x.working} of ${x.needed}` : x.working}</span></p>
                      <div className="flex flex-wrap gap-1.5">
                        {x.people.map(p => <button key={p.roster_id} type="button" onClick={() => setPerson({ p, site: s })} title={`${p.name}: ${STATE[p.state].label}`} aria-label={`${p.name}, ${STATE[p.state].label}${p.is_cover ? ', cover' : ''}`} className={cx('h-9 px-2.5 rounded-md border text-sm font-medium hover:ring-2 ring-offset-1 ring-primary-light', STATE[p.state].look)}>{short(p.name)}</button>)}
                        {Array.from({ length: x.over ? 0 : Math.min(x.gap, 12) }, (_, i) => desk && !x.over
                          ? <button key={i} type="button" onClick={() => setSlot({ site: s, shift: x.type, date })} className="h-9 px-2.5 rounded-md border border-dashed border-red-600 bg-red-50 text-red-800 text-sm font-medium inline-flex items-center gap-1 hover:bg-red-100" aria-label={`Add a guard to ${s.name}, ${SHIFT_NAME[x.type]} shift`}><Plus className="w-4 h-4" />Add</button>
                          : <span key={i} className="h-9 px-2.5 rounded-md border border-dashed border-red-600 bg-red-50 text-red-800 text-sm grid place-items-center">Empty</span>)}
                        {!x.over && x.gap > 12 && <span className="h-9 grid place-items-center text-sm text-red-700">and {x.gap - 12} more</span>}
                        {desk && !x.over && !x.gap && <button type="button" onClick={() => setSlot({ site: s, shift: x.type, date })} className="h-9 w-9 rounded-md border border-slate-300 grid place-items-center text-slate-600 hover:bg-slate-50" aria-label={`Add an extra guard to ${s.name}, ${SHIFT_NAME[x.type]} shift`}><Plus className="w-4 h-4" /></button>}
                      </div>
                    </section>
                  ))}
                  {!s.has_posts && !s.shifts.some(x => x.people.length) && <p className="text-[15px] text-slate-600 md:col-span-2">No shifts yet.{desk && ' Set how many guards this site needs, then fill the roster.'}</p>}
                </div>
              </li>
            ))}
          </ul>
        </FilteredList>
      </>}

      {view === 'leave' && <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-200"><p className="text-slate-700">Approving leave takes the guard off those shifts and shows you what needs cover.</p><button type="button" className="btn btn-secondary" onClick={() => setEnterLeave(true)}><Plus className="w-4 h-4" />Enter leave for a guard</button></div>
        {board.leave.length ? <ul className="divide-y divide-slate-200">{board.leave.map(l => (
          <li key={l.id} className="px-4 sm:px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-3">
            <div className="grow min-w-56"><p className="font-semibold">{l.guard_name}</p><p className="text-[15px] text-slate-600">{formatDate(l.start_date)} to {formatDate(l.end_date)}{l.site_name ? `, ${l.site_name}` : ''}</p><p className="text-[15px]">{l.reason}</p></div>
            <Badge tone={l.shifts_affected ? 'warn' : 'neutral'}>{l.shifts_affected ? `${l.shifts_affected} shift${l.shifts_affected === 1 ? '' : 's'} to cover` : 'No shifts planned'}</Badge>
            <div className="flex flex-wrap gap-2">{l.phone && <a className="btn btn-ghost btn-sm" href={`tel:${l.phone}`}><Phone className="w-4 h-4" />Call</a>}<button type="button" className="btn btn-secondary btn-sm" onClick={() => decide(l, 'rejected')}>Reject</button><button type="button" className="btn btn-primary btn-sm" onClick={() => decide(l, 'approved')}>Approve</button></div>
          </li>))}</ul> : <EmptyState title="No leave waiting" hint="Requests from the app and from USSD appear here." />}
      </section>}

      {view === 'alerts' && <section className="panel">
        {board.alerts.length ? <ul className="divide-y divide-slate-200">{board.alerts.map(a => (
          <li key={a.id} className={cx('px-4 sm:px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-3', a.status === 'closed' && 'bg-slate-50')}>
            <div className="grow min-w-56"><p className="flex flex-wrap items-center gap-2"><Badge tone={a.status === 'closed' ? 'neutral' : a.kind === 'emergency' ? 'bad' : a.kind === 'report' ? 'info' : 'warn'}>{KIND[a.kind]}</Badge><span className="font-semibold">{a.from_name}</span><span className="text-[15px] text-slate-600">{a.site_name ? `${a.site_name}, ` : ''}{formatTime(a.created_at)}, {a.channel === 'ussd' ? 'USSD' : 'app'}</span></p><p className="mt-1">{a.detail}</p>{a.status === 'closed' && <p className="text-[15px] text-slate-600">Closed by {a.handled_name}{a.note ? `: ${a.note}` : ''}</p>}</div>
            {a.status === 'open' && <div className="flex gap-2">{a.phone && <a className="btn btn-secondary btn-sm" href={`tel:${a.phone}`}><Phone className="w-4 h-4" />Call</a>}<button type="button" className="btn btn-primary btn-sm" onClick={() => setClosing(a)}>Close</button></div>}
          </li>))}</ul> : <EmptyState title="Nothing from the field" hint="Emergencies, site reports and requests for more guards appear here within 15 seconds." />}
      </section>}

      {slot && <AssignModal slot={slot} company={company} smsReady={board.sms_ready} onClose={() => setSlot(null)} onDone={() => { setToCover(c => c.filter(x => x !== slot)); setSlot(null); load(); }} />}
      {posts && <PostsModal site={posts} onClose={() => setPosts(null)} onSave={async rows => { const ok = await save(api.put(`/sites/${posts.id}/posts`, { posts: rows }), 'Guards needed saved.'); if (ok) setPosts(null); }} />}
      {filling && <FillModal date={date} noPosts={!sites.some(s => s.has_posts)} onClose={() => setFilling(false)} run={days => save(api.post('/control/autofill', { date, days, company_id: company }))} />}
      {enterLeave && <LeaveModal company={company} onClose={() => setEnterLeave(false)} onDone={() => { setEnterLeave(false); onLeaveChanged(); load(); }} />}
      {closing && <ReasonModal title={`Close alert from ${closing.from_name}`} label="What was done?" confirmLabel="Close alert" onClose={() => setClosing(null)} onConfirm={async note => !!(await save(api.patch(`/control/alerts/${closing.id}`, { note }), 'Alert closed.'))} />}
      {person && (() => {
        const { p, site } = person; const canMark = p.state !== 'on_leave' && date === board.today;
        return <Modal title={p.name} description={`${site.name}, ${SHIFT_NAME[p.shift].toLowerCase()} shift${p.is_cover ? ', covering from another site' : ''}`} onClose={() => setPerson(null)} footer={<>
          {desk && !past && p.state !== 'on_post' && <button type="button" className="btn btn-ghost text-red-700! mr-auto" onClick={async () => { if (await save(api.delete(`/rosters/${p.roster_id}`), `${p.name} is off this shift.`)) setPerson(null); }}>Take off shift</button>}
          <button type="button" className="btn btn-secondary" onClick={() => { setPerson(null); onOpenGuard({ id: p.guard_id }); }}>Open file</button>
          {p.phone && <a className="btn btn-primary" href={`tel:${p.phone}`}><Phone className="w-4 h-4" />Call</a>}
        </>}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2">
            <dt className="text-slate-600">State</dt><dd><span className={cx('inline-block px-2 py-0.5 rounded-md border text-sm font-medium', STATE[p.state].look)}>{STATE[p.state].label}</span></dd>
            <dt className="text-slate-600">Shift starts</dt><dd>{formatTime(p.starts)}</dd>
            {p.checked_in_at && <><dt className="text-slate-600">Checked in</dt><dd>{formatTime(p.checked_in_at)}{p.method ? `, ${HOW[p.method] || p.method}` : ''}</dd></>}
            {p.checked_out_at && <><dt className="text-slate-600">Checked out</dt><dd>{formatTime(p.checked_out_at)}</dd></>}
            <dt className="text-slate-600">Phone</dt><dd className="tabular-nums">{p.phone || 'Not given'}</dd>
          </dl>
          {canMark && <div className="mt-5 flex flex-wrap gap-2">
            {p.state !== 'on_post' && <button type="button" className="btn btn-secondary" onClick={() => mark(p, 'present')}>Mark on post</button>}
            {p.state !== 'absent' && <button type="button" className="btn btn-secondary" onClick={() => mark(p, 'absent')}>Mark absent</button>}
            {['on_post', 'absent'].includes(p.state) && <button type="button" className="btn btn-ghost" onClick={() => mark(p, 'scheduled')}>Undo mark</button>}
          </div>}
        </Modal>;
      })()}
      {!desk && <p className="text-[15px] text-slate-600">To change who is on a shift, <button type="button" className="text-primary-dark underline" onClick={() => onNavigate('roster')}>open the roster</button>.</p>}
    </div>
  );
};

const AssignModal: React.FC<{ slot: Slot; company: string; smsReady: boolean; onClose: () => void; onDone: () => void }> = ({ slot, company, smsReady, onClose, onDone }) => {
  const [free, setFree] = useState<Free[] | null>(null);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<Board>(`/control/board?date=${slot.date}&company_id=${company}`).then(r => { if (r.data) setFree(r.data.free); else { notify('error', r.error || 'The list did not load.'); onClose(); } }); }, []);
  const options = useMemo<PickOption[]>(() => (free || []).map(g => {
    const tired = slot.shift !== 'night' && g.yesterday === 'night', early = slot.shift === 'night' && !!g.tomorrow && g.tomorrow !== 'night', full = g.shifts_in_week >= 6;
    return { id: g.id, label: g.full_name, detail: `${g.current_site_id === slot.site.id ? 'From this site' : g.site_name ? `Usually at ${g.site_name}` : 'No usual site'}, ${g.shifts_in_week} shift${g.shifts_in_week === 1 ? '' : 's'} in 7 days`,
      warning: tired ? 'Worked the night before' : full ? 'No rest day in the last 7 days' : early ? 'Has an early shift the next day' : undefined, sort: (g.current_site_id === slot.site.id ? 0 : 10) + (tired || full || early ? 5 : 0) } as PickOption & { sort: number };
  }).sort((a: any, b: any) => a.sort - b.sort), [free, slot]);
  const assign = async () => {
    setBusy(true);
    const r = await api.post('/control/assign', { guard_id: picked, site_id: slot.site.id, shift_type: slot.shift, date: slot.date });
    setBusy(false);
    if (r.error) return notify('error', r.error);
    notify('success', `${free?.find(g => g.id === picked)?.full_name} is on the ${SHIFT_NAME[slot.shift].toLowerCase()} shift.${smsReady ? ' An SMS is on its way.' : ''}`);
    onDone();
  };
  return <Modal title="Add a guard" description={`${slot.site.name}, ${SHIFT_NAME[slot.shift].toLowerCase()} shift, ${formatDate(slot.date)}`} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!picked || busy} onClick={assign}>{busy ? 'Adding' : 'Add to shift'}</button></>}>
    {free ? <PickPerson options={options} value={picked} onPick={setPicked} placeholder="Search free guards" empty="Every guard has a shift or leave that day" /> : <p role="status" className="py-8 text-center text-slate-600">Finding free guards</p>}
  </Modal>;
};

const PostsModal: React.FC<{ site: SiteRow; onClose: () => void; onSave: (rows: Array<{ shift_type: ShiftType; guards_needed: number; starts_at: string }>) => Promise<void> }> = ({ site, onClose, onSave }) => {
  const [rows, setRows] = useState(site.shifts.map(s => ({ shift_type: s.type, guards_needed: s.needed, starts_at: s.starts_at, hours: s.hours })));
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: object) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return <Modal title="Guards needed" description={`${site.name}, every day`} onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="posts" className="btn btn-primary" disabled={busy}>Save</button></>}>
    <form id="posts" className="space-y-4" onSubmit={async e => { e.preventDefault(); setBusy(true); await onSave(rows); setBusy(false); }}>
      {rows.map((r, i) => <fieldset key={r.shift_type} className="grid grid-cols-2 gap-3"><legend className="font-semibold mb-1">{SHIFT_NAME[r.shift_type]} shift, {r.hours} hours</legend>
        <label><span className="field-label">Guards</span><input type="number" min={0} max={500} required className="field" value={r.guards_needed} onChange={e => set(i, { guards_needed: Number(e.target.value) })} /></label>
        <label><span className="field-label">Starts at</span><input type="time" required className="field" value={r.starts_at} onChange={e => set(i, { starts_at: e.target.value })} /></label>
      </fieldset>)}
    </form>
  </Modal>;
};

const FillModal: React.FC<{ date: string; noPosts: boolean; onClose: () => void; run: (days: number) => Promise<any> }> = ({ date, noPosts, onClose, run }) => {
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ added: number; gaps: Array<{ site: string; date: string; shift: ShiftType; missing: number }> } | null>(null);
  return <Modal title="Fill the roster" description={`Starting ${longDay(date)}`} onClose={onClose} footer={out ? <button type="button" className="btn btn-primary" onClick={onClose}>Done</button> : <><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || noPosts} onClick={async () => { setBusy(true); setOut(await run(days)); setBusy(false); }}>{busy ? 'Filling' : 'Fill empty places'}</button></>}>
    {out ? <div>
      <p className="font-semibold">{out.added} shift{out.added === 1 ? '' : 's'} added.</p>
      {out.gaps.length ? <><p className="mt-1">These places are still empty. Nobody free at that site could take them without missing a rest day:</p><ul className="mt-3 max-h-64 overflow-y-auto divide-y divide-slate-200 border-y border-slate-200">{out.gaps.map((g, i) => <li key={i} className="py-2 flex justify-between gap-3"><span>{g.site}, {SHIFT_NAME[g.shift].toLowerCase()}, {formatDate(g.date)}</span><span className="font-medium text-red-700">{g.missing} missing</span></li>)}</ul></> : <p className="mt-1">Every place is filled.</p>}
    </div> : noPosts ? <p>First set how many guards each site needs. Choose “Guards needed” on a site.</p> : <div className="space-y-4">
      <label className="block"><span className="field-label">How many days?</span><select className="field" value={days} onChange={e => setDays(Number(e.target.value))}><option value={1}>This day only</option><option value={7}>7 days</option><option value={14}>14 days</option></select></label>
      <ul className="list-disc pl-5 space-y-1 text-slate-700"><li>Uses the guards who belong to each site</li><li>Shares the shifts out fairly</li><li>Gives everyone a rest day in every 7</li><li>Never puts a day shift straight after a night shift</li><li>Leaves existing shifts and approved leave as they are</li></ul>
    </div>}
  </Modal>;
};

const LeaveModal: React.FC<{ company: string; onClose: () => void; onDone: () => void }> = ({ company, onClose, onDone }) => {
  const [guards, setGuards] = useState<PickOption[]>([]);
  const [v, setV] = useState({ guard_id: '', start_date: '', end_date: '', reason: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<any[]>('/guards?view=list').then(r => setGuards((r.data || []).filter(g => g.company_id === company && g.status === 'active').map(g => ({ id: g.id, label: g.full_name, detail: g.phone })))); }, []);
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = await api.post('/ops/leave-requests', v); setBusy(false); if (r.error) return notify('error', r.error); notify('success', 'Leave request entered. Approve it when you are ready.'); onDone(); };
  return <Modal title="Enter leave for a guard" description="For requests that come by phone call." onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="leave-form" className="btn btn-primary" disabled={busy || !v.guard_id}>Enter request</button></>}>
    <form id="leave-form" className="space-y-4" onSubmit={send}>
      <PickPerson options={guards} value={v.guard_id} onPick={guard_id => setV(x => ({ ...x, guard_id }))} placeholder="Search guard" empty="Loading guards" max={20} />
      <div className="grid grid-cols-2 gap-3"><label><span className="field-label">First day</span><input type="date" required min={isoDay()} className="field" value={v.start_date} onChange={e => setV(x => ({ ...x, start_date: e.target.value, end_date: x.end_date || e.target.value }))} /></label><label><span className="field-label">Last day</span><input type="date" required min={v.start_date || isoDay()} className="field" value={v.end_date} onChange={e => setV(x => ({ ...x, end_date: e.target.value }))} /></label></div>
      <label className="block"><span className="field-label">Reason</span><input required className="field" value={v.reason} onChange={e => setV(x => ({ ...x, reason: e.target.value }))} /></label>
    </form>
  </Modal>;
};

export default ControlRoom;
