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
  remarks?: string;
  sourceRegistrationId?: string;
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
  recruiterId?: string;
  requirementId?: string;
  dateFrom?: string;
  dateTo?: string;
  stageField?: ProfileStageField;
  stageValue?: string;
  search?: string;
}
