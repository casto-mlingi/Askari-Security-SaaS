import {
  LayoutDashboard, UserPlus, ClipboardCheck, FileBarChart, Package, PackagePlus, ShieldCheck, CalendarDays, Radar, Gavel, MapPin,
  Ban, Users, Building2, Network, Database, FileCode2, FilePenLine, BadgeCheck, Megaphone, UserRound, LifeBuoy, Hourglass, RadioTower, Smartphone, History, type LucideIcon
} from 'lucide-react';
import { Guard, Profile, UserRole } from '../types';

export interface NavItem { label: string; tab: string; icon: LucideIcon; group: string }

const { SUPER_ADMIN: SA, COMPANY_ADMIN: CA, HR_OFFICER: HR, PROCUREMENT: PR, SUPERVISOR: SU, SYSTEM_HR: SH, REG_OFFICER: RO, CONTROL_ROOM: CR } = UserRole;

/**
 * Every staff page, and the roles App.tsx opens it for.
 * Keep the two in step: a page listed here but refused in App.tsx shows up blank.
 */
const STAFF_PAGES: Array<NavItem & { roles: UserRole[] }> = [
  { label: 'Dashboard', tab: 'overview', icon: LayoutDashboard, group: '', roles: [SA, CA, HR, PR, SU, SH, RO, CR] },
  { label: 'Notices', tab: 'notices', icon: Megaphone, group: '', roles: [SA, CA, HR, PR, SU, SH, RO, CR] },
  { label: 'Personnel', tab: 'registry', icon: Users, group: 'People', roles: [SA, CA, HR] },
  { label: 'Intake', tab: 'intake', icon: UserPlus, group: 'People', roles: [CA, HR, RO] },
  { label: 'Wait for Approval', tab: 'wait-approval', icon: Hourglass, group: 'People', roles: [SH] },
  { label: 'Vetting', tab: 'vetting', icon: ClipboardCheck, group: 'People', roles: [SA, CA, HR, SH] },
  { label: 'Interview Report', tab: 'interview-report', icon: FileBarChart, group: 'People', roles: [SA, CA, HR, RO] },
  { label: 'Disciplinary', tab: 'disciplinary', icon: Gavel, group: 'People', roles: [SA, CA, HR] },
  { label: 'Blacklist', tab: 'blacklisted', icon: Ban, group: 'People', roles: [SA, CA, HR, SU] },
  { label: 'Control room', tab: 'control', icon: RadioTower, group: 'Field', roles: [SA, CA, HR, CR, SU] },
  { label: 'Operations', tab: 'operations', icon: ShieldCheck, group: 'Field', roles: [CA, SU, CR] },
  { label: 'Roster', tab: 'roster', icon: CalendarDays, group: 'Field', roles: [SA, CA, HR, SU, CR] },
  { label: 'Tactical Monitor', tab: 'tactical-monitor', icon: Radar, group: 'Field', roles: [CA, SU, CR] },
  { label: 'Sites', tab: 'sites', icon: MapPin, group: 'Field', roles: [SA, CA] },
  { label: 'USSD phones', tab: 'ussd', icon: Smartphone, group: 'Field', roles: [SA, CA, HR, CR] },
  { label: 'Procurement', tab: 'procurement', icon: Package, group: 'Equipment', roles: [CA, PR] },
  { label: 'Stock In', tab: 'stock-in', icon: PackagePlus, group: 'Equipment', roles: [CA, PR] },
  { label: 'Companies', tab: 'companies', icon: Building2, group: 'Platform', roles: [SA] },
  { label: 'Activity log', tab: 'activity', icon: History, group: 'Platform', roles: [SA, CA] },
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
  { label: 'My shift', tab: 'operations', icon: LifeBuoy, group: '' },
  { label: 'Profile', tab: 'overview', icon: UserRound, group: '' },
];

const roleOf = (user?: Profile | Guard | null) => String((user as any)?.role || '').toLowerCase();
export const isActiveGuard = (user?: Profile | Guard | null) => roleOf(user) === 'guard';
export const isApplicantUser = (user?: Profile | Guard | null) => roleOf(user) === 'applicant';
export const isGuardRecord = (user?: Profile | Guard | null) => isActiveGuard(user) || isApplicantUser(user);

export const getNavItems = (role?: UserRole | string | null, user?: Profile | Guard | null): NavItem[] =>
  isApplicantUser(user) ? APPLICANT_PAGES : isActiveGuard(user) ? GUARD_PAGES : STAFF_PAGES.filter(p => p.roles.includes(String(role || '').toLowerCase() as UserRole));

export const canOpen = (role: string | null | undefined, tab: string) => STAFF_PAGES.some(p => p.tab === tab && p.roles.includes(String(role || '').toLowerCase() as UserRole));
/** The first page each person needs. */
export const homeOf = (role?: string | null) => ({ guard: 'operations', applicant: 'application-status', control_room: 'control', procurement: 'procurement', system_hr: 'wait-approval' } as Record<string, string>)[String(role || '')] || 'overview';
