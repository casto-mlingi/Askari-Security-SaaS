import React, { useMemo, useState } from 'react';
import { Check, Sparkles, Undo2 } from 'lucide-react';
import { DisciplinaryCode, Guard, Site } from '../types';
import { generateAIResponse } from '../services/ai';
import { EvidencePicker } from './Evidence';
import { Modal, notify } from './ui';
import PickPerson from './ui/PickPerson';

export interface Suggestion { code: string; report: string; action: string; ask: string[]; by: 'ai' | 'rules' }
/** Words guards and supervisors use, in Swahili and English, matched to the standard codes. */
const HINTS: Array<[RegExp, string[], string, string]> = [
  [/sleep|asleep|usingizi|amelala|kulala|nimemkuta.*lala/i, ['SLEEP'], 'was found asleep while on duty', 'Replace the guard for the rest of the shift and take a written statement.'],
  [/steal|stole|theft|missing (cash|item|property)|wizi|ameiba|kuiba/i, ['THEFT'], 'is linked to missing property', 'Keep the area as it is, save the CCTV, and tell the operations manager now.'],
  [/late|delay|chelewa/i, ['LATE'], 'arrived late for duty', 'Warn the guard and check their transport.'],
  [/absent|did not (come|show|report)|awol|left (the )?(post|site)|abandon|hajafika|hakuja|ameondoka|aliacha/i, ['AWOL'], 'was away from the post without permission', 'Send cover to the site and call the guard.'],
  [/uniform|boots|cap|sare|viatu/i, ['UNIFORM'], 'was not in proper uniform', 'Ask for the missing items from the store.'],
];
/** Works with no internet service behind it: finds the type and lays the notes out as a report. */
export function ruleSuggestion(notes: string, name: string, site: string, codes: DisciplinaryCode[]): Suggestion {
  const hit = HINTS.find(([w, c]) => w.test(notes) && c.some(x => codes.some(k => k.code === x))), words = notes.trim().replace(/\s+/g, ' ');
  const time = /\b([01]?\d|2[0-3])[:.]\d{2}\b|\b(1[0-2]|[1-9])\s?(am|pm)\b|\bsaa\s+\w+/i.test(words), witness = /saw|witness|cctv|told|shahidi|aliona|camera/i.test(words), said = /said|explain|because|alisema|anasema|kwa sababu/i.test(words);
  return { by: 'rules', code: hit?.[1][0] || 'OTHER_REPORT', action: hit?.[3] || 'Talk to the guard and write down their answer.',
    report: `${name || 'The guard'}${site ? `, posted at ${site},` : ''} ${hit?.[2] || 'was involved in the event below'}. ${words[0]?.toUpperCase() || ''}${words.slice(1)}${/[.!?]$/.test(words) ? '' : '.'}`,
    ask: [!time && 'What time did it happen?', !witness && 'Who saw it, or is there CCTV?', !said && 'What did the guard say?'].filter(Boolean) as string[] };
}
async function suggest(notes: string, name: string, site: string, codes: DisciplinaryCode[]): Promise<Suggestion> {
  const base = ruleSuggestion(notes, name, site, codes);
  try {
    const raw = await generateAIResponse(`You help a security supervisor in Tanzania write an incident report about a guard. The notes may be in Swahili or English. Write in clear, neutral English. Use only facts in the notes. Never invent times, names, causes or witnesses.
Codes: ${JSON.stringify(codes.map(c => ({ code: c.code, label: c.label })))}
Guard: ${name || 'unknown'}. Site: ${site || 'unknown'}.
Notes: ${notes}
Answer with strict JSON only: {"code":"one code from the list","report":"3 to 6 sentences","action":"one sentence, what to do next","ask":["up to 3 short questions about facts that are missing"]}`);
    const j = JSON.parse(/\{[\s\S]*\}/.exec(raw)?.[0] || '');
    if (!j.report) return base;
    return { by: 'ai', code: codes.some(c => c.code === j.code) ? j.code : base.code, report: String(j.report), action: String(j.action || base.action), ask: (Array.isArray(j.ask) ? j.ask : []).map(String).slice(0, 3) };
  } catch { return base; }
}

