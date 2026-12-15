import React, { useState } from 'react';
import { Guard, IncidentReport } from '../types';
import AvatarImage from './AvatarImage';
import DocumentViewerDialog from './DocumentViewerDialog';
import { api } from '../services/api';
import { ageFrom, Badge, EmptyState, formatDate, formatTZS, humanize, Modal, notify, ScoreBar } from './ui';

const DOCS: Array<[keyof Guard, string]> = [['nida_front_url', 'NIDA card'], ['birth_cert_url', 'Birth certificate'], ['application_letter_url', 'Application letter'], ['residence_letter_url', 'Residence letter'], ['medical_report_url', 'Medical report'], ['police_clearance_url', 'Police clearance'], ['cv_url', 'CV'], ['employment_contract_url', 'Employment contract']];

const GuardProfile: React.FC<{ guard: Guard; incidents: IncidentReport[] }> = ({ guard: first, incidents }) => {
  const [g, setG] = useState(first);
  const [view, setView] = useState<{ url: string; title: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const d: any = g.dossier_data || {};
  const [v, setV] = useState({ phone: g.phone || '', physical_address: g.physical_address || d.physical_address || '', emergency_contact: g.emergency_contact || d.emergency_contact || '' });
  const save = async (e: React.FormEvent) => { e.preventDefault(); const r = await api.patch<Guard>(`/guards/${g.id}`, v); if (!r.data) return notify('error', r.error || 'Not saved.'); setG(r.data); setEditing(false); notify('success', 'Your details are saved.'); };
  const row = (label: string, value: React.ReactNode) => <div className="py-2.5 grid grid-cols-[9.5rem_minmax(0,1fr)] gap-3"><dt className="text-slate-600">{label}</dt><dd className="font-medium break-words">{value || 'Not given'}</dd></div>;
  const docs = DOCS.filter(([k]) => g[k]);
  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="ocean rounded-2xl p-5 sm:p-6 flex items-center gap-5">
        <AvatarImage filename={g.passport_photo_url} alt={g.full_name} className="w-20 h-20 rounded-xl object-cover" />
        <div className="min-w-0 grow"><h1 className="text-2xl">{g.full_name}</h1><p className="tabular-nums">{g.nida_number}</p></div>
        <div className="text-right"><p className="font-display text-4xl font-semibold tabular-nums leading-none">{Math.round(Number(g.performance_score ?? 100))}%</p><p className="text-[15px]">Score</p></div>
      </section>
      <section className="panel p-5"><div className="flex items-center justify-between"><h2 className="text-xl">My details</h2><button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>Change contact details</button></div>
        <dl className="mt-2 divide-y divide-slate-200">{row('Phone', g.phone)}{row('Address', v.physical_address)}{row('In an emergency', v.emergency_contact)}{row('Date of birth', g.dob && `${formatDate(g.dob)} (${ageFrom(g.dob)} years)`)}{row('Next of kin', [g.next_of_kin_name, g.next_of_kin_phone].filter(Boolean).join(', '))}{row('Uniform', [g.uniform_shirt_size && `Shirt ${g.uniform_shirt_size}`, g.uniform_boot_size && `Boots ${g.uniform_boot_size}`].filter(Boolean).join(', '))}{row('Training', (g.security_training || []).map(t => humanize(t)).join(', '))}</dl></section>
      <section className="panel p-5"><h2 className="text-xl">My contract</h2><dl className="mt-2 divide-y divide-slate-200">{row('From', formatDate(g.contract_start_date))}{row('To', formatDate(g.contract_end_date) || 'No end date')}{row('Monthly pay', g.agreed_salary ? formatTZS(Number(g.agreed_salary)) : '')}{row('NSSF number', g.nssf_number)}</dl></section>
      <section className="panel"><div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3"><h2 className="text-xl">My incidents</h2><ScoreBar value={g.performance_score ?? 100} /></div>
        {incidents.length ? <ul className="divide-y divide-slate-200 border-t border-slate-200">{incidents.map(i => <li key={i.id} className="px-5 py-3"><div className="flex items-start justify-between gap-3"><p className="text-sm text-slate-600">{formatDate(i.created_at)}</p><Badge tone={i.penalty_points ? 'bad' : 'neutral'}>{i.penalty_points ? `−${i.penalty_points} points` : 'No points lost'}</Badge></div><p className="whitespace-pre-wrap">{i.notes}</p>{i.evidence_url && <button type="button" className="text-primary-dark underline mt-1" onClick={() => setView({ url: i.evidence_url!, title: 'Evidence' })}>See the photo</button>}</li>)}</ul> : <EmptyState title="No incidents" hint="Keep it up." />}</section>
      <section className="panel p-5"><h2 className="text-xl">My documents</h2>{docs.length ? <ul className="mt-2 divide-y divide-slate-200">{docs.map(([k, l]) => <li key={k} className="py-2 flex items-center justify-between gap-3"><span>{l}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => setView({ url: String(g[k]), title: l })}>Open</button></li>)}</ul> : <p className="text-slate-600 mt-1">No documents on file.</p>}</section>
      {editing && <Modal title="Change contact details" description="To change anything else, speak to HR." onClose={() => setEditing(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>Cancel</button><button type="submit" form="contact" className="btn btn-primary">Save</button></>}>
        <form id="contact" className="space-y-4" onSubmit={save}>{([['phone', 'Phone', 'tel'], ['physical_address', 'Address', 'text'], ['emergency_contact', 'Who to call in an emergency, with phone number', 'text']] as const).map(([k, l, t]) => <label key={k} className="block"><span className="field-label">{l}</span><input required type={t} className="field" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}</form></Modal>}
      <DocumentViewerDialog isOpen={!!view} url={view?.url || ''} title={view?.title || ''} onClose={() => setView(null)} />
    </div>
  );
};
export default GuardProfile;
