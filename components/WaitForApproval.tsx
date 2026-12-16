import React, { useMemo, useState } from 'react';
import { Guard } from '../types';
import { ageFrom, formatDate, Initial, PageHeader, ReasonModal, ScoreBar } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface WaitForApprovalProps {
  guards: Guard[];
  onOpenDossier: (guard: Guard) => void;
  onApprove: (guardId: string) => Promise<boolean>;
  onRequestEdit: (guardId: string, reason: string) => Promise<boolean>;
}

const WaitForApproval: React.FC<WaitForApprovalProps> = ({ guards, onOpenDossier, onApprove, onRequestEdit }) => {
  const applicants = useMemo(() => guards.filter(g => ['submitted_application', 'pending_approval'].includes(String(g.status))), [guards]);
  const [editing, setEditing] = useState<Guard | null>(null);
  const [busy, setBusy] = useState('');

  const readiness = (g: Guard) => Number(g.readiness_score || 0);
  const f = useDataFilter<Guard>(applicants, {
    id: 'approvals',
    search: g => `${g.full_name} ${g.nida_number} ${g.phone || ''}`,
    facets: [
      { key: 'ready', label: 'Readiness', get: g => (readiness(g) >= 100 ? 'complete' : 'missing'), format: v => (v === 'complete' ? 'Complete' : 'Something missing') },
      { key: 'training', label: 'Training', get: g => (g.security_training?.length ? g.security_training : ['none']), format: v => ({ k9_handler: 'K-9 handler', fire_safety: 'Fire safety' } as Record<string, string>)[v] || 'None' },
    ],
    date: { label: 'Applied', get: g => g.created_at },
    sorts: [
      { key: 'applied', label: 'Date applied', get: g => g.created_at },
      { key: 'name', label: 'Name', get: g => g.full_name },
      { key: 'ready', label: 'Readiness', get: readiness, desc: true },
    ],
  });
  const columns: Column<Guard>[] = [
    { key: 'name', header: 'Applicant', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3"><Initial name={g.full_name} /><div><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => onOpenDossier(g)}>{g.full_name}</button><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'phone', header: 'Phone', cell: g => g.phone || 'Not given' },
    { key: 'age', header: 'Age', cell: g => ageFrom(g.dob) ?? 'Not given' },
    { key: 'ready', header: 'Readiness', sort: 'ready', cell: g => <ScoreBar value={readiness(g)} /> },
    { key: 'applied', header: 'Applied', sort: 'applied', cell: g => formatDate(g.created_at) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: g => <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(g)}>Request edit</button>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy === g.id} onClick={async () => { setBusy(g.id); await onApprove(g.id); setBusy(''); }}>Approve</button>
    </div> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Wait for approval" description="Approving an applicant puts them in the marketplace for companies to hire." />
      <FilterBar f={f} placeholder="Search name, NIDA number or phone" onExport={() => exportCsv('applicants', ['Name', 'NIDA number', 'Phone', 'Complete %', 'Applied'], f.filtered.map(g => [g.full_name, g.nida_number, g.phone, readiness(g), String(g.created_at || '').slice(0, 10)]))} />
      <DataTable f={f} columns={columns} rowKey={g => g.id} noun="applicants" emptyTitle="No applicants waiting" emptyHint="New applications appear here as soon as they are submitted." />
      {editing && <ReasonModal title="Request edit" body={`${editing.full_name} sees this note and can change their application.`} label="What needs to change?" confirmLabel="Send and unlock" onConfirm={reason => onRequestEdit(editing.id, reason)} onClose={() => setEditing(null)} />}
    </div>
  );
};

export default WaitForApproval;
