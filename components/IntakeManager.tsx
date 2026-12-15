import React, { useState } from 'react';
import { GuardWizard } from './GuardWizard';
import BulkImport from './BulkImport';
import VettingWorkflow from './VettingWorkflow';
import { DisciplinaryCode, Guard, IncidentReport, Profile, Site, UserRole } from '../types';
import { PageHeader, Tabs } from './ui';

interface IntakeManagerProps {
  guards: Guard[];
  userRole: UserRole;
  onComplete: (guard: Guard) => void;
  onImported?: () => void;
  /** Editing one existing record: an applicant's own form, or a guard HR has opened. */
  isApplicantFlow?: boolean;
  applicantData?: Guard;
  sites?: Site[];
  profiles?: Profile[];
  companies?: { id: string; name: string; address?: string }[];
  incidents?: IncidentReport[];
  disciplinaryCodes?: DisciplinaryCode[];
  onLock?: (guardId: string, companyId: string, notes: string, schedule?: { date: string; location: string }) => Promise<boolean>;
  onFinalize?: (guardId: string, result: 'pass' | 'fail' | 'blacklisted', terms?: any, reason?: string) => Promise<boolean>;
  currentUser?: Profile | null;
}

const IntakeManager: React.FC<IntakeManagerProps> = ({ guards, userRole, onComplete, onImported, isApplicantFlow = false, applicantData, sites = [], profiles = [], companies = [], incidents = [], disciplinaryCodes = [], onLock, onFinalize, currentUser }) => {
  const [tab, setTab] = useState<'manual' | 'bulk' | 'interviews'>('manual');
  const d: any = applicantData?.dossier_data || {};
  const applicant = String(userRole) === 'applicant';

  if (isApplicantFlow) {
    const open = !applicant || ['draft', 'improvement_required'].includes(String(applicantData?.status)) || !!d.allow_edit;
    return (
      <div className="max-w-5xl mx-auto space-y-5">
        <PageHeader title={applicant ? 'My application' : `Edit ${applicantData?.full_name}`} description={applicant ? (open ? 'Your answers are saved as you go. Send it when everything is filled in.' : 'Your application is with HR, so it is locked. Ask to edit it from the Status page.') : undefined} />
        {applicant && open && d.improvement_reason && <section role="status" className="panel border-amber-400! p-5"><h2 className="text-lg">HR asked you to change this</h2><p className="mt-1 whitespace-pre-wrap">{d.improvement_reason}</p></section>}
        <GuardWizard onComplete={onComplete} guards={guards} userRole={userRole} initialData={applicantData} isApplicantFlow={isApplicantFlow} isReadOnly={!open} />
      </div>
    );
  }
  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <PageHeader title="Intake" description="Register guards one at a time, or import a list." />
      <Tabs label="Intake section" value={tab} onChange={setTab} items={[{ id: 'manual', label: 'Register a guard' }, { id: 'bulk', label: 'Import a list' }, ...(userRole === UserRole.REG_OFFICER ? [{ id: 'interviews' as const, label: 'Interviews' }] : [])]} />
      {tab === 'manual' && <GuardWizard onComplete={onComplete} guards={guards} userRole={userRole} />}
      {tab === 'bulk' && <BulkImport onDone={() => onImported?.()} />}
      {tab === 'interviews' && <VettingWorkflow guards={guards} sites={sites} profiles={profiles} companies={companies} incidents={incidents} disciplinaryCodes={disciplinaryCodes} onLock={onLock || (async () => false)} onFinalize={onFinalize || (async () => false)} currentUser={currentUser} readOnly />}
    </div>
  );
};

export default IntakeManager;
