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
 * Calls Google Apps Script `tracker.profile.matchCandidates` (backed by
 * `GEMINI_API_KEY` in Script Properties) on the active `VITE_APPS_SCRIPT_URL` backend.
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
    companyId: input.companyId?.trim() || undefined,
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

  const remote = await postAppsScriptTracker<CandidateMatchResponse>(
    'tracker.profile.matchCandidates',
    {
      token,
      mode: payload.mode,
      query: payload.query,
      ...(payload.companyId ? { companyId: payload.companyId } : {}),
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
