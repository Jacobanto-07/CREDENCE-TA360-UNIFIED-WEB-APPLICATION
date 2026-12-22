import { JOB_DISTRIBUTION_API_URL } from '../config/jobDistributionConfig';
import { normalizeEndpointUrl } from '../utils/endpointUrl';
import type {
  CreateJobDistributionInput,
  JobDistributionRecord,
  JobDistributionStatus,
  PublicJobListing,
  UpdateJobDistributionInput,
} from '../types/jobDistribution';

export class JobDistributionApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'JobDistributionApiError';
    this.code = code;
  }
}

const EXISTING_TA360_ENDPOINT = normalizeEndpointUrl(
  import.meta.env?.VITE_APPS_SCRIPT_URL
);

async function postJobDistributionApi<T>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  if (!JOB_DISTRIBUTION_API_URL) {
    throw new JobDistributionApiError(
      'BACKEND_UNCONFIGURED',
      'Job Distribution endpoint is not configured. Set VITE_JOB_DISTRIBUTION_API_URL to your standalone Job Distribution Web App URL.'
    );
  }
  if (EXISTING_TA360_ENDPOINT && JOB_DISTRIBUTION_API_URL === EXISTING_TA360_ENDPOINT) {
    throw new JobDistributionApiError(
      'CONFIG_ERROR',
      'VITE_JOB_DISTRIBUTION_API_URL must point to the independent Job Distribution Apps Script Web App, not the existing TA360 endpoint.'
    );
  }

  let response: Response;
  try {
    response = await fetch(JOB_DISTRIBUTION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({ action, ...payload }),
    });
  } catch {
    throw new JobDistributionApiError(
      'NETWORK_ERROR',
      'Unable to reach the Job Distribution backend. Check your connection and try again.'
    );
  }

  const text = await response.text();
  if (!text) {
    throw new JobDistributionApiError(
      'INVALID_RESPONSE',
      'Job Distribution backend returned an empty response.'
    );
  }

  let parsed: {
    success?: boolean;
    data?: T;
    code?: string;
    message?: string;
  };

  try {
    parsed = JSON.parse(text) as {
      success?: boolean;
      data?: T;
      code?: string;
      message?: string;
    };
  } catch {
    throw new JobDistributionApiError(
      'BACKEND_UNAVAILABLE',
      'Job Distribution backend returned a non-JSON response. Verify the standalone Web App deployment and URL.'
    );
  }

  if (!response.ok || parsed.success !== true) {
    throw new JobDistributionApiError(
      parsed.code || 'JOB_DISTRIBUTION_ERROR',
      parsed.message || 'Job Distribution request failed.'
    );
  }

  return (parsed.data ?? (parsed as unknown as T)) as T;
}

function requireToken(token: string | null): string {
  if (!token) {
    throw new JobDistributionApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return token;
}

export async function fetchJobListings(token: string): Promise<JobDistributionRecord[]> {
  requireToken(token);
  const res = await postJobDistributionApi<{ jobs: JobDistributionRecord[] }>(
    'job.list',
    { token }
  );
  return Array.isArray(res.jobs) ? res.jobs : [];
}

export async function createJobListing(
  token: string,
  input: CreateJobDistributionInput
): Promise<JobDistributionRecord> {
  requireToken(token);
  const res = await postJobDistributionApi<{ job: JobDistributionRecord }>(
    'job.create',
    { token, job: input }
  );
  return res.job;
}

export async function updateJobListing(
  token: string,
  input: UpdateJobDistributionInput
): Promise<JobDistributionRecord> {
  requireToken(token);
  const res = await postJobDistributionApi<{ job: JobDistributionRecord }>(
    'job.update',
    { token, job: input }
  );
  return res.job;
}

export async function setJobListingStatus(
  token: string,
  jobId: string,
  status: JobDistributionStatus
): Promise<JobDistributionRecord> {
  requireToken(token);
  const res = await postJobDistributionApi<{ job: JobDistributionRecord }>(
    'job.setStatus',
    { token, jobId, status }
  );
  return res.job;
}

export async function deleteJobListing(
  token: string,
  jobId: string
): Promise<{ deleted: boolean; jobId: string }> {
  requireToken(token);
  return postJobDistributionApi<{ deleted: boolean; jobId: string }>(
    'job.delete',
    { token, jobId }
  );
}

export async function fetchPublicJobListing(slug: string): Promise<PublicJobListing> {
  const res = await postJobDistributionApi<{ job: PublicJobListing }>(
    'job.getPublic',
    { slug: slug.trim() }
  );
  return res.job;
}

export function isJobDistributionNotDeployedError(err: unknown): boolean {
  return (
    err instanceof JobDistributionApiError &&
    (err.code === 'BACKEND_UNCONFIGURED' ||
      err.code === 'UNKNOWN_ACTION' ||
      err.code === 'BACKEND_UNAVAILABLE')
  );
}
