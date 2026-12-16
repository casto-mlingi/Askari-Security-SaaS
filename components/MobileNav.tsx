import React from 'react';
import { Menu } from 'lucide-react';
import { Guard, Profile, UserRole } from '../types';
import { getNavItems } from './navigation';
import { cx } from './ui';

interface MobileNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  userRole: UserRole | string | null;
  currentUser: Profile | Guard | null;
  onOpenMenu: () => void;
}

/** The pages each role needs most in the field, one thumb-tap away. Everything else is under "More". */
const FIRST: Record<string, string[]> = {
  super_admin: ['overview', 'companies', 'registry', 'vetting'],
  company_admin: ['overview', 'control', 'registry', 'sites'],
  hr_officer: ['overview', 'vetting', 'registry', 'disciplinary'],
  supervisor: ['control', 'operations', 'roster', 'overview'],
  control_room: ['control', 'roster', 'operations', 'notices'],
  system_hr: ['wait-approval', 'vetting', 'overview', 'notices'],
  finance: ['payroll', 'invoices', 'clients', 'overview'],
  procurement: ['procurement', 'stock-in', 'overview', 'notices'],
};
const SHORT: Record<string, string> = { 'tactical-monitor': 'Monitor', 'interview-report': 'Report', 'wait-approval': 'Approval', control: 'Control', 'application-status': 'Status', 'profile-update': 'Form' };

const MobileNav: React.FC<MobileNavProps> = ({ activeTab, setActiveTab, userRole, currentUser, onOpenMenu }) => {
  const all = getNavItems(userRole, currentUser);
  const pinned = FIRST[String(userRole || '').toLowerCase()];
  const shown = all.length <= 5 ? all : (pinned ? pinned.map(t => all.find(i => i.tab === t)!).filter(Boolean) : all.slice(0, 4));
  const more = shown.length < all.length;
  const inMore = more && !shown.some(i => i.tab === activeTab);
  const item = 'relative flex-1 min-w-0 h-full flex flex-col items-center justify-center gap-0.5 text-[13px] font-medium -outline-offset-2';
  return (
    <nav aria-label="Quick navigation" className="lg:hidden shrink-0 bg-white border-t border-slate-200 safe-bottom">
      <div className="h-16 flex">
        {shown.map(t => {
          const active = t.tab === activeTab;
          return (
            <button key={t.tab} type="button" aria-current={active ? 'page' : undefined} onClick={() => setActiveTab(t.tab)} className={cx(item, active ? 'text-primary-dark' : 'text-slate-600')}>
              {active && <span className="absolute top-0 w-10 h-[3px] rounded-b bg-primary" />}
              <t.icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
              <span className="truncate max-w-full px-1">{SHORT[t.tab] || t.label}</span>
            </button>
          );
        })}
        {more && <button type="button" onClick={onOpenMenu} className={cx(item, inMore ? 'text-primary-dark' : 'text-slate-600')}>
          {inMore && <span className="absolute top-0 w-10 h-[3px] rounded-b bg-primary" />}
          <Menu className="w-[22px] h-[22px]" strokeWidth={1.75} aria-hidden="true" /><span>More</span>
        </button>}
      </div>
    </nav>
  );
};

export default MobileNav;
