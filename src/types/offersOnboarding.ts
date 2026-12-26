import type { ProfileSubmission } from './profileSubmission';
import type { HiringRequirement } from './tracker';

export type InterviewResult = 'Pending' | 'Pass' | 'Fail' | 'On Hold';
export type OverallSelectionStatus = 'Pending' | 'Selected' | 'Not Selected';
export type OfferEmploymentType = 'Full-Time' | 'Part-Time' | 'Contract' | 'Internship';
export type OfferWorkflowStatus =
  | 'Draft'
  | 'Pending Approval'
  | 'Approved'
  | 'Sent'
  | 'Accepted'
  | 'Rejected';
export type CandidateOfferResponse = 'Awaiting Response' | 'Accepted' | 'Rejected';

export type OnboardingDocumentType =
  | 'Government ID proof'
  | 'Address proof'
  | 'Education certificates'
  | 'Previous employment documents'
  | 'Passport-size photograph'
  | 'Other required documents';

export type OnboardingDocumentStatus = 'Pending' | 'Submitted' | 'Verified' | 'Rejected';

export type EmployeeOnboardingStatus =
  | 'Pending'
  | 'In Progress'
  | 'Completed'
  | 'Joined'
  | 'Not Joined';

export type HiringPipelineStageKey =
  | 'selected'
  | 'offer_approval'
  | 'offer_generated'
  | 'candidate_accepts'
  | 'document_collection'
  | 'employee_onboarding'
  | 'joined';

export interface InterviewRecord {
  interviewId: string;
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  interviewRound: string;
  interviewDate: string;
  interviewer: string;
  interviewFeedback: string;
  interviewResult: InterviewResult;
  overallSelectionStatus: OverallSelectionStatus;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface OfferRecord {
  offerId: string;
  offerNumber: string;
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  offerVersion: number;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  appliedPosition: string;
  designation: string;
  department: string;
  employmentType: OfferEmploymentType;
  offeredCtc: string;
  salaryStructure: string;
  joiningDate: string;
  offerStatus: OfferWorkflowStatus;
  candidateResponse: CandidateOfferResponse;
  approvalNotes: string;
  approvedBy: string;
  approvedAt: string;
  sentAt: string;
  responseAt: string;
  pdfFileName: string;
  pdfFileId: string;
  pdfUrl: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface OfferAuditEntry {
  historyId: string;
  offerId: string;
  submissionId: string;
  offerVersion: number;
  field: string;
  previousValue: string;
  newValue: string;
  changedAt: string;
  changedBy: string;
  notes: string;
}

export interface OnboardingDocumentRecord {
  documentId: string;
  offerId: string;
  submissionId: string;
  recruiterId: string;
  documentType: OnboardingDocumentType;
  documentLabel: string;
  status: OnboardingDocumentStatus;
  fileName: string;
  fileId: string;
  fileUrl: string;
  mimeType: string;
  notes: string;
  verifiedBy: string;
  verifiedAt: string;
  uploadedAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface EmployeeOnboardingRecord {
  onboardingId: string;
  offerId: string;
  submissionId: string;
  recruiterId: string;
  employeeName: string;
  employeeId: string;
  designation: string;
  department: string;
  reportingManager: string;
  joiningDate: string;
  actualJoiningDate: string;
  onboardingStatus: EmployeeOnboardingStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CompanyBrandingInfo {
  companyName: string;
  companyAddress: string;
  companyEmail: string;
  signatoryName: string;
  signatoryTitle: string;
}

export interface DirectoryUserItem {
  userId: string;
  name: string;
  role: string;
  status: string;
}

export interface OffersOnboardingWorkspace {
  candidates: ProfileSubmission[];
  requirements: HiringRequirement[];
  users: DirectoryUserItem[];
  interviews: InterviewRecord[];
  offers: OfferRecord[];
  documents: OnboardingDocumentRecord[];
  onboarding: EmployeeOnboardingRecord[];
  auditHistory: OfferAuditEntry[];
  companyBranding: CompanyBrandingInfo;
}

export interface DocumentUploadAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64Content: string;
}

export interface UpsertInterviewInput {
  interviewId?: string;
  submissionId: string;
  interviewRound: string;
  interviewDate: string;
  interviewer: string;
  interviewFeedback: string;
  interviewResult: InterviewResult;
  overallSelectionStatus: OverallSelectionStatus;
}

export interface SaveOfferInput {
  offerId?: string;
  submissionId: string;
  offerVersion: number;
  designation: string;
  department: string;
  employmentType: OfferEmploymentType;
  offeredCtc: string;
  salaryStructure: string;
  joiningDate: string;
  approvalNotes?: string;
  submitForApproval?: boolean;
}

export interface UpsertDocumentInput {
  documentId?: string;
  offerId: string;
  submissionId: string;
  documentType: OnboardingDocumentType;
  documentLabel?: string;
  status: OnboardingDocumentStatus;
  notes?: string;
  file?: DocumentUploadAttachment;
}

export interface UpsertOnboardingInput {
  offerId: string;
  submissionId: string;
  employeeName: string;
  employeeId?: string;
  designation: string;
  department: string;
  reportingManager?: string;
  joiningDate: string;
  actualJoiningDate?: string;
  onboardingStatus: EmployeeOnboardingStatus;
  notes?: string;
}

export interface OffersOnboardingRow {
  candidate: ProfileSubmission;
  requirementTitle: string;
  recruiterName: string;
  interviews: InterviewRecord[];
  latestInterview: InterviewRecord | null;
  offers: OfferRecord[];
  latestOffer: OfferRecord | null;
  documents: OnboardingDocumentRecord[];
  onboarding: EmployeeOnboardingRecord | null;
  stageKey: HiringPipelineStageKey;
  stageLabel: string;
  isSelected: boolean;
  isAccepted: boolean;
  isDocsComplete: boolean;
  pendingDocsCount: number;
}

export interface OffersOnboardingSummary {
  pendingOfferApprovals: number;
  offersSent: number;
  offersAccepted: number;
  offersRejected: number;
  documentsPending: number;
  expectedJoiners: number;
  joinedEmployees: number;
}
