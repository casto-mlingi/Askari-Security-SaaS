import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, MapPin, Paperclip, Plus, Send, Shield, UserRound } from 'lucide-react';
import { api, fileUrl } from '../services/api';
import { uploadToAmini } from '../services/uploadService';
import { ago, cx, EmptyState, formatTime, Modal, notify, PageHeader, roleName, Tabs, useLive } from './ui';
import PickPerson from './ui/PickPerson';

export type ChatKind = 'guard' | 'staff' | 'site' | 'client';
interface Thread { id: string; kind: ChatKind; subject_id: string; title: string; last_text?: string; last_from?: string; last_at?: string; unread: number }
interface Message { id: string; sender_id?: string; sender_name?: string; sender_role?: string; body?: string; file_url?: string; via: string; created_at: string }
const ICON = { guard: Shield, staff: UserRound, site: MapPin, client: Building2 };
const WHAT = { guard: 'Guard', staff: 'Staff', site: 'Everyone at the site', client: 'Client' };
const isImage = (f: string) => /\.(jpe?g|png|webp|gif)$/i.test(f);

/** One conversation. New messages arrive every 5 seconds while it is open. */
export const Conversation: React.FC<{ id: string; myId: string; desk?: boolean; kind?: ChatKind; onRead?: () => void; className?: string }> = ({ id, myId, desk, kind, onRead, className }) => {
  const [list, setList] = useState<Message[] | null>(null);
  const [text, setText] = useState('');
  const [withSms, setWithSms] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), near = useRef(true);
  const load = useCallback(async () => { const r = await api.get<{ messages: Message[] }>(`/chat/threads/${id}`); if (r.data) { setList(old => (old && old.length === r.data!.messages.length && old[old.length - 1]?.id === r.data!.messages[r.data!.messages.length - 1]?.id ? old : r.data!.messages)); onRead?.(); } else if (!list) { setList([]); notify('error', r.error || 'The messages did not load.'); } }, [id]);
  useEffect(() => { setList(null); near.current = true; load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000); return () => clearInterval(t); }, [load]);
  useEffect(() => { const b = box.current; if (b && near.current) b.scrollTop = b.scrollHeight; }, [list]);
  const send = async (file_url?: string) => {
    const body = text.trim(); if (busy || (!body && !file_url)) return;
    setBusy(true); const r = await api.post<Message>(`/chat/threads/${id}`, { body, file_url, sms: withSms }); setBusy(false);
    if (!r.data) return notify('error', r.error || 'The message was not sent.');
    setText(''); near.current = true; setList(l => [...(l || []), r.data!]);
  };
  const attach = async (f?: File) => { if (!f) return; setBusy(true); try { const url = await uploadToAmini(f); setBusy(false); await send(url); } catch (e: any) { setBusy(false); notify('error', e.message || 'The file was not sent.'); } };
  let day = '';
  return <div className={cx('flex flex-col min-h-0', className)}>
    <div ref={box} onScroll={e => { const b = e.currentTarget; near.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }} className="grow overflow-y-auto min-h-48 px-4 py-4 space-y-2 bg-slate-50" aria-live="polite">
      {!list ? <p role="status" className="text-center text-slate-600 py-8">Loading</p> : !list.length ? <p className="text-center text-slate-600 py-8">No messages yet. Write the first one.</p> : list.map(m => {
        const mine = m.sender_id === myId, d = new Date(m.created_at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), head = d !== day; day = d;
        return <React.Fragment key={m.id}>{head && <p className="text-center text-sm text-slate-600 pt-2">{d}</p>}
          <div className={cx('flex', mine && 'justify-end')}><div className={cx('max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2', mine ? 'bg-primary text-white rounded-br-md' : 'bg-white border border-slate-200 rounded-bl-md')}>
            {!mine && <p className="text-sm font-semibold text-primary-dark">{m.sender_name}<span className="font-normal text-slate-600">, {roleName(m.sender_role).toLowerCase()}</span></p>}
            {m.file_url && (isImage(m.file_url) ? <a href={fileUrl(m.file_url)} target="_blank" rel="noreferrer"><img src={fileUrl(m.file_url)} alt="Photo sent in the chat" className="rounded-lg max-h-64 my-1" /></a> : <a href={fileUrl(m.file_url)} target="_blank" rel="noreferrer" className="underline">Open the file</a>)}
            {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
            <p className={cx('text-xs text-right mt-0.5', mine ? 'text-white/85' : 'text-slate-500')}>{formatTime(m.created_at)}{m.via === 'sms' ? ', by SMS' : ''}</p></div></div></React.Fragment>; })}
    </div>
    <form className="border-t border-slate-200 p-3 bg-white" onSubmit={e => { e.preventDefault(); send(); }}>
      <div className="flex items-end gap-2">
        <input ref={file} type="file" accept="image/*,application/pdf" className="hidden" aria-label="Choose a photo or file" onChange={e => { attach(e.target.files?.[0]); e.target.value = ''; }} />
        <button type="button" className="btn btn-ghost btn-icon shrink-0" aria-label="Send a photo or file" disabled={busy} onClick={() => file.current?.click()}><Paperclip className="w-5 h-5" /></button>
        <textarea data-autofocus rows={1} className="field max-h-32 resize-none" aria-label="Message" placeholder="Write a message" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="submit" className="btn btn-primary btn-icon shrink-0" aria-label="Send" disabled={busy || !text.trim()}><Send className="w-5 h-5" /></button>
      </div>
      {desk && kind && kind !== 'client' && <label className="mt-2 flex items-center gap-2 text-[15px]"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={withSms} onChange={e => setWithSms(e.target.checked)} />Also send as SMS{kind === 'site' ? ' to guards checked in there' : ''}. Needs SMS to be set up.</label>}
    </form>
  </div>;
};

