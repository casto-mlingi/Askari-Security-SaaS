import React from 'react';
import { Guard } from '../types';
import { ageFrom, Badge, formatDate, humanize, Initial, ScoreBar, statusLabel } from './ui';
import { Column, DataTable, exportCsv, FilterBar, FilteredList, useDataFilter } from './ui/filters';

export type VettingTab = 'marketplace' | 'submitted' | 'interviews' | 'hired' | 'blacklisted';

interface VettingListProps {
  tab: VettingTab;
  rows: Guard[];
  siteName: (g: Guard) => string;
  companyName: (g: Guard) => string;
  supervisorName: (g: Guard) => string;
  onOpen: (g: Guard) => void;
  actions?: (g: Guard) => React.ReactNode;
  /** Draws each row as a card instead of a table line. */
  renderCard?: (g: Guard) => React.ReactNode;
  emptyTitle: string;
  emptyHint?: string;
}

const DOCS: Array<[string, string]> = [
  ['NIDA', 'nida_front_url'], ['Police clearance', 'police_clearance_url'], ['Application letter', 'application_letter_url'], ['Birth certificate', 'birth_cert_url'],
  ['Residence letter', 'residence_letter_url'], ['Medical report', 'medical_report_url'], ['Passport photo', 'passport_photo_url'], ['CV', 'cv_url'], ['Employer letter', 'previous_employer_letter_url'],
];
export const hasDoc = (g: any, key: string) => !!(g[key] || g.documents_present?.includes(key));
const missingDocs = (g: Guard) => DOCS.filter(([, key]) => !hasDoc(g, key)).map(([name]) => name);
const education = (g: Guard) => g.education_history?.[0]?.level || g.education_level || '';
const tactical = (g: Guard) => (g.education_history || []).some(e => /military|police|jkt/i.test(e.level || '') || e.weapon_proficiency === 'pass');
const ageBand = (g: Guard) => { const a = ageFrom(g.dob); return a == null ? null : a < 25 ? '1' : a < 35 ? '2' : a < 45 ? '3' : '4'; };
const readyBand = (g: Guard) => { const v = Number(g.readiness_score || 0); return v >= 80 ? '3' : v >= 50 ? '2' : '1'; };