interface Props { guards: Guard[]; sites: Site[]; codes: DisciplinaryCode[]; guardId?: string; onClose: () => void; onSave: (guardId: string, r: { code: string; notes: string; evidence_url?: string; site_id?: string }) => Promise<boolean> }
const IncidentForm: React.FC<Props> = ({ guards, sites, codes, guardId = '', onClose, onSave }) => {
  const [guard, setGuard] = useState(guardId);
  const [picking, setPicking] = useState(!guardId);
  const [site, setSite] = useState(guards.find(g => g.id === guardId)?.current_site_id || '');
  const [notes, setNotes] = useState('');
  const [code, setCode] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [tip, setTip] = useState<Suggestion | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'ai' | 'save'>('');
  const g = guards.find(x => x.id === guard), siteName = sites.find(s => s.id === site)?.name || '', policy = codes.find(c => c.code === code);
  const options = useMemo(() => guards.map(x => ({ id: x.id, label: x.full_name, detail: sites.find(s => s.id === x.current_site_id)?.name || 'No site' })), [guards, sites]);
  const score = Number(g?.performance_score ?? 100), after = Math.max(0, score - Number(policy?.points || 0));
  const help = async () => { setBusy('ai'); const s = await suggest(notes, g?.full_name || '', siteName, codes); setBusy(''); setTip(s); if (!code) setCode(s.code); };
  const save = async () => {
    setBusy('save');
    const ok = await onSave(guard, { code, notes: notes.trim() + (files.length > 1 ? `\n\nMore photos: ${files.slice(1).join(', ')}` : ''), evidence_url: files[0], site_id: site || undefined });
    setBusy(''); if (ok) onClose();
  };
  return <Modal title="Report incident" description="About a guard's conduct. It changes their score." size="md" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!!busy || !guard || !code || notes.trim().length < 5} onClick={save}>{busy === 'save' ? 'Saving' : 'Save incident'}</button></>}>
    <div className="space-y-5">
      {picking || !g ? <PickPerson options={options} value={guard} onPick={id => { setGuard(id); setSite(guards.find(x => x.id === id)?.current_site_id || ''); setPicking(false); }} placeholder="Search guard" empty="No active guards" />
        : <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-slate-50 border border-slate-200"><p><span className="font-semibold">{g.full_name}</span><span className="block text-slate-600">Score {Math.round(score)}%</span></p><button type="button" className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change</button></div>}
      <label className="block"><span className="field-label">Where</span><select className="field" value={site} onChange={e => setSite(e.target.value)}><option value="">Choose a site</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div>
        <label className="block"><span className="field-label">What happened? Write in Swahili or English</span><textarea rows={5} className="field" placeholder="Nimemkuta amelala getini saa 9 usiku" value={notes} onChange={e => { setNotes(e.target.value); setBefore(null); }} /></label>
        <div className="mt-2 flex flex-wrap gap-2"><button type="button" className="btn btn-secondary btn-sm" disabled={notes.trim().length < 8 || !!busy} onClick={help}><Sparkles className="w-4 h-4" />{busy === 'ai' ? 'Reading your notes' : 'Improve my report'}</button>
          {before !== null && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setNotes(before); setBefore(null); }}><Undo2 className="w-4 h-4" />Put my words back</button>}</div>
      </div>
      {tip && <section className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3" aria-live="polite">
        <div><h3 className="text-lg">Suggested report</h3><p className="text-sm text-slate-600">{tip.by === 'ai' ? 'Written by AI from your notes. Check every fact before you save.' : 'Put together from your notes without AI. Add an AI key on the server for fuller help.'}</p></div>
        <p className="whitespace-pre-wrap">{tip.report}</p>
        <p><span className="font-semibold">Type:</span> {codes.find(c => c.code === tip.code)?.label || tip.code}. <span className="font-semibold">Next:</span> {tip.action}</p>
        {tip.ask.length > 0 && <div><p className="font-semibold">Your report is stronger if you add:</p><ul className="list-disc pl-5">{tip.ask.map(a => <li key={a}>{a}</li>)}</ul></div>}
        <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" onClick={() => { setBefore(notes); setNotes(tip.report); setCode(tip.code); setTip(null); }}><Check className="w-4 h-4" />Use this</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setTip(null)}>Keep mine</button></div>
      </section>}
      <label className="block"><span className="field-label">Type</span><select className="field" value={code} onChange={e => setCode(e.target.value)}><option value="">Choose a type</option>{codes.map(c => <option key={c.code} value={c.code}>{c.label} ({c.points} points)</option>)}</select></label>
      {g && policy && Number(policy.points) > 0 && <p className={after <= 5 ? 'px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-900' : 'text-slate-700'}>The score goes from {Math.round(score)}% to {Math.round(after)}%.{after <= 5 && ' At 5% or less the guard is blacklisted and taken off the site.'}</p>}
      <div><p className="field-label">Photos or files</p><EvidencePicker value={files} onChange={setFiles} /></div>
    </div>
  </Modal>;
};
export default IncidentForm;
