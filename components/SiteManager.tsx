import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Plus, X } from 'lucide-react';
import { Site, Profile, Guard, UserRole, Company } from '../types';
import { EmptyState, formatDate, Initial, Modal, PageHeader, ScoreBar } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

interface SearchableSelectProps {
  options: { id: string; label: string; sublabel?: string }[];
  onSelect: (id: string) => void;
  placeholder: string;
  /** Keep the chosen name in the box. Leave off for "add another" pickers. */
  keepValue?: boolean;
}

const SearchableSelect: React.FC<SearchableSelectProps> = ({ options, onSelect, placeholder, keepValue }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [term, setTerm] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => options.filter(o => `${o.label} ${o.sublabel || ''}`.toLowerCase().includes(term.toLowerCase())), [options, term]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setIsOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);
  return (
    <div ref={box}>
      <input type="text" className="field" aria-label={placeholder} placeholder={placeholder} value={term} onFocus={() => setIsOpen(true)} onChange={e => { setTerm(e.target.value); setIsOpen(true); }} />
      {isOpen && (
        <ul className="mt-1 border border-slate-300 rounded-lg max-h-56 overflow-y-auto divide-y divide-slate-200">
          {shown.map(o => <li key={o.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-100 -outline-offset-2" onClick={() => { onSelect(o.id); setIsOpen(false); setTerm(keepValue ? o.label : ''); }}>
            <span className="block font-medium">{o.label}</span>{o.sublabel && <span className="block text-sm text-slate-600">{o.sublabel}</span>}
          </button></li>)}
          {!shown.length && <li className="px-3 py-3 text-slate-600">No one matches</li>}
        </ul>
      )}
    </div>
  );
};

interface SiteManagerProps {
  sites: Site[];
  profiles: Profile[];
  guards: Guard[];
  companies: Company[];
  userRole: UserRole | string | null;
  onAddSite: (site: Omit<Site, 'id'>) => void;
  onShiftPersonnel: (personId: string, targetSiteId: string, type: 'guard' | 'supervisor') => void;
}

