export type JobDistributionStatus = 'Draft' | 'Published' | 'Unpublished';

export type JobWorkMode = 'On-site' | 'Hybrid' | 'Remote';

export type JobEmploymentType =
  | 'FULL_TIME'
  | 'PART_TIME'
  | 'CONTRACTOR'
  | 'TEMPORARY'
  | 'INTERN'
  | 'OTHER';

export interface PublicJobListing {
  jobId: string;
  slug: string;
  companyName: string;
  jobTitle: string;
  location: string;
  workMode: JobWorkMode;
  employmentType: JobEmploymentType;
  experience: string;
  salary: string;
  skills: string;
  jobDescription: string;
  companyWebsite: string;
  companyId: string;
  validThrough: string;
  publishedAt: string;
  updatedAt: string;
}

export interface JobDistributionRecord extends PublicJobListing {
  status: JobDistributionStatus;
  createdAt: string;
  updatedBy: string;
}

export interface CreateJobDistributionInput {
  companyName: string;
  jobTitle: string;
  location: string;
  workMode?: JobWorkMode;
  employmentType?: JobEmploymentType;
  experience: string;
  salary?: string;
  skills: string;
  jobDescription: string;
  companyWebsite?: string;
  companyId?: string;
  validThrough?: string;
  status?: JobDistributionStatus;
}

export interface UpdateJobDistributionInput extends CreateJobDistributionInput {
  jobId: string;
}

export interface JobApplicationResumePayload {
  fileName: string;
  mimeType: string;
  base64Data: string;
  sizeBytes: number;
}

export interface SubmitJobApplicationInput {
  jobId: string;
  companyId: string;
  fullName: string;
  email: string;
  mobile: string;
  currentLocation: string;
  totalExperience: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  clientRequestId: string;
  resume?: JobApplicationResumePayload;
}

export interface SubmitJobApplicationResult {
  applicationId: string;
  jobId: string;
  jobTitle: string;
  appliedAt: string;
  duplicate?: boolean;
}

export interface JobApplicationRecord {
  applicationId: string;
  jobId: string;
  jobTitle: string;
  companyId: string;
  companyName: string;
  fullName: string;
  email: string;
  mobile: string;
  currentLocation: string;
  totalExperience: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  resumeFileName: string;
  resumeFileId: string;
  resumeUrl: string;
  appliedAt: string;
}
