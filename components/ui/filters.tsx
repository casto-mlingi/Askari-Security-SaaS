import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, ListFilter, Plus, Search, SlidersHorizontal, Table2, Trash2, X } from 'lucide-react';
import { cx, EmptyState, Modal } from './index';
import { closeMatcher, matcher, prepare } from '../../utils/search';
import { chooseFormat, exportList, Format } from '../../utils/export';

export interface Facet<T> {
  key: string;
  label: string;
  /** The value (or values) a row carries for this filter. */
  get: (row: T) => string | string[] | null | undefined;
  /** How a value is shown. Defaults to the value itself. */
  format?: (value: string) => string;
  /** Fixed order. Without it, options are sorted by label. */
  order?: string[];
}
export interface SortOption<T> { key: string; label: string; get: (row: T) => string | number | null | undefined; desc?: boolean }
export interface FilterConfig<T> {
  /** Unique per list: the person's filters are kept under this name until they close the tab. */
  id: string;
  search: (row: T) => string;
  facets?: Facet<T>[];
  date?: { label: string; get: (row: T) => string | null | undefined };
  sorts?: SortOption<T>[];
  pageSize?: number;
}
/** One line of a custom filter, such as "Score is less than 50". */
export interface Rule { field: string; op: 'is' | 'not' | 'has' | 'empty' | 'filled' | 'more' | 'less'; value: string }
interface FilterState { q: string; rules: Rule[]; any: boolean; picked: Record<string, string[]>; from: string; to: string; sort: string; desc: boolean; size: number }

