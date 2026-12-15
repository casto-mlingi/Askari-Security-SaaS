import React from 'react';
import { PanelLeftClose, PanelLeftOpen, ShieldCheck, X } from 'lucide-react';
import { UserRole, Profile, Guard } from '../types';
import AvatarImage from './AvatarImage';
import { getNavItems, isGuardRecord, NavItem } from './navigation';
import { cx, humanize } from './ui';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  userRole: UserRole | null;
  currentUser?: Profile | Guard | null;
  noticesPublicCount?: number;
  /** Icons only. Desktop preference; the phone drawer is always full width. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onClose?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, userRole, currentUser, noticesPublicCount, collapsed, onToggleCollapsed, onClose }) => {
  const items = getNavItems(userRole, currentUser);
  const groups = items.reduce<Array<{ name: string; items: NavItem[] }>>((all, item) => {
    const last = all[all.length - 1];
    if (last?.name === item.group) last.items.push(item); else all.push({ name: item.group, items: [item] });
    return all;
  }, []);
  const guard = isGuardRecord(currentUser);
  const photo = guard ? (currentUser as Guard).passport_photo_url : (currentUser as Profile)?.avatar_url;
  const privateNotes = (currentUser as any)?.dossier_data?.hr_private_notes?.length || 0;
  const notices = (noticesPublicCount || 0) + privateNotes;

  return (
    <aside className="h-full bg-ink text-white flex flex-col">
      <div className={cx('h-16 shrink-0 flex items-center gap-3 border-b border-white/10', collapsed ? 'justify-center' : 'px-4')}>
        <ShieldCheck className="w-7 h-7 text-hivis shrink-0" strokeWidth={2} aria-hidden="true" />
        {!collapsed && <p className="font-display font-semibold text-2xl leading-none grow">AMINI</p>}
        {onClose && <button type="button" onClick={onClose} aria-label="Close menu" className="w-11 h-11 -mr-2 grid place-items-center rounded-lg text-white/80 hover:bg-white/10"><X className="w-5 h-5" /></button>}
      </div>

      <nav aria-label="Main" className="grow overflow-y-auto custom-scrollbar py-3">
        {groups.map((g, i) => (
          <div key={g.name || 'top'} className={cx(i > 0 && 'mt-3', i > 0 && collapsed && 'pt-3 border-t border-white/10')}>
            {g.name && !collapsed && <p className="px-5 mb-1 text-sm text-slate-300">{g.name}</p>}
            {g.items.map(item => {
              const active = item.tab === activeTab;
              return (
                <button key={item.tab} type="button" data-tab={item.tab} aria-current={active ? 'page' : undefined} title={collapsed ? item.label : undefined}
                  onClick={() => setActiveTab(item.tab)}
                  className={cx('relative w-full h-11 lg:h-10 flex items-center gap-3 text-[15px] font-medium text-left -outline-offset-2 outline-white', collapsed ? 'justify-center' : 'px-5', active ? 'bg-ink-soft text-white' : 'text-slate-200 hover:bg-white/8 hover:text-white')}>
                  {active && <span className="absolute left-0 inset-y-0 w-1 bg-hivis" />}
                  <item.icon className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className={collapsed ? 'sr-only' : 'grow truncate'}>{item.label}</span>
                  {!collapsed && item.tab === 'notice-board' && notices > 0 && <span className="min-w-6 h-6 px-1.5 rounded bg-hivis text-ink text-sm font-semibold grid place-items-center">{notices}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={cx('shrink-0 border-t border-white/10 flex items-center gap-3 p-3 safe-bottom', collapsed && 'flex-col')}>
        <AvatarImage filename={photo} alt={currentUser?.full_name} fallbackLetter={currentUser?.full_name?.[0] || 'U'} className="w-9 h-9 rounded-lg object-cover" />
        {!collapsed && <div className="min-w-0 grow">
          <p className="font-medium truncate leading-tight">{currentUser?.full_name || 'User'}</p>
          <p className="text-sm text-slate-300 truncate leading-tight">{humanize(userRole || (guard ? 'guard' : 'applicant'))}</p>
        </div>}
        {onToggleCollapsed && <button type="button" onClick={onToggleCollapsed} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} className="w-9 h-9 grid place-items-center rounded-lg text-slate-200 hover:bg-white/10 shrink-0">
          {collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
        </button>}
      </div>
    </aside>
  );
};

export default Sidebar;
