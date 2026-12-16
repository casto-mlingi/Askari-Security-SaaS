import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { Badge, EmptyState, formatDate, formatTime, notify, PageHeader, Tabs } from './ui';

interface Table { name: string; rows: number | null; columns: Array<{ name: string; type: string; required: boolean; points_to: string | null }> }
interface Info { tables: Table[]; size: number; version: string; running_since: string; refused: Array<{ step: string; reason: string }>; services: Array<{ name: string; on: boolean; help: string }> }

/** Read from the live server and database, so it cannot fall out of date. */
const SystemPage: React.FC = () => {
  const [info, setInfo] = useState<Info | null>(null);
  const [view, setView] = useState<'status' | 'tables'>('status');
  const [find, setFind] = useState('');
  useEffect(() => { api.get<Info>('/system').then(r => { if (r.data) setInfo(r.data); else notify('error', r.error || 'The system page did not load.'); }); }, []);
  if (!info) return <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
  const shown = info.tables.filter(t => `${t.name} ${t.columns.map(c => c.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase()));
  return <div className="space-y-5">
    <PageHeader title="System" description={`Server running since ${formatDate(info.running_since)}, ${formatTime(info.running_since)}. Database ${(info.size / 1048576).toFixed(0)} MB, PostgreSQL ${info.version.split(' ')[0]}.`} />
    <Tabs label="System section" value={view} onChange={setView} items={[{ id: 'status', label: 'Status' }, { id: 'tables', label: 'Database tables', count: info.tables.length }]} />
    {view === 'status' ? <div className="grid lg:grid-cols-2 gap-5 items-start">
      <section className="panel p-5"><h2 className="text-xl">Services</h2><ul className="mt-1 divide-y divide-slate-200">{info.services.map(s => <li key={s.name} className="py-3 flex items-start justify-between gap-4"><span><span className="font-medium">{s.name}</span>{!s.on && <span className="block text-slate-600">{s.help}</span>}</span><Badge tone={s.on ? 'good' : 'neutral'}>{s.on ? 'On' : 'Not set up'}</Badge></li>)}</ul></section>
      <section className="panel p-5"><h2 className="text-xl">Last update of the database</h2>{info.refused.length ? <><p className="mt-1 text-slate-600">The database refused these steps. Send this list to whoever looks after the system.</p><ul className="mt-2 divide-y divide-slate-200">{info.refused.map((r, i) => <li key={i} className="py-2 break-words"><span className="font-medium">{r.step}</span><span className="block text-slate-600">{r.reason}</span></li>)}</ul></> : <p className="mt-1">Every step worked when the server started.</p>}</section>
    </div> : <>
      <input className="field max-w-sm" placeholder="Find a table or column" aria-label="Find a table or column" value={find} onChange={e => setFind(e.target.value)} />
      {shown.length ? <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">{shown.map(t => <details key={t.name} className="panel group"><summary className="px-4 py-3 cursor-pointer flex justify-between gap-3"><span className="font-semibold break-all">{t.name}</span><span className="text-slate-600 whitespace-nowrap">{t.columns.length} columns{t.rows ? `, about ${t.rows.toLocaleString('en-US')} rows` : ''}</span></summary><ul className="px-4 pb-3 divide-y divide-slate-200 border-t border-slate-200">{t.columns.map(c => <li key={c.name} className="py-1.5 flex flex-wrap justify-between gap-x-3"><span className="break-all">{c.name}{c.required && <span className="text-slate-600">, required</span>}</span><span className="text-slate-600">{c.points_to ? `links to ${c.points_to}` : c.type.replace('timestamp with time zone', 'date and time').replace('character varying', 'text')}</span></li>)}</ul></details>)}</div> : <div className="panel"><EmptyState title="No table has that name" /></div>}
    </>}
  </div>;
};
export default SystemPage;
