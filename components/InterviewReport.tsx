import React, { useMemo, useEffect, useState } from 'react';
import { Guard } from '../types';
import { api } from '../services/api';
import { formatDate, Initial, PageHeader, StatStrip, StatusBadge, statusLabel } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface InterviewReportProps {
  guards: Guard[];
  companyId?: string;
}

type InterviewLog = {
  id?: string;
  guard_id: string;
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
  useEffect(() => {
    let isMounted = true;
    const fetchLogs = async () => {
      try {
        const path = companyId
          ? `/api/interview-logs?company_id=${companyId}`
          : '/api/interview-logs';
        const result = await api.get<InterviewLog[]>(path);
        if (isMounted) setLogs((result.data as InterviewLog[]) || []);
      } catch (e) {
        console.warn('Failed to fetch interview_logs — displaying empty list', e);
        // Fail gracefully: dashboard must continue to load
        if (isMounted) setLogs([]);
      }
    };
    fetchLogs();
    return () => { isMounted = false; };
  }, [companyId]);

  const commentsOf = (l: InterviewLog): any => {
    try { return (typeof l.comments === 'string' ? JSON.parse(l.comments) : l.comments) || {}; } catch { return {}; }
  };
  const guardOf = (l: InterviewLog) => guards.find(g => g.id === l.guard_id);
  const nameOf = (l: InterviewLog) => guardOf(l)?.full_name || 'Guard not in your list';
  const notesOf = (l: InterviewLog) => l.interview_notes || commentsOf(l).interview_notes || '';
  const reasonOf = (l: InterviewLog) => (l.outcome === 'passed' ? '' : l.rejection_reason || commentsOf(l).rejection_reason || guardOf(l)?.dossier_data?.rejection_reason || '');
  const dateOf = (l: InterviewLog) => l.interview_date || l.created_at;

  const f = useDataFilter<InterviewLog>(logs, {
    id: 'interviews',
    search: l => `${nameOf(l)} ${guardOf(l)?.nida_number || ''} ${notesOf(l)} ${reasonOf(l)}`,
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
  const failed = f.filtered.filter(l => l.outcome === 'failed').length;
  const columns: Column<InterviewLog>[] = [
    { key: 'name', header: 'Applicant', sort: 'name', mobile: 'title', cell: l => <div className="flex items-center gap-3"><Initial name={nameOf(l)} /><div><p className="font-semibold">{nameOf(l)}</p>{guardOf(l)?.nida_number && <p className="text-sm text-slate-600 tabular-nums">{guardOf(l)!.nida_number}</p>}</div></div> },
    { key: 'outcome', header: 'Outcome', sort: 'outcome', cell: l => <StatusBadge status={l.outcome} /> },
    { key: 'date', header: 'Interviewed', sort: 'date', cell: l => formatDate(dateOf(l)) || 'No date' },
    { key: 'reason', header: 'Reason', cell: l => reasonOf(l) || <span className="text-slate-500">None given</span> },
    { key: 'notes', header: 'Notes', className: 'max-w-xs', cell: l => notesOf(l) || <span className="text-slate-500">No notes</span> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Interview report" description="Results of every recorded interview. The figures follow your filters." />
      <StatStrip items={[
        { label: 'Interviews', value: f.filtered.length },
        { label: 'Passed', value: passed },
        { label: 'Failed', value: failed },
        { label: 'Pass rate', value: f.filtered.length ? `${Math.round((passed / f.filtered.length) * 100)}%` : '0%' },
      ]} />
      <FilterBar f={f} placeholder="Search applicant, reason or notes" onExport={() => exportCsv('interviews', ['Guard ID', 'Guard name', 'Outcome', 'Reason', 'Interview date', 'Notes', 'Contract', 'Created'], f.filtered.map(l => [l.guard_id, nameOf(l), statusLabel(l.outcome), reasonOf(l), formatDate(l.interview_date), notesOf(l), l.deployment_contract_url, formatDate(l.created_at)]))} />
      <DataTable f={f} columns={columns} rowKey={l => l.id || `${l.guard_id}-${l.created_at}`} noun="interviews" emptyTitle="No interviews recorded" emptyHint="Results appear here after an interview is completed in Vetting." />
    </div>
  );
};

export default InterviewReport;
