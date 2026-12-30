import type { ResumeAttachment } from './registration';

export type ShortlistStatus = 'Pending' | 'Shortlisted' | 'Rejected';
export type InterviewStatus = 'Pending' | 'Interviewed' | 'Not Interviewed';
export type SelectionStatus = 'Pending' | 'Selected' | 'Not Selected';
export type OfferStatus = 'Pending' | 'Offered' | 'Not Offered';

export type ProfileStageField =
  | 'shortlistStatus'
  | 'interviewStatus'
  | 'selectionStatus'
  | 'offerStatus'
  | 'doj';

export interface ProfileSubmission {
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  candidateName: string;
  mobile: string;
  email: string;
  totalExperience: string;
  currentCompany: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  resumeFileName: string;
  resumeFileId: string;
  resumeUrl: string;
  remarks: string;
  shortlistStatus: ShortlistStatus;
  interviewStatus: InterviewStatus;
  selectionStatus: SelectionStatus;
  offerStatus: OfferStatus;
  doj: string; // YYYY-MM-DD or ''
  sourceRegistrationId: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  location?: string;
  candidateId?: string;
}

export interface ProfileStageHistoryEntry {
  historyId: string;
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  field: ProfileStageField | string;
  previousValue: string;
  newValue: string;
  changedAt: string;
  changedBy: string;
  notes: string;
}

export interface ProfileStageCounts {
  totalSubmitted: number;
  shortlisted: number;
  rejected: number;
  interviewed: number;
  selected: number;
  offered: number;
  joined: number;
}

export interface RecruiterProfileSummaryRow extends ProfileStageCounts {
  recruiterId: string;
}

export interface RequirementProfileSummaryRow extends ProfileStageCounts {
  requirementId: string;
}

export interface SubmissionTrackingRow extends ProfileStageCounts {
  date: string;
  latestSubmissionAt: string;
  recruiterId: string;
}

export interface ProfileSummaryResult {
  totals: ProfileStageCounts;
  byRecruiter: RecruiterProfileSummaryRow[];
  byRequirement: RequirementProfileSummaryRow[];
  trackingRows: SubmissionTrackingRow[];
}

export interface CreateProfileSubmissionInput {
  requirementId: string;
  recruiterId?: string;
  candidateName: string;
  mobile: string;
  email: string;
  totalExperience: string;
  currentCompany: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  location?: string;
  remarks?: string;
  sourceRegistrationId?: string;
  candidateId?: string;
  resume?: ResumeAttachment;
}

export interface UpdateProfileSubmissionInput {
  submissionId: string;
  candidateName?: string;
  mobile?: string;
  email?: string;
  totalExperience?: string;
  currentCompany?: string;
  currentCtc?: string;
  expectedCtc?: string;
  noticePeriod?: string;
  location?: string;
  remarks?: string;
  resume?: ResumeAttachment;
}

export interface UpdateProfileStageInput {
  submissionId: string;
  shortlistStatus?: ShortlistStatus;
  interviewStatus?: InterviewStatus;
  selectionStatus?: SelectionStatus;
  offerStatus?: OfferStatus;
  doj?: string;
  notes?: string;
}

export interface ProfileListFilters {
  companyId?: string;
  recruiterId?: string;
  requirementId?: string;
  dateFrom?: string;
  dateTo?: string;
  location?: string;
  stageField?: ProfileStageField;
  stageValue?: string;
  search?: string;
}

export type CandidateMatchMode = 'keyword' | 'jd';

export type CandidateMatchSortBy = 'relevance' | 'experience';

export type ResumeExtractionStatus =
  | 'ok'
  | 'missing'
  | 'unreadable'
  | 'unsupported'
  | 'needs_drive_api';

export interface ResumeExtractionSummary {
  totalCandidates: number;
  extractedOk: number;
  cachedHits: number;
  reprocessed: number;
  missingResume: number;
  unreadable: number;
  unsupported: number;
  needsDriveApi: number;
}

export interface CandidateMatchResultItem {
  submissionId: string;
  requirementId: string;
  requirementTitle: string;
  candidateName: string;
  email: string;
  mobile: string;
  location: string;
  totalExperience: string;
  currentCompany: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  resumeFileName: string;
  resumeFileId: string;
  resumeUrl: string;
  extractionStatus: ResumeExtractionStatus | string;
  matchScore: number;
  matchingSkills: string[];
  missingOrUnverifiedSkills: string[];
  explanation: string;
  supportingEvidence: string[];
  matchedEducation?: string;
  matchedLocation?: string;
  matchedCompanies?: string[];
}

export interface CandidateMatchRequest {
  mode: CandidateMatchMode;
  query: string;
  companyId?: string;
  requirementId?: string;
  refreshCache?: boolean;
  limit?: number;
}

export interface CandidateMatchResponse {
  mode: CandidateMatchMode;
  query: string;
  requirementId: string | null;
  matches: CandidateMatchResultItem[];
  extractionSummary: ResumeExtractionSummary;
  totalEvaluated: number;
  disclaimer: string;
  scope?: 'all' | 'recruiter';
}

export type PoolConsentStatus = 'Pending' | 'Granted' | 'Revoked';
export type PoolVisibilityStatus = 'Restricted' | 'Shared' | 'Withdrawn';

export interface SharedPoolCandidate {
  candidateId: string;
  fullName: string;
  email: string;
  mobile: string;
  totalExperience: string;
  currentCompany: string;
  currentDesignation: string;
  location: string;
  resumeFileName: string;
  hasResume: boolean;
  poolVisibility: PoolVisibilityStatus;
  poolConsentStatus: PoolConsentStatus;
  alreadySubmittedByYourCompany: boolean;
  updatedAt: string;
  consentSource?: string;
  consentRecordedAt?: string;
  consentUpdatedAt?: string;
  sourceType?: string;
  createdAt?: string;
}

export interface SharedPoolSearchResult {
  candidates: SharedPoolCandidate[];
  total: number;
  truncated: boolean;
}

export interface SharedPoolResumeDownload {
  candidateId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64Content: string;
}

export interface SelectPoolCandidateInput {
  candidateId: string;
  requirementId: string;
  recruiterId?: string;
  currentCtc?: string;
  expectedCtc?: string;
  noticePeriod?: string;
  location?: string;
  remarks?: string;
}

export interface PoolAccessLogEntry {
  logId: string;
  candidateId: string;
  action: string;
  actorUserId: string;
  actorCompanyId: string;
  actorRole: string;
  details: string;
  createdAt: string;
}

