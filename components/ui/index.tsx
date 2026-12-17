import React, { useEffect, useRef, useState } from 'react';
import { X, Inbox } from 'lucide-react';

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

/** "pending_approval" -> "Pending approval" */
export const humanize = (value?: string | null) => {
  const s = String(value || '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
};

export const statusOf = (record: any) => String(record?.status || '').toLowerCase();

export const formatDate = (value?: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const formatTZS = (n?: number | null) => `TZS ${Math.round(Number(n || 0)).toLocaleString('en-US')}`;

export const ageFrom = (dob?: string | null): number | null => {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
};

type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';
const TONES: Record<Tone, string> = {
  good: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  bad: 'bg-red-50 text-red-800 border-red-200',
  info: 'bg-blue-50 text-blue-800 border-blue-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};
/** Roles whose everyday name is not their stored name. */
const ROLE_NAMES: Record<string, string> = { finance: 'Accountant', procurement: 'Storekeeper', reg_officer: 'Registration officer', hr_officer: 'HR officer', system_hr: 'System HR', operations_manager: 'Operations manager' };
export const roleName = (role?: string | null) => ROLE_NAMES[String(role || '').toLowerCase()] || humanize(role);

const STATUS: Record<string, [string, Tone]> = {
  active: ['Active', 'good'], passed: ['Passed', 'good'], approved: ['Approved', 'good'], present: ['Present', 'good'], paid: ['Paid', 'good'],
  inactive: ['Inactive', 'neutral'], suspended: ['Suspended', 'bad'], draft: ['Draft', 'neutral'],
  submitted_application: ['Submitted', 'info'], pending_approval: ['Pending approval', 'warn'], improvement_required: ['Changes needed', 'warn'],
  marketplace: ['Marketplace', 'info'], interviewing: ['Interviewing', 'warn'], pending: ['Pending', 'warn'], on_leave: ['On leave', 'warn'],
  blacklisted: ['Blacklisted', 'bad'], failed: ['Failed', 'bad'], rejected: ['Rejected', 'bad'], absent: ['Absent', 'bad'], unpaid: ['Unpaid', 'bad'],
  new: ['New', 'bad'], checked: ['Checked on site', 'warn'], confirmed: ['Confirmed', 'good'], not_confirmed: ['Not confirmed', 'neutral'], closed: ['Closed', 'neutral'],
  done: ['Done', 'good'], part: ['Not finished', 'warn'], missed: ['Missed', 'bad'], open: ['Running', 'info'], answered: ['Answered', 'good'], expired: ['No answer', 'bad'], waiting: ['Waiting', 'warn'],
  critical: ['Critical', 'bad'], high: ['High', 'bad'], medium: ['Medium', 'warn'], low: ['Low', 'neutral'],
};
export const statusLabel = (status?: string | null) => STATUS[String(status || '').toLowerCase()]?.[0] || humanize(status) || 'Unknown';

export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode }> = ({ tone = 'neutral', children }) => (
  <span className={cx('inline-flex items-center px-2 py-0.5 rounded-md border text-[13px] leading-5 font-medium whitespace-nowrap', TONES[tone])}>{children}</span>
);
export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => (
  <Badge tone={STATUS[String(status || '').toLowerCase()]?.[1] || 'neutral'}>{statusLabel(status)}</Badge>
);

export const PageHeader: React.FC<{ title: string; description?: string; children?: React.ReactNode }> = ({ title, description, children }) => (
  <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
    {/* The buttons move under the title before the title gets squeezed. */}
    <div className="grow basis-0 min-w-[min(100%,17rem)]">
      <h1 className="text-[1.75rem] text-slate-900">{title}</h1>
      {description && <p className="text-[15px] text-slate-600 mt-0.5 max-w-prose">{description}</p>}
    </div>
    {children && <div className="flex flex-wrap items-center gap-2 max-w-full">{children}</div>}
  </div>
);

export interface TabItem<T extends string = string> { id: T; label: string; count?: number }
export function Tabs<T extends string>({ items, value, onChange, label }: { items: TabItem<NoInfer<T>>[]; value: T; onChange: (id: NoInfer<T>) => void; label: string }) {
  return (
    <div className="border-b border-slate-300 overflow-x-auto no-scrollbar" role="group" aria-label={label}>
      <div className="flex gap-1 min-w-max">
        {items.map(t => {
          const active = t.id === value;
          return (
            <button key={t.id} type="button" aria-pressed={active} onClick={() => onChange(t.id)}
              className={cx('relative h-11 px-3 text-[15px] font-semibold whitespace-nowrap -outline-offset-2', active ? 'text-primary-dark' : 'text-slate-600 hover:text-slate-900')}>
              {t.label}{' '}
              {typeof t.count === 'number' && <span className="ml-0.5 font-medium text-slate-500 tabular-nums">{t.count}</span>}
              {active && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-primary rounded-t" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One panel split into figures, rather than a row of separate cards. */
export const StatStrip: React.FC<{ items: Array<{ label: string; value: React.ReactNode; note?: React.ReactNode; alert?: boolean }> }> = ({ items }) => (
  <dl className="panel grid grid-cols-2 lg:grid-cols-4 overflow-hidden">
    {items.map((s, i) => (
      <div key={s.label} className={cx('px-4 sm:px-5 py-4 border-slate-200', i % 2 === 1 && 'border-l', i > 1 && 'border-t', 'lg:border-t-0', i > 0 && 'lg:border-l')}>
        <dt className="text-sm text-slate-600">{s.label}</dt>
        <dd className={cx('font-display text-[2rem] leading-tight font-semibold tabular-nums mt-0.5', s.alert ? 'text-red-700' : 'text-slate-900')}>{s.value}</dd>
        {s.note && <dd className="text-sm text-slate-500">{s.note}</dd>}
      </div>
    ))}
  </dl>
);

export const EmptyState: React.FC<{ title: string; hint?: string; children?: React.ReactNode }> = ({ title, hint, children }) => (
  <div className="px-6 py-12 text-center">
    <Inbox className="w-7 h-7 mx-auto text-slate-400" aria-hidden="true" />
    <p className="font-semibold text-slate-800 mt-3">{title}</p>
    {hint && <p className="text-[15px] text-slate-600 mt-1 max-w-sm mx-auto">{hint}</p>}
    {children && <div className="mt-4 flex justify-center gap-2">{children}</div>}
  </div>
);

export const ScoreBar: React.FC<{ value?: number | null }> = ({ value }) => {
  const v = Math.max(0, Math.min(100, Math.round(Number(value || 0))));
  return (
    <div className="flex items-center gap-2 min-w-[6.5rem]">
      <div className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
        <div className={cx('h-full rounded-full', v >= 80 ? 'bg-emerald-600' : v >= 50 ? 'bg-amber-500' : 'bg-red-600')} style={{ width: `${v}%` }} />
      </div>
      <span className="w-11 text-right tabular-nums font-medium text-slate-800">{v}%</span>
    </div>
  );
};

export const Initial: React.FC<{ name?: string }> = ({ name }) => (
  <span aria-hidden="true" className="w-9 h-9 shrink-0 rounded-lg bg-slate-100 text-slate-700 font-semibold grid place-items-center text-sm">
    {(name || '?').split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
  </span>
);

const openModals: object[] = [];
export const Modal: React.FC<{ title: string; description?: string; onClose: () => void; size?: 'sm' | 'md' | 'lg'; footer?: React.ReactNode; children: React.ReactNode }> = ({ title, description, onClose, size = 'sm', footer, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus], .modal-body input, .modal-body select, .modal-body textarea');
    (first || ref.current)?.focus();
    const me = {}; openModals.push(me); // only the one on top answers the keyboard
    const onKey = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== me) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const nodes = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
      if (!nodes.length) return;
      const [a, z] = [nodes[0], nodes[nodes.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); openModals.splice(openModals.indexOf(me), 1); previous?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 m-0! z-[1200] bg-slate-950/50 flex items-end sm:items-center justify-center sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className={cx('sheet-in bg-white w-full max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-2xl outline-none', size === 'sm' && 'sm:max-w-lg', size === 'md' && 'sm:max-w-2xl', size === 'lg' && 'sm:max-w-5xl')}>
        <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-xl text-slate-900">{title}</h2>
            {description && <p className="text-[15px] text-slate-600">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-icon -mr-2 -mt-1" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>
        <div className="modal-body px-5 py-4 overflow-y-auto grow">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 safe-bottom">{footer}</div>}
      </div>
    </div>
  );
};

export const ConfirmModal: React.FC<{ title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onClose: () => void }> = ({ title, body, confirmLabel, danger = true, onConfirm, onClose }) => (
  <Modal title={title} onClose={onClose} footer={<>
    <button type="button" data-autofocus className="btn btn-secondary" onClick={onClose}>Cancel</button>
    <button type="button" className={cx('btn', danger ? 'btn-danger' : 'btn-primary')} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button>
  </>}>
    <p className="text-slate-700">{body}</p>
  </Modal>
);

export const notify = (type: 'success' | 'error' | 'warning' | 'info', message: string) => (window as any).showNotification?.(type, message);

/** A confirmation that needs a written reason, such as blacklisting. Stays open if the server refuses. */
export const ReasonModal: React.FC<{ title: string; body?: string; label?: string; confirmLabel: string; danger?: boolean; onConfirm: (reason: string) => Promise<boolean | void>; onClose: () => void }> = ({ title, body, label = 'Reason', confirmLabel, danger, onConfirm, onClose }) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => { if (busy || !reason.trim()) return; setBusy(true); const ok = await onConfirm(reason.trim()); setBusy(false); if (ok !== false) onClose(); };
  return (
    <Modal title={title} description={body} onClose={onClose} footer={<>
      <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className={cx('btn', danger ? 'btn-danger' : 'btn-primary')} disabled={busy || !reason.trim()} onClick={send}>{busy ? 'Saving' : confirmLabel}</button>
    </>}>
      <label className="block"><span className="field-label">{label}</span><textarea data-autofocus rows={4} className="field" value={reason} onChange={e => setReason(e.target.value)} /></label>
    </Modal>
  );
};

export const formatTime = (value?: string | null) => (value ? new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
/** Today's date here, as 2026-12-15. */
export const isoDay = (d: Date | number = Date.now()) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

/** Runs `fn` when someone else changes one of these lists. The app hears about changes within 20 seconds. */
export function useLive(keys: string[], fn: () => void) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { const on = (e: Event) => { if ((e as CustomEvent<string[]>).detail.some(k => keys.includes(k))) ref.current(); }; window.addEventListener('amini:changed', on); return () => window.removeEventListener('amini:changed', on); }, [keys.join()]);
}
export const dateTime = (v?: string | null) => (v ? `${formatDate(v)}, ${formatTime(v)}` : '');
/** "4 min ago", or the date once it is old. */
export const ago = (v?: string | null) => { if (!v) return ''; const m = Math.round((Date.now() - Date.parse(v)) / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : formatDate(v); };
