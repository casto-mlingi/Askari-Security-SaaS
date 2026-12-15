import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { formatDate, formatTime, humanize, PageHeader } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface Entry { id: number; created_at: string; actor_name?: string; action: string; entity?: string; detail?: string; company_name?: string }

const ActivityLog: React.FC<{ isSuperAdmin: boolean }> = ({ isSuperAdmin }) => {
  const [rows, setRows] = useState<Entry[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | string>('loading');
  useEffect(() => { api.get<Entry[]>('/activity').then(r => { if (r.data) { setRows(r.data); setState('ready'); } else setState(r.error || 'The log did not load.'); }); }, []);
  const f = useDataFilter<Entry>(rows, {
    id: 'activity', search: r => `${r.actor_name || ''} ${r.action} ${r.detail || ''}`,
    facets: [{ key: 'who', label: 'Person', get: r => r.actor_name || 'System' }, { key: 'what', label: 'About', get: r => r.entity, format: humanize }, { key: 'action', label: 'Action', get: r => r.action }, ...(isSuperAdmin ? [{ key: 'company', label: 'Company', get: (r: Entry) => r.company_name || 'AMINI' }] : [])],
    date: { label: 'Date', get: r => r.created_at }, sorts: [{ key: 'date', label: 'Newest', desc: true, get: r => r.created_at }, { key: 'who', label: 'Person', get: r => r.actor_name }],
  });
  const columns: Column<Entry>[] = [
    { key: 'action', header: 'What happened', mobile: 'title', cell: r => <div><p className="font-semibold">{r.action}</p>{r.detail && <p className="text-sm text-slate-600">{r.detail}</p>}</div> },
    { key: 'who', header: 'By', sort: 'who', cell: r => r.actor_name || 'System' },
    ...(isSuperAdmin ? [{ key: 'company', header: 'Company', cell: (r: Entry) => r.company_name || 'AMINI' }] : []),
    { key: 'date', header: 'When', sort: 'date', className: 'whitespace-nowrap', cell: r => `${formatDate(r.created_at)}, ${formatTime(r.created_at)}` },
  ];
  return <div className="space-y-5">
    <PageHeader title="Activity log" description="Who changed what. The last 2,000 changes." />
    {state === 'ready' ? <><FilterBar f={f} placeholder="Search person or action" onExport={() => exportCsv('activity', ['When', 'By', 'Action', 'Detail', 'Company'], f.filtered.map(r => [new Date(r.created_at).toISOString(), r.actor_name, r.action, r.detail, r.company_name]))} /><DataTable f={f} columns={columns} rowKey={r => String(r.id)} noun="changes" emptyTitle="Nothing recorded yet" emptyHint="Changes appear here from now on." /></> : <p role="status" className="panel p-10 text-center text-slate-600">{state === 'loading' ? 'Loading' : state}</p>}
  </div>;
};
export default ActivityLog;
