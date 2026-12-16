import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, KeyRound, LogOut, Menu, Search } from 'lucide-react';
import { Company, UserRole, Profile, Guard } from '../types';
import Sidebar from './Sidebar';
import MobileNav from './MobileNav';
import DBStatus from './DBStatus';
import QuickFind, { FindItem } from './QuickFind';
import { getNavItems, isActiveGuard, isApplicantUser } from './navigation';
import { cx, Modal, notify } from './ui';
import { api } from '../services/api';

interface LayoutProps {
  children: React.ReactNode;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  userRole: UserRole | null;
  onLogout: () => void;
  companyName?: string;
  currentUser?: Profile | Guard | null;
  unreadAlertsCount?: number;
  unreadMessages?: number;
  onAlerts?: () => void;
  findItems?: FindItem[];
  /** Given to a super admin, who can look at one company or all of them. */
  companies?: Company[];
  company?: string;
  onCompany?: (id: string) => void;
}

const Layout: React.FC<LayoutProps> = ({ children, activeTab, setActiveTab, userRole, onLogout, companyName, currentUser, unreadAlertsCount = 0, unreadMessages = 0, onAlerts, findItems = [], companies, company = '', onCompany }) => {
  const [drawer, setDrawer] = useState(false);
  const [finding, setFinding] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('amini_nav_collapsed') === '1'; } catch { return false; } });
  const main = useRef<HTMLElement>(null);
  const applicant = isApplicantUser(currentUser);
  const guard = isActiveGuard(currentUser);
  const client = String(userRole || '') === 'client';
  const staff = !applicant && !guard && !client;

  const go = (tab: string) => { setActiveTab(tab); setDrawer(false); };
  useEffect(() => { main.current?.scrollTo(0, 0); }, [activeTab]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (staff && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFinding(true); }
      if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [staff]);

  const found = useMemo<FindItem[]>(() => [
    ...getNavItems(userRole, currentUser).map(p => ({ id: p.tab, title: p.label, detail: p.group, kind: 'Page' as const, open: () => setActiveTab(p.tab) })),
    ...findItems,
  ], [userRole, currentUser, findItems, setActiveTab]);

  const heading = applicant ? 'Guard application' : companyName || (userRole === UserRole.SUPER_ADMIN ? 'All companies' : 'AMINI');

  return (
    <div className="flex h-dvh bg-background overflow-hidden">
      <div className={cx('hidden lg:block shrink-0 transition-[width] duration-150', collapsed ? 'w-16' : 'w-60')}>
        <Sidebar unread={unreadMessages} activeTab={activeTab} setActiveTab={go} userRole={userRole} currentUser={currentUser} collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed(c => { try { localStorage.setItem('amini_nav_collapsed', c ? '0' : '1'); } catch { } return !c; })} />
      </div>
      {drawer && (
        <div className="lg:hidden fixed inset-0 z-[110] flex">
          <div className="w-72 max-w-[85vw] h-full"><Sidebar unread={unreadMessages} activeTab={activeTab} setActiveTab={go} userRole={userRole} currentUser={currentUser} onClose={() => setDrawer(false)} /></div>
          <button type="button" aria-label="Close menu" className="grow bg-slate-950/50" onClick={() => setDrawer(false)} />
        </div>
      )}

      <div className="flex flex-col grow min-w-0">
        <header className="h-16 shrink-0 bg-white border-b border-slate-200 flex items-center gap-2 px-3 sm:px-5 lg:px-8 z-20">
          <button type="button" onClick={() => setDrawer(true)} className="btn btn-ghost btn-icon lg:hidden text-slate-700!" aria-label="Open menu"><Menu className="w-5 h-5" /></button>
          {companies && companies.length > 1 ? <div className="grow min-w-0"><select aria-label="Company to show" className="max-w-full h-10 pr-8 pl-2 -ml-2 rounded-lg bg-transparent font-display font-semibold text-lg text-slate-900 truncate hover:bg-slate-100 cursor-pointer" value={company} onChange={e => onCompany?.(e.target.value)}><option value="">All companies</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            : <p className="font-display font-semibold text-lg text-slate-900 truncate grow">{companies?.length === 1 ? companies[0].name : heading}</p>}
          {staff && <button type="button" onClick={() => setFinding(true)} className="hidden md:flex items-center gap-2 h-10 w-64 px-3 rounded-lg border border-slate-300 text-slate-600 text-[15px] hover:border-slate-400">
            <Search className="w-[18px] h-[18px]" aria-hidden="true" /><span className="grow text-left">Find anything</span><kbd className="text-xs font-sans text-slate-500 border border-slate-300 rounded px-1.5 py-0.5">Ctrl K</kbd>
          </button>}
          {staff && <button type="button" onClick={() => setFinding(true)} className="btn btn-ghost btn-icon md:hidden text-slate-700!" aria-label="Find anything"><Search className="w-5 h-5" /></button>}
          <div className="hidden xl:block"><DBStatus /></div>
          {staff && <button type="button" onClick={() => (onAlerts ? onAlerts() : setActiveTab('overview'))} className="btn btn-ghost btn-icon relative text-slate-700!" aria-label={`Waiting for you: ${unreadAlertsCount}`} title="Waiting for you">
            <Bell className="w-5 h-5" />
            {unreadAlertsCount > 0 && <span className="absolute top-0.5 right-0 min-w-[18px] h-[18px] px-1 rounded-full bg-error text-white text-xs font-semibold leading-[18px] text-center">{unreadAlertsCount > 99 ? '99+' : unreadAlertsCount}</span>}
          </button>}
          <button type="button" onClick={() => setChangingPassword(true)} className="btn btn-ghost btn-icon text-slate-700!" aria-label="Change my password" title="Change my password"><KeyRound className="w-5 h-5" /></button>
          <button type="button" onClick={onLogout} className="btn btn-ghost btn-icon text-slate-700!" aria-label="Sign out" title="Sign out"><LogOut className="w-5 h-5" /></button>
        </header>

        <main ref={main} className="grow overflow-y-auto overflow-x-hidden px-4 sm:px-5 lg:px-8 py-5 lg:py-7">
          <div className="max-w-[90rem] mx-auto">{children}</div>
        </main>
        <MobileNav unread={unreadMessages} activeTab={activeTab} setActiveTab={go} userRole={userRole} currentUser={currentUser || null} onOpenMenu={() => setDrawer(true)} />
      </div>
      {changingPassword && <PasswordModal onClose={() => setChangingPassword(false)} />}
      {finding && <QuickFind items={found} onClose={() => setFinding(false)} />}
    </div>
  );
};

const PasswordModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [v, setV] = useState({ current: '', next: '', again: '' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (v.next !== v.again) return notify('error', 'The two new passwords are different.');
    setBusy(true);
    const r = await api.post('/auth/change-password', { current_password: v.current, new_password: v.next });
    setBusy(false);
    if (r.error) return notify('error', r.error);
    notify('success', 'Password changed.'); onClose();
  };
  return <Modal title="Change my password" onClose={onClose} footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="my-password" className="btn btn-primary" disabled={busy}>Change password</button></>}>
    <form id="my-password" className="space-y-4" onSubmit={save}>
      {([['current', 'Current password', 'current-password'], ['next', 'New password, at least 8 characters', 'new-password'], ['again', 'Repeat new password', 'new-password']] as const).map(([k, l, a]) => <label key={k} className="block"><span className="field-label">{l}</span><input type="password" required minLength={k === 'current' ? 1 : 8} autoComplete={a} className="field" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}
    </form>
  </Modal>;
};

export default Layout;
