import { JOB_DISTRIBUTION_API_URL } from '../config/jobDistributionConfig';
import { APPS_SCRIPT_ENDPOINT } from '../config/registrationSchema';
import type {
  CreateJobDistributionInput,
  JobApplicationRecord,
  JobDistributionRecord,
  JobDistributionStatus,
  PublicJobListing,
  SubmitJobApplicationInput,
  SubmitJobApplicationResult,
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
  if (APPS_SCRIPT_ENDPOINT && JOB_DISTRIBUTION_API_URL === APPS_SCRIPT_ENDPOINT) {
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
  const res = await fetchJobListingsWithCounts(token);
  return res.jobs;
}

export async function fetchJobListingsWithCounts(
  token: string
): Promise<{
  jobs: JobDistributionRecord[];
  applicationCounts: Record<string, number>;
}> {
  requireToken(token);
  const res = await postJobDistributionApi<{
    jobs: JobDistributionRecord[];
    applicationCounts?: Record<string, number>;
  }>('job.list', { token });
  return {
    jobs: Array.isArray(res.jobs) ? res.jobs : [],
    applicationCounts:
      res.applicationCounts && typeof res.applicationCounts === 'object'
        ? res.applicationCounts
        : {},
  };
}

export async function fetchJobApplications(
  token: string,
  jobId?: string
): Promise<JobApplicationRecord[]> {
  requireToken(token);
  const res = await postJobDistributionApi<{ applications: JobApplicationRecord[] }>(
    'job.listApplications',
    jobId ? { token, jobId } : { token }
  );
  return Array.isArray(res.applications) ? res.applications : [];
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

function assertJobDistributionEndpointIsolated(): void {
  if (!JOB_DISTRIBUTION_API_URL) {
    throw new JobDistributionApiError(
      'BACKEND_UNCONFIGURED',
      'Job Distribution endpoint is not configured. Set VITE_JOB_DISTRIBUTION_API_URL to your standalone Job Distribution Web App URL.'
    );
  }
  if (APPS_SCRIPT_ENDPOINT && JOB_DISTRIBUTION_API_URL === APPS_SCRIPT_ENDPOINT) {
    throw new JobDistributionApiError(
      'CONFIG_ERROR',
      'VITE_JOB_DISTRIBUTION_API_URL must point to the independent Job Distribution Apps Script Web App, not the existing TA360 endpoint.'
    );
  }
}

export function submitJobApplication(
  application: SubmitJobApplicationInput,
  onUploadProgress?: (percent: number) => void
): Promise<SubmitJobApplicationResult> {
  try {
    assertJobDistributionEndpointIsolated();
  } catch (err) {
    return Promise.reject(err);
  }

  const body = JSON.stringify({
    action: 'job.apply',
    application,
  });

  return new Promise<SubmitJobApplicationResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', JOB_DISTRIBUTION_API_URL, true);
    xhr.setRequestHeader('Content-Type', 'text/plain;charset=utf-8');
    xhr.timeout = 60000;

    if (xhr.upload && onUploadProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
          onUploadProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      const text = xhr.responseText || '';
      if (!text) {
        reject(
          new JobDistributionApiError(
            'INVALID_RESPONSE',
            'Job Distribution backend returned an empty response.'
          )
        );
        return;
      }

      let parsed: {
        success?: boolean;
        data?: SubmitJobApplicationResult;
        code?: string;
        message?: string;
      };
      try {
        parsed = JSON.parse(text) as {
          success?: boolean;
          data?: SubmitJobApplicationResult;
          code?: string;
          message?: string;
        };
      } catch {
        reject(
          new JobDistributionApiError(
            'BACKEND_UNAVAILABLE',
            'Job Distribution backend returned a non-JSON response. Verify the standalone Web App deployment and URL.'
          )
        );
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300 || parsed.success !== true || !parsed.data) {
        reject(
          new JobDistributionApiError(
            parsed.code || 'JOB_APPLICATION_ERROR',
            parsed.message || 'Unable to submit your application right now.'
          )
        );
        return;
      }

      resolve(parsed.data);
    };

    xhr.onerror = () => {
      reject(
        new JobDistributionApiError(
          'NETWORK_ERROR',
          'Unable to reach the application server. Check your internet connection and try again.'
        )
      );
    };

    xhr.ontimeout = () => {
      reject(
        new JobDistributionApiError(
          'TIMEOUT',
          'The upload timed out. Please try again with a stable connection or smaller resume file.'
        )
      );
    };

    xhr.send(body);
  });
}

export function isJobDistributionNotDeployedError(err: unknown): boolean {
  return (
    err instanceof JobDistributionApiError &&
    (err.code === 'BACKEND_UNCONFIGURED' ||
      err.code === 'UNKNOWN_ACTION' ||
      err.code === 'BACKEND_UNAVAILABLE')
  );
}
