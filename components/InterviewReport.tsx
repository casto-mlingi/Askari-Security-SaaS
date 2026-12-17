import React, { useMemo, useEffect, useState } from 'react';
import { Guard } from '../types';
import { api } from '../services/api';
import { formatDate, Initial, notify, PageHeader, StatStrip, StatusBadge, statusLabel } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface InterviewReportProps {
  guards: Guard[];
  companyId?: string;
}

type InterviewLog = {
  id?: string;
  guard_id: string;
  guard_name?: string;
  guard_nida?: string;
  company_id?: string;
  outcome: 'passed' | 'failed' | 'blacklisted' | string;
  rejection_reason?: string;
  interview_date?: string;
  interview_notes?: string;
  deployment_contract_url?: string;
  created_at?: string;
  comments?: any;
};

const InterviewReport: React.FC<InterviewReportProps> = ({ guards, companyId }) => {
  const [logs, setLogs] = useState<InterviewLog[]>([]);
  useEffect(() => { api.get<InterviewLog[]>(`/interview-logs${companyId ? `?company_id=${companyId}` : ''}`).then(r => { if (r.data) setLogs(r.data); else notify('error', r.error || 'Interviews did not load.'); }); }, [companyId]);

  const commentsOf = (l: InterviewLog): any => {
    try { return (typeof l.comments === 'string' ? JSON.parse(l.comments) : l.comments) || {}; } catch { return {}; }
  };
  const guardOf = (l: InterviewLog) => guards.find(g => g.id === l.guard_id);
  const nameOf = (l: InterviewLog) => l.guard_name || guardOf(l)?.full_name || 'Deleted guard';
  const notesOf = (l: InterviewLog) => l.interview_notes || commentsOf(l).interview_notes || '';
  const reasonOf = (l: InterviewLog) => (l.outcome === 'passed' ? '' : l.rejection_reason || commentsOf(l).rejection_reason || guardOf(l)?.dossier_data?.rejection_reason || '');
  const dateOf = (l: InterviewLog) => l.interview_date || l.created_at;

  const f = useDataFilter<InterviewLog>(logs, {
    id: 'interviews',
    search: l => `${nameOf(l)} ${l.guard_nida || ''} ${notesOf(l)} ${reasonOf(l)}`,
    facets: [
      { key: 'outcome', label: 'Outcome', get: l => l.outcome, format: statusLabel },
      { key: 'contract', label: 'Contract', get: l => (l.deployment_contract_url ? 'yes' : 'no'), format: v => (v === 'yes' ? 'Attached' : 'Not attached') },
    ],
    date: { label: 'Interview date', get: dateOf },
    sorts: [
      { key: 'date', label: 'Interview date', get: dateOf, desc: true },
      { key: 'name', label: 'Name', get: nameOf },
      { key: 'outcome', label: 'Outcome', get: l => l.outcome },
    ],
  });
  const passed = f.filtered.filter(l => l.outcome === 'passed').length;
  // Ending a contract is logged here too, but it is not an interview, so it stays out of the figures.
  const held = f.filtered.filter(l => l.outcome !== 'terminated'), ended = f.filtered.length - held.length;
  const failed = f.filtered.filter(l => l.outcome === 'failed').length;
  const columns: Column<InterviewLog>[] = [
    { key: 'name', header: 'Applicant', sort: 'name', mobile: 'title', cell: l => <div className="flex items-center gap-3"><Initial name={nameOf(l)} /><div><p className="font-semibold">{nameOf(l)}</p>{l.guard_nida && <p className="text-sm text-slate-600 tabular-nums">{l.guard_nida}</p>}</div></div> },
    { key: 'outcome', header: 'Outcome', sort: 'outcome', cell: l => <StatusBadge status={l.outcome} /> },
    { key: 'date', header: 'Interviewed', sort: 'date', cell: l => formatDate(dateOf(l)) || 'No date' },
    { key: 'reason', header: 'Reason', cell: l => reasonOf(l) || <span className="text-slate-500">None given</span> },
    { key: 'notes', header: 'Notes', className: 'max-w-xs', cell: l => notesOf(l) || <span className="text-slate-500">No notes</span> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Interview report" description="Results of every recorded interview. The figures follow your filters." />
      <StatStrip items={[
        { label: 'Interviews', value: held.length, note: ended ? `${ended} ended ${ended === 1 ? 'contract is' : 'contracts are'} not counted` : undefined },
        { label: 'Passed', value: passed },
        { label: 'Failed', value: failed },
        { label: 'Pass rate', value: held.length ? `${Math.round((passed / held.length) * 100)}%` : 'None yet' },
      ]} />
      <FilterBar f={f} placeholder="Search applicant, reason or notes" onExport={() => exportCsv('interviews', ['Guard ID', 'Guard name', 'Outcome', 'Reason', 'Interview date', 'Notes', 'Contract', 'Created'], f.filtered.map(l => [l.guard_id, nameOf(l), statusLabel(l.outcome), reasonOf(l), formatDate(l.interview_date), notesOf(l), l.deployment_contract_url, formatDate(l.created_at)]))} />
      <DataTable f={f} columns={columns} rowKey={l => l.id || `${l.guard_id}-${l.created_at}`} noun="interviews" emptyTitle="No interviews recorded" emptyHint="Results appear here after an interview is completed in Vetting." />
    </div>
  );
};

export default InterviewReport;
