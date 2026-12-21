import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type {
  CreateProfileSubmissionInput,
  ProfileListFilters,
  ProfileStageCounts,
  ProfileStageHistoryEntry,
  ProfileSubmission,
  ProfileSummaryResult,
  UpdateProfileStageInput,
  UpdateProfileSubmissionInput,
} from '../types/profileSubmission';

function requireToken(token: string | null): string {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return token;
}

export async function createProfileSubmission(
  token: string,
  input: CreateProfileSubmissionInput
): Promise<ProfileSubmission> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ profile: ProfileSubmission }>(
    'tracker.profile.create',
    { token, profile: input }
  );
  return res.profile;
}

export async function updateProfileSubmission(
  token: string,
  input: UpdateProfileSubmissionInput
): Promise<ProfileSubmission> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ profile: ProfileSubmission }>(
    'tracker.profile.update',
    { token, profile: input }
  );
  return res.profile;
}

export async function fetchProfileSubmissions(
  token: string,
  filters: ProfileListFilters = {}
): Promise<ProfileSubmission[]> {
  requireToken(token);
  const res = await postAppsScriptTracker<{ profiles: ProfileSubmission[] }>(
    'tracker.profile.list',
    { token, filters }
  );
  return Array.isArray(res.profiles) ? res.profiles : [];
}

export async function fetchProfileSubmissionById(
  token: string,
  submissionId: string
): Promise<{ profile: ProfileSubmission; history: ProfileStageHistoryEntry[] }> {
  requireToken(token);
  const res = await postAppsScriptTracker<{
    profile: ProfileSubmission;
    history: ProfileStageHistoryEntry[];
  }>('tracker.profile.getById', { token, submissionId });
  return {
    profile: res.profile,
    history: Array.isArray(res.history) ? res.history : [],
  };
}

export async function fetchProfilesByRequirement(
  token: string,
  requirementId: string
): Promise<{
  requirementId: string;
  counts: ProfileStageCounts;
  profiles: ProfileSubmission[];
}> {
  requireToken(token);
  const res = await postAppsScriptTracker<{
    requirementId: string;
    counts: ProfileStageCounts;
    profiles: ProfileSubmission[];
  }>('tracker.profile.listByRequirement', { token, requirementId });
  return {
    requirementId: res.requirementId || requirementId,
    counts: res.counts,
    profiles: Array.isArray(res.profiles) ? res.profiles : [],
  };
}

export async function updateProfileStage(
  token: string,
  input: UpdateProfileStageInput
): Promise<{
  profile: ProfileSubmission;
  history: ProfileStageHistoryEntry[];
  changedCount: number;
}> {
  requireToken(token);
  const res = await postAppsScriptTracker<{
    profile: ProfileSubmission;
    history: ProfileStageHistoryEntry[];
    changedCount: number;
  }>('tracker.profile.updateStage', { token, stageUpdate: input });
  return {
    profile: res.profile,
    history: Array.isArray(res.history) ? res.history : [],
    changedCount: Number(res.changedCount) || 0,
  };
}

export async function fetchProfileStageHistory(
  token: string,
  submissionId: string
): Promise<ProfileStageHistoryEntry[]> {
  requireToken(token);
  const res = await postAppsScriptTracker<{
    submissionId: string;
    history: ProfileStageHistoryEntry[];
  }>('tracker.profile.getStageHistory', { token, submissionId });
  return Array.isArray(res.history) ? res.history : [];
}

export async function fetchProfileSummary(
  token: string,
  filters: ProfileListFilters = {}
): Promise<ProfileSummaryResult> {
  requireToken(token);
  const res = await postAppsScriptTracker<ProfileSummaryResult>(
    'tracker.profile.getSummary',
    { token, filters }
  );
  return {
    totals: res.totals,
    byRecruiter: Array.isArray(res.byRecruiter) ? res.byRecruiter : [],
    byRequirement: Array.isArray(res.byRequirement) ? res.byRequirement : [],
    trackingRows: Array.isArray(res.trackingRows) ? res.trackingRows : [],
  };
}

export function isProfileModuleNotDeployedError(err: unknown): boolean {
  return (
    err instanceof TrackerApiError &&
    (err.code === 'UNKNOWN_ACTION' || err.code === 'BACKEND_UNAVAILABLE')
  );
}
