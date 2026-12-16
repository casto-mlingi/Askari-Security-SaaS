import {
  LayoutDashboard, UserPlus, ClipboardCheck, FileBarChart, Package, PackagePlus, ShieldCheck, CalendarDays, Radar, Gavel, MapPin,
  Ban, Users, Building2, FilePenLine, BadgeCheck, Megaphone, UserRound, LifeBuoy, Hourglass, RadioTower, Smartphone, History, Wallet, Handshake, ReceiptText, ListChecks, KeyRound, CreditCard, Server, MessageSquare, BellRing, MessageSquareWarning, BookOpen, Clock, House, type LucideIcon
} from 'lucide-react';
import { Guard, Profile, UserRole } from '../types';

export interface NavItem { label: string; tab: string; icon: LucideIcon; group: string }

const { SUPER_ADMIN: SA, COMPANY_ADMIN: CA, HR_OFFICER: HR, PROCUREMENT: PR, SUPERVISOR: SU, SYSTEM_HR: SH, REG_OFFICER: RO, CONTROL_ROOM: CR, FINANCE: FI, OPERATIONS_MANAGER: OM } = UserRole;

/**
 * Every staff page, and the roles App.tsx opens it for.
 * Keep the two in step: a page listed here but refused in App.tsx shows up blank.
 */
export const STAFF_PAGES: Array<NavItem & { roles: UserRole[] }> = [
  { label: 'Dashboard', tab: 'overview', icon: LayoutDashboard, group: '', roles: [SA, CA, OM, HR, PR, SU, SH, RO, CR, FI] },
  { label: 'Messages', tab: 'messages', icon: MessageSquare, group: '', roles: [SA, CA, OM, HR, PR, SU, RO, CR, FI] },
  { label: 'Notices', tab: 'notices', icon: Megaphone, group: '', roles: [SA, CA, OM, HR, PR, SU, SH, RO, CR, FI] },
  { label: 'Personnel', tab: 'registry', icon: Users, group: 'People', roles: [SA, CA, HR] },
  { label: 'Intake', tab: 'intake', icon: UserPlus, group: 'People', roles: [CA, HR, RO] },
  { label: 'Wait for Approval', tab: 'wait-approval', icon: Hourglass, group: 'People', roles: [SH] },
  { label: 'Vetting', tab: 'vetting', icon: ClipboardCheck, group: 'People', roles: [SA, CA, HR, SH] },
  { label: 'Interview Report', tab: 'interview-report', icon: FileBarChart, group: 'People', roles: [SA, CA, HR, RO, SH] },
  { label: 'Disciplinary', tab: 'disciplinary', icon: Gavel, group: 'People', roles: [SA, CA, HR] },
  { label: 'Blacklist', tab: 'blacklisted', icon: Ban, group: 'People', roles: [SA, CA, HR, SU, SH] },
  { label: 'Control room', tab: 'control', icon: RadioTower, group: 'Field', roles: [SA, CA, OM, HR, CR, SU] },
  { label: 'Roster', tab: 'roster', icon: CalendarDays, group: 'Field', roles: [SA, CA, OM, HR, SU, CR] },
  { label: 'Operations', tab: 'operations', icon: ShieldCheck, group: 'Field', roles: [SA, CA, OM, SU, CR] },
  { label: 'Patrols', tab: 'patrols', icon: BellRing, group: 'Field', roles: [SA, CA, OM, SU, CR] },
  { label: 'Client reports', tab: 'client-reports', icon: MessageSquareWarning, group: 'Field', roles: [SA, CA, OM, HR, SU, CR] },
  { label: 'Occurrence book', tab: 'site-log', icon: BookOpen, group: 'Field', roles: [SA, CA, OM, HR, SU, CR] },
  { label: 'Tactical Monitor', tab: 'tactical-monitor', icon: Radar, group: 'Field', roles: [SA, CA, OM, SU, CR] },
  { label: 'Sites', tab: 'sites', icon: MapPin, group: 'Field', roles: [SA, CA, OM] },
  { label: 'USSD phones', tab: 'ussd', icon: Smartphone, group: 'Field', roles: [SA, CA, OM, HR, CR] },
  { label: 'Procurement', tab: 'procurement', icon: Package, group: 'Equipment', roles: [SA, CA, PR] },
  { label: 'Stock In', tab: 'stock-in', icon: PackagePlus, group: 'Equipment', roles: [SA, CA, PR] },
  { label: 'Payroll', tab: 'payroll', icon: Wallet, group: 'Money', roles: [SA, CA, HR, FI] },
  { label: 'Overtime', tab: 'overtime', icon: Clock, group: 'Money', roles: [SA, CA, OM, HR, FI] },
  { label: 'Clients', tab: 'clients', icon: Handshake, group: 'Money', roles: [SA, CA, FI] },
  { label: 'Invoices', tab: 'invoices', icon: ReceiptText, group: 'Money', roles: [SA, CA, FI] },
  { label: 'Companies', tab: 'companies', icon: Building2, group: 'Manage', roles: [SA] },
  { label: 'Plans and payments', tab: 'plans', icon: CreditCard, group: 'Manage', roles: [SA] },
  { label: 'Data check', tab: 'data-check', icon: ListChecks, group: 'Manage', roles: [SA, CA, HR] },
  { label: 'Roles', tab: 'access', icon: KeyRound, group: 'Manage', roles: [SA, CA] },
  { label: 'Activity log', tab: 'activity', icon: History, group: 'Manage', roles: [SA, CA] },
  { label: 'System', tab: 'system', icon: Server, group: 'Manage', roles: [SA] },
];

