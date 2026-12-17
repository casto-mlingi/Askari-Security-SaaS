export const monthName = (m?: string | null) => (m ? new Date(`${m}-15T12:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '');
/** This month and the ones before it, newest first, as 2026-12. */
export const recentMonths = (n = 12) => Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() - i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
export interface PayRules { nssf_employee: number; nssf_employer: number; sdl: number; sdl_from: number; wcf: number; deduct_absence: boolean; work_days: number; equipment_cap: number; paye: Array<[number, number]> }
export interface CompanyDetails { id: string; name: string; contact_email?: string; address?: string; phone?: string; tin?: string; vrn?: string; bank_details?: string; charges_vat?: boolean; pay_rules: PayRules }
export interface Payslip {
  id: string; guard_id?: string | null; name: string; job?: string; nssf_number?: string; bank_account?: string; salary: number; days_in_month: number; days_employed: number; days_worked: number; days_absent: number;
  additions: number; deductions: number; charges: Array<{ id: string; name?: string; owed: number; amount: number }>; note?: string; basic: number; absence: number; gross: number; overtime?: number; overtime_hours?: number; nssf: number; paye: number; equipment: number; net: number;
  month?: string; company_name?: string; status?: string; paid_on?: string;
}
/** The lines of a payslip, in order. Used on screen, on paper and in the guard's app. */
export const slipLines = (s: Payslip): Array<[string, number, 'add' | 'take' | 'sum']> => ([
  [s.days_employed < s.days_in_month ? `Basic pay, ${s.days_employed} of ${s.days_in_month} days` : 'Basic pay', s.basic, 'add'],
  [`Absent ${s.days_absent} ${s.days_absent === 1 ? 'day' : 'days'}`, s.absence, 'take'], [`Overtime, ${Number(s.overtime_hours || 0)} hours`, s.overtime || 0, 'add'], ['Extra pay', s.additions, 'add'], ['Gross pay', s.gross, 'sum'],
  ['NSSF', s.nssf, 'take'], ['PAYE', s.paye, 'take'], [`Equipment${s.charges?.length ? `: ${s.charges.filter(c => c.amount > 0).map(c => c.name || 'item').join(', ')}` : ''}`, s.equipment, 'take'], ['Other deductions', s.deductions, 'take'], ['Net pay', s.net, 'sum'],
] as Array<[string, number, 'add' | 'take' | 'sum']>).filter(([, n, k]) => k === 'sum' || n > 0);
