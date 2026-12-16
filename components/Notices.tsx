import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Announcement, Company } from '../types';
import { ConfirmModal, formatDate, Modal, PageHeader } from './ui';
import { exportCsv, FilterBar, FilteredList, useDataFilter } from './ui/filters';

const CAN_POST = ['super_admin', 'system_hr', 'company_admin', 'hr_officer', 'operations_manager', 'control_room'];

const Notices: React.FC<{ notices: Announcement[]; companies: Company[]; role: string; onPost: (title: string, content: string, company?: string) => Promise<boolean>; onDelete: (id: string) => void }> = ({ notices, companies, role, onPost, onDelete }) => {
  const [writing, setWriting] = useState(false);
  const [removing, setRemoving] = useState<Announcement | null>(null);
  const [v, setV] = useState({ title: '', content: '', company: '' });
  const [busy, setBusy] = useState(false);
  const all = role === 'super_admin' || role === 'system_hr', canPost = CAN_POST.includes(role);
  const to = (a: Announcement) => (a.company_id ? companies.find(c => c.id === a.company_id)?.name || 'Your company' : 'Every company');
  const f = useDataFilter<Announcement>(notices, { id: 'notices', pageSize: 12, search: a => `${a.title} ${a.content} ${a.author_name || ''}`, facets: all ? [{ key: 'to', label: 'Sent to', get: to }] : [], date: { label: 'Posted', get: a => a.created_at }, sorts: [{ key: 'date', label: 'Newest', desc: true, get: a => a.created_at }] });
  return (
    <div className="space-y-5">
      <PageHeader title="Notices" description="Guards read these in the app and by USSD.">{canPost && <button type="button" className="btn btn-primary" onClick={() => setWriting(true)}><Plus className="w-4 h-4" />Write a notice</button>}</PageHeader>
      <FilterBar f={f} placeholder="Search notices" onExport={() => exportCsv('notices', ['Title', 'Posted', 'By', 'Sent to', 'Notice'], f.filtered.map(a => [a.title, formatDate(a.created_at), a.author_name, to(a), a.content]))} />
      <FilteredList f={f} noun="notices" emptyTitle="No notices yet" emptyHint={canPost ? 'Write the first one for your guards and staff.' : 'Notices from the office appear here.'}>
        <ul className="panel divide-y divide-slate-200">{f.rows.map(a => <li key={a.id} className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-4"><div><h2 className="text-lg">{a.title}</h2><p className="text-[15px] text-slate-600">{formatDate(a.created_at)}{a.author_name ? `, ${a.author_name}` : ''}, to {to(a)}</p></div>{canPost && (all || a.company_id) && <button type="button" className="btn btn-ghost btn-sm text-red-700!" onClick={() => setRemoving(a)}>Delete</button>}</div>
          <p className="mt-2 whitespace-pre-wrap max-w-prose">{a.content}</p></li>)}</ul>
      </FilteredList>
      {writing && <Modal title="Write a notice" onClose={() => setWriting(false)} footer={<><button type="button" className="btn btn-secondary" onClick={() => setWriting(false)}>Cancel</button><button type="submit" form="notice" className="btn btn-primary" disabled={busy}>Post notice</button></>}>
        <form id="notice" className="space-y-4" onSubmit={async e => { e.preventDefault(); setBusy(true); const ok = await onPost(v.title, v.content, v.company || undefined); setBusy(false); if (ok) { setWriting(false); setV({ title: '', content: '', company: '' }); } }}>
          {all && <label className="block"><span className="field-label">Send to</span><select className="field" value={v.company} onChange={e => setV({ ...v, company: e.target.value })}><option value="">Every company</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label className="block"><span className="field-label">Title</span><input required maxLength={150} className="field" value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
          <label className="block"><span className="field-label">Notice</span><textarea required rows={6} maxLength={5000} className="field" value={v.content} onChange={e => setV({ ...v, content: e.target.value })} /></label>
          <p className="text-slate-600">On USSD only the first 170 letters fit, so put the important part first.</p>
        </form></Modal>}
      {removing && <ConfirmModal title="Delete this notice?" body={`“${removing.title}” disappears for everyone.`} confirmLabel="Delete notice" onConfirm={() => onDelete(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
  );
};
export default Notices;
