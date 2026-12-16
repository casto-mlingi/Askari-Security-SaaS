import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Phone } from 'lucide-react';
import { api } from '../services/api';
import AvatarImage from './AvatarImage';
import Messages from './Chat';
import { Evidence, EvidencePicker } from './Evidence';
import { Step, Timeline } from './ClientReports';
import { monthName } from './money';
import { LOG_KIND } from './SiteLog';
import { ago, Badge, cx, dateTime, EmptyState, formatDate, formatTime, formatTZS, isoDay, Modal, notify, PageHeader, StatusBadge, useLive } from './ui';

interface Home { name: string; company_name: string; company_phone?: string; today: string; sites: Array<{ id: string; name: string; supervisor_name?: string; supervisor_phone?: string; needed: number }>; team: Array<{ site_id: string; shift_date: string; shift_type: string; status: string; guard_id: string; full_name: string; passport_photo_url?: string; starts_at: string }>; seen: Array<{ guard_id: string; site_id: string; full_name: string; passport_photo_url?: string; checked_in_at: string; checked_out_at?: string }>; log: Array<{ id: string; site_name: string; kind: string; detail: string; photo_url?: string; created_at: string }>; rounds: Array<{ site_id: string; planned: number; done: number }>; invoices: Array<{ id: string; number: string; month?: string; due_date: string; total: number; paid: number; status: string }> }
interface Report { id: string; number: number; title: string; detail: string; severity: string; status: string; site_name: string; guard_name?: string; evidence: string[]; created_at: string; steps: Step[] }
const SHIFT: Record<string, string> = { day: 'Day', swing: 'Evening', night: 'Night' };
const SAID: Record<string, string> = { new: 'Sent', checked: 'Being checked', confirmed: 'Confirmed', not_confirmed: 'Not confirmed', closed: 'Closed' };

