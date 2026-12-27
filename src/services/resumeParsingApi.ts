import type { ResumeAttachment } from '../types/registration';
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

/**
 * Sends an uploaded resume (PDF, DOC, or DOCX) to the server-side parser route.
 * Output is strictly sanitized client-side so Current CTC, Expected CTC, and
 * Notice Period are never populated automatically.
 */
export async function parseResumeForRegistration(
  resume: ResumeAttachment,
  signal?: AbortSignal
): Promise<ParsedResumeResult> {
  const response = await fetch('/api/registration/parse-resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      fileName: resume.fileName,
      mimeType: resume.mimeType,
      sizeBytes: resume.sizeBytes,
      base64Content: resume.base64Content,
    }),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(
      'Automatic resume parsing is unavailable on this deployment. Please fill in your details manually.'
    );
  }

  let parsed: ParseResumeApiResponse;
  try {
    parsed = (await response.json()) as ParseResumeApiResponse;
  } catch {
    throw new Error(
      'Unable to read parsed resume details. Please complete the fields manually.'
    );
  }

  if (!response.ok || parsed.success !== true || !parsed.data) {
    throw new Error(
      parsed.message ||
        'Could not automatically extract resume details. You can still enter them manually.'
    );
  }

  return {
    fields: sanitizeParsedResumeFields(parsed.data.fields),
    summary: sanitizeParsedResumeSummary(parsed.data.summary),
  };
}