const values = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const localDay = (v?: string | null) => {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Opens a list with a search or filter already set, for example from Find anything. */
export function presetFilter(id: string, p: Partial<FilterState>) {
  try { sessionStorage.setItem(`amini_filter:${id}`, JSON.stringify({ q: '', picked: {}, rules: [], from: '', to: '', ...p })); } catch { }
  window.dispatchEvent(new CustomEvent('amini:filter', { detail: { id, p } }));
}

export function useDataFilter<T>(rows: T[], config: FilterConfig<T>) {
  const storageKey = `amini_filter:${config.id}`;
  const first = config.sorts?.[0];
  const initial: FilterState = { q: '', rules: [], any: false, picked: {}, from: '', to: '', sort: first?.key || '', desc: !!first?.desc, size: config.pageSize || 25 };
  const [state, setState] = useState<FilterState>(() => {
    try { return { ...initial, ...JSON.parse(sessionStorage.getItem(storageKey) || '{}') }; } catch { return initial; }
  });
  const [page, setPage] = useState(1);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(state)); } catch { } }, [state, storageKey]);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent).detail; if (d.id === config.id) { setState(s => ({ ...s, q: '', picked: {}, rules: [], from: '', to: '', ...d.p })); setPage(1); } };
    window.addEventListener('amini:filter', on);
    return () => window.removeEventListener('amini:filter', on);
  }, [config.id]);
  const q = useDeferredValue(state.q); // typing stays smooth while a long list catches up
  const patch = (p: Partial<FilterState>) => { setState(s => ({ ...s, ...p })); setPage(1); };

  const facets = config.facets || [];
  // Anything the list can be filtered or sorted by can also be used in a custom filter.
  const fields = useMemo(() => {
    const out: Array<{ key: string; label: string; number: boolean; get: (r: T) => string[] }> = [];
    for (const s of config.sorts || []) { const sample = rows.slice(0, 60).map(s.get).filter(v => v !== null && v !== undefined && v !== ''); out.push({ key: `s:${s.key}`, label: s.label, number: sample.length > 0 && sample.every(v => typeof v === 'number'), get: r => { const v = s.get(r); return v === null || v === undefined || v === '' ? [] : [String(v)]; } }); }
    for (const x of config.facets || []) { if (out.some(o => o.label === x.label && !o.number)) continue; out.push({ key: `f:${x.key}`, label: x.label, number: false, get: r => values(x.get(r)).map(v => (x.format ? x.format(v) : v)) }); }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, config.id]);
  const result = useMemo(() => {
    const inDates = (r: T) => {
      if (!config.date || !(state.from || state.to)) return true;
      const d = localDay(config.date.get(r));
      return !!d && (!state.from || d >= state.from) && (!state.to || d <= state.to);
    };
    const ready = state.rules.filter(x => fields.some(f => f.key === x.field) && (x.value.trim() || x.op === 'empty' || x.op === 'filled'));
    const meets = (r: T) => {
      const test = (x: Rule) => {
        const fd = fields.find(f => f.key === x.field)!, v = fd.get(r), want = fold(x.value.trim()), num = Number(x.value.replace(/,/g, ''));
        switch (x.op) {
          case 'is': return v.some(a => (fd.number ? Number(a) === num : fold(a) === want));
          case 'not': return !v.some(a => (fd.number ? Number(a) === num : fold(a) === want));
          case 'has': return v.some(a => fold(a).includes(want));
          case 'empty': return !v.length;
          case 'filled': return v.length > 0;
          case 'more': return v.some(a => (fd.number ? Number(a) > num : fold(a) > want));
          default: return v.some(a => (fd.number ? Number(a) < num : fold(a) < want));
        }
      };
      return !ready.length || (state.any ? ready.some(test) : ready.every(test));
    };
    const exact = matcher(q);
    const texts = exact ? rows.map(r => prepare(config.search(r))) : [];
    let base = rows.filter((r, i) => (!exact || exact(texts[i])) && inDates(r) && meets(r)), close = false;
    if (exact && !base.length) {
      const near = closeMatcher(q);
      if (near) { base = rows.filter((r, i) => near(texts[i]) && inDates(r) && meets(r)); close = base.length > 0; }
    }
    const passes = (r: T, f: Facet<T>) => { const p = state.picked[f.key]; return !p?.length || values(f.get(r)).some(v => p.includes(v)); };
    const filtered = base.filter(r => facets.every(f => passes(r, f)));
    const options: Record<string, Array<{ value: string; label: string; count: number }>> = {};
    for (const f of facets) {
      // Counts answer "how many would I see if I ticked this", so each filter ignores itself.
      const counts = new Map<string, number>();
      rows.forEach(r => values(f.get(r)).forEach(v => counts.has(v) || counts.set(v, 0)));
      base.filter(r => facets.every(o => o === f || passes(r, o))).forEach(r => new Set(values(f.get(r))).forEach(v => counts.set(v, (counts.get(v) || 0) + 1)));
      (state.picked[f.key] || []).forEach(v => counts.has(v) || counts.set(v, 0));
      options[f.key] = [...counts].map(([value, count]) => ({ value, count, label: f.format ? f.format(value) : value }))
        .sort((a, b) => f.order ? f.order.indexOf(a.value) - f.order.indexOf(b.value) : a.label.localeCompare(b.label));
    }
    const s = config.sorts?.find(x => x.key === state.sort);
    if (s) filtered.sort((a, b) => {
      const x = s.get(a), y = s.get(b);
      if (x == null || x === '') return y == null || y === '' ? 0 : 1; // blanks always last
      if (y == null || y === '') return -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
      return state.desc ? -c : c;
    });
    return { filtered, options, close };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, state.picked, state.from, state.to, state.sort, state.desc, state.rules, state.any, fields, q]);

  const pages = Math.max(1, Math.ceil(result.filtered.length / state.size));
  const current = Math.min(page, pages);
  const pickedCount = (Object.values(state.picked) as string[][]).reduce((n, v) => n + v.length, 0);
  return {
    config, state, patch, facets, options: result.options, total: rows.length, filtered: result.filtered,
    rows: result.filtered.slice((current - 1) * state.size, current * state.size),
    page: current, pages, setPage, close: result.close,
    fields, activeCount: pickedCount + (state.from || state.to ? 1 : 0) + (state.rules.length ? 1 : 0),
    isFiltered: !!state.q.trim() || pickedCount > 0 || state.rules.length > 0 || !!state.from || !!state.to,
    toggle: (key: string, value: string) => {
      const cur = state.picked[key] || [];
      patch({ picked: { ...state.picked, [key]: cur.includes(value) ? cur.filter(v => v !== value) : [...cur, value] } });
    },
    toggleSort: (key: string) => {
      const opt = config.sorts?.find(s => s.key === key);
      patch(state.sort === key ? { desc: !state.desc } : { sort: key, desc: !!opt?.desc });
    },
    clear: () => patch({ q: '', picked: {}, rules: [], from: '', to: '' }),
  };
}
export type DataFilter<T> = ReturnType<typeof useDataFilter<T>>;

