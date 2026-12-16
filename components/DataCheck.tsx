import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { Company } from '../types';
import { Badge, ConfirmModal, formatTime, notify, PageHeader } from './ui';

interface Item { id: string; name: string; detail: string; guard?: string }
interface Problem { key: string; group: string; title: string; help: string; button: string | null; action: string | null; page: string | null; failed?: boolean; count: number; items: Item[] }
const GROUPS = ['Accounts', 'Guards', 'Field', 'To set up', 'To decide'];

const DataCheck: React.FC<{ companyId?: string; companies: Company[]; pages: Map<string, string>; onOpenGuard: (g: { id: string }) => void; onNavigate: (tab: string) => void; onFixed: () => void }> = ({ companyId, companies, pages, onOpenGuard, onNavigate, onFixed }) => {
  const [result, setResult] = useState<{ checked: number; at: string; problems: Problem[] } | null>(null);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<Problem | null>(null);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const run = useCallback(async () => { setBusy('check'); const r = await api.get<any>(`/sync/check${companyId ? `?company_id=${companyId}` : ''}`); setBusy(''); if (r.data) setResult(r.data); else notify('error', r.error || 'The check did not run.'); }, [companyId]);
  useEffect(() => { run(); }, [run]);
  const fix = async (p: Problem) => { setBusy(p.key); const r = await api.post<{ fixed: number; left: number }>('/sync/fix', { key: p.key, company_id: companyId }); setBusy(''); if (!r.data) return notify('error', r.error || 'Nothing was changed.'); notify(r.data.left ? 'warning' : 'success', r.data.left ? `${r.data.fixed} fixed, ${r.data.left} left.` : `${r.data.fixed} fixed.`); run(); onFixed(); };
  const give = async (id: string, company: string) => { setBusy(id); const r = await api.patch(`/profiles/${id}`, { company_id: company }); setBusy(''); if (r.error) return notify('error', r.error); notify('success', 'Company saved. They need to sign in again.'); run(); onFixed(); };
  const problems = result?.problems || [], wrong = problems.filter(p => !['To set up', 'To decide'].includes(p.group)).reduce((n, p) => n + p.count, 0);
  return (
    <div className="space-y-6">
      <PageHeader title="Data check" description="Finds records that disagree with each other and puts them right."><button type="button" className="btn btn-secondary" disabled={!!busy} onClick={run}><RefreshCw className="w-4 h-4" />{busy === 'check' ? 'Checking' : 'Check again'}</button></PageHeader>
      {!result ? <p role="status" className="py-16 text-center text-slate-600">Checking</p> : <>
        <div className={`rounded-xl border px-5 py-4 flex items-center gap-3 ${wrong ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>{!wrong && <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />}<p><span className="font-semibold">{wrong ? `${wrong} ${wrong === 1 ? 'record does' : 'records do'} not match` : 'All records match'}</span><span className="block text-slate-700">{result.checked} checks at {formatTime(result.at)}. Nothing changes until you press a button.</span></p></div>
        {GROUPS.map(g => { const list = problems.filter(p => p.group === g); return list.length > 0 && <section key={g} className="space-y-3"><h2 className="text-xl">{g}</h2>
          {list.map(p => <article key={p.key} className="panel p-4 sm:p-5" data-check={p.key}>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 max-w-prose"><h3 className="text-lg flex flex-wrap items-center gap-2">{p.title}<Badge tone={['To set up', 'To decide'].includes(g) ? 'info' : 'warn'}>{p.count}</Badge></h3><p className="text-slate-600">{p.failed ? 'This check could not run. The reason is in the server log.' : p.help}</p></div>
              <div className="flex flex-wrap gap-2">{p.page && pages.has(p.page) && <button type="button" className="btn btn-secondary" onClick={() => onNavigate(p.page!)}>Open {pages.get(p.page)}</button>}{p.button && <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => setAsk(p)}>{busy === p.key ? 'Working' : p.button}</button>}</div></div>
            <ul className="mt-3 divide-y divide-slate-200 border-t border-slate-200">{p.items.slice(0, all[p.key] ? undefined : 5).map(i => <li key={i.id + i.detail} className="py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><span className="min-w-0"><span className="font-medium">{i.name}</span><span className="block text-slate-600 break-words">{i.detail}</span></span>
              {p.action === 'company' ? <select className="field w-full! sm:w-64!" aria-label={`Company for ${i.name}`} value="" disabled={!!busy} onChange={e => give(i.id, e.target.value)}><option value="">Choose their company</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : i.guard && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenGuard({ id: i.guard! })}>Open guard</button>}</li>)}</ul>
            {p.items.length > 5 && !all[p.key] && <button type="button" className="btn btn-ghost btn-sm mt-2 -ml-2" onClick={() => setAll({ ...all, [p.key]: true })}>Show all {p.items.length}</button>}
          </article>)}</section>; })}
      </>}
      {ask && <ConfirmModal danger={false} title={ask.title} body={`${ask.help} This changes ${ask.count} ${ask.count === 1 ? 'record' : 'records'} and is written in the activity log.`} confirmLabel={ask.button!} onConfirm={() => fix(ask)} onClose={() => setAsk(null)} />}
    </div>
  );
};
export default DataCheck;
