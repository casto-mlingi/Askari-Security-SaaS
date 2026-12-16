import React, { useEffect, useState } from 'react';
import { LogIn, LogOut, MapPin, Phone, Siren } from 'lucide-react';
import { Announcement, AttendanceLog, Guard, LeaveRequest, Profile, Roster, Site } from '../types';
import FileUploader from './FileUploader';
import { api } from '../services/api';
import { monthName, Payslip, slipLines } from './money';
import { generateAIResponse } from '../services/ai';
import { Badge, ConfirmModal, cx, EmptyState, formatDate, formatTime, formatTZS, humanize, isoDay, notify, StatusBadge, Tabs } from './ui';

interface Props { guard: Guard; site?: Site; sites: Site[]; supervisor?: Profile; announcements: Announcement[]; leaveRequests: LeaveRequest[]; attendance: AttendanceLog[]; onChanged: (parts: any[]) => void }
type Tab = 'shifts' | 'report' | 'leave' | 'notices' | 'pay' | 'kit' | 'help';

const locate = (timeout = 20000) => new Promise<GeolocationPosition>((ok, no) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout, maximumAge: 10000 }) : no(new Error('none'))));

const GuardOperations: React.FC<Props> = ({ guard, site, sites, supervisor, announcements, leaveRequests, attendance, onChanged }) => {
  const [tab, setTab] = useState<Tab>('shifts');
  const [busy, setBusy] = useState('');
  const [sos, setSos] = useState(false);
  const [shifts, setShifts] = useState<Roster[] | null>(null);
  const [kit, setKit] = useState<{ held: any[]; returned: any[] } | null>(null);
  const [report, setReport] = useState({ title: '', notes: '', severity: 'low', evidence_url: '' });
  const [leave, setLeave] = useState({ type: 'short', start_date: '', end_date: '', reason: '' });
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');

  useEffect(() => { api.get<Roster[]>(`/rosters?start=${isoDay()}&end=${isoDay(Date.now() + 14 * 86400000)}`).then(r => setShifts((r.data || []).sort((a, b) => a.shift_date.localeCompare(b.shift_date)))); }, [guard.id]);
  useEffect(() => { if (tab === 'kit' && !kit) api.get<any>('/inventory/mine').then(r => { if (r.data) setKit(r.data); else notify('error', r.error || 'Equipment did not load.'); }); }, [tab]);

  const [pay, setPay] = useState<Payslip[] | null>(null);
  useEffect(() => { if (tab === 'pay' && !pay) api.get<Payslip[]>('/payroll/mine').then(r => { if (r.data) setPay(r.data); else notify('error', r.error || 'Your payslips did not load.'); }); }, [tab]);

  const siteOf = (id?: string) => sites.find(s => s.id === id)?.name || 'Site';
  const open = attendance.find(a => a.status === 'present' && !a.checked_out_at && Date.now() - Date.parse(a.checked_in_at) < 16 * 3600000);
  const todays = shifts?.find(s => s.shift_date === isoDay() && s.status !== 'on_leave');
  const run = async (name: string, fn: () => Promise<void>) => { if (busy) return; setBusy(name); try { await fn(); } finally { setBusy(''); } };

  const checkIn = () => run('in', async () => {
    let p: GeolocationPosition;
    try { p = await locate(); } catch (e: any) { return notify('error', e?.code === 1 ? 'AMINI cannot see your location. Allow location for this site in your browser, then try again.' : 'Your location was not found. Step outside for a moment and try again.'); }
    const r = await api.post<AttendanceLog>('/ops/attendance', { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
    if (!r.data) return notify('error', r.error || 'Check-in did not work.');
    if (r.data.status === 'rejected') return notify('error', `You are ${r.data.distance_meters >= 1000 ? `${(r.data.distance_meters / 1000).toFixed(1)} km` : `${r.data.distance_meters} m`} from ${r.data.site_name}. Move closer and try again. The control room has been told.`);
    notify('success', `Checked in at ${r.data.site_name}.`); onChanged(['attendance']);
  });
  const checkOut = () => run('out', async () => { const r = await api.post('/ops/attendance/checkout'); if (r.error) return notify('error', r.error); notify('success', 'Checked out. Thank you.'); onChanged(['attendance']); });
  const emergency = () => run('sos', async () => {
    const p = await locate(4000).catch(() => null); // never hold back a call for help to wait for a location
    const r = await api.post('/control/alerts', { kind: 'emergency', lat: p?.coords.latitude, lng: p?.coords.longitude });
    notify(r.error ? 'error' : 'success', r.error ? `Not sent: ${r.error}${supervisor?.phone ? ` Call ${supervisor.phone}.` : ''}` : 'The control room has been told. Stay somewhere safe.');
  });
  const sendReport = (e: React.FormEvent) => { e.preventDefault(); run('report', async () => { const r = await api.post('/ops/incidents', report); if (r.error) return notify('error', r.error); notify('success', 'Report sent to the control room.'); setReport({ title: '', notes: '', severity: 'low', evidence_url: '' }); }); };
  const sendLeave = (e: React.FormEvent) => { e.preventDefault(); run('leave', async () => { const r = await api.post('/ops/leave-requests', leave); if (r.error) return notify('error', r.error); notify('success', 'Leave request sent.'); setLeave({ type: 'short', start_date: '', end_date: '', reason: '' }); onChanged(['leave']); }); };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="ocean rounded-2xl p-5 sm:p-6">
        <div className="flex items-start gap-3"><MapPin className="w-6 h-6 shrink-0 mt-1" aria-hidden="true" /><div className="min-w-0">
          <h1 className="text-2xl">{open ? siteOf(open.site_id) : todays ? siteOf(todays.site_id) : site?.name || 'No site yet'}</h1>
          <p>{open ? `On post since ${formatTime(open.checked_in_at)}` : todays ? `${humanize(todays.shift_type)} shift today` : shifts ? 'No shift planned for today' : 'Looking up your shift'}</p>
          {supervisor && <p className="mt-1">Supervisor: {supervisor.full_name}{supervisor.phone && <>, <a className="underline underline-offset-2" href={`tel:${supervisor.phone}`}>{supervisor.phone}</a></>}</p>}
        </div></div>
        <div className="grid sm:grid-cols-2 gap-3 mt-5">
          {open ? <button type="button" onClick={checkOut} disabled={!!busy} className="btn min-h-14! text-lg! bg-white text-primary-dark"><LogOut className="w-5 h-5" />{busy === 'out' ? 'Checking out' : 'Check out'}</button>
            : <button type="button" onClick={checkIn} disabled={!!busy || (!site && !todays)} className="btn min-h-14! text-lg! bg-white text-primary-dark"><LogIn className="w-5 h-5" />{busy === 'in' ? 'Finding your location' : 'Check in'}</button>}
          <button type="button" onClick={() => setSos(true)} disabled={busy === 'sos'} className="btn min-h-14! text-lg! bg-red-700 text-white border-white/60!"><Siren className="w-5 h-5" />{busy === 'sos' ? 'Sending' : 'Emergency'}</button>
        </div>
      </section>

      <Tabs<Tab> label="My shift section" value={tab} onChange={setTab} items={[{ id: 'shifts', label: 'Shifts' }, { id: 'report', label: 'Report' }, { id: 'leave', label: 'Leave' }, { id: 'notices', label: 'Notices', count: announcements.length }, { id: 'pay', label: 'Pay' }, { id: 'kit', label: 'Equipment' }, { id: 'help', label: 'Help' }]} />
      <section className="panel p-4 sm:p-6">
        {tab === 'shifts' && (shifts?.length ? <ul className="divide-y divide-slate-200 -my-2">{shifts.map(s => <li key={s.id} className="py-3 flex items-center justify-between gap-3"><div><p className="font-semibold">{s.shift_date === isoDay() ? 'Today' : new Date(`${s.shift_date}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p><p className="text-slate-600">{humanize(s.shift_type)} shift, {siteOf(s.site_id)}</p></div>{s.status !== 'scheduled' && <StatusBadge status={s.status} />}</li>)}</ul> : <EmptyState title={shifts ? 'No shifts in the next 14 days' : 'Loading your shifts'} hint={shifts ? 'Ask your supervisor if you expected one.' : undefined} />)}

        {tab === 'report' && <form onSubmit={sendReport} className="space-y-4">
          <div><h2 className="text-xl">Report a problem on site</h2><p className="text-slate-600">Reporting never lowers your score.</p></div>
          <label className="block"><span className="field-label">What is it about?</span><input required maxLength={150} className="field" placeholder="Broken gate lock" value={report.title} onChange={e => setReport({ ...report, title: e.target.value })} /></label>
          <label className="block"><span className="field-label">How serious?</span><select className="field" value={report.severity} onChange={e => setReport({ ...report, severity: e.target.value })}><option value="low">Low, for information</option><option value="medium">Medium, needs fixing</option><option value="high">High, needs someone today</option><option value="critical">Critical, needs someone now</option></select></label>
          <label className="block"><span className="field-label">What happened?</span><textarea required rows={5} className="field" value={report.notes} onChange={e => setReport({ ...report, notes: e.target.value })} /></label>
          <div><span className="field-label">Photo, if you have one</span><FileUploader label="Add a photo" imagesOnly fileUrl={report.evidence_url} onUpload={u => setReport(r => ({ ...r, evidence_url: u }))} onRemove={() => setReport(r => ({ ...r, evidence_url: '' }))} className="!h-32" /></div>
          <button type="submit" disabled={!!busy} className="btn btn-primary w-full min-h-11!">{busy === 'report' ? 'Sending' : 'Send report'}</button>
        </form>}

        {tab === 'leave' && <div className="space-y-6">
          <form onSubmit={sendLeave} className="space-y-4"><h2 className="text-xl">Ask for leave</h2>
            <div className="grid grid-cols-2 gap-3"><label><span className="field-label">First day</span><input type="date" required min={isoDay()} className="field min-w-0" value={leave.start_date} onChange={e => setLeave({ ...leave, start_date: e.target.value, end_date: leave.end_date || e.target.value })} /></label><label><span className="field-label">Last day</span><input type="date" required min={leave.start_date || isoDay()} className="field min-w-0" value={leave.end_date} onChange={e => setLeave({ ...leave, end_date: e.target.value })} /></label></div>
            <label className="block"><span className="field-label">Type</span><select className="field" value={leave.type} onChange={e => setLeave({ ...leave, type: e.target.value })}><option value="short">Short leave</option><option value="long">Long leave</option></select></label>
            <label className="block"><span className="field-label">Reason</span><textarea required rows={3} className="field" value={leave.reason} onChange={e => setLeave({ ...leave, reason: e.target.value })} /></label>
            <button type="submit" disabled={!!busy} className="btn btn-primary w-full min-h-11!">{busy === 'leave' ? 'Sending' : 'Send request'}</button></form>
          <div><h2 className="text-xl">My requests</h2>{leaveRequests.length ? <ul className="divide-y divide-slate-200">{leaveRequests.map(r => <li key={r.id} className="py-3 flex items-center justify-between gap-3"><div><p className="font-medium">{formatDate(r.start_date)} to {formatDate(r.end_date)}</p><p className="text-slate-600">{r.reason}</p></div><StatusBadge status={r.status} /></li>)}</ul> : <p className="text-slate-600 mt-1">You have not asked for leave yet.</p>}</div>
        </div>}

        {tab === 'notices' && (announcements.length ? <ul className="divide-y divide-slate-200 -my-3">{announcements.map(a => <li key={a.id} className="py-4"><h2 className="text-lg">{a.title}</h2><p className="text-[15px] text-slate-600">{formatDate(a.created_at)}{a.author_name ? `, ${a.author_name}` : ''}</p><p className="mt-1.5 whitespace-pre-wrap">{a.content}</p></li>)}</ul> : <EmptyState title="No notices" />)}

        {tab === 'pay' && (pay?.length ? <ul className="divide-y divide-slate-200 -my-3">{pay.map((p, i) => <li key={p.id}><details open={i === 0} className="py-3"><summary className="cursor-pointer flex justify-between gap-3 min-h-10 items-center"><span><span className="font-semibold">{monthName(p.month)}</span><span className="block text-slate-600">{p.status === 'paid' ? `Paid ${formatDate(p.paid_on)}` : 'Approved, not paid yet'}</span></span><span className="font-semibold tabular-nums">{formatTZS(p.net)}</span></summary>
          <dl className="mt-2">{slipLines(p).map(([l, v, k]) => <div key={l} className={cx('flex justify-between gap-4 py-1.5', k === 'sum' && 'font-semibold border-t border-slate-300')}><dt>{l}</dt><dd className="tabular-nums">{k === 'take' && '-'}{Math.round(v).toLocaleString('en-US')}</dd></div>)}</dl>{p.note && <p className="mt-1 text-slate-600">{p.note}</p>}<p className="mt-1 text-sm text-slate-600">{p.company_name}. Ask HR if something looks wrong.</p></details></li>)}</ul> : <EmptyState title={pay ? 'No payslips yet' : 'Loading your payslips'} hint={pay ? 'They appear here when your company approves the payroll.' : undefined} />)}

        {tab === 'kit' && (kit ? <div className="space-y-6">
          <div><h2 className="text-xl">What I am holding</h2>{kit.held.length ? <ul className="divide-y divide-slate-200">{kit.held.map(k => <li key={k.id} className="py-3 flex justify-between gap-3"><span><span className="font-medium">{k.quantity} {k.name || 'item'}</span><span className="block text-slate-600">Given {formatDate(k.issued_at)}</span></span><span className="tabular-nums text-right">{formatTZS(Number(k.cost_per_unit || 0) * k.quantity)}<span className="block text-sm text-slate-600">if lost</span></span></li>)}</ul> : <p className="text-slate-600">You are not holding any equipment.</p>}</div>
          {kit.returned.length > 0 && <div><h2 className="text-xl">What I returned</h2><ul className="divide-y divide-slate-200">{kit.returned.map(k => <li key={k.id} className="py-3 flex justify-between gap-3"><span><span className="font-medium">{k.quantity} {k.name || 'item'}</span><span className="block text-slate-600">{formatDate(k.created_at)}, {humanize(k.return_condition)}</span></span>{Number(k.amount_owed) > 0 ? <Badge tone={k.payment_status === 'paid' ? 'good' : 'bad'}>{formatTZS(Number(k.amount_owed))}, {humanize(k.payment_status)}</Badge> : <Badge>No charge</Badge>}</li>)}</ul></div>}
        </div> : <p className="text-slate-600 py-6 text-center" role="status">Loading your equipment</p>)}

        {tab === 'help' && <form className="space-y-4" onSubmit={e => { e.preventDefault(); run('ask', async () => { setAnswer(''); try { setAnswer(await generateAIResponse(`Jibu kwa Kiswahili rahisi, kwa ufupi. Wewe unasaidia mlinzi wa kampuni ya ulinzi Tanzania. Swali: ${question}`)); } catch (x: any) { notify('error', x.message); } }); }}>
          <div><h2 className="text-xl">Uliza swali</h2><p className="text-slate-600">Majibu yanaandikwa na AI. Kwa dharura, tumia kitufe cha Emergency.</p></div>
          <textarea required rows={3} aria-label="Swali lako" className="field" value={question} onChange={e => setQuestion(e.target.value)} />
          <button type="submit" disabled={!!busy} className={cx('btn btn-primary w-full min-h-11!')}>{busy === 'ask' ? 'Inatafuta jibu' : 'Tuma swali'}</button>
          {answer && <p className="whitespace-pre-wrap p-4 rounded-lg bg-slate-50 border border-slate-200">{answer}</p>}
          {supervisor?.phone && <a href={`tel:${supervisor.phone}`} className="btn btn-secondary w-full min-h-11!"><Phone className="w-4 h-4" />Call {supervisor.full_name}</a>}
        </form>}
      </section>
      {sos && <ConfirmModal title="Send an emergency alert?" body="The control room sees your name, your site and your location straight away." confirmLabel="Send alert" onConfirm={emergency} onClose={() => setSos(false)} />}
    </div>
  );
};
export default GuardOperations;
