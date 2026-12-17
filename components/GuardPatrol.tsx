import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { api } from '../services/api';
import { cx, EmptyState, formatTime, notify } from './ui';

interface Mine { site?: string; points: Array<{ id: string; name: string; place?: string }>; round: { starts_at: string; due_at: string } | null; done?: string[]; check: { id: string; reason?: string; expires_at: string; seconds: number } | null; now?: string }
/** Asks the server often while the guard is on post, because an awake check can be as short as 30 seconds. */
export function usePatrol(onPost: boolean) {
  const [mine, setMine] = useState<Mine | null>(null), ahead = useRef(0);
  const load = useCallback(async () => { const r = await api.get<Mine>('/patrol/mine'); if (r.data) { if (r.data.now) ahead.current = Date.parse(r.data.now) - Date.now(); setMine(r.data); } }, []);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, onPost ? 8000 : 60000), back = () => { if (document.visibilityState === 'visible') load(); }; document.addEventListener('visibilitychange', back); return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); }; }, [load, onPost]);
  return { mine, load, ahead };
}
/** A large countdown that covers nothing else, so the check-in and emergency buttons stay in reach. */
export const AwakeCheck: React.FC<{ p: ReturnType<typeof usePatrol> }> = ({ p: { mine, load, ahead } }) => {
  const c = mine?.check, [left, setLeft] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { if (!c) return; const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(c.expires_at) - Date.now() - ahead.current) / 1000))); tick(); try { navigator.vibrate?.([300, 150, 300, 150, 600]); } catch { } const t = setInterval(tick, 500); return () => clearInterval(t); }, [c?.id]);
  if (!c || !left) return null;
  const answer = async () => { setBusy(true); const r = await api.post('/patrol/answer'); setBusy(false); notify(r.error ? 'error' : 'success', r.error || 'Thank you. The control room knows you are awake.'); load(); };
  return <section role="alert" className="rounded-2xl p-5 bg-hivis text-slate-950">
    <p className="flex items-center gap-2 text-xl font-semibold font-display"><BellRing className="w-6 h-6" aria-hidden="true" />Are you awake?</p>
    <p className="mt-1">Uko macho? Press before the time ends. <span className="font-semibold tabular-nums">{left} seconds left</span></p>
    <div className="h-2 mt-3 rounded bg-black/15 overflow-hidden"><div className="h-full bg-slate-950 transition-[width] duration-500" style={{ width: `${Math.min(100, (left / c.seconds) * 100)}%` }} /></div>
    <button type="button" className="btn btn-primary w-full min-h-14! text-lg! mt-4" disabled={busy} onClick={answer}>{busy ? 'Sending' : 'Niko macho, I am awake'}</button>
  </section>;
};
const GuardPatrol: React.FC<{ p: ReturnType<typeof usePatrol> }> = ({ p: { mine, load } }) => {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = await api.post<any>('/patrol/hit', { code }); setBusy(false); if (r.error) return notify('error', r.error); notify('success', 'Point recorded.'); setCode(''); load(); };
  if (!mine) return <p role="status" className="py-6 text-center text-slate-600">Loading the patrol</p>;
  if (!mine.points.length) return <EmptyState title="No patrol points at this site" hint="When your company sets them up, the places to visit appear here." />;
  const done = new Set(mine.done || []);
  return <div className="space-y-5">
    <div><h2 className="text-xl">{mine.round ? `Round until ${formatTime(mine.round.due_at)}` : 'No round right now'}</h2><p className="text-slate-600">{mine.round ? `${done.size} of ${mine.points.length} points visited. Press the button at each one.` : 'The next one starts at the time your company set.'}</p></div>
    <ul className="divide-y divide-slate-200">{mine.points.map(x => { const ok = !!mine.round && done.has(x.id); return <li key={x.id} className="py-3 flex items-center gap-3"><span className={cx('w-7 h-7 rounded-full border-2 grid place-items-center shrink-0', ok ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-slate-400')}>{ok && <Check className="w-4 h-4" strokeWidth={3} aria-hidden="true" />}</span><span><span className="font-medium">{x.name}</span>{x.place && <span className="block text-slate-600">{x.place}</span>}</span><span className="ml-auto text-slate-600">{ok ? 'Visited' : mine.round ? 'Not yet' : ''}</span></li>; })}</ul>
    <form onSubmit={send} className="flex items-end gap-2"><label className="grow"><span className="field-label">No button, or it does not work? Type the 3 numbers posted there</span><input inputMode="numeric" pattern="\d{3}" maxLength={3} required className="field tabular-nums" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label><button type="submit" className="btn btn-primary" disabled={busy || code.length !== 3}>Record</button></form>
  </div>;
};
export default GuardPatrol;
