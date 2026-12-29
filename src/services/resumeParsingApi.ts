import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type { ResumeAttachment } from '../types/registration';
import { PROFILE_RESUME_RULES } from '../utils/fileValidation';
import {
  sanitizeParsedResumeFields,
  sanitizeParsedResumeSummary,
  type ParsedResumeResult,
} from '../utils/resumeParsingUtils';

interface ParseResumeApiResponse {
  success?: boolean;
  code?: string;
  message?: string;
  data?: {
    fields?: unknown;
    summary?: unknown;
  };
}

interface AppsScriptParseResumeResponse {
  fields?: unknown;
  summary?: unknown;
}

/**
 * Parses an uploaded resume (PDF, DOC, or DOCX) using the existing backend architecture:
 * 1. Tries the server-side Express route (`/api/registration/parse-resume`) first.
 * 2. When running on a static host (e.g., Cloudflare Workers where `/api/*` returns 404
 *    "API route not found.") or when `GEMINI_API_KEY` is only configured in Google Apps
 *    Script, falls back to the authenticated Apps Script action `tracker.profile.parseResume`
 *    on the existing `VITE_APPS_SCRIPT_URL` backend.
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

  const resumePayload = {
    fileName: resume.fileName,
    mimeType: resume.mimeType,
    sizeBytes: resume.sizeBytes,
    base64Content: resume.base64Content,
  };

  let shouldFallbackToAppsScript = false;

  try {
    const response = await fetch('/api/registration/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(resumePayload),
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isMissingProxyRoute =
      response.status === 404 ||
      response.status === 405 ||
      !contentType.includes('application/json');

    if (isMissingProxyRoute) {
      shouldFallbackToAppsScript = true;
    } else {
      let parsed: ParseResumeApiResponse;
      try {
        parsed = (await response.json()) as ParseResumeApiResponse;
      } catch {
        throw new Error(
          'Unable to read parsed resume details. Please complete the fields manually.'
        );
      }

      if (parsed.code === 'NOT_FOUND' || parsed.code === 'GEMINI_KEY_MISSING') {
        shouldFallbackToAppsScript = true;
      } else if (!response.ok || parsed.success !== true || !parsed.data) {
        throw new Error(
          parsed.message ||
            'Could not automatically extract resume details. You can still enter them manually.'
        );
      } else {
        return {
          fields: sanitizeParsedResumeFields(parsed.data.fields),
          summary: sanitizeParsedResumeSummary(parsed.data.summary),
        };
      }
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    if (err instanceof TypeError) {
      // Network error reaching local Express proxy — fall back to Apps Script if authenticated
      shouldFallbackToAppsScript = true;
    } else {
      throw err;
    }
  }

  if (shouldFallbackToAppsScript && token) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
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

  throw new Error(
    'Automatic resume parsing is unavailable on this deployment. Please fill in your details manually.'
  );
}