const SiteManager: React.FC<SiteManagerProps> = ({ sites, profiles, guards, companies, userRole, onAddSite, onShiftPersonnel }) => {
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [newSiteName, setNewSiteName] = useState('');
  const [newLat, setNewLat] = useState<string>('');
  const [newLng, setNewLng] = useState<string>('');
  const [selectedCompanyIdForNewSite, setSelectedCompanyIdForNewSite] = useState<string | undefined>(undefined);
  const [newSupervisorId, setNewSupervisorId] = useState<string | undefined>(undefined);
  const selectedSite = sites.find(s => s.id === selectedSiteId);
  const siteSupervisor = profiles.find(p => p.id === selectedSite?.supervisor_id);
  const activeGuards = useMemo(() => guards.filter(g => String((g as any)?.status || '').toLowerCase() === 'active'), [guards]);

  const unassignedSupervisors = useMemo(() => {
    return profiles.filter(p => {
      const isSupervisor = p.role === UserRole.SUPERVISOR;
      const notAssigned = !sites.some(s => s.supervisor_id === p.id);
      const sameCompany = userRole === UserRole.SUPER_ADMIN 
        ? (!selectedCompanyIdForNewSite || p.company_id === selectedCompanyIdForNewSite)
        : true; // If COMPANY_ADMIN, profiles are usually pre-filtered or they only care about their own
      return isSupervisor && notAssigned && sameCompany;
    });
  }, [profiles, sites, userRole, selectedCompanyIdForNewSite]);

  const assignableGuards = useMemo(() => activeGuards.filter(g => g.current_site_id !== selectedSiteId), [activeGuards, selectedSiteId]);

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
    { key: 'added', header: 'Added', sort: 'added', className: 'hidden xl:table-cell', cell: s => formatDate(s.created_at) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: s => <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedSiteId(s.id)}>Manage site</button> },
  ];
  const submitSite = (e: React.FormEvent) => {
    e.preventDefault();
    const latNum = parseFloat(newLat), lngNum = parseFloat(newLng);
    if (!newSiteName || Number.isNaN(latNum) || Number.isNaN(lngNum)) return;
    if (isSuperAdmin && !selectedCompanyIdForNewSite) {
      (window as any).showNotification?.('error', 'Choose a company first.');
      return;
    }
    onAddSite({
      name: newSiteName, lat: latNum, lng: lngNum, geofence_radius_meters: 100,
      company_id: (isSuperAdmin ? selectedCompanyIdForNewSite : undefined) as string,
      supervisor_id: newSupervisorId, incident_count: 0, created_at: new Date().toISOString()
    } as Omit<Site, 'id'>);
    setIsCreating(false); setNewSiteName(''); setNewLat(''); setNewLng(''); setNewSupervisorId(undefined);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Sites" description="Assign guards and supervisors to each site.">
        <button type="button" className="btn btn-primary" onClick={() => setIsCreating(true)}><Plus className="w-4 h-4" />Add site</button>
      </PageHeader>
      <FilterBar f={f} placeholder="Search site or supervisor" onExport={() => exportCsv('sites', ['Site', 'Company', 'Supervisor', 'Guards on site', 'Latitude', 'Longitude', 'Check-in zone (m)'], f.filtered.map(s => [s.name, companyOf(s), supervisorOf(s), guardsAt(s).length, Number(s.lat), Number(s.lng), s.geofence_radius_meters]))} />
      <DataTable f={f} columns={columns} rowKey={s => s.id} noun="sites" emptyTitle="No sites yet" emptyHint="Add your first site, then assign a supervisor and guards." />

      {selectedSite && (
        <Modal title={selectedSite.name} size="lg" onClose={() => setSelectedSiteId(null)}>
          <div className="grid lg:grid-cols-2 gap-x-8 gap-y-6">
            <div className="space-y-6">
              <section>
                <h3 className="text-lg mb-2">Supervisor</h3>
                {siteSupervisor
                  ? <div className="flex items-center gap-3"><Initial name={siteSupervisor.full_name} /><p className="grow font-medium">{siteSupervisor.full_name}</p><button type="button" className="btn btn-secondary btn-sm" onClick={() => onShiftPersonnel(siteSupervisor.id, '', 'supervisor')}>Remove</button></div>
                  : <SearchableSelect key={selectedSite.id} options={unassignedSupervisors.map(p => ({ id: p.id, label: p.full_name, sublabel: 'Available' }))} onSelect={id => onShiftPersonnel(id, selectedSite.id, 'supervisor')} placeholder="Choose a supervisor" />}
              </section>
              <section>
                <h3 className="text-lg mb-2">Add guards</h3>
                <SearchableSelect options={assignableGuards.map(g => ({ id: g.id, label: g.full_name, sublabel: g.current_site_id ? `Moves from ${sites.find(s => s.id === g.current_site_id)?.name || 'another site'}` : 'Not assigned' }))} onSelect={id => onShiftPersonnel(id, selectedSite.id, 'guard')} placeholder="Search guards to add" />
              </section>
            </div>
            <section>
              <h3 className="text-lg mb-1">Guards on this site ({guardsAt(selectedSite).length})</h3>
              <ul className="divide-y divide-slate-200">
                {guardsAt(selectedSite).map(g => <li key={g.id} className="py-2.5 flex items-center gap-3"><Initial name={g.full_name} /><span className="grow min-w-0 font-medium truncate">{g.full_name}</span><ScoreBar value={g.performance_score} /><button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove ${g.full_name} from this site`} onClick={() => onShiftPersonnel(g.id, '', 'guard')}><X className="w-4 h-4" /></button></li>)}
              </ul>
              {!guardsAt(selectedSite).length && <EmptyState title="No guards here yet" hint="Search for a guard to add them." />}
            </section>
          </div>
        </Modal>
      )}
      {isCreating && (
        <Modal title="Add site" onClose={() => setIsCreating(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setIsCreating(false)}>Cancel</button><button type="submit" form="site-form" className="btn btn-primary">Add site</button></>}>
          <form id="site-form" onSubmit={submitSite} className="grid grid-cols-2 gap-4">
            <label className="block col-span-2"><span className="field-label">Site name</span><input required className="field" value={newSiteName} onChange={e => setNewSiteName(e.target.value)} /></label>
            <label className="block"><span className="field-label">Latitude</span><input required type="number" step="any" className="field" placeholder="-6.7924" value={newLat} onChange={e => setNewLat(e.target.value)} /></label>
            <label className="block"><span className="field-label">Longitude</span><input required type="number" step="any" className="field" placeholder="39.2083" value={newLng} onChange={e => setNewLng(e.target.value)} /></label>
            {isSuperAdmin && <div className="col-span-2"><span className="field-label">Company</span><SearchableSelect keepValue options={companies.map(c => ({ id: c.id, label: c.name }))} onSelect={id => { setSelectedCompanyIdForNewSite(id); setNewSupervisorId(undefined); }} placeholder="Search companies" /></div>}
            <div className="col-span-2"><span className="field-label">Supervisor (optional)</span><SearchableSelect key={selectedCompanyIdForNewSite || 'own'} keepValue options={unassignedSupervisors.map(p => ({ id: p.id, label: p.full_name, sublabel: companies.find(c => c.id === p.company_id)?.name }))} onSelect={setNewSupervisorId} placeholder={isSuperAdmin && !selectedCompanyIdForNewSite ? 'Choose a company first' : 'Search supervisors'} /></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default SiteManager;
