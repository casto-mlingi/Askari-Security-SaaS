import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { cx, Modal } from './ui';
import { closeMatcher, matcher, prepare, rank } from '../utils/search';

export interface FindItem { id: string; title: string; detail: string; kind: 'Page' | 'Guard' | 'Staff' | 'Site' | 'Company'; open: () => void }

/** Jump to any page, guard, site or company the person can already see. */
const QuickFind: React.FC<{ items: FindItem[]; onClose: () => void }> = ({ items, onClose }) => {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const texts = useMemo(() => items.map(i => prepare(`${i.title} ${i.detail}`)), [items]);
  const { hits, close } = useMemo(() => {
    const exact = matcher(q);
    if (!exact) return { hits: items.filter(i => i.kind === 'Page').slice(0, 12), close: false };
    const best = (test: (hay: string) => boolean) => items.filter((_, n) => test(texts[n])).map(i => ({ i, r: rank(q, i.title) })).sort((a, b) => b.r - a.r).slice(0, 12).map(x => x.i);
    const found = best(exact), near = found.length ? null : closeMatcher(q);
    return near ? { hits: best(near), close: true } : { hits: found, close: false };
  }, [items, texts, q]);
  const go = (i?: FindItem) => { if (i) { onClose(); i.open(); } };
  return (
    <Modal title="Find" onClose={onClose}>
      <div className="relative">
        <Search className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
        <input className="field pl-9.5!" role="combobox" aria-expanded="true" aria-controls="find-results" aria-activedescendant={hits[at] ? `find-${at}` : undefined} aria-label="Find a page, guard, staff member, site or company" placeholder="Name, NIDA, phone, site or page" value={q}
          onChange={e => { setQ(e.target.value); setAt(0); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(n => Math.min(n + 1, hits.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt(n => Math.max(n - 1, 0)); }
            if (e.key === 'Enter') go(hits[at]);
          }} />
      </div>
      {close && <p role="status" className="mt-3 px-3 text-[15px] text-slate-700">No exact match. These are the closest.</p>}
      <ul id="find-results" role="listbox" className="mt-2 min-h-64">
        {hits.map((h, i) => (
          <li key={`${h.kind}-${h.id}`} id={`find-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => go(h)}
            className={cx('flex items-center justify-between gap-3 px-3 min-h-12 rounded-lg cursor-pointer', i === at && 'bg-slate-100')}>
            <span className="min-w-0"><span className="block font-medium truncate">{h.title}</span>{h.detail && <span className="block text-sm text-slate-600 truncate">{h.detail}</span>}</span>
            <span className="text-sm text-slate-500 shrink-0">{h.kind}</span>
          </li>
        ))}
        {!hits.length && <li className="px-3 py-6 text-slate-600">Nothing matches "{q}". Try part of a name, NIDA or phone number.</li>}
      </ul>
    </Modal>
  );
};

export default QuickFind;
