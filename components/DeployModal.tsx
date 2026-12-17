import React, { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { Guard, Site } from '../types';
import { api } from '../services/api';
import { matcher, prepare } from '../utils/search';
import { cx, formatDate, isoDay, Modal, notify } from './ui';

const PATTERNS: Array<[string, string]> = [['6-1', '6 days on, 1 off'], ['5-2', '5 on, 2 off'], ['4-2', '4 on, 2 off'], ['2-2', '2 on, 2 off'], ['7-7', '7 on, 7 off'], ['14-0', 'Every day']];
/** Site, guards, shifts and days on one page, then done. */
const DeployModal: React.FC<{ guards: Guard[]; sites: Site[]; siteId?: string; onClose: () => void; onDone: () => void }> = ({ guards, sites, siteId = '', onClose, onDone }) => {
  const [v, setV] = useState({ site_id: siteId, shift_type: 'day', pattern: '6-1', start: isoDay(), days: 28, switch: false, home: true, replace: false });
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'all' | 'none' | 'here'>('all');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ done: Array<{ name: string; added: number }>; problems: Array<{ name: string; why: string }> } | null>(null);
  const site = sites.find(s => s.id === v.site_id), name = (id?: string) => sites.find(s => s.id === id)?.name || 'No site';
  const list = useMemo(() => { const m = matcher(q); return guards.filter(g => (!m || m(prepare(`${g.full_name} ${g.phone || ''} ${name(g.current_site_id)}`))) && (show === 'all' || (show === 'none' ? !g.current_site_id : g.current_site_id === v.site_id))).sort((a, b) => Number(!!a.current_site_id) - Number(!!b.current_site_id) || a.full_name.localeCompare(b.full_name)); }, [guards, q, show, v.site_id, sites]);
  const send = async () => { setBusy(true); const r = await api.post<any>('/control/deploy', { ...v, guard_ids: picked }); setBusy(false); if (!r.data) return notify('error', r.error || 'Nobody was deployed.'); setOut(r.data); onDone(); };
  if (out) return <Modal title={`${out.done.length} ${out.done.length === 1 ? 'guard' : 'guards'} deployed`} description={site?.name} onClose={onClose} footer={<button type="button" data-autofocus className="btn btn-primary" onClick={onClose}>Done</button>}>
    <ul className="divide-y divide-slate-200">{out.done.map(d => <li key={d.name} className="py-2 flex justify-between gap-3"><span className="font-medium">{d.name}</span><span>{d.added} {d.added === 1 ? 'shift' : 'shifts'}</span></li>)}</ul>
    {out.problems.length > 0 && <div className="mt-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200"><p className="font-semibold">Look at these</p><ul className="mt-1 list-disc pl-5">{out.problems.map((p, i) => <li key={i}>{p.name}: {p.why.toLowerCase()}</li>)}</ul></div>}</Modal>;
  return <Modal title="Deploy guards" size="lg" onClose={onClose} footer={<><p className="mr-auto self-center text-slate-600">{picked.length ? `${picked.length} chosen` : 'Nobody chosen'}</p><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !v.site_id || !picked.length} onClick={send}>{busy ? 'Deploying' : `Deploy${picked.length ? ` ${picked.length}` : ''}`}</button></>}>
    <div className="grid lg:grid-cols-2 gap-6">
      <section className="space-y-4">
        <label className="block"><span className="field-label">Site</span><select data-autofocus className="field" value={v.site_id} onChange={e => setV({ ...v, site_id: e.target.value })}><option value="">Choose a site</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {site && !site.supervisor_id && <p className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200">This site has no supervisor yet.</p>}
        <div><p className="field-label">First shift</p><div className="grid grid-cols-3 gap-2" role="group" aria-label="First shift">{[['day', 'Day'], ['swing', 'Evening'], ['night', 'Night']].map(([k, l]) => <button key={k} type="button" aria-pressed={v.shift_type === k} className={cx('btn', v.shift_type === k ? 'btn-primary' : 'btn-secondary')} onClick={() => setV({ ...v, shift_type: k })}>{l}</button>)}</div></div>
        <div className="grid grid-cols-2 gap-3"><label><span className="field-label">Work pattern</span><select className="field" value={v.pattern} onChange={e => setV({ ...v, pattern: e.target.value })}>{PATTERNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label><span className="field-label">For</span><select className="field" value={v.days} onChange={e => setV({ ...v, days: Number(e.target.value) })}>{[[1, '1 day'], [7, '1 week'], [14, '2 weeks'], [28, '4 weeks'], [56, '8 weeks']].map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></label></div>
        <label className="block"><span className="field-label">Starting</span><input type="date" required min={isoDay()} className="field" value={v.start} onChange={e => setV({ ...v, start: e.target.value || isoDay() })} /></label>
        {([['switch', 'Swap days and nights after each rest'], ['home', 'Make this their usual site'], ['replace', 'Replace shifts they already have']] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={v[k]} onChange={e => setV({ ...v, [k]: e.target.checked })} />{l}</label>)}
        <p className="text-slate-600">Rest days are spread out, so the site is never empty. Approved leave is respected, and nobody gets a day shift straight after a night.{v.start && ` Ends ${formatDate(new Date(Date.parse(v.start) + (v.days - 1) * 86400000).toISOString())}.`}</p>
      </section>
      <section className="min-w-0">
        <div className="relative"><Search className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" /><input className="field pl-9.5!" placeholder="Search guard or site" aria-label="Search guards to deploy" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="flex flex-wrap gap-2 my-2">{([['all', 'Everyone'], ['none', 'Without a site'], ['here', 'Already at this site']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={show === k} className={cx('btn btn-sm', show === k ? 'btn-primary' : 'btn-secondary')} onClick={() => setShow(k)}>{l}</button>)}</div>
        <ul className="border border-slate-300 rounded-lg h-80 lg:h-96 overflow-y-auto divide-y divide-slate-200">{list.slice(0, 200).map(g => { const on = picked.includes(g.id); return <li key={g.id}><label className={cx('flex items-center gap-3 px-3 py-2 min-h-12 cursor-pointer', on ? 'bg-blue-50' : 'hover:bg-slate-50')}><input type="checkbox" className="sr-only peer" checked={on} onChange={() => setPicked(p => (on ? p.filter(x => x !== g.id) : [...p, g.id]))} /><span className={cx('w-5 h-5 rounded border grid place-items-center shrink-0 peer-focus-visible:outline-2 outline-offset-2 outline-primary', on ? 'bg-primary border-primary text-white' : 'border-slate-400')}>{on && <Check className="w-4 h-4" strokeWidth={3} />}</span><span className="min-w-0 grow"><span className="block font-medium truncate">{g.full_name}</span><span className="block text-sm text-slate-600 truncate">{name(g.current_site_id)}, score {Math.round(Number(g.performance_score ?? 100))}%</span></span></label></li>; })}{!list.length && <li className="px-3 py-5 text-slate-600">{guards.length ? 'No one matches' : 'No active guards yet. Hire some from the marketplace first.'}</li>}</ul>
      </section>
    </div></Modal>;
};
export default DeployModal;