/** Everything a client can open. The server sends only what belongs to their own sites. */
const ClientPortal: React.FC<{ tab: string; myId: string; onNavigate: (t: string) => void }> = ({ tab, myId, onNavigate }) => {
  const [home, setHome] = useState<Home | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { const [a, b] = await Promise.all([api.get<Home>('/client/home'), api.get<Report[]>('/client/reports')]); if (a.data) setHome(a.data); else notify('error', a.error || 'Your sites did not load.'); if (b.data) setReports(b.data); }, []);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000); return () => clearInterval(t); }, [load]);
  useLive(['reports', 'attendance', 'log', 'patrol'], load);
  if (tab === 'messages') return <Messages desk={false} myId={myId} />;
  if (!home) return <p role="status" className="py-16 text-center text-slate-600">Loading your sites</p>;
  const current = reports.find(r => r.id === open);
  return <div className="space-y-6">
    <PageHeader title={tab === 'client-home' ? home.name : tab === 'my-reports' ? 'My reports' : 'Invoices'} description={tab === 'client-home' ? `Guarded by ${home.company_name}` : tab === 'my-reports' ? 'What you reported, and what was done about it.' : `From ${home.company_name}`}>{tab !== 'my-invoices' && <button type="button" className="btn btn-primary" onClick={() => setWriting(true)} disabled={!home.sites.length}><AlertTriangle className="w-4 h-4" />Report something</button>}</PageHeader>
    {tab === 'client-home' && <>
      {!home.sites.length && <div className="panel"><EmptyState title="No site is linked to you yet" hint={`Ask ${home.company_name} to add your site.`} /></div>}
      {home.sites.map(s => {
        const on = home.seen.filter(x => x.site_id === s.id && !x.checked_out_at && Date.now() - Date.parse(x.checked_in_at) < 16 * 3600000), week = [...new Set(home.team.filter(t => t.site_id === s.id && t.shift_date >= home.today).map(t => t.shift_date))], r = home.rounds.find(x => x.site_id === s.id);
        return <section key={s.id} className="panel overflow-hidden">
          <div className="ocean px-5 py-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl">{s.name}</h2><p>{on.length ? `${on.length} ${on.length === 1 ? 'guard' : 'guards'} on post now` : 'Nobody has checked in yet'}{r ? `. ${Math.round(r.done / r.planned * 100)}% of patrols finished this week` : ''}</p></div>{s.supervisor_name && <p className="sm:text-right">Supervisor: {s.supervisor_name}{s.supervisor_phone && <a className="block underline underline-offset-2" href={`tel:${s.supervisor_phone}`}><Phone className="w-4 h-4 inline mr-1" />{s.supervisor_phone}</a>}</p>}</div>
          <div className="p-5 grid lg:grid-cols-2 gap-x-10 gap-y-6">
            <div><h3 className="text-lg mb-2">On post now</h3>{on.length ? <ul className="space-y-3">{on.map(x => <li key={x.guard_id} className="flex items-center gap-3"><AvatarImage filename={x.passport_photo_url} alt={x.full_name} className="w-12 h-12 rounded-lg object-cover" /><span><span className="font-semibold block">{x.full_name}</span><span className="text-slate-600">Since {formatTime(x.checked_in_at)}</span></span></li>)}</ul> : <p className="text-slate-600">Guards appear here when they check in at the site.</p>}</div>
            <div><h3 className="text-lg mb-2">Next 7 days</h3>{week.length ? <ul className="divide-y divide-slate-200">{week.map(d => <li key={d} className="py-2 grid grid-cols-[5.5rem_1fr] gap-3"><span className={cx('font-medium', d === home.today && 'text-primary-dark')}>{d === home.today ? 'Today' : new Date(`${d}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span><span>{Object.keys(SHIFT).map(k => { const l = home.team.filter(t => t.site_id === s.id && t.shift_date === d && t.shift_type === k); return l.length > 0 && <span key={k} className="block"><span className="text-slate-600">{SHIFT[k]} from {l[0].starts_at}: </span>{l.map(t => t.full_name).join(', ')}</span>; })}</span></li>)}</ul> : <p className="text-slate-600">No shifts are planned yet.</p>}</div>
          </div></section>; })}
      <section className="panel p-5"><h2 className="text-xl">Updates from your sites</h2>{home.log.length ? <ul className="divide-y divide-slate-200">{home.log.map(l => <li key={l.id} className="py-3"><p className="flex flex-wrap items-center gap-2"><Badge tone="info">{LOG_KIND[l.kind] || l.kind}</Badge><span className="text-slate-600">{l.site_name}, {ago(l.created_at)}</span></p><p className="mt-1 whitespace-pre-wrap">{l.detail}</p>{l.photo_url && <div className="mt-2"><Evidence files={[l.photo_url]} /></div>}</li>)}</ul> : <p className="mt-1 text-slate-600">Nothing new. {home.company_name} shares visitors, handovers and faults here.</p>}</section>
    </>}
    {tab === 'my-reports' && (reports.length ? <ul className="panel divide-y divide-slate-200">{reports.map(r => <li key={r.id}><button type="button" className="w-full text-left px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-1 hover:bg-slate-50 -outline-offset-2" onClick={() => setOpen(r.id)}><span className="grow min-w-52"><span className="font-semibold block">{r.title}</span><span className="text-slate-600">No. {r.number}, {r.site_name}, {formatDate(r.created_at)}</span></span><Badge tone={r.status === 'confirmed' ? 'good' : r.status === 'new' ? 'info' : r.status === 'checked' ? 'warn' : 'neutral'}>{SAID[r.status]}</Badge></button></li>)}</ul> : <div className="panel"><EmptyState title="You have not reported anything" hint="If a guard is missing, asleep or does something well, tell us. Add a photo if you can." /></div>)}
    {tab === 'my-invoices' && (home.invoices.length ? <ul className="panel divide-y divide-slate-200">{home.invoices.map(i => { const late = i.status === 'sent' && i.due_date < isoDay(); return <li key={i.id} className="px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-1"><span className="grow min-w-52"><span className="font-semibold block">{i.number}</span><span className="text-slate-600">{i.month ? `${monthName(i.month)}, ` : ''}due {formatDate(i.due_date)}</span></span><Badge tone={i.status === 'paid' ? 'good' : late ? 'bad' : 'info'}>{i.status === 'paid' ? 'Paid' : late ? 'Overdue' : 'To pay'}</Badge><span className="tabular-nums font-semibold w-36 text-right">{formatTZS(i.status === 'paid' ? i.total : i.total - i.paid)}</span></li>; })}</ul> : <div className="panel"><EmptyState title="No invoices yet" /></div>)}
    {writing && <WriteReport home={home} onClose={() => setWriting(false)} onSent={() => { setWriting(false); load(); onNavigate('my-reports'); }} />}
    {current && <ReadReport r={current} onClose={() => setOpen(null)} onReplied={load} />}
  </div>;
};
const WriteReport: React.FC<{ home: Home; onClose: () => void; onSent: () => void }> = ({ home, onClose, onSent }) => {
  const [v, setV] = useState({ site_id: home.sites.length === 1 ? home.sites[0].id : '', guard_id: '', title: '', detail: '', severity: 'medium', when: '', evidence: [] as string[] });
  const [busy, setBusy] = useState(false);
  const guards = [...new Map([...home.team, ...home.seen].filter(t => t.site_id === v.site_id).map(t => [t.guard_id, t.full_name])).entries()];
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = await api.post('/client/reports', { ...v, happened_at: v.when ? new Date(v.when).toISOString() : null }); setBusy(false); if (r.error) return notify('error', r.error); notify('success', 'Sent. The supervisor and the control room have been told.'); onSent(); };
  return <Modal title="Report something" size="md" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="client-report" className="btn btn-primary" disabled={busy}>Send report</button></>}><form id="client-report" className="space-y-4" onSubmit={send}>
    {home.sites.length > 1 && <label className="block"><span className="field-label">Site</span><select required className="field" value={v.site_id} onChange={e => setV({ ...v, site_id: e.target.value, guard_id: '' })}><option value="">Choose a site</option>{home.sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    <label className="block"><span className="field-label">What is it about?</span><input required maxLength={150} className="field" placeholder="Nobody at the back gate" value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
    <label className="block"><span className="field-label">What did you see?</span><textarea required rows={4} className="field" value={v.detail} onChange={e => setV({ ...v, detail: e.target.value })} /></label>
    <div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="field-label">When</span><input type="datetime-local" max={`${isoDay()}T23:59`} className="field" value={v.when} onChange={e => setV({ ...v, when: e.target.value })} /></label><label className="block"><span className="field-label">How serious?</span><select className="field" value={v.severity} onChange={e => setV({ ...v, severity: e.target.value })}><option value="low">Low, for information</option><option value="medium">Medium, please fix</option><option value="high">High, today</option><option value="critical">Critical, now</option></select></label></div>
    {guards.length > 0 && <label className="block"><span className="field-label">Guard, if you know</span><select className="field" value={v.guard_id} onChange={e => setV({ ...v, guard_id: e.target.value })}><option value="">I do not know</option>{guards.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>}
    <div><p className="field-label">Photos or files</p><EvidencePicker value={v.evidence} onChange={evidence => setV({ ...v, evidence })} /></div></form></Modal>;
};
const ReadReport: React.FC<{ r: Report; onClose: () => void; onReplied: () => void }> = ({ r, onClose, onReplied }) => {
  const [note, setNote] = useState(''), [files, setFiles] = useState<string[]>([]), [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const x = await api.post(`/client/reports/${r.id}/reply`, { note, evidence: files }); setBusy(false); if (x.error) return notify('error', x.error); setNote(''); setFiles([]); notify('success', 'Sent.'); onReplied(); };
  return <Modal title={r.title} description={`No. ${r.number}, ${r.site_name}, ${dateTime(r.created_at)}`} size="md" onClose={onClose}><div className="space-y-5"><div className="flex gap-2"><Badge tone="info">{SAID[r.status]}</Badge><StatusBadge status={r.severity} /></div><p className="whitespace-pre-wrap">{r.detail}</p>{r.guard_name && <p className="text-slate-600">Guard: {r.guard_name}</p>}<Evidence files={r.evidence} />
    {r.steps.length ? <Timeline steps={r.steps} /> : <p className="px-4 py-3 rounded-lg bg-slate-50 border border-slate-200">The supervisor is checking this at the site. The answer appears here.</p>}
    <form className="border-t border-slate-200 pt-4 space-y-3" onSubmit={send}><label className="block"><span className="field-label">Add something</span><textarea rows={2} required className="field" value={note} onChange={e => setNote(e.target.value)} /></label><EvidencePicker value={files} onChange={setFiles} /><button type="submit" className="btn btn-secondary" disabled={busy || !note.trim()}>Send</button></form></div></Modal>;
};
export default ClientPortal;
