
import React, { useState, useMemo } from 'react';
import { Plus } from 'lucide-react';
import { Profile, Company, UserRole, Guard, Site, SecurityTraining } from '../types';
import { api } from '../services/api';
import { Badge, ConfirmModal, formatDate, Initial, Modal, notify, PageHeader, ReasonModal, roleName, ScoreBar, StatusBadge, statusLabel, Tabs } from './ui';
import { Column, DataTable, exportCsv, FilterBar, useDataFilter } from './ui/filters';

const TRAINING: Array<[SecurityTraining, string]> = [['k9_handler', 'K-9 handler'], ['fire_safety', 'Fire safety']];

interface PersonnelRegistryProps {
  profiles: Profile[];
  guards: Guard[];
  companies: Company[];
  sites: Site[];
  onUpdateStaff: (staffId: string, updates: Partial<Profile>) => void;
  onAddStaff: (staffData: Omit<Profile, 'id' | 'created_at' | 'is_active'>) => void;
  onViewGuardAudit: (guard: Guard) => void;
  currentUser: Profile;
  onOpenIntakeEditor?: (guard: Guard) => void;
  /** Called after the server accepts a change. null means the guard was deleted. */
  onGuardChanged?: (guardId: string, updates: Partial<Guard> | null) => void;
  onBlacklist: (guardId: string, reason: string) => Promise<boolean>;
}

