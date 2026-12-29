import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type { ResumeAttachment } from '../types/registration';
import { PROFILE_RESUME_RULES } from '../utils/fileValidation';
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
