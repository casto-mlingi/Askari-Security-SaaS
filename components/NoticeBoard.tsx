import React from 'react';
import { Announcement, Guard } from '../types';
import { EmptyState, formatDate, formatTime, PageHeader } from './ui';

/** Messages from HR to this applicant first, then notices for everyone. */
const NoticeBoard: React.FC<{ guard: Guard; announcements: Announcement[] }> = ({ guard, announcements }) => {
  const d: any = guard.dossier_data || {}, notes = [...(d.hr_private_notes || [])].reverse(), when = d.interview_schedule;
  const interviewing = guard.status === 'interviewing';
  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <PageHeader title="Notices" />
      <section className="panel"><h2 className="text-xl px-5 pt-4 pb-3 border-b border-slate-200">For you</h2>
        {interviewing || notes.length ? <ul className="divide-y divide-slate-200">
          {interviewing && <li className="p-5 bg-blue-50"><h3 className="text-lg">You are called for an interview</h3>{when?.date && <p>{formatDate(when.date)}, {formatTime(when.date)}, at {when.location || 'the company office'}</p>}{d.interviewer_notes && <p className="mt-1.5">{d.interviewer_notes}</p>}</li>}
          {notes.map((n: any) => <li key={n.id} className="p-5"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-sm text-slate-600 mt-1">{formatDate(n.created_at)}</p></li>)}
        </ul> : <EmptyState title="No messages for you yet" hint="HR writes here about your application." />}
      </section>
      <section className="panel"><h2 className="text-xl px-5 pt-4 pb-3 border-b border-slate-200">For everyone</h2>
        {announcements.length ? <ul className="divide-y divide-slate-200">{announcements.map(a => <li key={a.id} className="p-5"><h3 className="text-lg">{a.title}</h3><p className="text-sm text-slate-600">{formatDate(a.created_at)}</p><p className="mt-1.5 whitespace-pre-wrap">{a.content}</p></li>)}</ul> : <EmptyState title="No notices" />}
      </section>
    </div>
  );
};
export default NoticeBoard;
