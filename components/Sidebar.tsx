import React from 'react';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { UserRole, Profile, Guard } from '../types';
import AvatarImage from './AvatarImage';
import { getNavItems, isGuardRecord, NavItem } from './navigation';
import Logo from './Logo';
import { cx, roleName } from './ui';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  userRole: UserRole | null;
  currentUser?: Profile | Guard | null;
  /** Icons only. Desktop preference; the phone drawer is always full width. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onClose?: () => void;
  unread?: number;
}

const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, userRole, currentUser, collapsed, onToggleCollapsed, onClose, unread = 0 }) => {
  const items = getNavItems(userRole, currentUser);
  const groups = items.reduce<Array<{ name: string; items: NavItem[] }>>((all, item) => {
    const last = all[all.length - 1];
    if (last?.name === item.group) last.items.push(item); else all.push({ name: item.group, items: [item] });
    return all;
  }, []);
  const guard = isGuardRecord(currentUser);
  const photo = guard ? (currentUser as Guard).passport_photo_url : (currentUser as Profile)?.avatar_url;
  const privateNotes = (currentUser as any)?.dossier_data?.hr_private_notes?.length || 0;
  const notices = privateNotes;

  return (
    <aside className="h-full ocean flex flex-col">
      <div className={cx('h-16 shrink-0 flex items-center gap-3 border-b border-white/20', collapsed ? 'justify-center' : 'px-4')}>
        <Logo className="h-9 w-auto shrink-0" />
        {!collapsed && <p className="font-display font-semibold text-2xl leading-none grow">AMINI</p>}
        {onClose && <button type="button" onClick={onClose} aria-label="Close menu" className="w-11 h-11 -mr-2 grid place-items-center rounded-lg text-white/80 hover:bg-white/10"><X className="w-5 h-5" /></button>}
      </div>

      <nav aria-label="Main" className="grow overflow-y-auto custom-scrollbar py-3">
        {groups.map((g, i) => (
          <div key={g.name || 'top'} className={cx(i > 0 && 'mt-3', i > 0 && collapsed && 'pt-3 border-t border-white/20')}>
            {g.name && !collapsed && <p className="px-5 mb-1 text-sm text-white/90">{g.name}</p>}
            {g.items.map(item => {
              const active = item.tab === activeTab;
              return (
                <button key={item.tab} type="button" data-tab={item.tab} aria-current={active ? 'page' : undefined} title={collapsed ? item.label : undefined}
                  onClick={() => setActiveTab(item.tab)}
                  className={cx('relative w-full h-11 lg:h-10 flex items-center gap-3 text-[15px] font-medium text-left -outline-offset-2 outline-white', collapsed ? 'justify-center' : 'px-5', active ? 'bg-ink-soft text-white' : 'text-white hover:bg-white/10')}>
                  {active && <span className="absolute left-0 inset-y-0 w-1 bg-hivis" />}
                  <item.icon className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className={collapsed ? 'sr-only' : 'grow truncate'}>{item.label}</span>
                  {item.tab === 'messages' && unread > 0 && <span className={cx('bg-hivis text-slate-900 text-sm font-semibold grid place-items-center', collapsed ? 'absolute top-1 right-2 min-w-5 h-5 rounded-full text-xs' : 'min-w-6 h-6 px-1.5 rounded')}>{unread}</span>}
                  {!collapsed && item.tab === 'notice-board' && notices > 0 && <span className="min-w-6 h-6 px-1.5 rounded bg-hivis text-slate-900 text-sm font-semibold grid place-items-center">{notices}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={cx('shrink-0 border-t border-white/20 flex items-center gap-3 p-3 safe-bottom', collapsed && 'flex-col')}>
        <AvatarImage filename={photo} alt={currentUser?.full_name} fallbackLetter={currentUser?.full_name?.[0] || 'U'} className="w-9 h-9 rounded-lg object-cover" />
        {!collapsed && <div className="min-w-0 grow">
          <p className="font-medium truncate leading-tight">{currentUser?.full_name || 'User'}</p>
          <p className="text-sm text-white/90 truncate leading-tight">{roleName(userRole || (guard ? 'guard' : 'applicant'))}</p>
        </div>}
        {onToggleCollapsed && <button type="button" onClick={onToggleCollapsed} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} className="w-9 h-9 grid place-items-center rounded-lg text-white hover:bg-white/10 shrink-0">
          {collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
        </button>}
      </div>
    </aside>
  );
};

export default Sidebar;
