import type {
  CandidateOfferResponse,
  DocumentUploadAttachment,
  EmployeeOnboardingRecord,
  EmployeeOnboardingStatus,
  HiringPipelineStageKey,
  InterviewRecord,
  InterviewResult,
  OfferEmploymentType,
  OfferRecord,
  OfferWorkflowStatus,
  OffersOnboardingRow,
  OffersOnboardingSummary,
  OffersOnboardingWorkspace,
  OnboardingDocumentRecord,
  OnboardingDocumentStatus,
  OnboardingDocumentType,
  OverallSelectionStatus,
} from '../types/offersOnboarding';

export const WORKFLOW_STAGES: Array<{ key: HiringPipelineStageKey; label: string; shortLabel: string }> = [
  { key: 'selected', label: 'Candidate Selected', shortLabel: 'Selected' },
  { key: 'offer_approval', label: 'Offer Approval', shortLabel: 'Approval' },
  { key: 'offer_generated', label: 'Offer Letter Generated', shortLabel: 'PDF Generated' },
  { key: 'candidate_accepts', label: 'Candidate Accepts', shortLabel: 'Accepted' },
  { key: 'document_collection', label: 'Document Collection', shortLabel: 'Documents' },
  { key: 'employee_onboarding', label: 'Employee Onboarding', shortLabel: 'Onboarding' },
  { key: 'joined', label: 'Joined', shortLabel: 'Joined' },
];

export const INTERVIEW_RESULT_OPTIONS: InterviewResult[] = ['Pending', 'Pass', 'Fail', 'On Hold'];
export const SELECTION_RESULT_OPTIONS: OverallSelectionStatus[] = ['Pending', 'Selected', 'Not Selected'];
export const EMPLOYMENT_TYPE_OPTIONS: OfferEmploymentType[] = [
  'Full-Time',
  'Part-Time',
  'Contract',
  'Internship',
];
export const OFFER_STATUS_OPTIONS: OfferWorkflowStatus[] = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Sent',
  'Accepted',
  'Rejected',
];
export const CANDIDATE_RESPONSE_OPTIONS: CandidateOfferResponse[] = [
  'Awaiting Response',
  'Accepted',
  'Rejected',
];

export const DOCUMENT_TYPE_OPTIONS: OnboardingDocumentType[] = [
  'Government ID proof',
  'Address proof',
  'Education certificates',
  'Previous employment documents',
  'Passport-size photograph',
  'Other required documents',
];

export const REQUIRED_DOCUMENT_TYPES: OnboardingDocumentType[] = [
  'Government ID proof',
  'Address proof',
  'Education certificates',
  'Previous employment documents',
  'Passport-size photograph',
];

export const DOCUMENT_STATUS_OPTIONS: OnboardingDocumentStatus[] = [
  'Pending',
  'Submitted',
  'Verified',
  'Rejected',
];

export const ONBOARDING_STATUS_OPTIONS: EmployeeOnboardingStatus[] = [
  'Pending',
  'In Progress',
  'Completed',
  'Joined',
  'Not Joined',
];

export const ONBOARDING_DOC_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_DOC_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx'];
const EXT_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function validateOnboardingDocumentFile(file: File): string | null {
  const name = file.name.trim().toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  if (!ALLOWED_DOC_EXTENSIONS.includes(ext)) {
    return 'Allowed formats: PDF, PNG, JPG, JPEG, DOC, or DOCX.';
  }
  if (file.size === 0) {
    return 'The selected file is empty.';
  }
  if (file.size > ONBOARDING_DOC_MAX_BYTES) {
    return `File exceeds the 2 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB selected).`;
  }
  return null;
}

