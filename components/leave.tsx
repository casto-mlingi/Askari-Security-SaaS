import React from 'react';
import { Check, X } from 'lucide-react';
import { cx } from './ui';

export const LEAVE_KIND: Record<string, string> = { sick: 'Sick', funeral: 'Funeral', emergency: 'Emergency', maternity: 'Maternity', paternity: 'Paternity', annual: 'Annual leave', family: 'Family', study: 'Study', personal: 'Personal', other: 'Other' };
/** What the automatic check found. */
export const LeaveChecks: React.FC<{ checks?: Array<{ ok: boolean; text: string }> }> = ({ checks }) => checks?.length ? <ul className="mt-1.5 space-y-0.5 text-[15px]">{checks.map((c, i) => <li key={i} className={cx('flex items-start gap-1.5', c.ok ? 'text-slate-600' : 'text-red-800')}>{c.ok ? <Check className="w-4 h-4 mt-0.5 text-emerald-700 shrink-0" aria-label="Passes" /> : <X className="w-4 h-4 mt-0.5 shrink-0" aria-label="Fails" />}{c.text}</li>)}</ul> : null;
