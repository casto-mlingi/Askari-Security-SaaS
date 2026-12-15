import React, { useState, useMemo } from 'react';
import { Company, UserRole, Profile, Guard, IncidentReport } from '../types';
import { Plus } from 'lucide-react';
import { api } from '../services/api';
import { ConfirmModal, formatDate, humanize, Initial, Modal, PageHeader, StatStrip, StatusBadge, statusLabel, statusOf } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

const notify = (type: string, message: string) => (window as any).showNotification?.(type, message);

interface CompanyRegistryProps {
  companies: Company[];
  profiles: Profile[];
  guards: Guard[];
  incidents: IncidentReport[];
  // We keep these to update the LOCAL UI after a successful save
  onAddCompany: (company: Company) => void; 
  onUpdateCompany: (id: string, updates: Partial<Company>) => void;
  onAddStaff: (staff: Profile) => void;
  onToggleActive: (id: string) => void;
}

const CompanyRegistry: React.FC<CompanyRegistryProps> = ({ 
  companies, 
  profiles, 
  guards,
  incidents,
  onAddCompany, 
  onUpdateCompany,
  onAddStaff, 
  onToggleActive 
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState<Company | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState<Company | null>(null);
  
  // Company Form State
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [email, setEmail] = useState('');
  
  // Admin Provisioning State
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  
  const [isSyncing, setIsSyncing] = useState(false);

  const drillDownCompany = useMemo(() => 
    companies.find(c => c.id === selectedCompanyId), 
    [companies, selectedCompanyId]
  );

  const drillDownData = useMemo(() => {
    if (!selectedCompanyId) return null;
    const companyStaff = profiles.filter(p => p.company_id === selectedCompanyId);
    const companyGuards = guards.filter(g => g.company_id === selectedCompanyId);
    
    return {
      staff: companyStaff,
      activeGuards: companyGuards.filter(g => String((g as any)?.status || '').toLowerCase() === 'active'),
      pendingInterview: companyGuards.filter(g => String((g as any)?.status || '').toLowerCase() === 'interviewing'),
      blacklisted: companyGuards.filter(g => {
        const s = String((g as any)?.status || '').toLowerCase();
        return s === 'blacklist' || s === 'blacklisted';
      }),
      incidentCount: incidents.filter(i => {
        const guard = guards.find(g => g.id === i.guard_id);
        return guard && (guard.company_id === selectedCompanyId) && (String((guard as any)?.status || '').toLowerCase() === 'active');
      }).length
    };
  }, [selectedCompanyId, profiles, guards, incidents]);

  // Create Company via Backend
  const [suspending, setSuspending] = useState<Company | null>(null);
  const handleSubmitCompany = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!name || !slug || !email) {
      notify('error', 'Fill in the company name, short web name and email.');
      return;
    }

    setIsSyncing(true);
    try {
      const result = await api.post('/companies', {
        name,
        slug,
        contact_email: email,
        is_active: true
      });
      if (result.error || !result.data) throw new Error(result.error || 'no reply from the server');
      const data = result.data as Company;
      
      // 2. Update UI
      onAddCompany(data as Company);
      setShowAdd(false);
      setName(''); setSlug(''); setEmail('');
      
    } catch (err: any) {
      notify('error', `Company not registered: ${err.message || err.details}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Create Admin User (placeholder)
  const handleProvisionAdmin = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!showAdminModal || !adminName || !adminEmail || !adminPassword) {
      notify('error', 'Fill in the name, email and password.');
      return;
    }

    setIsSyncing(true);
    try {
      const result = await api.post('/profiles', {
        full_name: adminName,
        email: adminEmail,
        role: UserRole.COMPANY_ADMIN,
        company_id: showAdminModal.id,
        password: adminPassword
      });
      if (result.error || !result.data) {
        throw new Error(result.error || 'Failed to provision admin');
      }
      onAddStaff(result.data as Profile);
      setShowAdminModal(null);
      setAdminName(''); setAdminEmail(''); setAdminPassword('');

    } catch (err: any) {
      notify('error', `Admin not added: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleUpdateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showSettingsModal) return;

    setIsSyncing(true);
    try {
      const result = await api.patch('/companies/' + showSettingsModal.id, { name, contact_email: email });
      if (result.error) throw new Error(result.error);

      onUpdateCompany(showSettingsModal.id, { name, contact_email: email });
      setShowSettingsModal(null);
    } catch (err: any) {
      notify('error', `Company not saved: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const openSettings = (e: React.MouseEvent, company: Company) => {
    e.stopPropagation();
    setName(company.name);
    setEmail(company.contact_email);
    setShowSettingsModal(company);
  };

  const adminOf = (c: Company) => profiles.find(p => p.company_id === c.id && p.role === UserRole.COMPANY_ADMIN);
  const activeGuardCount = (c: Company) => guards.filter(g => g.company_id === c.id && statusOf(g) === 'active').length;
  const planOf = (c: Company) => c.subscription?.plan_type || 'none';
  const f = useDataFilter<Company>(companies, {
    id: 'companies',
    search: c => `${c.name} ${c.slug} ${c.contact_email} ${adminOf(c)?.full_name || ''}`,
    facets: [
      { key: 'status', label: 'Status', get: c => (c.is_active ? 'active' : 'suspended'), format: statusLabel },
      { key: 'plan', label: 'Plan', get: planOf, format: v => (v === 'none' ? 'No plan' : humanize(v)) },
      { key: 'admin', label: 'Admin', get: c => (adminOf(c) ? 'yes' : 'no'), format: v => (v === 'yes' ? 'Has an admin' : 'No admin') },
    ],
    date: { label: 'Registered', get: c => c.created_at },
    sorts: [
      { key: 'name', label: 'Name', get: c => c.name },
      { key: 'guards', label: 'Active guards', get: activeGuardCount, desc: true },
      { key: 'registered', label: 'Date registered', get: c => c.created_at, desc: true },
    ],
  });
  const columns: Column<Company>[] = [
    { key: 'name', header: 'Company', sort: 'name', mobile: 'title', cell: c => <div className="flex items-center gap-3 min-w-0"><Initial name={c.name} /><div className="min-w-0"><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => setSelectedCompanyId(c.id)}>{c.name}</button><p className="text-sm text-slate-600 truncate">{c.contact_email}</p></div></div> },
    { key: 'status', header: 'Status', cell: c => <StatusBadge status={c.is_active ? 'active' : 'suspended'} /> },
    { key: 'plan', header: 'Plan', cell: c => (planOf(c) === 'none' ? <span className="text-slate-500">No plan</span> : humanize(planOf(c))) },
    { key: 'admin', header: 'Admin', cell: c => adminOf(c)?.full_name || <span className="text-red-700 font-medium">No admin</span> },
    { key: 'guards', header: 'Active guards', sort: 'guards', align: 'right', cell: activeGuardCount },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: c => <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAdminModal(c)}>Add admin</button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={e => openSettings(e, c)}>Edit</button>
      <button type="button" className={`btn btn-ghost btn-sm ${c.is_active ? 'text-red-700!' : ''}`} onClick={() => (c.is_active ? setSuspending(c) : onToggleActive(c.id))}>{c.is_active ? 'Suspend' : 'Activate'}</button>
    </div> },
  ];
  const closeAdd = () => { setShowAdd(false); setName(''); setSlug(''); setEmail(''); };
  const closeAdmin = () => { setShowAdminModal(null); setAdminName(''); setAdminEmail(''); setAdminPassword(''); };
  const closeSettings = () => { setShowSettingsModal(null); setName(''); setEmail(''); };

  return (
    <div className="space-y-5">
      <PageHeader title="Companies" description="Security companies using the platform.">
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}><Plus className="w-4 h-4" />Register company</button>
      </PageHeader>
      <FilterBar f={f} placeholder="Search company, email or admin" onExport={() => exportCsv('companies', ['Company', 'Email', 'Status', 'Plan', 'Admin', 'Active guards', 'Registered'], f.filtered.map(c => [c.name, c.contact_email, c.is_active ? 'Active' : 'Suspended', planOf(c), adminOf(c)?.full_name, activeGuardCount(c), formatDate(c.created_at)]))} />
      <DataTable f={f} columns={columns} rowKey={c => c.id} noun="companies" emptyTitle="No companies yet" emptyHint="Register the first company to get started." />

      {selectedCompanyId && drillDownCompany && drillDownData && (
        <Modal title={drillDownCompany.name} description={drillDownCompany.contact_email} size="lg" onClose={() => setSelectedCompanyId(null)}>
          <div className="space-y-6">
            <StatStrip items={[
              { label: 'Active guards', value: drillDownData.activeGuards.length, note: drillDownCompany.subscription?.max_guards ? `Plan allows ${drillDownCompany.subscription.max_guards}` : undefined },
              { label: 'Interviewing', value: drillDownData.pendingInterview.length },
              { label: 'Incidents', value: drillDownData.incidentCount },
              { label: 'Blacklisted', value: drillDownData.blacklisted.length },
            ]} />
            <section>
              <h3 className="text-lg mb-1">Staff ({drillDownData.staff.length})</h3>
              <ul className="divide-y divide-slate-200">
                {drillDownData.staff.map(m => <li key={m.id} className="py-2.5 flex items-center gap-3"><Initial name={m.full_name} /><span className="grow min-w-0"><span className="block font-medium truncate">{m.full_name}</span><span className="block text-sm text-slate-600 truncate">{m.email}</span></span><span className="text-[15px] text-slate-700">{humanize(m.role)}</span></li>)}
                {!drillDownData.staff.length && <li className="py-3 text-slate-600">No staff yet. Add an admin so this company can sign in.</li>}
              </ul>
            </section>
          </div>
        </Modal>
      )}

      {suspending && <ConfirmModal title={`Suspend ${suspending.name}?`} body="Nobody from this company can sign in until you activate it again. Their data is kept." confirmLabel="Suspend company" onConfirm={() => onToggleActive(suspending.id)} onClose={() => setSuspending(null)} />}
      {showSettingsModal && (
        <Modal title="Edit company" onClose={closeSettings} footer={<><button type="button" className="btn btn-secondary" onClick={closeSettings}>Cancel</button><button type="submit" form="company-edit" className="btn btn-primary" disabled={isSyncing}>{isSyncing ? 'Saving' : 'Save changes'}</button></>}>
          <form id="company-edit" onSubmit={handleUpdateCompany} className="space-y-4">
            <label className="block"><span className="field-label">Company name</span><input required className="field" value={name} onChange={e => setName(e.target.value)} /></label>
            <label className="block"><span className="field-label">Contact email</span><input required type="email" className="field" value={email} onChange={e => setEmail(e.target.value)} /></label>
          </form>
        </Modal>
      )}
      {showAdd && (
        <Modal title="Register company" onClose={closeAdd} footer={<><button type="button" className="btn btn-secondary" onClick={closeAdd}>Cancel</button><button type="submit" form="company-add" className="btn btn-primary" disabled={isSyncing}>{isSyncing ? 'Registering' : 'Register company'}</button></>}>
          <form id="company-add" onSubmit={handleSubmitCompany} className="space-y-4">
            <label className="block"><span className="field-label">Company name</span><input required className="field" value={name} onChange={e => setName(e.target.value)} /></label>
            <label className="block"><span className="field-label">Short web name</span><input required className="field" placeholder="ultimate-sec" value={slug} onChange={e => setSlug(e.target.value)} /></label>
            <label className="block"><span className="field-label">Contact email</span><input required type="email" className="field" value={email} onChange={e => setEmail(e.target.value)} /></label>
          </form>
        </Modal>
      )}
      {showAdminModal && (
        <Modal title="Add company admin" description={showAdminModal.name} onClose={closeAdmin} footer={<><button type="button" className="btn btn-secondary" onClick={closeAdmin}>Cancel</button><button type="submit" form="company-admin" className="btn btn-primary" disabled={isSyncing}>{isSyncing ? 'Adding' : 'Add admin'}</button></>}>
          <form id="company-admin" onSubmit={handleProvisionAdmin} className="space-y-4">
            <label className="block"><span className="field-label">Full name</span><input required className="field" value={adminName} onChange={e => setAdminName(e.target.value)} /></label>
            <label className="block"><span className="field-label">Email</span><input required type="email" className="field" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} /></label>
            <label className="block"><span className="field-label">First password, at least 8 characters</span><input required minLength={8} type="password" autoComplete="new-password" className="field" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} /></label>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default CompanyRegistry;
