import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type {
  CandidateOfferResponse,
  EmployeeOnboardingRecord,
  InterviewRecord,
  OfferAuditEntry,
  OfferRecord,
  OffersOnboardingWorkspace,
  OnboardingDocumentRecord,
  SaveOfferInput,
  UpsertDocumentInput,
  UpsertInterviewInput,
  UpsertOnboardingInput,
} from '../types/offersOnboarding';

function requireToken(token: string | null): string {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return token;
}

export async function fetchOffersOnboardingWorkspace(
  token: string,
  companyId?: string
): Promise<OffersOnboardingWorkspace> {
  requireToken(token);
  const payload: Record<string, unknown> = { token };
  if (companyId) {
    payload.companyId = companyId;
  }
  const res = await postAppsScriptTracker<OffersOnboardingWorkspace>(
    'tracker.offer.getWorkspace',
    payload
  );
  return {
    candidates: Array.isArray(res.candidates) ? res.candidates : [],
    requirements: Array.isArray(res.requirements) ? res.requirements : [],
    users: Array.isArray(res.users) ? res.users : [],
    interviews: Array.isArray(res.interviews) ? res.interviews : [],
    offers: Array.isArray(res.offers) ? res.offers : [],
    documents: Array.isArray(res.documents) ? res.documents : [],
    onboarding: Array.isArray(res.onboarding) ? res.onboarding : [],
    auditHistory: Array.isArray(res.auditHistory) ? res.auditHistory : [],
    companyBranding: res.companyBranding ?? {
      companyName: 'Credence Bright Labs',
      companyAddress: '',
      companyEmail: '',
      signatoryName: 'Talent Acquisition & HR',
      signatoryTitle: 'Human Resources',
    },
  };
}

export async function upsertInterviewRecord(
  token: string,
  interview: UpsertInterviewInput
): Promise<InterviewRecord> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ interview: InterviewRecord }>(
    'tracker.interview.upsert',
    { token, interview }
  );
  return res.interview;
}

export async function saveOfferRecord(
  token: string,
  offer: SaveOfferInput
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.save',
    { token, offer }
  );
}

export async function submitOfferForApproval(
  token: string,
  offerId: string,
  notes?: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.submitForApproval',
    { token, offerId, notes }
  );
}

export async function approveOffer(
  token: string,
  offerId: string,
  notes?: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.approve',
    { token, offerId, notes }
  );
}

export async function rejectOffer(
  token: string,
  offerId: string,
  notes: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.reject',
    { token, offerId, notes }
  );
}

export async function generateOfferLetterPdf(
  token: string,
  offerId: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.generatePdf',
    { token, offerId }
  );
}

export async function markOfferAsSent(
  token: string,
  offerId: string,
  notes?: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.markSent',
    { token, offerId, notes }
  );
}

export async function recordCandidateOfferResponse(
  token: string,
  offerId: string,
  candidateResponse: CandidateOfferResponse,
  notes?: string
): Promise<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }> {
  requireToken(token);
  return postAppsScriptTracker<{ offer: OfferRecord; auditHistory: OfferAuditEntry[] }>(
    'tracker.offer.recordResponse',
    { token, offerId, candidateResponse, notes }
  );
}

export async function upsertOnboardingDocument(
  token: string,
  document: UpsertDocumentInput
): Promise<OnboardingDocumentRecord> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ document: OnboardingDocumentRecord }>(
    'tracker.doc.upsert',
    { token, document }
  );
  return res.document;
}

export async function upsertEmployeeOnboarding(
  token: string,
  onboarding: UpsertOnboardingInput
): Promise<EmployeeOnboardingRecord> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ onboarding: EmployeeOnboardingRecord }>(
    'tracker.onboarding.upsert',
    { token, onboarding }
  );
  return res.onboarding;
}

export function isOffersModuleNotDeployedError(err: unknown): boolean {
  return (
    err instanceof TrackerApiError &&
    (err.code === 'UNKNOWN_ACTION' || err.code === 'BACKEND_UNAVAILABLE')
  );
}
