import React, { useMemo, useState } from 'react';
import { cx, Initial } from './index';
import { matcher, closeMatcher, prepare } from '../../utils/search';

export interface PickOption { id: string; label: string; detail?: string; warning?: string }

/** Type to find, then choose. Used wherever one person or place is picked from many. */
const PickPerson: React.FC<{ options: PickOption[]; value?: string; onPick: (id: string) => void; placeholder: string; empty?: string; max?: number; initials?: boolean }> = ({ options, value, onPick, placeholder, empty = 'Nobody to choose from', max = 60, initials = true }) => {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const texts = options.map(o => prepare(`${o.label} ${o.detail || ''}`)), m = matcher(q), near = closeMatcher(q);
    if (!m) return options;
    const hit = options.filter((_, i) => m(texts[i]));
    return hit.length || !near ? hit : options.filter((_, i) => near(texts[i]));
  }, [options, q]);
  return (
    <div>
      <input type="text" className="field" placeholder={placeholder} aria-label={placeholder} value={q} onChange={e => setQ(e.target.value)} />
      <ul className="mt-2 border border-slate-300 rounded-lg max-h-72 overflow-y-auto divide-y divide-slate-200">
        {shown.slice(0, max).map(o => <li key={o.id}>
          <button type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id)} className={cx('w-full min-h-12 px-3 py-2 flex items-center gap-3 text-left -outline-offset-2', value === o.id ? 'bg-blue-50' : 'hover:bg-slate-50')}>
            {initials && <Initial name={o.label} />}
            <span className="grow min-w-0"><span className="block font-medium truncate">{o.label}</span>{o.detail && <span className="block text-sm text-slate-600 truncate">{o.detail}</span>}{o.warning && <span className="block text-sm text-amber-800">{o.warning}</span>}</span>
            {value === o.id && <span className="text-sm font-semibold text-primary-dark">Chosen</span>}
          </button>
        </li>)}
        {!shown.length && <li className="px-3 py-4 text-slate-600">{options.length ? 'No one matches' : empty}</li>}
        {shown.length > max && <li className="px-3 py-2 text-sm text-slate-600">{shown.length - max} more. Type a name to narrow the list.</li>}
      </ul>
    </div>
  );
};

export default PickPerson;
