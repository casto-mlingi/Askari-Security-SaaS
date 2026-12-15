import {
  LayoutDashboard, UserPlus, ClipboardCheck, FileBarChart, Package, PackagePlus, ShieldCheck, CalendarDays, Radar, Gavel, MapPin,
  Ban, Users, Building2, Network, Database, FileCode2, FilePenLine, BadgeCheck, Megaphone, UserRound, LifeBuoy, Hourglass, type LucideIcon
} from 'lucide-react';
import { Guard, Profile, UserRole } from '../types';

export interface NavItem { label: string; tab: string; icon: LucideIcon; group: string }

const { SUPER_ADMIN: SA, COMPANY_ADMIN: CA, HR_OFFICER: HR, PROCUREMENT: PR, SUPERVISOR: SU, SYSTEM_HR: SH, REG_OFFICER: RO } = UserRole;

/**
 * Every staff page, and the roles App.tsx opens it for.
 * Keep the two in step: a page listed here but refused in App.tsx shows up blank.
 */
const STAFF_PAGES: Array<NavItem & { roles: UserRole[] }> = [
  { label: 'Dashboard', tab: 'overview', icon: LayoutDashboard, group: '', roles: [SA, CA, HR, PR, SU, SH, RO] },
  { label: 'Personnel', tab: 'registry', icon: Users, group: 'People', roles: [SA, CA, HR] },
  { label: 'Intake', tab: 'intake', icon: UserPlus, group: 'People', roles: [CA, HR, RO] },
  { label: 'Wait for Approval', tab: 'wait-approval', icon: Hourglass, group: 'People', roles: [SH] },
  { label: 'Vetting', tab: 'vetting', icon: ClipboardCheck, group: 'People', roles: [SA, CA, HR, SH] },
  { label: 'Interview Report', tab: 'interview-report', icon: FileBarChart, group: 'People', roles: [SA, CA, HR, RO] },
  { label: 'Disciplinary', tab: 'disciplinary', icon: Gavel, group: 'People', roles: [SA, CA, HR] },
  { label: 'Blacklist', tab: 'blacklisted', icon: Ban, group: 'People', roles: [SA, CA, HR, SU] },
  { label: 'Operations', tab: 'operations', icon: ShieldCheck, group: 'Field', roles: [CA, SU] },
  { label: 'Roster', tab: 'roster', icon: CalendarDays, group: 'Field', roles: [SA, CA, HR, SU] },
  { label: 'Tactical Monitor', tab: 'tactical-monitor', icon: Radar, group: 'Field', roles: [CA, SU] },
  { label: 'Sites', tab: 'sites', icon: MapPin, group: 'Field', roles: [SA, CA] },
  { label: 'Procurement', tab: 'procurement', icon: Package, group: 'Equipment', roles: [CA, PR] },
  { label: 'Stock In', tab: 'stock-in', icon: PackagePlus, group: 'Equipment', roles: [CA, PR] },
  { label: 'Companies', tab: 'companies', icon: Building2, group: 'Platform', roles: [SA] },
  { label: 'Architecture', tab: 'architecture', icon: Network, group: 'Platform', roles: [SA] },
  { label: 'ERD View', tab: 'erd-view', icon: Database, group: 'Platform', roles: [SA] },
  { label: 'SQL Schema', tab: 'sql-schema', icon: FileCode2, group: 'Platform', roles: [SA] },
];

const APPLICANT_PAGES: NavItem[] = [
  { label: 'Status', tab: 'application-status', icon: BadgeCheck, group: '' },
  { label: 'My application', tab: 'profile-update', icon: FilePenLine, group: '' },
  { label: 'Notices', tab: 'notice-board', icon: Megaphone, group: '' },
];
const GUARD_PAGES: NavItem[] = [
  { label: 'Profile', tab: 'overview', icon: UserRound, group: '' },
  { label: 'Operations', tab: 'operations', icon: LifeBuoy, group: '' },
];

export const isGuardRecord = (user?: Profile | Guard | null) => !!user && (!('role' in (user as any)) || String((user as any).role).toLowerCase() === 'guard');
export const isActiveGuard = (user?: Profile | Guard | null) => isGuardRecord(user) && String((user as any)?.status || '').toLowerCase() === 'active';
export const isApplicantUser = (user?: Profile | Guard | null) => String((user as any)?.role || '').toLowerCase() === 'applicant' || (isGuardRecord(user) && !isActiveGuard(user));

export const getNavItems = (role?: UserRole | string | null, user?: Profile | Guard | null): NavItem[] => {
  if (isApplicantUser(user)) {
    // App.tsx has no notice board for the "applicant" staff account, only for guard records.
    return isGuardRecord(user) ? APPLICANT_PAGES : APPLICANT_PAGES.filter(p => p.tab !== 'notice-board');
  }
  if (isActiveGuard(user)) return GUARD_PAGES;
  return STAFF_PAGES.filter(p => p.roles.includes(String(role || '').toLowerCase() as UserRole));
};

export const canOpen = (role: string | null | undefined, tab: string) => STAFF_PAGES.some(p => p.tab === tab && p.roles.includes(String(role || '').toLowerCase() as UserRole));