export function readFileAsDocumentAttachment(file: File): Promise<DocumentUploadAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Unable to read the selected file.'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      const base64Content = commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result;
      if (!base64Content) {
        reject(new Error('Selected file appears empty or unreadable.'));
        return;
      }
      const lower = file.name.trim().toLowerCase();
      const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
      resolve({
        fileName: file.name,
        mimeType: file.type && file.type !== 'application/octet-stream' ? file.type : (EXT_TO_MIME[ext] ?? 'application/octet-stream'),
        sizeBytes: file.size,
        base64Content,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export function getOfferStatusBadgeClass(status: string): string {
  switch (status) {
    case 'Approved':
    case 'Accepted':
    case 'Verified':
    case 'Completed':
    case 'Joined':
    case 'Selected':
    case 'Pass':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Sent':
    case 'Submitted':
    case 'In Progress':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'Pending Approval':
    case 'Awaiting Response':
    case 'On Hold':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Rejected':
    case 'Not Selected':
    case 'Not Joined':
    case 'Fail':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function getWorkflowStageIndex(stageKey: HiringPipelineStageKey): number {
  const idx = WORKFLOW_STAGES.findIndex((s) => s.key === stageKey);
  return idx >= 0 ? idx : 0;
}

export function resolveCandidateWorkflowStage(params: {
  isSelected: boolean;
  latestOffer: OfferRecord | null;
  documents: OnboardingDocumentRecord[];
  onboarding: EmployeeOnboardingRecord | null;
}): { stageKey: HiringPipelineStageKey; stageLabel: string } {
  const { latestOffer, documents, onboarding } = params;

  if (onboarding?.onboardingStatus === 'Joined') {
    return { stageKey: 'joined', stageLabel: 'Joined' };
  }
  if (onboarding) {
    return { stageKey: 'employee_onboarding', stageLabel: 'Employee Onboarding' };
  }
  if (latestOffer && (latestOffer.offerStatus === 'Accepted' || latestOffer.candidateResponse === 'Accepted')) {
    const verifiedTypes = new Set(
      documents.filter((d) => d.status === 'Verified').map((d) => d.documentType)
    );
    const hasAllRequired = REQUIRED_DOCUMENT_TYPES.every((t) => verifiedTypes.has(t));
    if (hasAllRequired) {
      return { stageKey: 'employee_onboarding', stageLabel: 'Employee Onboarding' };
    }
    return { stageKey: 'document_collection', stageLabel: 'Document Collection' };
  }
  if (latestOffer && latestOffer.offerStatus === 'Sent') {
    return { stageKey: 'candidate_accepts', stageLabel: 'Candidate Accepts' };
  }
  if (latestOffer && (latestOffer.pdfFileId || latestOffer.pdfUrl)) {
    return { stageKey: 'offer_generated', stageLabel: 'Offer Letter Generated' };
  }
  if (latestOffer) {
    return { stageKey: 'offer_approval', stageLabel: 'Offer Approval' };
  }
  return { stageKey: 'selected', stageLabel: 'Candidate Selected' };
}

export function buildOffersOnboardingRows(
  workspace: OffersOnboardingWorkspace
): OffersOnboardingRow[] {
  const reqTitleMap = new Map(
    workspace.requirements.map((r) => [r.requirementId, r.jobTitle || r.requirementId])
  );
  const userNameMap = new Map(
    workspace.users.map((u) => [u.userId, u.name || u.userId])
  );

  const interviewsBySub = new Map<string, InterviewRecord[]>();
  for (const item of workspace.interviews) {
    const list = interviewsBySub.get(item.submissionId) ?? [];
    list.push(item);
    interviewsBySub.set(item.submissionId, list);
  }

  const offersBySub = new Map<string, OfferRecord[]>();
  for (const offer of workspace.offers) {
    const list = offersBySub.get(offer.submissionId) ?? [];
    list.push(offer);
    offersBySub.set(offer.submissionId, list);
  }

  const docsByOffer = new Map<string, OnboardingDocumentRecord[]>();
  for (const doc of workspace.documents) {
    const list = docsByOffer.get(doc.offerId) ?? [];
    list.push(doc);
    docsByOffer.set(doc.offerId, list);
  }

  const onboardingBySub = new Map<string, EmployeeOnboardingRecord>();
  for (const onb of workspace.onboarding) {
    onboardingBySub.set(onb.submissionId, onb);
  }

  const rows: OffersOnboardingRow[] = [];

  for (const candidate of workspace.candidates) {
    const candInterviews = (interviewsBySub.get(candidate.submissionId) ?? []).sort((a, b) =>
      String(b.interviewDate || b.updatedAt).localeCompare(String(a.interviewDate || a.updatedAt))
    );
    const candOffers = (offersBySub.get(candidate.submissionId) ?? []).sort((a, b) => {
      if (b.offerVersion !== a.offerVersion) return b.offerVersion - a.offerVersion;
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
    const latestOffer = candOffers[0] ?? null;
    const latestInterview = candInterviews[0] ?? null;
    const offerDocs = latestOffer ? (docsByOffer.get(latestOffer.offerId) ?? []) : [];
    const onboarding = onboardingBySub.get(candidate.submissionId) ?? null;

    const isSelected =
      candidate.selectionStatus === 'Selected' ||
      candInterviews.some((i) => i.overallSelectionStatus === 'Selected');
    const isAccepted =
      Boolean(latestOffer) &&
      (latestOffer!.offerStatus === 'Accepted' || latestOffer!.candidateResponse === 'Accepted');

    const verifiedTypes = new Set(
      offerDocs.filter((d) => d.status === 'Verified').map((d) => d.documentType)
    );
    const pendingDocsCount = isAccepted
      ? REQUIRED_DOCUMENT_TYPES.filter((t) => !verifiedTypes.has(t)).length
      : 0;
    const isDocsComplete = isAccepted && pendingDocsCount === 0;

    const { stageKey, stageLabel } = resolveCandidateWorkflowStage({
      isSelected,
      latestOffer,
      documents: offerDocs,
      onboarding,
    });

    rows.push({
      candidate,
      requirementTitle: reqTitleMap.get(candidate.requirementId) ?? candidate.requirementId,
      recruiterName: userNameMap.get(candidate.recruiterId) ?? candidate.recruiterId,
      interviews: candInterviews,
      latestInterview,
      offers: candOffers,
      latestOffer,
      documents: offerDocs,
      onboarding,
      stageKey,
      stageLabel,
      isSelected,
      isAccepted,
      isDocsComplete,
      pendingDocsCount,
    });
  }

  // Prioritize active offer/onboarding candidates, then selected, then others by newest updated
  rows.sort((a, b) => {
    const score = (r: OffersOnboardingRow) => {
      if (r.onboarding) return 4;
      if (r.latestOffer) return 3;
      if (r.isSelected) return 2;
      if (r.interviews.length > 0) return 1;
      return 0;
    };
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return String(b.candidate.updatedAt || b.candidate.createdAt).localeCompare(
      String(a.candidate.updatedAt || a.candidate.createdAt)
    );
  });

  return rows;
}

export function computeOffersOnboardingSummary(
  rows: OffersOnboardingRow[]
): OffersOnboardingSummary {
  let pendingOfferApprovals = 0;
  let offersSent = 0;
  let offersAccepted = 0;
  let offersRejected = 0;
  let documentsPending = 0;
  let expectedJoiners = 0;
  let joinedEmployees = 0;

  for (const row of rows) {
    const offer = row.latestOffer;
    if (offer) {
      if (offer.offerStatus === 'Pending Approval') pendingOfferApprovals += 1;
      if (offer.offerStatus === 'Sent') offersSent += 1;
      if (offer.offerStatus === 'Accepted' || offer.candidateResponse === 'Accepted') {
        offersAccepted += 1;
      }
      if (offer.offerStatus === 'Rejected' || offer.candidateResponse === 'Rejected') {
        offersRejected += 1;
      }
    }
    if (row.isAccepted && row.pendingDocsCount > 0 && row.onboarding?.onboardingStatus !== 'Joined') {
      documentsPending += 1;
    }
    if (row.onboarding?.onboardingStatus === 'Joined') {
      joinedEmployees += 1;
    } else if (
      row.isAccepted &&
      row.onboarding?.onboardingStatus !== 'Not Joined'
    ) {
      expectedJoiners += 1;
    }
  }

  return {
    pendingOfferApprovals,
    offersSent,
    offersAccepted,
    offersRejected,
    documentsPending,
    expectedJoiners,
    joinedEmployees,
  };
}

export function isValidSafeUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getOfferDownloadUrl(
  pdfUrl: string | null | undefined,
  pdfFileId: string | null | undefined
): string | null {
  const safeId = String(pdfFileId || '').trim();
  if (safeId && /^[A-Za-z0-9_-]{10,120}$/.test(safeId)) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(safeId)}`;
  }
  return isValidSafeUrl(pdfUrl) ? String(pdfUrl).trim() : null;
}
