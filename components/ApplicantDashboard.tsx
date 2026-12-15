import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { Guard, ResubmitRequest } from '../types';
import { cx, formatDate, formatTime, ReasonModal, ScoreBar, StatusBadge } from './ui';

interface Props { guard: Guard; requests: ResubmitRequest[]; onContinue: () => void; onRequestEdit: (reason: string) => Promise<boolean> }

const STEPS = [
  ['draft', 'Fill in your details', 'Add your details, documents and two references, then send them.'],
  ['pending_approval', 'HR checks your application', 'HR reads your documents. This page changes as soon as they answer.'],
  ['marketplace', 'Companies can see you', 'You are approved. Security companies can call you for an interview.'],
  ['interviewing', 'Interview', 'A company has called you. The details are on this page.'],
  ['active', 'Start work', 'You are given a site, a supervisor and your equipment.'],
];

const ApplicantDashboard: React.FC<Props> = ({ guard, requests, onContinue, onRequestEdit }) => {
  const [asking, setAsking] = useState(false);
  const d: any = guard.dossier_data || {};
  const status = guard.status === 'submitted_application' ? 'pending_approval' : guard.status;
  const canEdit = status === 'draft' || status === 'improvement_required' || d.allow_edit;
  const at = STEPS.findIndex(([id]) => id === (status === 'improvement_required' ? 'draft' : status));
  const waiting = requests.find(r => r.status === 'pending'), refused = !waiting && requests[0]?.status === 'rejected';
  const notes = [...(d.hr_private_notes || [])].reverse();
  const when = d.interview_schedule;
  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <section className="ocean rounded-2xl p-5 sm:p-7">
        <h1 className="text-[1.75rem]">{guard.full_name}</h1>
        <p className="mt-1 text-lg">{status === 'improvement_required' ? 'HR asked you to change something.' : status === 'blacklisted' ? 'Your application has been stopped.' : canEdit ? 'Your application is not sent yet.' : STEPS[at]?.[1] || 'Application received'}</p>
        {canEdit && status !== 'blacklisted' && <button type="button" className="btn bg-white text-primary-dark mt-4 min-h-11!" onClick={onContinue}>{status === 'improvement_required' ? 'Make the changes' : 'Continue my application'}</button>}
      </section>
      {status === 'improvement_required' && d.improvement_reason && <section role="status" className="panel border-amber-400! p-5"><h2 className="text-xl">What to change</h2><p className="mt-1 whitespace-pre-wrap">{d.improvement_reason}</p></section>}
      {status === 'interviewing' && <section className="panel p-5"><h2 className="text-xl">Your interview</h2>
        {when?.date ? <p className="mt-1 text-lg">{formatDate(when.date)}, {formatTime(when.date)}, at {when.location || 'the company office'}</p> : <p className="mt-1">The company will tell you the day and place.</p>}
        {d.interviewer_notes && <p className="mt-1 whitespace-pre-wrap">{d.interviewer_notes}</p>}
        <p className="mt-3 text-slate-700">Bring your NIDA card, your original certificates and a passport photo. Arrive 15 minutes early.</p></section>}
      <section className="panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl">Progress</h2><div className="flex items-center gap-3"><span className="text-slate-600">Form filled in</span><ScoreBar value={guard.readiness_score} /></div></div>
        <ol className="mt-4">{STEPS.map(([id, title, text], i) => <li key={id} className="flex gap-4">
          <div className="flex flex-col items-center"><span className={cx('w-9 h-9 shrink-0 rounded-full border-2 grid place-items-center font-semibold', i < at ? 'bg-primary border-primary text-white' : i === at ? 'border-primary text-primary-dark' : 'border-slate-300 text-slate-600')}>{i < at ? <Check className="w-5 h-5" /> : i + 1}</span>{i < STEPS.length - 1 && <span className={cx('w-0.5 grow my-1', i < at ? 'bg-primary' : 'bg-slate-200')} />}</div>
          <div className="pb-5"><p className={cx('font-semibold pt-1.5', i > at && 'text-slate-600')}>{title}{i === at && <span className="sr-only"> (now)</span>}</p>{i === at && <p className="text-slate-700">{text}</p>}</div></li>)}</ol>
      </section>
      {notes.length > 0 && <section className="panel p-5"><h2 className="text-xl">Messages from HR</h2><ul className="divide-y divide-slate-200">{notes.map((n: any) => <li key={n.id} className="py-3"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-sm text-slate-600">{formatDate(n.created_at)}</p></li>)}</ul></section>}
      {!canEdit && status !== 'blacklisted' && <section className="panel p-5 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl">Need to change something?</h2><p className="text-slate-600">{waiting ? 'HR has your request. You will be able to edit once they allow it.' : refused ? 'HR did not allow your last request. You can ask again.' : 'Your application is locked while HR works on it.'}</p></div>
        {waiting ? <StatusBadge status="pending" /> : <button type="button" className="btn btn-secondary" onClick={() => setAsking(true)}>Ask to edit</button>}
      </section>}
      {asking && <ReasonModal title="Ask to edit" label="What do you need to change?" confirmLabel="Send to HR" onConfirm={onRequestEdit} onClose={() => setAsking(false)} />}
    </div>
  );
};
export default ApplicantDashboard;
