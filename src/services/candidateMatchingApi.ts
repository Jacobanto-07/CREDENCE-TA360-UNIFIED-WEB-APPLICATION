import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type {
  CandidateMatchRequest,
  CandidateMatchResponse,
} from '../types/profileSubmission';

/**
 * Shared AI Candidate Matching & Drive Resume Search client.
 *
 * Used identically by:
 * - Admin Dashboard & Recruiter Dashboard (AI Resume Search across Google Drive PDF/DOC/DOCX resumes)
 * - Profile Submissions (AI Resume Search: Keyword & Job Description modes)
 * - Requirements ("Find Matching Candidates" using approved Job Description)
 *
 * RBAC is enforced server-side: Admins search all resumes; Recruiters search
 * only resumes from candidates submitted under their own account.
 *
 * Attempts the server-side Express proxy (`/api/tracker/match-candidates`, using
 * `@google/genai` `gemini-helium`) first, then falls back cleanly to Apps Script
 * `tracker.profile.matchCandidates` when running on a static host or when the
 * server proxy has no local `GEMINI_API_KEY`.
 */
export async function matchCandidates(
  token: string,
  input: CandidateMatchRequest
): Promise<CandidateMatchResponse> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }

  const payload: CandidateMatchRequest = {
    mode: input.mode,
    query: input.query.trim(),
    requirementId: input.requirementId?.trim() || undefined,
    refreshCache: Boolean(input.refreshCache),
    limit: input.limit ?? 50,
  };

  if (!payload.query) {
    throw new TrackerApiError(
      'VALIDATION_ERROR',
      payload.mode === 'jd'
        ? 'Provide a Job Description to search matching candidates.'
        : 'Enter skills, experience, education, location, or company keywords to search resumes.'
    );
  }

  try {
    const response = await fetch('/api/tracker/match-candidates', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get('content-type') || '';
    const isStaticSpaFallback =
      response.status === 404 ||
      response.status === 405 ||
      !contentType.toLowerCase().includes('application/json');

    if (!isStaticSpaFallback) {
      const parsed = (await response.json()) as {
        success?: boolean;
        code?: string;
        message?: string;
        data?: CandidateMatchResponse;
      };

      if (parsed.code === 'GEMINI_KEY_MISSING') {
        // Fall through to Apps Script backend matching handler if configured there
      } else if (!response.ok || parsed.success !== true || !parsed.data) {
        throw new TrackerApiError(
          parsed.code || 'AI_MATCH_FAILED',
          parsed.message || 'Unable to run AI candidate matching.'
        );
      } else {
        return normalizeMatchResponse(parsed.data, payload);
      }
    }
  } catch (err) {
    if (err instanceof TrackerApiError) {
      throw err;
    }
    // Network error reaching local Express proxy — continue to Apps Script fallback
  }

  const remote = await postAppsScriptTracker<CandidateMatchResponse>(
    'tracker.profile.matchCandidates',
    {
      token,
      mode: payload.mode,
      query: payload.query,
      requirementId: payload.requirementId,
      refreshCache: payload.refreshCache,
    }
  );

  return normalizeMatchResponse(remote, payload);
}

function normalizeMatchResponse(
  raw: CandidateMatchResponse,
  request: CandidateMatchRequest
): CandidateMatchResponse {
  return {
    mode: raw.mode === 'jd' ? 'jd' : request.mode,
    query: raw.query || request.query,
    requirementId: raw.requirementId ?? request.requirementId ?? null,
    matches: Array.isArray(raw.matches) ? raw.matches : [],
    extractionSummary: raw.extractionSummary || {
      totalCandidates: 0,
      extractedOk: 0,
      cachedHits: 0,
      reprocessed: 0,
      missingResume: 0,
      unreadable: 0,
      unsupported: 0,
      needsDriveApi: 0,
    },
    totalEvaluated: Number(raw.totalEvaluated) || 0,
    disclaimer:
      raw.disclaimer ||
      'Match percentages are indicative AI estimates based only on available profile and resume evidence. Missing details are marked unverified and never treated as automatic rejections.',
    scope: raw.scope === 'recruiter' ? 'recruiter' : 'all',
  };
}
