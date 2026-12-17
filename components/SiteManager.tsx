import React, { useState, useMemo } from 'react';
import { LocateFixed, Plus, X } from 'lucide-react';
import { Site, Profile, Guard, UserRole, Company } from '../types';
import { ConfirmModal, EmptyState, formatDate, Initial, Modal, notify, PageHeader, ScoreBar } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';
import PickPerson from './ui/PickPerson';

interface SiteManagerProps {
  sites: Site[];
  profiles: Profile[];
  guards: Guard[];
  companies: Company[];
  userRole: UserRole | string | null;
  onSave: (id: string | null, values: Partial<Site>) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onNewCode: (id: string) => Promise<boolean>;
  onMoveGuard: (guardId: string, siteId: string | null) => Promise<boolean>;
}
type Draft = { id: string | null; name: string; lat: string; lng: string; radius: string; company_id: string; supervisor_id: string; post_orders: string };

const SiteManager: React.FC<SiteManagerProps> = ({ sites, profiles, guards, companies, userRole, onSave, onDelete, onNewCode, onMoveGuard }) => {
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Site | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedSite = sites.find(s => s.id === selectedSiteId);
  const activeGuards = useMemo(() => guards.filter(g => g.status === 'active'), [guards]);
  const supervisorsFor = (companyId?: string) => profiles.filter(p => p.role === UserRole.SUPERVISOR && p.is_active !== false && (!companyId || p.company_id === companyId));

  const supervisorOf = (s: Site) => profiles.find(p => p.id === s.supervisor_id)?.full_name;
  const companyOf = (s: Site) => companies.find(c => c.id === s.company_id)?.name || 'No company';
  const guardsAt = (s: Site) => activeGuards.filter(g => g.current_site_id === s.id);
  const isSuperAdmin = userRole === UserRole.SUPER_ADMIN;
  const f = useDataFilter<Site>(sites, {
    id: 'sites',
    search: s => `${s.name} ${supervisorOf(s) || ''} ${companyOf(s)}`,
    facets: [
      { key: 'cover', label: 'Coverage', get: s => [...(guardsAt(s).length ? [] : ['no-guards']), ...(supervisorOf(s) ? [] : ['no-supervisor']), ...(guardsAt(s).length && supervisorOf(s) ? ['covered'] : [])], format: v => ({ covered: 'Covered', 'no-guards': 'No guards', 'no-supervisor': 'No supervisor' } as Record<string, string>)[v], order: ['covered', 'no-guards', 'no-supervisor'] },
      { key: 'supervisor', label: 'Supervisor', get: s => supervisorOf(s) || 'None' },
      ...(isSuperAdmin ? [{ key: 'company', label: 'Company', get: companyOf }] : []),
    ],
    sorts: [
      { key: 'name', label: 'Name', get: s => s.name },
      { key: 'guards', label: 'Guards on site', get: s => guardsAt(s).length },
      { key: 'supervisor', label: 'Supervisor', get: s => supervisorOf(s) },
      { key: 'added', label: 'Date added', get: s => s.created_at, desc: true },
    ],
  });
  const columns: Column<Site>[] = [
    { key: 'name', header: 'Site', sort: 'name', mobile: 'title', cell: s => <div><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => setSelectedSiteId(s.id)}>{s.name}</button><p className="text-sm text-slate-600 tabular-nums">{Number(s.lat).toFixed(4)}, {Number(s.lng).toFixed(4)}</p></div> },
    ...(isSuperAdmin ? [{ key: 'company', header: 'Company', cell: companyOf }] : []),
    { key: 'supervisor', header: 'Supervisor', sort: 'supervisor', cell: s => supervisorOf(s) || <span className="text-red-700 font-medium">Not assigned</span> },
    { key: 'guards', header: 'Guards on site', sort: 'guards', align: 'right', cell: s => guardsAt(s).length || <span className="text-red-700 font-medium">0</span> },
    { key: 'zone', header: 'Check-in zone', align: 'right', cell: s => `${s.geofence_radius_meters} m` },
    { key: 'code', header: 'USSD number', align: 'right', cell: s => <span className="tabular-nums font-medium">{s.check_in_code || 'None'}</span> },
    { key: 'added', header: 'Added', sort: 'added', className: 'hidden xl:table-cell', cell: s => formatDate(s.created_at) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: s => <div className="flex @min-[54rem]:justify-end gap-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => edit(s)}>Edit</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedSiteId(s.id)}>People</button></div> },
  ];
  const edit = (s?: Site) => setDraft({ id: s?.id || null, name: s?.name || '', lat: s ? String(s.lat ?? '') : '', lng: s ? String(s.lng ?? '') : '', radius: String(s?.geofence_radius_meters || 100), company_id: s?.company_id || '', supervisor_id: s?.supervisor_id || '', post_orders: s?.post_orders || '' });
  const here = () => navigator.geolocation?.getCurrentPosition(p => setDraft(d => d && { ...d, lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) }), () => notify('error', 'Your location was not found. Allow location in your browser, or type it in.'), { enableHighAccuracy: true, timeout: 15000 });
  /** Accepts "-6.79, 39.20" pasted from Google Maps into either box. */
  const coordinate = (key: 'lat' | 'lng', v: string) => setDraft(d => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v); return d && (m ? { ...d, lat: m[1], lng: m[2] } : { ...d, [key]: v }); });
  const submitSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    const ok = await onSave(draft.id, { name: draft.name, lat: Number(draft.lat), lng: Number(draft.lng), geofence_radius_meters: Number(draft.radius), supervisor_id: draft.supervisor_id || (null as any), post_orders: draft.post_orders, ...(draft.id ? {} : { company_id: draft.company_id || undefined }) });
    setBusy(false);
    if (ok) setDraft(null);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Sites" description="Assign guards and supervisors to each site.">
        <button type="button" className="btn btn-primary" onClick={() => edit()}><Plus className="w-4 h-4" />Add site</button>
      </PageHeader>
      <FilterBar f={f} placeholder="Search site or supervisor" onExport={() => exportCsv('sites', ['Site', 'Company', 'Supervisor', 'Guards on site', 'Latitude', 'Longitude', 'Check-in zone (m)'], f.filtered.map(s => [s.name, companyOf(s), supervisorOf(s), guardsAt(s).length, Number(s.lat), Number(s.lng), s.geofence_radius_meters]))} />
      <DataTable f={f} columns={columns} rowKey={s => s.id} noun="sites" emptyTitle="No sites yet" emptyHint="Add your first site, then assign a supervisor and guards." />

      {selectedSite && (
        <Modal title={selectedSite.name} size="lg" onClose={() => setSelectedSiteId(null)}>
          <div className="grid lg:grid-cols-2 gap-x-8 gap-y-6">
            <div className="space-y-6">
              <section>
                <h3 className="text-lg mb-2">Supervisor</h3>
                <select aria-label="Supervisor" className="field" value={selectedSite.supervisor_id || ''} disabled={busy} onChange={async e => { setBusy(true); await onSave(selectedSite.id, { supervisor_id: e.target.value || (null as any) }); setBusy(false); }}><option value="">No supervisor</option>{supervisorsFor(selectedSite.company_id).map(p => <option key={p.id} value={p.id}>{p.full_name}{sites.some(x => x.supervisor_id === p.id && x.id !== selectedSite.id) ? ' (also runs another site)' : ''}</option>)}</select>
                <p className="text-[15px] text-slate-600 mt-1.5">Every guard at this site reports to this person.</p>
              </section>
              <section>
                <h3 className="text-lg">USSD check-in number</h3>
                <p className="font-display text-3xl font-semibold tabular-nums tracking-wider">{selectedSite.check_in_code || 'None'}</p>
                <p className="text-[15px] text-slate-600">Post it inside the guard room. Guards with a basic phone type it to check in.</p>
                <button type="button" className="btn btn-secondary btn-sm mt-2" disabled={busy} onClick={async () => { setBusy(true); await onNewCode(selectedSite.id); setBusy(false); }}>Make a new number</button>
              </section>
              <section>
                <h3 className="text-lg mb-2">Add a guard</h3>
                <PickPerson max={12} options={activeGuards.filter(g => g.company_id === selectedSite.company_id && g.current_site_id !== selectedSite.id).map(g => ({ id: g.id, label: g.full_name, detail: g.current_site_id ? `Moves from ${sites.find(x => x.id === g.current_site_id)?.name || 'another site'}` : 'Not assigned' }))} onPick={id => onMoveGuard(id, selectedSite.id)} placeholder="Search guards" empty="Every active guard is already here" />
              </section>
            </div>
            <section>
              <h3 className="text-lg mb-1">Guards on this site ({guardsAt(selectedSite).length})</h3>
              <ul className="divide-y divide-slate-200">
                {guardsAt(selectedSite).map(g => <li key={g.id} className="py-2.5 flex items-center gap-3"><Initial name={g.full_name} /><span className="grow min-w-0 font-medium truncate">{g.full_name}</span><ScoreBar value={g.performance_score} /><button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove ${g.full_name} from this site`} onClick={() => onMoveGuard(g.id, null)}><X className="w-4 h-4" /></button></li>)}
              </ul>
              {!guardsAt(selectedSite).length && <EmptyState title="No guards here yet" hint="Search for a guard to add them." />}
            </section>
          </div>
        </Modal>
      )}
      {draft && (
        <Modal title={draft.id ? 'Edit site' : 'Add site'} onClose={() => setDraft(null)} footer={<>{draft.id && <button type="button" className="btn btn-ghost text-red-700! mr-auto" onClick={() => { setRemoving(sites.find(s => s.id === draft.id) || null); setDraft(null); }}>Delete site</button>}<button type="button" className="btn btn-secondary" onClick={() => setDraft(null)}>Cancel</button><button type="submit" form="site-form" className="btn btn-primary" disabled={busy}>{draft.id ? 'Save site' : 'Add site'}</button></>}>
          <form id="site-form" onSubmit={submitSite} className="grid grid-cols-2 gap-4">
            <label className="block col-span-2"><span className="field-label">Site name</span><input required className="field" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="block"><span className="field-label">Latitude</span><input required inputMode="decimal" pattern="\s*-?\d+(\.\d+)?\s*" title="A number such as -6.7924" className="field" placeholder="-6.7924" value={draft.lat} onChange={e => coordinate('lat', e.target.value)} /></label>
            <label className="block"><span className="field-label">Longitude</span><input required inputMode="decimal" pattern="\s*-?\d+(\.\d+)?\s*" title="A number such as 39.2083" className="field" placeholder="39.2083" value={draft.lng} onChange={e => coordinate('lng', e.target.value)} /></label>
            <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 -mt-1"><button type="button" className="btn btn-secondary btn-sm" onClick={here}><LocateFixed className="w-4 h-4" />Use where I am now</button><span className="text-[15px] text-slate-600">Or paste both numbers from Google Maps.</span></div>
            <label className="block col-span-2"><span className="field-label">Check-in zone, metres from that point</span><input required type="number" min={20} max={5000} className="field" value={draft.radius} onChange={e => setDraft({ ...draft, radius: e.target.value })} /></label>
            {isSuperAdmin && !draft.id && <label className="block col-span-2"><span className="field-label">Company</span><select required className="field" value={draft.company_id} onChange={e => setDraft({ ...draft, company_id: e.target.value, supervisor_id: '' })}><option value="">Choose a company</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            <label className="block col-span-2"><span className="field-label">Supervisor</span><select className="field" value={draft.supervisor_id} onChange={e => setDraft({ ...draft, supervisor_id: e.target.value })}><option value="">Choose later</option>{(isSuperAdmin && !draft.company_id ? [] : supervisorsFor(draft.company_id || undefined)).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
            <label className="block col-span-2"><span className="field-label">Instructions for guards at this site</span><textarea rows={5} maxLength={4000} className="field" placeholder={'Check every car at the gate.\nLock the back door at 20:00.\nCall the owner before letting contractors in.'} value={draft.post_orders} onChange={e => setDraft({ ...draft, post_orders: e.target.value })} /></label>
          </form>
        </Modal>
      )}
      {removing && <ConfirmModal title={`Delete ${removing.name}?`} body="Its planned shifts are removed. Move its guards to another site first." confirmLabel="Delete site" onConfirm={() => onDelete(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
  );
};

export default SiteManager;
