import {
  APPS_SCRIPT_ENDPOINT,
  COMPANY_DETAILS_ENDPOINT,
  REGISTRATION_FIELDS,
  RESUME_RULES,
} from '../config/registrationSchema';
import {
  RegistrationApiError,
  type CandidateFormValues,
  type CompanyDetails,
  type FieldErrorMap,
  type RegistrationSuccessResult,
  type ResumeAttachment,
} from '../types/registration';

interface RawJsonRecord {
  [key: string]: unknown;
}

function asRecord(value: unknown): RawJsonRecord | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as RawJsonRecord;
  }
  return null;
}

function pickString(record: RawJsonRecord | null, keys: string[]): string | null {
  if (!record) return null;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function buildCompanyDetailsUrl(companyId: string): string {
  const baseUrl = COMPANY_DETAILS_ENDPOINT || APPS_SCRIPT_ENDPOINT;
  if (!baseUrl) {
    throw new RegistrationApiError(
      'config',
      'Company details endpoint is not configured. Set VITE_COMPANY_DETAILS_URL in your environment.'
    );
  }

  const url = new URL(baseUrl, window.location.origin);
  if (!url.searchParams.has('action')) {
    url.searchParams.set('action', 'companyDetails');
  }
  url.searchParams.set('companyId', companyId);
  return url.toString();
}

export async function fetchCompanyDetails(
  companyId: string,
  signal?: AbortSignal
): Promise<CompanyDetails> {
  const endpointUrl = buildCompanyDetailsUrl(companyId);

  let response: Response;
  try {
    response = await fetch(endpointUrl, {
      method: 'GET',
      redirect: 'follow',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new RegistrationApiError(
      'network',
      'Unable to reach the company details service. Showing Credence TA360 defaults.'
    );
  }

  let rawData: unknown;
  try {
    rawData = await response.json();
  } catch {
    throw new RegistrationApiError(
      'server',
      'Company details endpoint returned an invalid JSON response.'
    );
  }

  const root = asRecord(rawData);
  const nested = asRecord(root?.data) ?? asRecord(root?.company) ?? root;

  if (!response.ok || root?.success === false || root?.status === 'error') {
    const msg =
      pickString(root, ['message', 'error']) ??
      `Unable to load branding for company ID "${companyId}".`;
    throw new RegistrationApiError('server', msg);
  }

  const companyName = pickString(nested, [
    'companyName',
    'name',
    'organizationName',
    'title',
  ]);

  if (!companyName) {
    throw new RegistrationApiError(
      'server',
      `No company profile found for company ID "${companyId}".`
    );
  }

  const recruiterName = pickString(nested, [
    'recruiterName',
    'recruiter_name',
  ]);

  const recruiterRole = pickString(nested, [
    'recruiterRole',
    'recruiter_role',
  ]);

  const logoDataUri = pickString(nested, [
    'logoDataUri',
    'logoUrl',
    'companyLogo',
    'logo',
    'logo_url',
  ]);

  let interviewDateTime = pickString(nested, [
    'interviewDateTime',
    'interview_date_time',
    'interviewSchedule',
    'interview_schedule',
    'interviewDetails',
    'interview_details',
    'interview',
    'interviewDateAndTime',
    'interview_date_and_time',
    'interviewTiming',
    'interview_timing',
    'interviewSlot',
    'interview_slot',
  ]);

  if (!interviewDateTime && nested) {
    for (const key of [
      'interviewSlots',
      'interview_slots',
      'interviewOptions',
      'interview_options',
      'interviews',
    ]) {
      const arr = nested[key];
      if (Array.isArray(arr) && arr.length > 0) {
        interviewDateTime = arr
          .map((item) =>
            typeof item === 'string' ? item.trim() : JSON.stringify(item)
          )
          .filter(Boolean)
          .join(' · ');
        break;
      }
    }
  }

  if (!interviewDateTime) {
    const iDate = pickString(nested, [
      'interviewDate',
      'interview_date',
      'interview_day',
      'date',
    ]);
    const iTime = pickString(nested, [
      'interviewTime',
      'interview_time',
      'interview_timing',
      'time',
      'timing',
      'slot',
    ]);
    if (iDate && iTime) {
      interviewDateTime = `${iDate} · ${iTime}`;
    } else if (iDate) {
      interviewDateTime = iDate;
    } else if (iTime) {
      interviewDateTime = iTime;
    }
  }

  const companyWebsite = pickString(nested, [
    'companyWebsite',
    'website',
    'websiteUrl',
    'company_website',
    'website_url',
    'companyUrl',
    'company_url',
    'url',
  ]);

  return {
    companyId: pickString(nested, ['companyId', 'id']) ?? companyId,
    companyName,
    recruiterName,
    recruiterRole,
    logoDataUri,
    interviewDateTime: interviewDateTime || null,
    companyWebsite: companyWebsite || null,
  };
}

function normalizeFieldErrors(rawErrors: unknown): FieldErrorMap {
  const mapped: FieldErrorMap = {};
  const payloadKeyToFieldId = new Map<string, string>();

  for (const field of REGISTRATION_FIELDS) {
    payloadKeyToFieldId.set(field.payloadKey.toLowerCase(), field.id);
    payloadKeyToFieldId.set(field.id.toLowerCase(), field.id);
  }

  if (Array.isArray(rawErrors)) {
    for (const item of rawErrors) {
      const rec = asRecord(item);
      const rawKey = pickString(rec, ['field', 'key', 'name']);
      const msg = pickString(rec, ['message', 'error']);
      if (rawKey && msg) {
        const targetId = payloadKeyToFieldId.get(rawKey.toLowerCase()) ?? rawKey;
        mapped[targetId] = msg;
      }
    }
    return mapped;
  }

  const record = asRecord(rawErrors);
  if (record) {
    for (const [key, val] of Object.entries(record)) {
      if (typeof val === 'string' && val.trim()) {
        const targetId = payloadKeyToFieldId.get(key.toLowerCase()) ?? key;
        mapped[targetId] = val.trim();
      }
    }
  }

  return mapped;
}

export async function submitCandidateRegistration(
  companyId: string,
  values: CandidateFormValues,
  resume: ResumeAttachment,
  options?: { poolConsentGranted?: boolean }
): Promise<RegistrationSuccessResult> {
  if (!APPS_SCRIPT_ENDPOINT) {
    throw new RegistrationApiError(
      'config',
      'Submission endpoint is not configured. Please set VITE_APPS_SCRIPT_URL before submitting.'
    );
  }

  if (!companyId.trim()) {
    throw new RegistrationApiError(
      'validation',
      'A valid companyId query parameter is required in the registration URL.'
    );
  }

  if (resume.sizeBytes <= 0 || resume.sizeBytes > RESUME_RULES.maxSizeBytes) {
    throw new RegistrationApiError(
      'validation',
      `Resume must be a non-empty file up to ${RESUME_RULES.maxSizeLabel}.`
    );
  }

  const fieldPayload: Record<string, string> = {};
  for (const field of REGISTRATION_FIELDS) {
    fieldPayload[field.payloadKey] = (values[field.id] ?? '').trim();
  }

  const requestBody = {
    companyId: companyId.trim(),
    source: 'web',
    ...fieldPayload,
    resumeFileName: resume.fileName,
    resumeMimeType: resume.mimeType,
    resumeSizeBytes: resume.sizeBytes,
    resumeBase64: resume.base64Content,
    poolConsentGranted: Boolean(options?.poolConsentGranted),
  };

  let response: Response;
  try {
    // Content-Type: text/plain;charset=utf-8 avoids CORS preflight OPTIONS on Google Apps Script Web Apps
    response = await fetch(APPS_SCRIPT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify(requestBody),
    });
  } catch {
    throw new RegistrationApiError(
      'network',
      'Network error while submitting your application. Please check your connection and try again.'
    );
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    throw new RegistrationApiError(
      'server',
      response.ok
        ? 'Received an unexpected non-JSON response from the registration server.'
        : `Submission failed with server status ${response.status}.`
    );
  }

  const root = asRecord(parsed);
  const nestedData = asRecord(root?.data);

  const isExplicitSuccess =
    root?.success === true ||
    root?.ok === true ||
    root?.status === 'success' ||
    root?.status === 'ok';

  const isExplicitFailure =
    !response.ok ||
    root?.success === false ||
    root?.ok === false ||
    root?.status === 'error' ||
    root?.status === 'duplicate' ||
    root?.duplicate === true;

  if (isExplicitFailure || !isExplicitSuccess) {
    const code =
      pickString(root, ['code', 'errorCode']) ??
      pickString(nestedData, ['code', 'errorCode']) ??
      undefined;
    const message =
      pickString(root, ['message', 'error', 'errorMessage']) ??
      pickString(nestedData, ['message', 'error', 'errorMessage']) ??
      'Registration could not be completed. Please review your details and try again.';

    const fieldErrors = normalizeFieldErrors(
      root?.fieldErrors ?? root?.errors ?? nestedData?.fieldErrors ?? nestedData?.errors
    );

    const looksLikeDuplicate =
      response.status === 409 ||
      root?.duplicate === true ||
      nestedData?.duplicate === true ||
      root?.status === 'duplicate' ||
      nestedData?.status === 'duplicate' ||
      (code !== undefined && /duplicate|already_exists|conflict/i.test(code)) ||
      /duplicate|already\s+registered|already\s+exists/i.test(message);

    if (looksLikeDuplicate) {
      throw new RegistrationApiError('duplicate', message, fieldErrors, code);
    }

    const looksLikeValidation =
      response.status === 400 ||
      response.status === 422 ||
      Object.keys(fieldErrors).length > 0 ||
      (code !== undefined && /validation|invalid/i.test(code));

    if (looksLikeValidation) {
      throw new RegistrationApiError('validation', message, fieldErrors, code);
    }

    throw new RegistrationApiError('server', message, fieldErrors, code);
  }

  return {
    message:
      pickString(root, ['message']) ??
      'Your candidate profile and resume have been registered.',
    candidateId:
      pickString(root, ['candidateId', 'registrationId', 'id']) ??
      pickString(nestedData, ['candidateId', 'registrationId', 'id']) ??
      undefined,
    submittedAt:
      pickString(root, ['submittedAt', 'timestamp']) ??
      new Date().toISOString(),
  };
}
