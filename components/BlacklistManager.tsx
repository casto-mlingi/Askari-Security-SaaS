import React, { useState } from 'react';
import { Guard, IncidentReport, DisciplinaryCode, Company } from '../types';
import ForensicDisclosure from './ForensicDisclosure';
import { api } from '../services/api';
import { ConfirmModal, formatDate, Initial, notify, PageHeader, ScoreBar } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface BlacklistManagerProps {
  guards: Guard[];
  incidents: IncidentReport[];
  disciplinaryCodes: DisciplinaryCode[];
  companies: Company[];
  canReinstate: boolean;
  onReinstateGuard: (guardId: string) => Promise<boolean>;
}

const reasonOf = (g: Guard) => g.dossier_data?.rejection_reason || 'Performance below threshold';
const dateOf = (g: Guard) => g.updated_at || g.created_at;

const BlacklistManager: React.FC<BlacklistManagerProps> = ({ guards, incidents, disciplinaryCodes, companies, canReinstate, onReinstateGuard }) => {
  const [reportGuard, setReportGuard] = useState<Guard | null>(null);
  const [toReinstate, setToReinstate] = useState<Guard | null>(null);
  const companyName = (g: Guard) => companies.find(c => c.id === g.company_id)?.name || 'No company';
  const incidentCount = (g: any) => g.incident_count ?? incidents.filter(i => i.guard_id === g.id).length;

  const f = useDataFilter<Guard>(guards, {
    id: 'blacklist',
    search: g => `${g.full_name} ${g.nida_number} ${reasonOf(g)}`,
    facets: [{ key: 'reason', label: 'Reason', get: reasonOf }, { key: 'company', label: 'Company', get: companyName }],
    date: { label: 'Date', get: dateOf },
    sorts: [
      { key: 'date', label: 'Date blacklisted', get: dateOf, desc: true },
      { key: 'name', label: 'Name', get: g => g.full_name },
      { key: 'score', label: 'Score', get: g => Number(g.performance_score || 0) },
    ],
  });
  const open = async (g: Guard) => { const res = await api.get<Guard>(`/guards/${g.id}`); if (res.data) setReportGuard(res.data); else notify('error', res.error || 'The file did not open.'); };

  const columns: Column<Guard>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3"><Initial name={g.full_name} /><div><p className="font-semibold">{g.full_name}</p><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'reason', header: 'Reason', cell: reasonOf },
    { key: 'company', header: 'Company', cell: companyName },
    { key: 'incidents', header: 'Incidents', align: 'right', cell: incidentCount },
    { key: 'score', header: 'Score', sort: 'score', cell: g => <ScoreBar value={g.performance_score} /> },
    { key: 'date', header: 'Blacklisted', sort: 'date', cell: g => formatDate(dateOf(g)) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: g => <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => open(g)}>View dossier</button>{canReinstate && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setToReinstate(g)}>Reinstate</button>}</div> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Blacklist" description="Guards who cannot be hired by any company." />
      <FilterBar f={f} placeholder="Search name, NIDA number or reason" onExport={() => exportCsv('blacklist', ['Name', 'NIDA number', 'Reason', 'Company', 'Incidents', 'Score %', 'Date'], f.filtered.map(g => [g.full_name, g.nida_number, reasonOf(g), companyName(g), incidentCount(g), g.performance_score ?? 0, formatDate(dateOf(g))]))} />
      <DataTable f={f} columns={columns} rowKey={g => g.id} noun="guards" emptyTitle="The blacklist is empty" emptyHint="Blacklisted guards are listed here with the reason." />
      {toReinstate && <ConfirmModal danger={false} title={`Reinstate ${toReinstate.full_name}?`} body="Their score goes back to 100% and any company can hire them again. The old incidents stay on file." confirmLabel="Reinstate" onConfirm={() => onReinstateGuard(toReinstate.id)} onClose={() => setToReinstate(null)} />}
      {reportGuard && <ForensicDisclosure guard={reportGuard} incidents={incidents} disciplinaryCodes={disciplinaryCodes} onClose={() => setReportGuard(null)} />}
    </div>
  );
};

export default BlacklistManager;