const PersonnelRegistry: React.FC<PersonnelRegistryProps> = ({
  profiles,
  guards,
  companies,
  sites,
  onUpdateStaff,
  onAddStaff,
  onViewGuardAudit,
  currentUser,
  onOpenIntakeEditor,
  onGuardChanged,
  onBlacklist
}) => {
  const [view, setView] = useState<'staff' | 'guards'>('staff');
  const [confirming, setConfirming] = useState<{ title: string; body: string; label: string; run: () => void } | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [resetTarget, setResetTarget] = useState<{ id: string; full_name: string; email?: string; guard?: boolean } | null>(null);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [blacklisting, setBlacklisting] = useState<Guard | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');

  // Form State
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>(UserRole.SUPERVISOR);
  const [newPassword, setNewPassword] = useState('');
  const [selectedCompanyForStaff, setSelectedCompanyForStaff] = useState<string>('');

  const isSuperAdmin = currentUser.role === UserRole.SUPER_ADMIN;
  // If Super Admin, company_id is undefined/null. If Tenant Admin, it is their company ID.
  const currentCompanyId = currentUser.company_id;

  // Strict isolation: only a super admin sees more than their own company
  const staff = useMemo(() => profiles.filter(p => p.role !== UserRole.CLIENT).filter(p => isSuperAdmin || !currentCompanyId || p.company_id === currentCompanyId), [profiles, isSuperAdmin, currentCompanyId]);
  const companyGuards = useMemo(() => guards.filter(g => isSuperAdmin || !currentCompanyId || g.company_id === currentCompanyId), [guards, isSuperAdmin, currentCompanyId]);

  const isCompanyAdmin = currentUser.role === UserRole.COMPANY_ADMIN;
  const availableRoles = useMemo(() => {
    const field = [UserRole.SUPERVISOR, UserRole.CONTROL_ROOM, UserRole.PROCUREMENT, UserRole.REG_OFFICER];
    const admin = [...field, UserRole.OPERATIONS_MANAGER, UserRole.FINANCE];
    return isSuperAdmin ? [UserRole.COMPANY_ADMIN, UserRole.HR_OFFICER, ...admin, UserRole.SYSTEM_HR] : isCompanyAdmin ? [...admin, UserRole.HR_OFFICER] : field;
  }, [isSuperAdmin, isCompanyAdmin]);
  const mayManage = (p: Profile) => p.id !== currentUser.id && availableRoles.includes(p.role);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSyncing(true);
    const r = await api.post<Profile>('/profiles', { full_name: newName, email: newEmail, phone: newPhone || undefined, role: newRole, password: newPassword, company_id: isSuperAdmin && newRole !== UserRole.SYSTEM_HR ? selectedCompanyForStaff : undefined });
    setIsSyncing(false);
    if (!r.data) return notify('error', r.error || 'The staff member was not added.');
    onAddStaff(r.data);
    notify('success', `${r.data.full_name} can now sign in.`);
    setIsAddModalOpen(false);
    setNewName(''); setNewEmail(''); setNewPhone(''); setNewPassword(''); setNewRole(UserRole.SUPERVISOR); setSelectedCompanyForStaff('');
  };
  const saveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSyncing(true);
    const r = await api.patch<Profile>(`/profiles/${editing!.id}`, { full_name: newName, phone: newPhone, role: newRole });
    setIsSyncing(false);
    if (!r.data) return notify('error', r.error || 'Not saved.');
    onUpdateStaff(r.data.id, r.data); setEditing(null); notify('success', 'Saved.');
  };

  const getSiteName = (siteId?: string) => sites.find(s => s.id === siteId)?.name || 'Unassigned';
  const getCompanyName = (companyId?: string) => companies.find(c => c.id === companyId)?.name || 'System';

  const companyFacet = { key: 'company', label: 'Company', get: (r: { company_id?: string | null }) => getCompanyName(r.company_id || undefined) };
  const staffFilter = useDataFilter<Profile>(staff, {
    id: 'staff',
    search: p => `${p.full_name} ${p.email} ${p.phone || ''}`,
    facets: [
      { key: 'role', label: 'Role', get: p => p.role, format: roleName },
      { key: 'status', label: 'Status', get: p => (p.is_active ? 'active' : 'inactive'), format: statusLabel },
      ...(isSuperAdmin ? [companyFacet] : []),
    ],
    sorts: [
      { key: 'name', label: 'Name', get: p => p.full_name },
      { key: 'role', label: 'Role', get: p => p.role },
      { key: 'company', label: 'Company', get: p => getCompanyName(p.company_id) },
      { key: 'added', label: 'Date added', get: p => p.created_at, desc: true },
    ],
  });
  const guardFilter = useDataFilter<Guard>(companyGuards, {
    id: 'guards',
    search: g => `${g.full_name} ${g.nida_number} ${g.phone || ''} ${g.email || ''}`,
    facets: [
      { key: 'status', label: 'Status', get: g => String(g.status || '').toLowerCase(), format: statusLabel },
      { key: 'site', label: 'Site', get: g => getSiteName(g.current_site_id) },
      { key: 'score', label: 'Score', get: g => { const v = Number(g.performance_score || 0); return v >= 80 ? '80' : v >= 50 ? '50' : '0'; }, format: v => ({ '80': '80% and above', '50': '50 to 79%', '0': 'Below 50%' } as Record<string, string>)[v], order: ['80', '50', '0'] },
      { key: 'training', label: 'Training', get: g => (g.security_training?.length ? g.security_training : ['none']), format: v => TRAINING.find(t => t[0] === v)?.[1] || 'None' },
      ...(isSuperAdmin ? [companyFacet] : []),
    ],
    date: { label: 'Date added', get: g => g.created_at },
    sorts: [
      { key: 'name', label: 'Name', get: g => g.full_name },
      { key: 'site', label: 'Site', get: g => (g.current_site_id ? getSiteName(g.current_site_id) : null) },
      { key: 'score', label: 'Score', get: g => Number(g.performance_score || 0) },
      { key: 'added', label: 'Date added', get: g => g.created_at, desc: true },
    ],
  });

  const changeStaff = async (p: Profile, what: 'delete' | 'deactivate' | 'activate') => {
    const r = what === 'delete' ? await api.delete(`/profiles/${p.id}`) : await api.post(`/profiles/${p.id}/${what}`);
    if (r.error) return notify('error', `${p.full_name} was not changed: ${r.error}`);
    onUpdateStaff(p.id, what === 'delete' ? ({ deleted: true } as any) : { is_active: what === 'activate' });
    notify('success', what === 'delete' ? `${p.full_name} was deleted.` : what === 'activate' ? `${p.full_name} can sign in again.` : `${p.full_name} can no longer sign in.`);
  };
  const deleteGuard = async (guard: Guard) => {
    const res = await api.delete('/guards/' + guard.id);
    if (res.error) return notify('error', `Guard not deleted: ${res.error}`);
    onGuardChanged?.(guard.id, null);
    notify('success', 'Guard deleted.');
  };
  const toggleTraining = async (guard: Guard, skill: SecurityTraining) => {
    const now = guard.security_training || [];
    const next = now.includes(skill) ? now.filter(t => t !== skill) : [...now, skill];
    const res = await api.patch(`/guards/${guard.id}`, { security_training: next });
    if (res.error) return notify('error', `Training not updated: ${res.error}`);
    onGuardChanged?.(guard.id, { security_training: next });
    notify('success', 'Training updated.');
  };

  const staffColumns: Column<Profile>[] = [
    { key: 'name', header: 'Name', sort: 'name', mobile: 'title', cell: p => <div className="flex items-center gap-3 min-w-0"><Initial name={p.full_name} /><div className="min-w-0"><p className="font-semibold truncate">{p.full_name}</p><p className="text-sm text-slate-600 truncate">{p.email}</p></div></div> },
    { key: 'role', header: 'Role', sort: 'role', cell: p => roleName(p.role) },
    ...(isSuperAdmin ? [{ key: 'company', header: 'Company', sort: 'company', cell: (p: Profile) => getCompanyName(p.company_id) }] : []),
    { key: 'status', header: 'Status', cell: p => <StatusBadge status={p.is_active ? 'active' : 'inactive'} /> },
    { key: 'added', header: 'Added', sort: 'added', className: 'hidden xl:table-cell', cell: p => <span className="whitespace-nowrap">{formatDate(p.created_at)}</span> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: p => (
      <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">
        {mayManage(p) && <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditing(p); setNewName(p.full_name); setNewPhone(p.phone || ''); setNewRole(p.role); }}>Edit</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setResetTarget(p); setNewPass(''); setConfirmPass(''); }}>Set password</button>
          {p.is_active === false ? <><button type="button" className="btn btn-secondary btn-sm" onClick={() => changeStaff(p, 'activate')}>Reactivate</button>
            {(isSuperAdmin || isCompanyAdmin) && <button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setConfirming({ title: `Delete ${p.full_name}?`, body: 'Their account is removed and cannot be brought back. Any site they supervise is left without a supervisor.', label: 'Delete account', run: () => changeStaff(p, 'delete') })}>Delete</button>}</>
            : <button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setConfirming({ title: `Deactivate ${p.full_name}?`, body: 'They are signed out and cannot sign in until you reactivate them.', label: 'Deactivate', run: () => changeStaff(p, 'deactivate') })}>Deactivate</button>}
        </>}
      </div>) },
  ];
  const guardColumns: Column<Guard>[] = [
    { key: 'name', header: 'Guard', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3 min-w-0"><Initial name={g.full_name} /><div className="min-w-0"><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => onViewGuardAudit(g)}>{g.full_name}</button><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'status', header: 'Status', cell: g => <StatusBadge status={g.status} /> },
    { key: 'site', header: 'Site', sort: 'site', cell: g => g.current_site_id ? getSiteName(g.current_site_id) : <span className="text-slate-500">Unassigned</span> },
    ...(isSuperAdmin ? [{ key: 'company', header: 'Company', className: 'hidden xl:table-cell', cell: (g: Guard) => g.company_id ? getCompanyName(g.company_id) : <span className="text-slate-500">None</span> }] : []),
    { key: 'training', header: 'Training', className: 'hidden lg:table-cell', cell: g => <div className="flex flex-wrap gap-1.5 justify-end @min-[54rem]:justify-start">{TRAINING.map(([id, label]) => { const on = (g.security_training || []).includes(id); return <button key={id} type="button" aria-pressed={on} title={on ? `Remove ${label}` : `Add ${label}`} onClick={() => toggleTraining(g, id)} className="rounded-md"><Badge tone={on ? 'info' : 'neutral'}><span className={on ? '' : 'text-slate-500'}>{on ? '✓ ' : '+ '}{label}</span></Badge></button>; })}</div> },
    { key: 'score', header: 'Score', sort: 'score', cell: g => <ScoreBar value={g.performance_score} /> },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: g => (
      <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onViewGuardAudit(g)}>View dossier</button>
        {currentUser.role !== UserRole.SUPERVISOR && !isSuperAdmin && String(g.status || '').toLowerCase() !== 'active' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenIntakeEditor?.(g)}>Open intake</button>}
        {g.company_id && g.email && g.status === 'active' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setResetTarget({ id: g.id, full_name: g.full_name, email: g.email, guard: true }); setNewPass(''); setConfirmPass(''); }}>Set password</button>}
        {g.company_id && !isSuperAdmin && g.status !== 'blacklisted' && <button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setBlacklisting(g)}>Blacklist</button>}
        {isSuperAdmin && <button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setConfirming({ title: `Delete ${g.full_name}?`, body: 'The guard record is removed and cannot be brought back.', label: 'Delete guard', run: () => deleteGuard(g) })}>Delete</button>}
      </div>) },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Personnel" description="Staff accounts and guard records.">
        {view === 'staff' && <button type="button" className="btn btn-primary" onClick={() => { setNewName(''); setNewPhone(''); setNewRole(UserRole.SUPERVISOR); setIsAddModalOpen(true); }}><Plus className="w-4 h-4" />Add staff</button>}
      </PageHeader>
      <Tabs label="Personnel type" value={view} onChange={setView} items={[{ id: 'staff', label: 'Staff', count: staff.length }, { id: 'guards', label: 'Guards', count: companyGuards.length }]} />

      {view === 'staff' ? <>
        <FilterBar f={staffFilter} placeholder="Search name or email" onExport={() => exportCsv('staff', ['Name', 'Email', 'Role', 'Company', 'Status', 'Added'], staffFilter.filtered.map(p => [p.full_name, p.email, roleName(p.role), getCompanyName(p.company_id), p.is_active ? 'Active' : 'Inactive', formatDate(p.created_at)]))} />
        <DataTable f={staffFilter} columns={staffColumns} rowKey={p => p.id} noun="staff" emptyTitle="No staff yet" emptyHint="Add the first person to give them access." />
      </> : <>
        <FilterBar f={guardFilter} placeholder="Search name, NIDA number or phone" onExport={() => exportCsv('guards', ['Name', 'NIDA number', 'Phone', 'Status', 'Site', 'Company', 'Training', 'Score %', 'Added'], guardFilter.filtered.map(g => [g.full_name, g.nida_number, g.phone, statusLabel(g.status), getSiteName(g.current_site_id), g.company_id ? getCompanyName(g.company_id) : '', (g.security_training || []).map(t => TRAINING.find(x => x[0] === t)?.[1] || t).join('; '), g.performance_score || 0, formatDate(g.created_at)]))} />
        <DataTable f={guardFilter} columns={guardColumns} rowKey={g => g.id} noun="guards" emptyTitle="No guards yet" emptyHint="Guards appear here once your company hires them." />
      </>}

      {resetTarget && (
        <Modal title="Set password" description={`${resetTarget.full_name} signs in with ${resetTarget.email || 'their email'}.`} onClose={() => setResetTarget(null)} footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setResetTarget(null)}>Cancel</button>
          <button type="submit" form="reset-form" className="btn btn-primary" disabled={isSyncing || !newPass || newPass !== confirmPass}>Save password</button>
        </>}>
          <form id="reset-form" className="space-y-4" onSubmit={async e => {
            e.preventDefault();
            if (!newPass || newPass !== confirmPass) return;
            setIsSyncing(true);
            const r = await api.post(`/${resetTarget.guard ? 'guards' : 'profiles'}/${resetTarget.id}/reset-password`, { new_password: newPass });
            setIsSyncing(false);
            if (r.error) return notify('error', `Password not saved: ${r.error}`);
            notify('success', 'Password saved.');
            setResetTarget(null); setNewPass(''); setConfirmPass('');
          }}>
            <label className="block"><span className="field-label">New password, at least 8 characters</span><input type="password" minLength={8} autoComplete="new-password" className="field" value={newPass} onChange={e => setNewPass(e.target.value)} /></label>
            <label className="block"><span className="field-label">Repeat password</span><input type="password" autoComplete="new-password" className="field" value={confirmPass} onChange={e => setConfirmPass(e.target.value)} /></label>
            {confirmPass && newPass !== confirmPass && <p role="alert" className="text-[15px] text-red-700">The two passwords are different.</p>}
          </form>
        </Modal>
      )}

      {isAddModalOpen && (
        <Modal title="Add staff" description="They sign in with this email and password." onClose={() => setIsAddModalOpen(false)} footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setIsAddModalOpen(false)}>Cancel</button>
          <button type="submit" form="staff-form" className="btn btn-primary" disabled={isSyncing}>{isSyncing ? 'Adding' : 'Add staff'}</button>
        </>}>
          <form id="staff-form" onSubmit={handleAddSubmit} className="grid sm:grid-cols-2 gap-4">
            <label className="block sm:col-span-2"><span className="field-label">Full name</span><input required className="field" value={newName} onChange={e => setNewName(e.target.value)} /></label>
            <label className="block sm:col-span-2"><span className="field-label">Email</span><input required type="email" className="field" value={newEmail} onChange={e => setNewEmail(e.target.value)} /></label>
            <label className="block sm:col-span-2"><span className="field-label">Phone</span><input type="tel" className="field" placeholder="0755 123 456" value={newPhone} onChange={e => setNewPhone(e.target.value)} /></label>
            {isSuperAdmin && newRole !== UserRole.SYSTEM_HR && <label className="block sm:col-span-2"><span className="field-label">Company</span><select required className="field" value={selectedCompanyForStaff} onChange={e => setSelectedCompanyForStaff(e.target.value)}><option value="">Choose a company</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            <label className="block"><span className="field-label">Role</span><select className="field" value={newRole} onChange={e => setNewRole(e.target.value as UserRole)}>{availableRoles.map(r => <option key={r} value={r}>{roleName(r)}</option>)}</select></label>
            <label className="block"><span className="field-label">First password</span><input required minLength={8} type="password" autoComplete="new-password" className="field" value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label>
          </form>
        </Modal>
      )}
      {editing && <Modal title="Edit staff" description={editing.email} onClose={() => setEditing(null)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button><button type="submit" form="edit-staff" className="btn btn-primary" disabled={isSyncing}>Save</button></>}>
        <form id="edit-staff" onSubmit={saveStaff} className="space-y-4"><label className="block"><span className="field-label">Full name</span><input required className="field" value={newName} onChange={e => setNewName(e.target.value)} /></label><label className="block"><span className="field-label">Phone</span><input type="tel" className="field" value={newPhone} onChange={e => setNewPhone(e.target.value)} /></label>{editing.role !== UserRole.SYSTEM_HR && <label className="block"><span className="field-label">Role</span><select className="field" value={newRole} onChange={e => setNewRole(e.target.value as UserRole)}>{availableRoles.filter(r => r !== UserRole.SYSTEM_HR).map(r => <option key={r} value={r}>{roleName(r)}</option>)}</select></label>}</form></Modal>}
      {blacklisting && <ReasonModal danger title={`Blacklist ${blacklisting.full_name}?`} body="They are removed from their site and no company on AMINI can hire them." confirmLabel="Blacklist" onConfirm={reason => onBlacklist(blacklisting.id, reason)} onClose={() => setBlacklisting(null)} />}
      {confirming && <ConfirmModal title={confirming.title} body={confirming.body} confirmLabel={confirming.label} onConfirm={confirming.run} onClose={() => setConfirming(null)} />}
    </div>
  );
};

export default PersonnelRegistry;