/** Saves the rows in the format chosen in the Export menu. */
export const exportCsv = (name: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) => { exportList(name, headers, rows).catch(() => (window as any).showNotification?.('error', 'The file was not made. Try again.')); };

const FORMATS: Array<[Format, string, string, typeof Table2]> = [['xlsx', 'Excel', 'Opens in Excel or Google Sheets', FileSpreadsheet], ['pdf', 'PDF', 'To print or send', FileText], ['csv', 'CSV', 'Plain text, for other systems', Table2]];
/** One button, three formats. */
export const ExportMenu: React.FC<{ onExport: () => void; disabled?: boolean; label?: string }> = ({ onExport, disabled, label = 'Export' }) => {
  const [open, setOpen] = useState(false), [right, setRight] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return <div className="relative" ref={ref}>
    <button type="button" className="btn btn-secondary" aria-expanded={open} disabled={disabled} title="Download the rows you see now" onClick={() => { setRight(ref.current!.getBoundingClientRect().left > 240); setOpen(o => !o); }}><Download className="w-4 h-4" />{label}<ChevronDown className="w-4 h-4 text-slate-500" /></button>
    {open && <div className={cx('pop-in absolute z-40 top-full mt-1.5 w-60 p-1.5 bg-white border border-slate-300 rounded-xl shadow-2xl', right ? 'right-0' : 'left-0')}>{FORMATS.map(([id, name, hint, Icon]) => <button key={id} type="button" className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 -outline-offset-2" onClick={() => { setOpen(false); chooseFormat(id); onExport(); }}><Icon className="w-5 h-5 text-primary shrink-0" /><span><span className="block font-semibold">{name}</span><span className="block text-sm text-slate-600">{hint}</span></span></button>)}</div>}
  </div>;
};

const OPS: Array<[Rule['op'], string]> = [['is', 'is'], ['not', 'is not'], ['has', 'contains'], ['more', 'is more than'], ['less', 'is less than'], ['empty', 'is empty'], ['filled', 'is filled in']];
const opsFor = (number?: boolean) => OPS.filter(([o]) => (number ? o !== 'has' : !['more', 'less'].includes(o)));
interface View { name: string; state: Partial<FilterState> }
/** Build a filter line by line, and keep it under a name for next time. */
function CustomFilter<T>({ f, onClose }: { f: DataFilter<T>; onClose: () => void }) {
  const key = `amini_views:${f.config.id}`;
  const [views, setViews] = useState<View[]>(() => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } });
  const [name, setName] = useState('');
  const rules = f.state.rules, set = (i: number, p: Partial<Rule>) => f.patch({ rules: rules.map((r, k) => (k === i ? { ...r, ...p } : r)) });
  const keep = (v: View[]) => { setViews(v); try { localStorage.setItem(key, JSON.stringify(v)); } catch { } };
  const add = () => f.patch({ rules: [...rules, { field: f.fields[0].key, op: f.fields[0].number ? 'more' : 'has', value: '' }] });
  useEffect(() => { if (!rules.length && f.fields.length) add(); }, []);
  return <Modal title="Custom filter" description="Every rule can use any column of this list." size="md" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={f.clear}>Clear all</button><button type="button" className="btn btn-primary" onClick={onClose}>Show {f.filtered.length}</button></>}>
    <div className="space-y-5">
      {rules.length > 1 && <label className="flex flex-wrap items-center gap-2">Show rows that match<select className="field w-auto!" value={f.state.any ? 'any' : 'all'} onChange={e => f.patch({ any: e.target.value === 'any' })}><option value="all">every rule</option><option value="any">any rule</option></select></label>}
      <ul className="space-y-3">{rules.map((r, i) => { const fd = f.fields.find(x => x.key === r.field), needs = !['empty', 'filled'].includes(r.op); return <li key={i} className="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_10rem_1fr_auto] gap-2 pb-3 border-b border-slate-200 sm:border-0 sm:pb-0">
        <select aria-label={`Column for rule ${i + 1}`} className="field" value={r.field} onChange={e => { const n = f.fields.find(x => x.key === e.target.value); set(i, { field: e.target.value, op: opsFor(n?.number).some(([o]) => o === r.op) ? r.op : n?.number ? 'more' : 'has' }); }}>{f.fields.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
        <button type="button" className="btn btn-ghost btn-icon sm:order-last" aria-label={`Remove rule ${i + 1}`} onClick={() => f.patch({ rules: rules.filter((_, k) => k !== i) })}><Trash2 className="w-4 h-4" /></button>
        <select aria-label={`Test for rule ${i + 1}`} className="field" value={r.op} onChange={e => set(i, { op: e.target.value as Rule['op'] })}>{opsFor(fd?.number).map(([o, l]) => <option key={o} value={o}>{l}</option>)}</select>
        {needs ? <input aria-label={`Value for rule ${i + 1}`} className="field" inputMode={fd?.number ? 'decimal' : undefined} value={r.value} onChange={e => set(i, { value: e.target.value })} placeholder={fd?.number ? '0' : 'Type a value'} /> : <span className="hidden sm:block" />}
      </li>; })}</ul>
      <button type="button" className="btn btn-secondary" disabled={!f.fields.length} onClick={add}><Plus className="w-4 h-4" />Add a rule</button>
      <section className="border-t border-slate-200 pt-4"><h3 className="text-lg">Saved filters</h3>
        {views.length ? <ul className="divide-y divide-slate-200">{views.map(v => <li key={v.name} className="py-2 flex items-center gap-2"><button type="button" className="grow text-left font-medium text-primary-dark hover:underline min-h-9" onClick={() => { f.patch({ q: '', picked: {}, rules: [], any: false, from: '', to: '', ...v.state }); onClose(); }}>{v.name}</button><button type="button" className="btn btn-ghost btn-icon" aria-label={`Delete ${v.name}`} onClick={() => keep(views.filter(x => x !== v))}><Trash2 className="w-4 h-4" /></button></li>)}</ul> : <p className="text-slate-600">Nothing saved yet.</p>}
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); const n = name.trim(); if (!n) return; const { size, ...state } = f.state; keep([...views.filter(x => x.name !== n), { name: n, state }]); setName(''); }}><input className="field w-auto! grow" maxLength={40} placeholder="Name this filter" aria-label="Name this filter" value={name} onChange={e => setName(e.target.value)} /><button type="submit" className="btn btn-secondary" disabled={!name.trim() || !f.isFiltered}><Bookmark className="w-4 h-4" />Save what is on now</button></form>
        <p className="mt-2 text-sm text-slate-600">Saved on this device only.</p></section>
    </div></Modal>;
}


