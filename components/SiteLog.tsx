import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../services/api';
import { Site } from '../types';
import { Evidence, EvidencePicker } from './Evidence';
import { Badge, dateTime, Modal, notify, PageHeader, roleName, useLive } from './ui';
import { DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

export const LOG_KIND: Record<string, string> = { note: 'Note', visitor: 'Visitor', handover: 'Shift handover', delivery: 'Delivery', vehicle: 'Vehicle', fault: 'Fault or damage' };
export interface Entry { id: string; site_id: string; site_name: string; author_name?: string; author_role?: string; kind: string; detail: string; photo_url?: string; for_client: boolean; created_at: string }

/** Who came, what was handed over, what broke. Security companies call it the occurrence book. */
const SiteLog: React.FC<{ companyId?: string; sites: Site[] }> = ({ companyId, sites }) => {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [days, setDays] = useState(14);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api.get<Entry[]>(`/site-log?days=${days}${companyId ? `&company_id=${companyId}` : ''}`).then(r => { setRows(o => r.data || o || []); if (r.error) notify('error', r.error); }), [days, companyId]);
  useEffect(() => { load(); }, [load]); useLive(['log'], load);
  const share = async (e: Entry) => { const r = await api.patch(`/site-log/${e.id}`, { for_client: !e.for_client }); if (r.error) return notify('error', r.error); setRows(l => l!.map(x => (x.id === e.id ? { ...x, for_client: !e.for_client } : x))); notify('success', e.for_client ? 'The client no longer sees this.' : 'The client can see this now.'); };
  const f = useDataFilter<Entry>(rows || [], { id: 'site-log', search: e => `${e.site_name} ${e.author_name || ''} ${e.detail}`, facets: [{ key: 'kind', label: 'Kind', get: e => e.kind, format: v => LOG_KIND[v] || v }, { key: 'site', label: 'Site', get: e => e.site_name }, { key: 'share', label: 'Client', get: e => (e.for_client ? 'yes' : 'no'), format: v => (v === 'yes' ? 'Client sees it' : 'Internal') }], date: { label: 'Date', get: e => e.created_at }, sorts: [{ key: 'at', label: 'Time', get: e => e.created_at, desc: true }] });
  if (!rows) return <p role="status" className="py-16 text-center text-slate-600">Loading</p>;
  return <div className="space-y-5">
    <PageHeader title="Occurrence book" description="Visitors, handovers, deliveries and faults at every site. Guards write in it from the app."><select aria-label="Days shown" className="field w-auto!" value={days} onChange={e => setDays(Number(e.target.value))}><option value={14}>Last 14 days</option><option value={31}>Last 31 days</option><option value={92}>Last 92 days</option></select><button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Plus className="w-4 h-4" />Write an entry</button></PageHeader>
    <FilterBar f={f} placeholder="Search site, person or words" onExport={() => exportCsv('occurrence-book', ['Time', 'Site', 'Kind', 'Entry', 'Written by', 'Role', 'Client sees it'], f.filtered.map(e => [dateTime(e.created_at), e.site_name, LOG_KIND[e.kind], e.detail, e.author_name, roleName(e.author_role), e.for_client ? 'Yes' : 'No']))} />
    <DataTable f={f} rowKey={e => e.id} noun="entries" emptyTitle="Nothing written yet" columns={[
      { key: 'd', header: 'Entry', mobile: 'title', className: 'max-w-xl', cell: e => <div><p className="font-semibold">{LOG_KIND[e.kind] || e.kind}, {e.site_name}</p><p className="whitespace-pre-wrap">{e.detail}</p>{e.photo_url && <div className="mt-2"><Evidence files={[e.photo_url]} /></div>}</div> },
      { key: 'by', header: 'Written by', cell: e => <span>{e.author_name}<span className="block text-sm text-slate-600">{roleName(e.author_role)}</span></span> }, { key: 'at', header: 'Time', sort: 'at', className: 'whitespace-nowrap', cell: e => dateTime(e.created_at) }, { key: 'c', header: 'Client', cell: e => (e.for_client ? <Badge tone="info">Sees it</Badge> : <Badge>Internal</Badge>) },
      { key: 'a', header: 'Actions', mobile: 'actions', align: 'right', cell: e => <button type="button" className="btn btn-secondary btn-sm" onClick={() => share(e)}>{e.for_client ? 'Hide from client' : 'Show to client'}</button> }]} />
    {adding && <EntryModal sites={sites} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
  </div>;
};
export const EntryModal: React.FC<{ sites?: Site[]; onClose: () => void; onSaved: () => void }> = ({ sites, onClose, onSaved }) => {
  const [v, setV] = useState({ site_id: sites?.length === 1 ? sites[0].id : '', kind: 'note', detail: '', photo: [] as string[], for_client: false });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); const r = await api.post('/site-log', { ...v, photo_url: v.photo[0] }); setBusy(false); if (r.error) return notify('error', r.error); notify('success', 'Written in the occurrence book.'); onSaved(); };
  return <Modal title="Write an entry" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="entry" className="btn btn-primary" disabled={busy}>Save entry</button></>}><form id="entry" className="space-y-4" onSubmit={save}>
    {sites && <label className="block"><span className="field-label">Site</span><select required className="field" value={v.site_id} onChange={e => setV({ ...v, site_id: e.target.value })}><option value="">Choose a site</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    <label className="block"><span className="field-label">Kind</span><select className="field" value={v.kind} onChange={e => setV({ ...v, kind: e.target.value })}>{Object.entries(LOG_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    <label className="block"><span className="field-label">What happened?</span><textarea required rows={4} className="field" placeholder={{ visitor: 'Name, who they came to see, ID and time in', handover: 'What the next shift must know. Keys and radios handed over', vehicle: 'Plate number, driver and time' }[v.kind as 'visitor'] || ''} value={v.detail} onChange={e => setV({ ...v, detail: e.target.value })} /></label>
    <div><p className="field-label">Photo</p><EvidencePicker max={1} value={v.photo} onChange={photo => setV({ ...v, photo })} /></div>
    {sites && <label className="flex items-center gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] accent-primary" checked={v.for_client} onChange={e => setV({ ...v, for_client: e.target.checked })} />Let the client see this</label>}
  </form></Modal>;
};
export default SiteLog;
