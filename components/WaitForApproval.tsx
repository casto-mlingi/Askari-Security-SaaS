import React, { useMemo, useState } from 'react';
import { Guard, Profile, UserRole } from '../types';
import { api } from '../services/api';
import { ageFrom, formatDate, Initial, Modal, PageHeader, ScoreBar } from './ui';
import { Column, DataTable, FilterBar, useDataFilter } from './ui/filters';

interface WaitForApprovalProps {
  guards: Guard[];
  currentUser?: Profile | null;
  onOpenDossier?: (guard: Guard) => void;
  onApproved?: (guardId: string) => void;
  onRequestedEdit?: (guardId: string, note: string) => void;
  computeReadiness?: (g: Guard) => number;
}

const WaitForApproval: React.FC<WaitForApprovalProps> = ({ guards, currentUser, onOpenDossier, onApproved, onRequestedEdit, computeReadiness }) => {
  const isPrivileged = currentUser?.role === UserRole.SYSTEM_HR || currentUser?.role === UserRole.SUPER_ADMIN;
  const applicants = useMemo(() => {
    return guards.filter(g => ['submitted_application', 'pending_approval'].includes(String((g as any)?.status || '').toLowerCase()));
  }, [guards]);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedForEdit, setSelectedForEdit] = useState<Guard | null>(null);
  const [editNote, setEditNote] = useState('');
  // removed inline document preview from card; use View Dossier for full disclosure

  const handleApprove = async (g: Guard) => {
    try {
      const result = await api.patch(`/guards/${g.id}`, { status: 'marketplace', company_id: null });
      if (result?.data) {
        (window as any).showNotification?.('success', 'Approved to Marketplace.');
      } else {
        (window as any).showNotification?.('warning', 'Offline: approval saved locally.');
      }
      onApproved?.(g.id);
    } catch {
      (window as any).showNotification?.('error', 'Failed to approve.');
    }
  };

  const handleRequestEdit = async () => {
    const g = selectedForEdit;
    const note = editNote.trim();
    if (!g || !note) return;
    const hrNote = {
      id: `hrn-${Date.now()}`,
      author_id: currentUser?.id,
      note,
      created_at: new Date().toISOString()
    };
    try {
      await api.post('/resubmit-requests', {
        guard_id: g.id,
        company_id: currentUser?.company_id,
        reason: note,
        status: 'approved'
      });
      await api.patch(`/guards/${g.id}`, {
        status: 'draft',
        dossier_data: {
          ...(g.dossier_data || {}),
          allow_edit: true,
          hr_private_notes: [...(g.dossier_data?.hr_private_notes || []), hrNote]
        }
      });
      (window as any).showNotification?.('success', 'Edit requested and profile unlocked.');
      onRequestedEdit?.(g.id, note);
      setEditModalOpen(false);
      setSelectedForEdit(null);
      setEditNote('');
    } catch {
      (window as any).showNotification?.('error', 'Failed to request edit.');
    }
  };

  const readiness = (g: Guard) => (computeReadiness ? computeReadiness(g) : Number(g.readiness_score || 0));
  const f = useDataFilter<Guard>(applicants, {
    id: 'approvals',
    search: g => `${g.full_name} ${g.nida_number} ${g.phone || ''}`,
    facets: [
      { key: 'ready', label: 'Readiness', get: g => (readiness(g) >= 100 ? 'complete' : 'missing'), format: v => (v === 'complete' ? 'Complete' : 'Something missing') },
      { key: 'training', label: 'Training', get: g => (g.security_training?.length ? g.security_training : ['none']), format: v => ({ k9_handler: 'K-9 handler', fire_safety: 'Fire safety' } as Record<string, string>)[v] || 'None' },
    ],
    date: { label: 'Applied', get: g => g.created_at },
    sorts: [
      { key: 'applied', label: 'Date applied', get: g => g.created_at },
      { key: 'name', label: 'Name', get: g => g.full_name },
      { key: 'ready', label: 'Readiness', get: readiness, desc: true },
    ],
  });
  const columns: Column<Guard>[] = [
    { key: 'name', header: 'Applicant', sort: 'name', mobile: 'title', cell: g => <div className="flex items-center gap-3"><Initial name={g.full_name} /><div><button type="button" className="font-semibold text-left hover:text-primary hover:underline" onClick={() => onOpenDossier?.(g)}>{g.full_name}</button><p className="text-sm text-slate-600 tabular-nums whitespace-nowrap">{g.nida_number}</p></div></div> },
    { key: 'phone', header: 'Phone', cell: g => g.phone || 'Not given' },
    { key: 'age', header: 'Age', cell: g => ageFrom(g.dob) ?? 'Not given' },
    { key: 'ready', header: 'Readiness', sort: 'ready', cell: g => <ScoreBar value={readiness(g)} /> },
    { key: 'applied', header: 'Applied', sort: 'applied', cell: g => formatDate(g.created_at) },
    { key: 'actions', header: 'Actions', mobile: 'actions', align: 'right', cell: g => isPrivileged ? <div className="flex flex-wrap @min-[54rem]:flex-nowrap @min-[54rem]:justify-end gap-2">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSelectedForEdit(g); setEditModalOpen(true); }}>Request edit</button>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => handleApprove(g)}>Approve</button>
    </div> : null },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Wait for approval" description="Approving an applicant puts them in the marketplace for companies to hire." />
      <FilterBar f={f} placeholder="Search name, NIDA number or phone" />
      <DataTable f={f} columns={columns} rowKey={g => g.id} noun="applicants" emptyTitle="No applicants waiting" emptyHint="New applications appear here as soon as they are submitted." />
      {editModalOpen && selectedForEdit && (
        <Modal title="Request edit" description={`${selectedForEdit.full_name} will see this note and can change their application.`} onClose={() => setEditModalOpen(false)} footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setEditModalOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!editNote.trim()} onClick={handleRequestEdit}>Send and unlock</button>
        </>}>
          <label className="block"><span className="field-label">What needs to change?</span><textarea rows={4} className="field" value={editNote} onChange={e => setEditNote(e.target.value)} /></label>
        </Modal>
      )}
    </div>
  );
};

export default WaitForApproval;