function OptionList<T>({ f, facet }: { f: DataFilter<T>; facet: Facet<T> }) {
  const [find, setFind] = useState('');
  const all = f.options[facet.key] || [];
  const shown = find ? all.filter(o => fold(o.label).includes(fold(find))) : all;
  const picked = f.state.picked[facet.key] || [];
  return (
    <div>
      {all.length > 8 && <input className="field mb-1" placeholder={`Find ${facet.label.toLowerCase()}`} aria-label={`Find ${facet.label.toLowerCase()}`} value={find} onChange={e => setFind(e.target.value)} />}
      <div className="max-h-64 overflow-y-auto custom-scrollbar">
        {shown.map(o => {
          const on = picked.includes(o.value);
          return (
            <label key={o.value} className={cx('flex items-center gap-2.5 px-2 min-h-10 rounded-md hover:bg-slate-100 cursor-pointer text-[15px]', !o.count && !on && 'text-slate-500')}>
              <input type="checkbox" className="peer sr-only" checked={on} onChange={() => f.toggle(facet.key, o.value)} />
              <span className={cx('w-[18px] h-[18px] rounded border grid place-items-center shrink-0 peer-focus-visible:outline-2 outline-offset-2 outline-primary', on ? 'bg-primary border-primary text-white' : 'bg-white border-slate-400')}>{on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}</span>
              <span className="grow truncate">{o.label}</span>
              <span className="text-sm text-slate-500 tabular-nums">{o.count}</span>
            </label>
          );
        })}
        {!shown.length && <p className="px-2 py-3 text-sm text-slate-600">Nothing to choose from</p>}
      </div>
    </div>
  );
}

