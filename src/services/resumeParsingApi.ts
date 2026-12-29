import { APPS_SCRIPT_ENDPOINT, RESUME_RULES } from '../config/registrationSchema';
import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type { ResumeAttachment } from '../types/registration';
import { PROFILE_RESUME_RULES, getFileExtension } from '../utils/fileValidation';
import {
  sanitizeParsedResumeFields,
  sanitizeParsedResumeSummary,
  type ParsedResumeResult,
} from '../utils/resumeParsingUtils';

interface AppsScriptParseResumeResponse {
  fields?: unknown;
  summary?: unknown;
}

/**
 * Parses an uploaded resume (PDF, DOC, or DOCX) directly through the authenticated
 * Google Apps Script action `tracker.profile.parseResume` (using `GEMINI_API_KEY`
 * in Apps Script Properties).
 *
 * Output is strictly sanitized so Current CTC, Expected CTC, and Notice Period are
 * never populated automatically.
 */
export async function parseResumeForRegistration(
  resume: ResumeAttachment,
  signal?: AbortSignal,
  token?: string | null
): Promise<ParsedResumeResult> {
  if (resume.sizeBytes <= 0 || resume.sizeBytes > PROFILE_RESUME_RULES.maxSizeBytes) {
    throw new Error(
      `Resume must be a non-empty file up to ${PROFILE_RESUME_RULES.maxSizeLabel}.`
    );
  }

  if (!token) {
    throw new Error(
      'Automatic resume parsing requires an active recruiter session. Please fill in your details manually.'
    );
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const resumePayload = {
    fileName: resume.fileName,
    mimeType: resume.mimeType,
    sizeBytes: resume.sizeBytes,
    base64Content: resume.base64Content,
  };

  try {
    const remote = await postAppsScriptTracker<AppsScriptParseResumeResponse>(
      'tracker.profile.parseResume',
      { token, resume: resumePayload }
    );
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return {
      fields: sanitizeParsedResumeFields(remote?.fields),
      summary: sanitizeParsedResumeSummary(remote?.summary),
    };
  } catch (err) {
    if (err instanceof TrackerApiError && err.code === 'UNKNOWN_ACTION') {
      throw new Error(
        'Automatic resume parsing requires deploying the latest docs/Code.profileSubmissions.gs in Google Apps Script. Please enter candidate details manually for now.'
      );
    }
    throw err;
  }
}

/**
 * Parses an uploaded resume (PDF, DOC, or DOCX, max 1 MB) for unauthenticated public
 * candidates via the dedicated `publicRegistrationParseResume` Apps Script endpoint.
 *
 * Uses `GEMINI_API_KEY` strictly on the server (Apps Script Script Properties).
 * Output is strictly sanitized so Current CTC, Expected CTC, and Notice Period are
 * never returned or auto-filled.
 */
export async function parsePublicRegistrationResume(
  companyId: string,
  resume: ResumeAttachment,
  signal?: AbortSignal
): Promise<ParsedResumeResult> {
  const trimmedCompanyId = companyId.trim();
  if (!trimmedCompanyId) {
    throw new Error('A valid company link is required before parsing your resume.');
  }

  if (!APPS_SCRIPT_ENDPOINT) {
    throw new Error(
      'Automatic resume parsing endpoint is not configured. Please enter your details manually.'
    );
  }

  if (resume.sizeBytes <= 0 || resume.sizeBytes > RESUME_RULES.maxSizeBytes) {
    throw new Error(
      `Resume must be a non-empty file up to ${RESUME_RULES.maxSizeLabel}.`
    );
  }

  const ext = getFileExtension(resume.fileName);
  const allowedExtensions: readonly string[] = RESUME_RULES.allowedExtensions;
  const allowedMimes: readonly string[] = RESUME_RULES.allowedMimeTypes;
  const normalizedMime = (resume.mimeType || '').trim().toLowerCase();

  if (!allowedExtensions.includes(ext)) {
    throw new Error('Unsupported file format. Please upload a PDF, DOC, or DOCX resume.');
  }

  if (
    normalizedMime &&
    normalizedMime !== 'application/octet-stream' &&
    !allowedMimes.includes(normalizedMime)
  ) {
    throw new Error('Invalid file type. Only PDF, DOC, or DOCX resumes are accepted.');
  }

  if (!resume.base64Content || !resume.base64Content.trim()) {
    throw new Error('Uploaded resume file is empty.');
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let response: Response;
  try {
    response = await fetch(APPS_SCRIPT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      signal,
      body: JSON.stringify({
        action: 'publicRegistrationParseResume',
        companyId: trimmedCompanyId,
        resume: {
          fileName: resume.fileName,
          mimeType: resume.mimeType,
          sizeBytes: resume.sizeBytes,
          base64Content: resume.base64Content,
        },
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      'Network error while parsing your resume. You can continue filling in your details manually.'
    );
  }

  const rawText = await response.text();
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  interface PublicParseResumeEnvelope {
    success?: boolean;
    code?: string;
    message?: string;
    error?: string;
    data?: AppsScriptParseResumeResponse;
  }

  let parsed: PublicParseResumeEnvelope | null = null;

  try {
    parsed = rawText ? (JSON.parse(rawText) as PublicParseResumeEnvelope) : null;
  } catch {
    throw new Error(
      'Unable to parse response from the resume service. Please fill in your details manually.'
    );
  }

  if (!response.ok || !parsed || parsed.success !== true) {
    const rawMsg = String(parsed?.message || parsed?.error || '').trim();
    if (!parsed?.code && /required candidate fields/i.test(rawMsg)) {
      throw new Error(
        'Automatic resume parsing requires deploying the latest docs/Code.gs in Google Apps Script. Please fill in your details manually for now.'
      );
    }
    throw new Error(
      rawMsg || 'Unable to extract details from this resume. Please fill in your details manually.'
    );
  }

  return {
    fields: sanitizeParsedResumeFields(parsed.data?.fields),
    summary: sanitizeParsedResumeSummary(parsed.data?.summary),
  };
}
