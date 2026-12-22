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