/** Mount one per tab (key={tab}) so each tab keeps its own filters. */
const VettingList: React.FC<VettingListProps> = ({ tab, rows, siteName, companyName, supervisorName, onOpen, actions, renderCard, emptyTitle, emptyHint }) => {
  const candidate = tab === 'marketplace' || tab === 'submitted';
  const placed = tab === 'hired' || tab === 'interviews' || tab === 'blacklisted';
  const multiCompany = placed && new Set(rows.map(companyName)).size > 1;

  const f = useDataFilter<Guard>(rows, {
    id: `vetting-${tab}`,
    search: g => `${g.full_name} ${g.nida_number} ${g.phone || ''} ${placed ? `${siteName(g)} ${companyName(g)}` : ''}`,
    facets: [
      ...(candidate ? [
        { key: 'ready', label: 'Readiness', get: readyBand, format: (v: string) => ['', 'Below 50%', '50 to 79%', '80% and above'][Number(v)], order: ['3', '2', '1'] },
        { key: 'education', label: 'Education', get: (g: Guard) => education(g) || 'none', format: (v: string) => (v === 'none' ? 'Not given' : humanize(v)) },
        { key: 'level', label: 'Security level', get: (g: Guard) => g.security_level, format: humanize },
        { key: 'age', label: 'Age', get: ageBand, format: (v: string) => ['', 'Under 25', '25 to 34', '35 to 44', '45 and over'][Number(v)], order: ['1', '2', '3', '4'] },
        { key: 'skills', label: 'Skills', get: (g: Guard) => [...(g.security_training || []), ...(tactical(g) ? ['tactical'] : []), ...(g.is_armed ? ['armed'] : [])], format: (v: string) => ({ k9_handler: 'K-9 handler', fire_safety: 'Fire safety', tactical: 'Military or police', armed: 'Armed duty' } as Record<string, string>)[v] || humanize(v) },
      ] : []),
      ...(placed ? [{ key: 'site', label: 'Site', get: siteName }] : []),
      ...(multiCompany ? [{ key: 'company', label: 'Company', get: companyName }] : []),
    ],
    date: { label: tab === 'hired' ? 'Contract start' : 'Applied', get: g => (tab === 'hired' ? g.contract_start_date : g.created_at) },
    sorts: [
      ...(candidate ? [{ key: 'ready', label: 'Readiness', get: (g: Guard) => Number(g.readiness_score || 0), desc: true }] : []),
      { key: 'name', label: 'Name', get: g => g.full_name },
      ...(candidate ? [{ key: 'age', label: 'Age', get: (g: Guard) => ageFrom(g.dob) }, { key: 'education', label: 'Education', get: education }] : []),
      ...(placed ? [{ key: 'score', label: 'Score', get: (g: Guard) => Number(g.performance_score ?? 0), desc: true }] : []),
      { key: 'date', label: 'Date applied', get: g => g.created_at, desc: true },
    ],
  });

  const columns: Column<Guard>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3 min-w-0"><Initial name={g.full_name} /><div className="min-w-0"><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => onOpen(g)}>{g.full_name}</button><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    ...(candidate ? [
      { key: 'ready', header: 'Readiness', sort: 'ready', cell: (g: Guard) => <ScoreBar value={g.readiness_score} /> },
      { key: 'age', header: 'Age', sort: 'age', align: 'right' as const, cell: (g: Guard) => ageFrom(g.dob) ?? 'Not given' },
      { key: 'education', header: 'Education', sort: 'education', className: 'hidden xl:table-cell', cell: (g: Guard) => humanize(education(g)) || <span className="text-slate-500">Not given</span> },
      { key: 'level', header: 'Level', className: 'hidden xl:table-cell', cell: (g: Guard) => (g.security_level ? <Badge tone={g.security_level === 'armed' ? 'warn' : 'neutral'}>{humanize(g.security_level)}</Badge> : <span className="text-slate-500">Not set</span>) },
      { key: 'docs', header: 'Documents', className: 'whitespace-nowrap', cell: (g: Guard) => { const m = missingDocs(g); return <span title={m.length ? `Missing: ${m.join(', ')}` : 'All documents uploaded'} className="tabular-nums">{DOCS.length - m.length} of {DOCS.length}</span>; } },
    ] : [
      ...(multiCompany ? [{ key: 'company', header: 'Company', cell: companyName }] : []),
      ...(tab === 'hired' ? [{ key: 'site', header: 'Site', cell: siteName }, { key: 'supervisor', header: 'Supervisor', cell: supervisorName }, { key: 'start', header: 'Contract start', cell: (g: Guard) => formatDate(g.contract_start_date) || 'Not set' }] : [{ key: 'reason', header: 'Reason', cell: (g: Guard) => g.dossier_data?.rejection_reason || 'Not recorded' }]),
      { key: 'score', header: 'Score', sort: 'score', cell: (g: Guard) => <ScoreBar value={g.performance_score} /> },
    ]),
    ...(actions ? [{ key: 'actions', header: 'Actions', mobile: 'actions' as const, align: 'right' as const, cell: (g: Guard) => <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">{actions(g)}</div> }] : []),
  ];

  const onExport = () => exportCsv(`vetting-${tab}`, ['Name', 'NIDA number', 'Phone', 'Status', 'Readiness %', 'Score %', 'Age', 'Education', 'Company', 'Site', 'Missing documents', 'Applied'],
    f.filtered.map(g => [g.full_name, g.nida_number, g.phone, statusLabel(g.status), g.readiness_score ?? 0, g.performance_score ?? 0, ageFrom(g.dob), humanize(education(g)), placed ? companyName(g) : '', placed ? siteName(g) : '', missingDocs(g).join('; '), formatDate(g.created_at)]));

  return (
    <div className="space-y-4">
      <FilterBar f={f} showSort={!!renderCard} placeholder={placed ? 'Search name, NIDA number or site' : 'Search name, NIDA number or phone'} onExport={onExport} />
      {renderCard
        ? <FilteredList f={f} noun="guards" emptyTitle={emptyTitle} emptyHint={emptyHint}><div className="space-y-3">{f.rows.map(g => <React.Fragment key={g.id}>{renderCard(g)}</React.Fragment>)}</div></FilteredList>
        : <DataTable f={f} columns={columns} rowKey={g => g.id} noun="guards" emptyTitle={emptyTitle} emptyHint={emptyHint} />}
    </div>
  );
};

export default VettingList;
