import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../services/api';
import { formatDate, Modal, notify } from './ui';

export interface OpsRules {
  overtime: { on: boolean; auto_approve: boolean; day_hours: number; week_hours: number; month_hours: number; rate: number; rest_rate: number; holiday_rate: number; night_extra: number; break_minutes: number; cap_hours: number; holidays: string[] };
  leave: { auto: boolean; critical_days: number; normal_days: number; notice_days: number; max_away: number; keep_covered: boolean };
  patrol: { answer_seconds: number; grace_minutes: number };
}
/** The rules a company runs by. Overtime, or leave and patrols. */
const RulesModal: React.FC<{ companyId?: string; role: string; show: 'overtime' | 'field'; onClose: () => void; onSaved?: () => void }> = ({ companyId, role, show, onClose, onSaved }) => {
  const may = ['super_admin', 'company_admin', 'hr_officer', ...(show === 'field' ? ['operations_manager'] : [])].includes(role);
  const [r, setR] = useState<OpsRules | null>(null);
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<OpsRules>(`/rules${companyId ? `?company_id=${companyId}` : ''}`).then(x => { if (x.data) setR(x.data); else { notify('error', x.error || 'The rules did not load.'); onClose(); } }); }, []);
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!r) return; setBusy(true); const x = await api.patch('/rules', { company_id: companyId, ...(show === 'overtime' ? { overtime: r.overtime } : { leave: r.leave, patrol: r.patrol }) }); setBusy(false); if (x.error) return notify('error', x.error); notify('success', 'Rules saved.'); onSaved?.(); onClose(); };
  const num = (g: keyof OpsRules, k: string, label: string, hint?: string) => <label className="block"><span className="field-label">{label}</span><input type="number" step="any" min="0" required className="field tabular-nums" value={String((r as any)[g][k])} onChange={e => setR({ ...r!, [g]: { ...(r as any)[g], [k]: e.target.value } } as OpsRules)} />{hint && <span className="text-sm text-slate-600">{hint}</span>}</label>;
  const tick = (g: keyof OpsRules, k: string, label: string, hint?: string) => <label className="flex items-start gap-2.5"><input type="checkbox" className="w-[18px] h-[18px] mt-0.5 accent-primary" checked={(r as any)[g][k]} onChange={e => setR({ ...r!, [g]: { ...(r as any)[g], [k]: e.target.checked } } as OpsRules)} /><span><span className="font-medium">{label}</span>{hint && <span className="block text-slate-600">{hint}</span>}</span></label>;
  return <Modal title={show === 'overtime' ? 'Overtime rates' : 'Leave and patrol rules'} size="md" onClose={onClose} footer={may ? <><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="ops-rules" className="btn btn-primary" disabled={!r || busy}>Save rules</button></> : <><p className="mr-auto self-center text-slate-600">{show === 'field' ? 'An admin, HR or the operations manager can change these.' : 'An admin or HR can change these.'}</p><button type="button" className="btn btn-primary" onClick={onClose}>Done</button></>}>
    {!r ? <p role="status">Loading</p> : <form id="ops-rules" onSubmit={save}><fieldset disabled={!may} className="space-y-6">
      {show === 'overtime' ? <>
        {tick('overtime', 'on', 'Pay overtime', 'Approved days are added to payroll. With 12-hour shifts this can raise pay a lot, so look at the Overtime page first.')}
        {tick('overtime', 'auto_approve', 'Approve without asking', 'Every day with a check-in and a check-out counts straight away.')}
        <section><h3 className="text-lg mb-2">When it starts</h3><div className="grid sm:grid-cols-2 gap-3">{num('overtime', 'day_hours', 'After this many hours in a day')}{num('overtime', 'week_hours', 'After this many hours in a week')}{num('overtime', 'break_minutes', 'Unpaid break, minutes', 'Taken off shifts longer than 5 hours')}{num('overtime', 'cap_hours', 'Warn above this many hours a month')}</div></section>
        <section><h3 className="text-lg mb-2">What it pays</h3><div className="grid sm:grid-cols-2 gap-3">{num('overtime', 'rate', 'Overtime, times normal pay')}{num('overtime', 'rest_rate', 'Rest day, times normal pay')}{num('overtime', 'holiday_rate', 'Holiday, times normal pay')}{num('overtime', 'night_extra', 'Extra for 20:00 to 06:00, %')}{num('overtime', 'month_hours', 'Hours in a month of salary', '45 a week is 195 a month')}</div></section>
        <section><h3 className="text-lg">Holidays</h3><ul className="mt-2 flex flex-wrap gap-2">{r.overtime.holidays.map(d => <li key={d}><button type="button" className="inline-flex items-center gap-1.5 min-h-8 pl-2.5 pr-2 rounded-md bg-blue-50 border border-blue-200 text-sm" aria-label={`Remove ${formatDate(d)}`} onClick={() => setR({ ...r, overtime: { ...r.overtime, holidays: r.overtime.holidays.filter(x => x !== d) } })}>{formatDate(d)}<X className="w-3.5 h-3.5" /></button></li>)}{!r.overtime.holidays.length && <li className="text-slate-600">None yet. Add the public holidays your company observes.</li>}</ul>
          <div className="mt-3 flex gap-2"><input type="date" aria-label="Holiday date" className="field w-auto!" value={day} onChange={e => setDay(e.target.value)} /><button type="button" className="btn btn-secondary" disabled={!day} onClick={() => { setR({ ...r, overtime: { ...r.overtime, holidays: [...new Set([...r.overtime.holidays, day])].sort() } }); setDay(''); }}>Add holiday</button></div></section>
        <p className="text-slate-600">These start at the figures in Tanzania's employment law. Check them with your accountant, and against your guards' contracts.</p>
      </> : <>
        <section className="space-y-3"><h3 className="text-lg">Leave</h3>{tick('leave', 'auto', 'Approve by itself when every rule passes', 'Anything that fails a rule waits for a person. Nothing is ever rejected by itself.')}
          <div className="grid sm:grid-cols-2 gap-3">{num('leave', 'critical_days', 'Critical leave, most days', 'Sickness, funeral, emergency, birth')}{num('leave', 'normal_days', 'Other leave, most days')}{num('leave', 'notice_days', 'Other leave, days of notice')}{num('leave', 'max_away', 'Most guards away from one site, %')}</div>{tick('leave', 'keep_covered', 'Other leave must leave enough guards at the site')}</section>
        <section className="space-y-3"><h3 className="text-lg">Patrols</h3><p className="text-slate-600">Used at every site that does not set its own.</p><div className="grid sm:grid-cols-2 gap-3">{num('patrol', 'answer_seconds', 'Seconds a guard has to answer', '30 to 900')}{num('patrol', 'grace_minutes', 'Minutes to finish a round')}</div></section></>}
    </fieldset></form>}
  </Modal>;
};
export default RulesModal;