function DateRange<T>({ f }: { f: DataFilter<T> }) {
  const preset = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days + 1); f.patch({ from: localDay(d.toISOString()), to: localDay(new Date().toISOString()) }); };
  return (
    <div className="space-y-3 p-1">
      <div className="flex flex-wrap gap-1.5">
        {[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([d, l]) => <button key={d} type="button" className="btn btn-secondary btn-sm" onClick={() => preset(d as number)}>{l}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0"><span className="field-label">From</span><input type="date" className="field min-w-0" max={f.state.to || undefined} value={f.state.from} onChange={e => f.patch({ from: e.target.value })} /></label>
        <label className="min-w-0"><span className="field-label">To</span><input type="date" className="field min-w-0" min={f.state.from || undefined} value={f.state.to} onChange={e => f.patch({ to: e.target.value })} /></label>
      </div>
    </div>
  );
}

const Popover: React.FC<{ label: string; count: number; wide?: boolean; children: React.ReactNode }> = ({ label, count, wide, children }) => {
  const [open, setOpen] = useState(false);
  const [right, setRight] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-expanded={open} className={cx('btn btn-secondary', count > 0 && 'border-primary! bg-blue-50! text-primary-dark!')}
        onClick={() => { const r = ref.current!.getBoundingClientRect(); setRight(r.left + 300 > window.innerWidth); setOpen(o => !o); }}>
        {label}{count > 0 && <span className="min-w-5 h-5 px-1 rounded bg-primary text-white text-xs grid place-items-center tabular-nums">{count}</span>}
        <ChevronDown className="w-4 h-4 text-slate-500" />
      </button>
      {open && <div className={cx('pop-in absolute z-40 top-full mt-1.5 p-1.5 bg-white border border-slate-300 rounded-xl shadow-2xl', wide ? 'w-80' : 'w-64', right ? 'right-0' : 'left-0')}>{children}</div>}
    </div>
  );
};