/** Opens a conversation with one person, site or client from anywhere. */
export const ChatModal: React.FC<{ to: { kind: ChatKind; id: string; title: string }; companyId?: string; myId: string; onClose: () => void }> = ({ to, companyId, myId, onClose }) => {
  const [id, setId] = useState('');
  useEffect(() => { api.post<{ id: string }>('/chat/open', { kind: to.kind, id: to.id, company_id: companyId }).then(r => { if (r.data) setId(r.data.id); else { notify('error', r.error || 'The chat did not open.'); onClose(); } }); }, []);
  return <Modal title={to.title} description={WHAT[to.kind]} onClose={onClose}>{id ? <Conversation id={id} myId={myId} desk kind={to.kind} className="-mx-5 -my-4 h-[60dvh]" /> : <p role="status">Opening</p>}</Modal>;
};

const Messages: React.FC<{ desk: boolean; companyId?: string; myId: string }> = ({ desk, companyId, myId }) => {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [open, setOpen] = useState('');
  const [kind, setKind] = useState<'all' | ChatKind>('all');
  const [q, setQ] = useState('');
  const [writing, setWriting] = useState(false);
  const load = useCallback(() => api.get<Thread[]>(`/chat/threads${companyId ? `?company_id=${companyId}` : ''}`).then(r => { if (r.data) { setThreads(r.data); if (!desk) setOpen(o => o || r.data![0]?.id || ''); } else { setThreads(t => t || []); notify('error', r.error || 'Messages did not load.'); } }), [companyId]);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000); return () => clearInterval(t); }, [load]);
  useLive(['chat'], load);
  const shown = (threads || []).filter(t => (kind === 'all' || t.kind === kind) && t.title.toLowerCase().includes(q.trim().toLowerCase())), now = threads?.find(t => t.id === open);
  const count = (k: ChatKind) => (threads || []).filter(t => t.kind === k && t.unread).length || undefined;
  return <div className="space-y-5">
    <PageHeader title="Messages" description={desk ? 'Guards, supervisors, sites and clients all write to the control room here.' : 'Write to the control room. Someone there answers.'}>{desk && <button type="button" className="btn btn-primary" onClick={() => setWriting(true)}><Plus className="w-4 h-4" />New message</button>}</PageHeader>
    {desk && <Tabs<'all' | ChatKind> label="Kind of conversation" value={kind} onChange={setKind} items={[{ id: 'all', label: 'All' }, { id: 'guard', label: 'Guards', count: count('guard') }, { id: 'staff', label: 'Supervisors and staff', count: count('staff') }, { id: 'site', label: 'Sites', count: count('site') }, { id: 'client', label: 'Clients', count: count('client') }]} />}
    {!threads ? <p role="status" className="py-16 text-center text-slate-600">Loading</p> : <div className="panel overflow-hidden grid md:grid-cols-[20rem_minmax(0,1fr)] h-[calc(100dvh-19rem)] min-h-[26rem]">
      <div className={cx('flex flex-col min-h-0 md:border-r border-slate-200', open && 'hidden md:flex')}>
        {desk && <div className="p-3 border-b border-slate-200"><input className="field" placeholder="Search name" aria-label="Search conversations" value={q} onChange={e => setQ(e.target.value)} /></div>}
        {shown.length ? <ul className="overflow-y-auto divide-y divide-slate-200">{shown.map(t => { const I = ICON[t.kind]; return <li key={t.id}><button type="button" aria-current={t.id === open} className={cx('w-full text-left px-4 py-3 flex gap-3 -outline-offset-2', t.id === open ? 'bg-blue-50' : 'hover:bg-slate-50')} onClick={() => setOpen(t.id)}>
          <I className="w-5 h-5 mt-0.5 text-primary shrink-0" aria-hidden="true" /><span className="min-w-0 grow"><span className="flex justify-between gap-2"><span className={cx('truncate', t.unread ? 'font-bold' : 'font-semibold')}>{t.title}</span><span className="text-sm text-slate-600 shrink-0">{ago(t.last_at)}</span></span><span className="flex justify-between gap-2"><span className="truncate text-[15px] text-slate-600">{t.last_text ? `${t.last_from}: ${t.last_text}` : WHAT[t.kind]}</span>{t.unread > 0 && <span className="min-w-5 h-5 px-1.5 rounded-full bg-primary text-white text-xs font-semibold grid place-items-center shrink-0">{t.unread}</span>}</span></span></button></li>; })}</ul>
          : <EmptyState title={q ? 'Nobody by that name' : 'No messages yet'} hint={desk ? 'Use New message to write to a guard, a supervisor, a whole site or a client.' : undefined} />}
      </div>
      {open && now ? <div className="flex flex-col min-h-0">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-200"><button type="button" className="btn btn-ghost btn-sm md:hidden -ml-2" onClick={() => setOpen('')}>Back</button><div className="min-w-0"><h2 className="text-lg truncate">{now.title}</h2><p className="text-sm text-slate-600">{desk || now.kind === 'site' ? WHAT[now.kind] : 'Answers come from the control room'}</p></div></div>
        <Conversation key={open} id={open} myId={myId} desk={desk} kind={now.kind} className="grow" onRead={() => setThreads(l => l && l.map(t => (t.id === open ? { ...t, unread: 0 } : t)))} /></div>
        : <div className="hidden md:grid place-items-center text-slate-600">Choose a conversation</div>}
    </div>}
    {writing && <NewMessage companyId={companyId} onClose={() => setWriting(false)} onOpen={async (k, id) => { const r = await api.post<Thread>('/chat/open', { kind: k, id, company_id: companyId }); if (!r.data) return notify('error', r.error || 'The chat did not open.'); setWriting(false); setKind('all'); setThreads(l => ((l || []).some(t => t.id === r.data!.id) ? l : [{ ...r.data!, unread: 0 }, ...(l || [])])); setOpen(r.data.id); }} />}
  </div>;
};
const NewMessage: React.FC<{ companyId?: string; onClose: () => void; onOpen: (k: ChatKind, id: string) => void }> = ({ companyId, onClose, onOpen }) => {
  const [p, setP] = useState<any>(null);
  const [k, setK] = useState<ChatKind>('guard');
  useEffect(() => { api.get<any>(`/chat/people${companyId ? `?company_id=${companyId}` : ''}`).then(r => { if (r.data) setP(r.data); else { notify('error', r.error || 'The list did not load.'); onClose(); } }); }, []);
  const options = useMemo(() => ((p?.[{ guard: 'guards', staff: 'staff', site: 'sites', client: 'clients' }[k]] || []) as any[]).map(x => ({ id: x.id, label: x.name, detail: k === 'staff' ? roleName(x.detail) : x.detail || (k === 'site' ? 'Everyone posted there' : undefined) })), [p, k]);
  return <Modal title="New message" onClose={onClose}><div className="space-y-4">
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="Who to">{(['guard', 'staff', 'site', 'client'] as ChatKind[]).map(x => <button key={x} type="button" aria-pressed={k === x} className={cx('btn', k === x ? 'btn-primary' : 'btn-secondary')} onClick={() => setK(x)}>{{ guard: 'Guard', staff: 'Staff', site: 'Whole site', client: 'Client' }[x]}</button>)}</div>
    {p ? <PickPerson key={k} options={options} onPick={id => onOpen(k, id)} placeholder="Search name" empty={k === 'client' ? 'Add a client first' : 'Nobody to write to'} initials={k !== 'site'} /> : <p role="status">Loading</p>}</div></Modal>;
};
export default Messages;