/** Pages that always work on one company's records. A super admin chooses which. */
export const ONE_COMPANY = ['operations', 'procurement', 'stock-in', 'payroll', 'clients', 'invoices', 'messages', 'patrols', 'client-reports', 'site-log', 'overtime', 'roster'];

/** What each role does, in plain words. The server enforces the same rules. */
export const ROLE_JOBS: Array<{ role: UserRole; name: string; does: string[] }> = [
  { role: SA, name: 'Super admin', does: ['Runs AMINI for every company', 'Adds companies, sets their plans and suspends them', 'Approves applicants and lifts blacklists'] },
  { role: SH, name: 'System HR', does: ['Checks and approves guard applications', 'Answers requests to change an application', 'Blacklists guards and lifts blacklists'] },
  { role: CA, name: 'Company admin', does: ['Runs one company: staff, sites, guards and money', 'Sets pay rules and approves payroll', 'Adds every role inside the company'] },
  { role: OM, name: 'Operations manager', does: ['Runs sites, deployment, patrols and the roster', 'Checks client reports and approves overtime', 'Sets the rules for leave, overtime and patrols'] },
  { role: HR, name: 'HR officer', does: ['Interviews, hires and ends contracts', 'Answers leave and records incidents', 'Prepares payroll. An admin or accountant approves it'] },
  { role: FI, name: 'Accountant', does: ['Prepares and approves payroll', 'Keeps clients, prices, invoices and payments', 'Cannot change guard records, apart from salary in payroll'] },
  { role: CR, name: 'Control room', does: ['Assigns shifts and cover at every site', 'Answers leave, alerts and client reports', 'Chats with guards, supervisors and clients', 'Deploys and moves guards between sites'] },
  { role: SU, name: 'Supervisor', does: ['Checks guards in and out, only while at the site', 'Reports incidents, with AI help to write them', 'Checks client reports and asks for cover', 'Can use USSD on a basic phone'] },
  { role: RO, name: 'Registration officer', does: ['Registers new guards and imports lists', 'Records interviews. Cannot hire'] },
  { role: PR, name: 'Storekeeper', does: ['Receives stock and issues equipment', 'Records returns, losses and payments for losses'] },
];
export const GUARD_JOBS = ['Clients see the guards at their own sites, patrols, updates and invoices. They report problems with photos and chat with the control room.', 'Guards check in and out, see their shifts, payslips and equipment, ask for leave and call for help. Most of this also works by USSD.', 'Applicants fill in their application and follow its progress.'];

const APPLICANT_PAGES: NavItem[] = [
  { label: 'Status', tab: 'application-status', icon: BadgeCheck, group: '' },
  { label: 'My application', tab: 'profile-update', icon: FilePenLine, group: '' },
  { label: 'Notices', tab: 'notice-board', icon: Megaphone, group: '' },
];
const GUARD_PAGES: NavItem[] = [
  { label: 'My shift', tab: 'operations', icon: LifeBuoy, group: '' },
  { label: 'Messages', tab: 'messages', icon: MessageSquare, group: '' },
  { label: 'Profile', tab: 'overview', icon: UserRound, group: '' },
];
const CLIENT_PAGES: NavItem[] = [
  { label: 'My sites', tab: 'client-home', icon: House, group: '' },
  { label: 'My reports', tab: 'my-reports', icon: MessageSquareWarning, group: '' },
  { label: 'Messages', tab: 'messages', icon: MessageSquare, group: '' },
  { label: 'Invoices', tab: 'my-invoices', icon: ReceiptText, group: '' },
];

const roleOf = (user?: Profile | Guard | null) => String((user as any)?.role || '').toLowerCase();
export const isActiveGuard = (user?: Profile | Guard | null) => roleOf(user) === 'guard';
export const isApplicantUser = (user?: Profile | Guard | null) => roleOf(user) === 'applicant';
export const isGuardRecord = (user?: Profile | Guard | null) => isActiveGuard(user) || isApplicantUser(user);

export const getNavItems = (role?: UserRole | string | null, user?: Profile | Guard | null): NavItem[] =>
  isApplicantUser(user) ? APPLICANT_PAGES : isActiveGuard(user) ? GUARD_PAGES : roleOf(user) === 'client' ? CLIENT_PAGES : STAFF_PAGES.filter(p => p.roles.includes(String(role || '').toLowerCase() as UserRole));

export const canOpen = (role: string | null | undefined, tab: string) => STAFF_PAGES.some(p => p.tab === tab && p.roles.includes(String(role || '').toLowerCase() as UserRole));
/** The first page each person needs. */
export const homeOf = (role?: string | null) => ({ guard: 'operations', applicant: 'application-status', control_room: 'control', operations_manager: 'control', client: 'client-home', procurement: 'procurement', system_hr: 'wait-approval', finance: 'payroll' } as Record<string, string>)[String(role || '')] || 'overview';