export function FilterBar<T>({ f, placeholder, onExport, showSort, children }: { f: DataFilter<T>; placeholder: string; onExport?: () => void; showSort?: boolean; children?: React.ReactNode }) {
  const [sheet, setSheet] = useState(false);
  const [custom, setCustom] = useState(false);
  const sorts = f.config.sorts || [];
  const hasFilters = f.facets.length > 0 || !!f.config.date;
  const sortControl = sorts.length > 1 && (
    <div className="flex">
      <select aria-label="Sort by" className="field rounded-r-none! w-auto! grow" value={f.state.sort} onChange={e => f.patch({ sort: e.target.value, desc: !!sorts.find(s => s.key === e.target.value)?.desc })}>
        {sorts.map(s => <option key={s.key} value={s.key}>Sort: {s.label}</option>)}
      </select>
      <button type="button" className="btn btn-secondary btn-icon rounded-l-none! -ml-px" aria-label={f.state.desc ? 'Highest or latest first. Switch order' : 'Lowest or A to Z first. Switch order'} onClick={() => f.patch({ desc: !f.state.desc })}>
        {f.state.desc ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
      </button>
    </div>
  );
  const chips = f.facets.flatMap(x => (f.state.picked[x.key] || []).map(v => ({ key: `${x.key}:${v}`, text: `${x.label}: ${x.format ? x.format(v) : v}`, remove: () => f.toggle(x.key, v) })));
  f.state.rules.forEach((r, i) => { const fd = f.fields.find(x => x.key === r.field); if (fd && (r.value || ['empty', 'filled'].includes(r.op))) chips.push({ key: `rule${i}`, text: `${fd.label} ${OPS.find(o => o[0] === r.op)![1]} ${['empty', 'filled'].includes(r.op) ? '' : r.value}`.trim(), remove: () => f.patch({ rules: f.state.rules.filter((_, k) => k !== i) }) }); });
  if (f.state.from || f.state.to) chips.push({ key: 'date', text: `${f.config.date?.label}: ${f.state.from || 'any'} to ${f.state.to || 'today'}`, remove: () => f.patch({ from: '', to: '' }) });
  return (
    <div className="space-y-2.5" data-testid={`filters-${f.config.id}`}>
      <div className="flex flex-wrap gap-2">
        <div className="relative grow basis-full sm:basis-60 lg:max-w-sm">
          <Search className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" aria-hidden="true" />
          <input type="text" inputMode="search" className="field pl-9.5! pr-9!" placeholder={placeholder} aria-label={placeholder} value={f.state.q} onChange={e => f.patch({ q: e.target.value })} />
          {f.state.q && <button type="button" aria-label="Clear search" className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center text-slate-500 hover:text-slate-900" onClick={() => f.patch({ q: '' })}><X className="w-4 h-4" /></button>}
        </div>
        {hasFilters && <div className="hidden md:flex flex-wrap gap-2">
          {f.facets.map(x => <Popover key={x.key} label={x.label} count={(f.state.picked[x.key] || []).length}><OptionList f={f} facet={x} /></Popover>)}
          {f.config.date && <Popover label={f.config.date.label} wide count={f.state.from || f.state.to ? 1 : 0}><DateRange f={f} /></Popover>}
        </div>}
        {(hasFilters || sorts.length > 1) && <button type="button" className="btn btn-secondary md:hidden grow" onClick={() => setSheet(true)}>
          <SlidersHorizontal className="w-4 h-4" />{hasFilters ? 'Filter and sort' : 'Sort'}{f.activeCount > 0 && <span className="min-w-5 h-5 px-1 rounded bg-primary text-white text-xs grid place-items-center">{f.activeCount}</span>}
        </button>}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {showSort && <div className="hidden md:block">{sortControl}</div>}
          {children}
          {f.fields.length > 0 && <button type="button" className={cx('btn btn-secondary', f.state.rules.length > 0 && 'border-primary! bg-blue-50! text-primary-dark!')} onClick={() => setCustom(true)}><ListFilter className="w-4 h-4" />Custom filter</button>}
          {onExport && <ExportMenu onExport={onExport} disabled={!f.filtered.length} />}
        </div>
      </div>
      {chips.length > 0 && <div className="flex flex-wrap items-center gap-1.5">
        {chips.map(c => <button key={c.key} type="button" onClick={c.remove} aria-label={`Remove filter ${c.text}`} className="inline-flex items-center gap-1.5 min-h-8 pl-2.5 pr-2 rounded-md bg-blue-50 border border-blue-200 text-sm font-medium text-primary-dark hover:bg-blue-100">{c.text}<X className="w-3.5 h-3.5" /></button>)}
        <button type="button" className="btn btn-ghost btn-sm" onClick={f.clear}>Clear all</button>
      </div>}
      {f.close && <p role="status" className="text-[15px] text-slate-700">Nothing is spelled “{f.state.q.trim()}”. Showing the closest names.</p>}
      {custom && <CustomFilter f={f} onClose={() => setCustom(false)} />}
      {sheet && <Modal title="Filter and sort" onClose={() => setSheet(false)} footer={<>
        <button type="button" className="btn btn-secondary grow" onClick={f.clear}>Clear all</button>
        <button type="button" data-autofocus className="btn btn-primary grow" onClick={() => setSheet(false)}>Show {f.filtered.length}</button>
      </>}>
        <div className="space-y-5">
          {sortControl}
          {f.facets.map(x => <section key={x.key}><h3 className="text-base mb-1">{x.label}</h3><OptionList f={f} facet={x} /></section>)}
          {f.config.date && <section><h3 className="text-base mb-1">{f.config.date.label}</h3><DateRange f={f} /></section>}
        </div>
      </Modal>}
    </div>
  );
}

export function Pager<T>({ f, noun }: { f: DataFilter<T>; noun: string }) {
  if (!f.filtered.length) return null;
  const start = (f.page - 1) * f.state.size + 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-[15px] text-slate-600">
      <p aria-live="polite" className="tabular-nums">{start} to {Math.min(f.filtered.length, start + f.state.size - 1)} of {f.filtered.length} {noun}{f.isFiltered && f.total !== f.filtered.length ? `, filtered from ${f.total}` : ''}</p>
      <div className="flex items-center gap-2">
        <label className="hidden sm:flex items-center gap-2">Rows<select className="field w-auto!" value={f.state.size} onChange={e => f.patch({ size: Number(e.target.value) })}>{[...new Set([12, 25, 50, 100, f.config.pageSize || 25])].sort((a, b) => a - b).map(n => <option key={n}>{n}</option>)}</select></label>
        {f.pages > 1 && <>
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Previous page" disabled={f.page <= 1} onClick={() => f.setPage(f.page - 1)}><ChevronLeft className="w-4 h-4" /></button>
          <span className="tabular-nums whitespace-nowrap">Page {f.page} of {f.pages}</span>
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Next page" disabled={f.page >= f.pages} onClick={() => f.setPage(f.page + 1)}><ChevronRight className="w-4 h-4" /></button>
        </>}
      </div>
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Key of a sort option: makes the heading clickable. */
  sort?: string;
  align?: 'right';
  /** Phone layout: "title" heads the card, "actions" sits at the bottom, "hide" is left out. */
  mobile?: 'title' | 'actions' | 'hide';
  className?: string;
}

/** A table where there is room for one, otherwise cards: two across on tablets, one on phones. */
export function DataTable<T>({ f, columns, rowKey, noun, emptyTitle, emptyHint }: { f: DataFilter<T>; columns: Column<T>[]; rowKey: (row: T) => string; noun: string; emptyTitle: string; emptyHint?: string }) {
  const title = columns.find(c => c.mobile === 'title') || columns[0];
  const actions = columns.filter(c => c.mobile === 'actions');
  const details = columns.filter(c => c !== title && !c.mobile);
  if (!f.filtered.length) return (
    <div className="panel">
      {f.isFiltered && f.total > 0
        ? <EmptyState title={`No ${noun} match these filters`} hint="Remove a filter or search for something else."><button type="button" className="btn btn-secondary" onClick={f.clear}>Clear filters</button></EmptyState>
        : <EmptyState title={emptyTitle} hint={emptyHint} />}
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="panel overflow-hidden @container">
        <div className="hidden @min-[54rem]:block relative overflow-x-auto">
          <table className="w-full text-[15px]">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>{columns.map(c => {
                const on = c.sort && f.state.sort === c.sort;
                return <th key={c.key} scope="col" aria-sort={on ? (f.state.desc ? 'descending' : 'ascending') : undefined} className={cx('px-4 h-11 font-semibold text-sm text-slate-600 whitespace-nowrap', c.align === 'right' ? 'text-right' : 'text-left', c.className)}>
                  {c.sort ? <button type="button" onClick={() => f.toggleSort(c.sort!)} className={cx('inline-flex items-center gap-1 hover:text-slate-900', on && 'text-slate-900')}>{c.header}{on ? (f.state.desc ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />) : <ArrowDown className="w-3.5 h-3.5 opacity-25" />}</button> : c.mobile === 'actions' ? <span className="sr-only">{c.header}</span> : c.header}
                </th>;
              })}</tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {f.rows.map(r => <tr key={rowKey(r)} className="hover:bg-slate-50">{columns.map(c => <td key={c.key} className={cx('px-4 py-2.5 align-middle', c.align === 'right' && 'text-right tabular-nums', c.className)}>{c.cell(r)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <ul className="@min-[54rem]:hidden grid @2xl:grid-cols-2 -mb-px">
          {f.rows.map(r => <li key={rowKey(r)} className="p-4 flex flex-col border-b border-slate-200 @2xl:odd:border-r">
            {title.cell(r)}
            <dl className="mt-3 space-y-1.5 text-[15px] grow">
              {details.map(c => <div key={c.key} className="flex items-center justify-between gap-4"><dt className="text-slate-600 shrink-0">{c.header}</dt><dd className="text-right min-w-0 break-words">{c.cell(r)}</dd></div>)}
            </dl>
            {actions.map(c => <div key={c.key} className="mt-3">{c.cell(r)}</div>)}
          </li>)}
        </ul>
      </div>
      <Pager f={f} noun={noun} />
    </div>
  );
}

/** For lists that are drawn as cards: shows the empty message, or the cards and the pager. */
export function FilteredList<T>({ f, noun, emptyTitle, emptyHint, children }: { f: DataFilter<T>; noun: string; emptyTitle: string; emptyHint?: string; children: React.ReactNode }) {
  if (!f.filtered.length) return <DataTable f={f} columns={[{ key: '-', header: '', cell: () => null }]} rowKey={() => ''} noun={noun} emptyTitle={emptyTitle} emptyHint={emptyHint} />;
  return <div className="space-y-4">{children}<Pager f={f} noun={noun} /></div>;
}
