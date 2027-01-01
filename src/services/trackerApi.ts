import { APPS_SCRIPT_ENDPOINT } from '../config/registrationSchema';
import { normalizeEndpointUrl } from '../utils/endpointUrl';
import type { AuthUser, OtpChallengeInfo } from '../types/auth';
import type {
  CompanyRecord,
  CompanyStatus,
  DailySubmission,
  DailyTarget,
  HiringRequirement,
  JdSource,
  MonthlyTarget,
  RequirementPriority,
  RequirementStatus,
  TrackerRole,
  TrackerState,
  TrackerUser,
  UpsertUserRole,
  UserStatus,
} from '../types/tracker';
import { toBackendUserRole } from '../utils/authAccess';
import {
  dedupeMonthlyTargets,
  dedupeSubmissions,
  dedupeTargets,
} from '../utils/trackerCalculations';

export class TrackerApiError extends Error {
  readonly code: string;
  readonly data?: Record<string, unknown>;

  constructor(code: string, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'TrackerApiError';
    this.code = code;
    this.data = data;
  }
}

const SESSION_INVALID_CODES = new Set([
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'USER_DISABLED',
]);

export function isSessionInvalidError(err: unknown): boolean {
  return err instanceof TrackerApiError && SESSION_INVALID_CODES.has(err.code);
}

export interface TrackerSyncMeta {
  backendSynced: boolean;
}

export interface UpsertUserInput {
  userId?: string;
  name: string;
  email: string;
  role: TrackerRole | UpsertUserRole;
  status: UserStatus;
  companyId?: string;
  contactNumber?: string;
  rejectDuplicate?: boolean;
  allowReassign?: boolean;
}

export interface UpsertRequirementInput {
  requirementId?: string;
  jobTitle: string;
  department: string;
  location: string;
  openings: number;
  assignedRecruiterIds: string[];
  priority: RequirementPriority;
  status: RequirementStatus;
  companyId?: string;
  companyName?: string;
  experience?: string;
  skills?: string;
  jobDescription?: string;
  jdSource?: JdSource;
}

export interface GenerateJdInput {
  jobTitle: string;
  companyName: string;
  location: string;
  experience: string;
  skills: string;
  department?: string;
  previousJd?: string;
}

export interface SetDailyTargetInput {
  targetDate: string;
  recruiterId: string;
  requirementId: string;
  dailyTarget: number;
  updatedBy: string;
}

export interface SetMonthlyTargetInput {
  recruiterId: string;
  targetMonth: number;
  targetYear: number;
  monthlyTarget: number;
  createOnly?: boolean;
  updatedBy?: string;
}

export interface UpdateMonthlyTargetInput {
  targetId: string;
  recruiterId?: string;
  targetMonth?: number;
  targetYear?: number;
  monthlyTarget: number;
  updatedBy?: string;
}

export interface MonthlyTargetFilters {
  companyId?: string;
  recruiterId?: string;
  targetMonth?: number;
  targetYear?: number;
}

export interface RecruiterMonthlyPerformanceApiResult {
  recruiterId: string;
  targetMonth: number;
  targetYear: number;
  targetId: string | null;
  monthlyTarget: number | null;
  hasTarget: boolean;
  actualSubmitted: number;
  remainingTarget: number;
  achievementPct: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface UpsertSubmissionInput {
  submissionDate: string;
  recruiterId: string;
  requirementId: string;
  profilesSubmitted: number;
  notes: string;
}

export interface VerifyOtpResult {
  token: string;
  expiresAt: number;
  user: AuthUser;
  phase2Complete?: boolean;
}

const TRACKER_REQUEST_TIMEOUT_MS = 45000;
const TRACKER_READ_RETRY_DELAY_MS = 350;

const IDEMPOTENT_READ_ACTIONS = new Set([
  'tracker.authMe',
  'tracker.getState',
  'tracker.company.list',
  'tracker.settings.get',
  'tracker.getMonthlyTargets',
  'tracker.getRecruiterMonthlyPerformance',
  'tracker.profile.list',
  'tracker.profile.getById',
  'tracker.profile.listByRequirement',
  'tracker.profile.getStageHistory',
  'tracker.profile.getSummary',
  'tracker.profile.getResumeCorpus',
  'tracker.offer.getWorkspace',
  'tracker.offer.getAuditHistory',
  'tracker.calendar.getStatus',
  'tracker.followup.overview',
]);

function validateAppsScriptEndpoint(rawUrl: string): string {
  const endpointUrl = normalizeEndpointUrl(rawUrl);
  if (!endpointUrl) {
    throw new TrackerApiError(
      'BACKEND_UNCONFIGURED',
      'Apps Script endpoint is not configured.'
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl);
  } catch {
    throw new TrackerApiError(
      'BACKEND_UNCONFIGURED',
      'Apps Script endpoint URL is invalid. Verify VITE_APPS_SCRIPT_URL.'
    );
  }
  const isLocalHost =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    throw new TrackerApiError(
      'BACKEND_UNCONFIGURED',
      'Apps Script endpoint URL must use HTTPS.'
    );
  }
  return endpointUrl;
}

function sanitizeNetworkDetail(err: unknown): string {
  if (!(err instanceof Error) || !err.message) return '';
  return err.message.replace(/https?:\/\/\S+/gi, '[url]').trim().slice(0, 120);
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function postAppsScriptTracker<T>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const endpointUrl = validateAppsScriptEndpoint(APPS_SCRIPT_ENDPOINT);
  const canRetry = IDEMPOTENT_READ_ACTIONS.has(action);
  const maxAttempts = canRetry ? 2 : 1;
  const serializedBody = JSON.stringify({ action, ...payload });

  let response: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TRACKER_REQUEST_TIMEOUT_MS);
    try {
      // Keep text/plain and body-carried token (no Authorization header) to avoid
      // CORS OPTIONS preflights, which Google Apps Script Web Apps do not support.
      response = await fetch(endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: serializedBody,
        signal: controller.signal,
      });
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      const shouldRetry =
        attempt < maxAttempts &&
        canRetry &&
        !isAbortError(err) &&
        !(typeof navigator !== 'undefined' && navigator.onLine === false);
      if (shouldRetry) {
        await waitMs(TRACKER_READ_RETRY_DELAY_MS);
        continue;
      }
      break;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  if (!response) {
    if (isAbortError(lastError)) {
      const retryNote = canRetry
        ? 'Please try again.'
        : 'Before retrying, refresh to confirm whether your submission was already saved.';
      throw new TrackerApiError(
        'REQUEST_TIMEOUT',
        `The authentication and tracker server took too long to respond. ${retryNote}`
      );
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new TrackerApiError(
        'NETWORK_ERROR',
        'You appear to be offline. Check your internet connection and try again.'
      );
    }

    const detail = sanitizeNetworkDetail(lastError);
    const suffix = detail ? ` (${detail})` : '';
    const duplicateHint = canRetry
      ? ''
      : ' If you were submitting a profile, refresh the list before retrying to avoid duplicates.';
    throw new TrackerApiError(
      'NETWORK_ERROR',
      `Unable to reach the authentication and tracker server${suffix}. Check your connection or verify the Apps Script deployment.${duplicateHint}`
    );
  }

  const text = await response.text();
  if (!text) {
    throw new TrackerApiError(
      'INVALID_RESPONSE',
      'Tracker backend returned an empty response.'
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
    throw new TrackerApiError(
      'BACKEND_UNAVAILABLE',
      'Tracker backend returned an unexpected non-JSON response. Verify the updated Apps Script deployment.'
    );
  }

  if (!response.ok || parsed.success !== true) {
    const errData =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as Record<string, unknown>)
        : undefined;
    throw new TrackerApiError(
      parsed.code || 'TRACKER_ERROR',
      parsed.message || 'Tracker request failed on Apps Script.',
      errData
    );
  }

  return (parsed.data ?? (parsed as unknown as T)) as T;
}

function normalizeTrackerState(remote: Partial<TrackerState>): TrackerState {
  return {
    companies: Array.isArray(remote.companies) ? remote.companies : undefined,
    activeCompanyId: remote.activeCompanyId ?? null,
    users: Array.isArray(remote.users) ? remote.users : [],
    requirements: Array.isArray(remote.requirements) ? remote.requirements : [],
    targets: dedupeTargets(Array.isArray(remote.targets) ? remote.targets : []),
    monthlyTargets: dedupeMonthlyTargets(
      Array.isArray(remote.monthlyTargets) ? remote.monthlyTargets : []
    ),
    submissions: dedupeSubmissions(
      Array.isArray(remote.submissions) ? remote.submissions : []
    ),
  };
}

export async function requestTrackerOtp(email: string): Promise<OtpChallengeInfo> {
  return postAppsScriptTracker<OtpChallengeInfo>('tracker.authRequestOtp', {
    email: email.trim().toLowerCase(),
  });
}

export async function verifyTrackerOtp(
  email: string,
  otp: string
): Promise<VerifyOtpResult> {
  return postAppsScriptTracker<VerifyOtpResult>('tracker.authVerifyOtp', {
    email: email.trim().toLowerCase(),
    otp: otp.trim(),
  });
}

export interface TrackerSessionVerifyResult {
  expiresAt: number;
  user: AuthUser;
  phase2Complete?: boolean;
}

export async function fetchTrackerSession(
  token: string
): Promise<TrackerSessionVerifyResult> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return postAppsScriptTracker<TrackerSessionVerifyResult>(
    'tracker.authMe',
    { token }
  );
}

export async function logoutTrackerSession(
  token: string
): Promise<{ loggedOut: boolean }> {
  if (!token) return { loggedOut: true };
  return postAppsScriptTracker<{ loggedOut: boolean }>('tracker.authLogout', {
    token,
  });
}

export async function fetchTrackerState(
  token: string,
  companyId?: string
): Promise<{
  state: TrackerState;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const payload: Record<string, unknown> = { token };
  if (companyId && companyId !== 'ALL') {
    payload.companyId = companyId;
  } else if (companyId === 'ALL') {
    payload.companyId = 'ALL';
  }
  const remote = await postAppsScriptTracker<TrackerState>('tracker.getState', payload);
  return {
    state: normalizeTrackerState(remote),
    meta: { backendSynced: true },
  };
}

let activePortalScopeCompanyId = 'COMP-DEFAULT';
let activePortalClientView = false;
let pendingScopeSyncPromise: Promise<void> | null = null;

export function setActivePortalScopeHint(companyId: string, clientView: boolean): void {
  activePortalScopeCompanyId = String(companyId || '').trim() || 'COMP-DEFAULT';
  activePortalClientView = Boolean(clientView);
}

export async function setTrackerPortalScope(
  token: string,
  companyId: string,
  clientView: boolean
): Promise<void> {
  setActivePortalScopeHint(companyId, clientView);
  if (!token) return;
  const previousSync = pendingScopeSyncPromise;
  const nextScopeCompanyId = activePortalScopeCompanyId;
  const syncTask = (async () => {
    if (previousSync) {
      try {
        await previousSync;
      } catch {
        // Ignore superseded scope sync errors
      }
    }
    try {
      await postAppsScriptTracker<{
        mode?: string;
        activeCompanyId?: string;
        clientView?: boolean;
      }>('tracker.scope.set', {
        token,
        companyId: nextScopeCompanyId,
      });
    } catch (err) {
      if (isUnsupportedTrackerActionError(err)) {
        return;
      }
      throw err;
    }
  })();
  pendingScopeSyncPromise = syncTask;
  try {
    await syncTask;
  } finally {
    if (pendingScopeSyncPromise === syncTask) {
      pendingScopeSyncPromise = null;
    }
  }
}

async function waitForPendingScopeSync(): Promise<void> {
  if (pendingScopeSyncPromise) {
    try {
      await pendingScopeSyncPromise;
    } catch {
      // Errors on individual scope calls are handled by their callers
    }
  }
}

function assertNotInClientViewOnApi(): void {
  if (activePortalClientView) {
    throw new TrackerApiError(
      'FORBIDDEN',
      'Clients management is disabled while Client View is active. Return to Internal Company mode first.'
    );
  }
}

export async function fetchCompanies(token: string): Promise<CompanyRecord[]> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  await waitForPendingScopeSync();
  assertNotInClientViewOnApi();
  const remote = await postAppsScriptTracker<{ companies?: CompanyRecord[] }>(
    'tracker.company.list',
    {
      token,
      scopeCompanyId: activePortalScopeCompanyId,
      clientView: activePortalClientView,
    }
  );
  return Array.isArray(remote.companies) ? remote.companies : [];
}

export interface CompanyLogoUploadInput {
  fileName: string;
  mimeType: string;
  base64Content: string;
}

export interface UpsertCompanyInput {
  companyId?: string;
  companyName: string;
  status: CompanyStatus;
  primaryAdminEmail?: string;
  domain?: string;
  recruiterName?: string;
  recruiterRole?: string;
  companyWebsite?: string;
  interviewDateTime?: string;
  poc1Name?: string;
  poc1Email?: string;
  poc1Contact?: string;
  poc2Name?: string;
  poc2Email?: string;
  poc2Contact?: string;
  officeWorkingDays?: string;
  officeOpeningTime?: string;
  officeClosingTime?: string;
  notes?: string;
  provisionResources?: boolean;
  logoUpload?: CompanyLogoUploadInput;
  removeLogo?: boolean;
}

export async function upsertCompanyWithList(
  token: string,
  company: UpsertCompanyInput
): Promise<{ company: CompanyRecord; companies?: CompanyRecord[] }> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  await waitForPendingScopeSync();
  assertNotInClientViewOnApi();
  const remote = await postAppsScriptTracker<{
    company: CompanyRecord;
    companies?: CompanyRecord[];
  }>('tracker.company.upsert', {
    token,
    company,
    scopeCompanyId: activePortalScopeCompanyId,
    clientView: activePortalClientView,
  });
  return {
    company: remote.company,
    companies: Array.isArray(remote.companies) ? remote.companies : undefined,
  };
}

export async function upsertCompany(
  token: string,
  company: UpsertCompanyInput
): Promise<CompanyRecord> {
  const result = await upsertCompanyWithList(token, company);
  return result.company;
}

function isUnsupportedTrackerActionError(err: unknown): boolean {
  return (
    err instanceof TrackerApiError &&
    (err.code === 'UNKNOWN_ACTION' ||
      err.message.startsWith('Unsupported tracker action:'))
  );
}

export async function provisionCompanyResourcesWithList(
  token: string,
  companyOrId: string | CompanyRecord
): Promise<{ company: CompanyRecord; companies?: CompanyRecord[] }> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  await waitForPendingScopeSync();
  assertNotInClientViewOnApi();
  const companyId =
    typeof companyOrId === 'string' ? companyOrId.trim() : companyOrId.companyId;
  if (!companyId) {
    throw new TrackerApiError('VALIDATION_ERROR', 'companyId is required.');
  }

  try {
    const remote = await postAppsScriptTracker<{
      company: CompanyRecord;
      companies?: CompanyRecord[];
    }>('tracker.company.provision', {
      token,
      companyId,
      scopeCompanyId: activePortalScopeCompanyId,
      clientView: activePortalClientView,
    });
    return {
      company: remote.company,
      companies: Array.isArray(remote.companies) ? remote.companies : undefined,
    };
  } catch (err) {
    if (!isUnsupportedTrackerActionError(err)) {
      throw err;
    }

    let targetCompany =
      typeof companyOrId === 'string' ? undefined : companyOrId;
    if (!targetCompany) {
      const companies = await fetchCompanies(token);
      targetCompany = companies.find((c) => c.companyId === companyId);
    }
    if (!targetCompany) {
      throw new TrackerApiError(
        'NOT_FOUND',
        `Client company not found: ${companyId}`
      );
    }

    const updated = await upsertCompany(token, {
      companyId: targetCompany.companyId,
      companyName: targetCompany.companyName,
      status: targetCompany.status,
      primaryAdminEmail: targetCompany.primaryAdminEmail,
      domain: targetCompany.domain,
      companyWebsite: targetCompany.companyWebsite,
      recruiterName: targetCompany.recruiterName,
      recruiterRole: targetCompany.recruiterRole,
      interviewDateTime: targetCompany.interviewDateTime,
      poc1Name: targetCompany.poc1Name,
      poc1Email: targetCompany.poc1Email,
      poc1Contact: targetCompany.poc1Contact,
      poc2Name: targetCompany.poc2Name,
      poc2Email: targetCompany.poc2Email,
      poc2Contact: targetCompany.poc2Contact,
      officeWorkingDays: targetCompany.officeWorkingDays,
      officeOpeningTime: targetCompany.officeOpeningTime,
      officeClosingTime: targetCompany.officeClosingTime,
      notes: targetCompany.notes,
      provisionResources: true,
    });

    if (
      updated.companyId !== 'COMP-DEFAULT' &&
      (!updated.folderId || !updated.spreadsheetId)
    ) {
      throw new TrackerApiError(
        'PROVISIONING_UNAVAILABLE',
        'Workspace provisioning requires the updated Google Apps Script (tracker.company.provision / Drive provisioning). Deploy docs/Code.tracker.gs and retry.'
      );
    }

    return { company: updated };
  }
}

export async function provisionCompanyResources(
  token: string,
  companyOrId: string | CompanyRecord
): Promise<CompanyRecord> {
  const result = await provisionCompanyResourcesWithList(token, companyOrId);
  return result.company;
}

export async function upsertTrackerUser(
  token: string,
  input: UpsertUserInput
): Promise<{ state: TrackerState; user: TrackerUser; meta: TrackerSyncMeta }> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    user: TrackerUser;
  }>('tracker.upsertUser', {
    token,
    user: {
      userId: input.userId?.trim() || undefined,
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      role: toBackendUserRole(input.role),
      status: input.status,
      ...(input.companyId?.trim() ? { companyId: input.companyId.trim() } : {}),
      ...(input.contactNumber !== undefined
        ? { contactNumber: input.contactNumber.trim() }
        : {}),
      ...(input.rejectDuplicate ? { rejectDuplicate: true } : {}),
      ...(input.allowReassign ? { allowReassign: true } : {}),
    },
  });

  return {
    state: normalizeTrackerState(remote.state),
    user: remote.user,
    meta: { backendSynced: true },
  };
}

export async function deleteTrackerUser(
  token: string,
  userId: string,
  companyId?: string
): Promise<{ state?: TrackerState; deletedUserId: string; meta: TrackerSyncMeta }> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state?: TrackerState;
    deletedUserId?: string;
  }>('tracker.deleteUser', {
    token,
    userId: userId.trim(),
    ...(companyId?.trim() ? { companyId: companyId.trim() } : {}),
  });

  return {
    state: remote.state ? normalizeTrackerState(remote.state) : undefined,
    deletedUserId: remote.deletedUserId || userId,
    meta: { backendSynced: true },
  };
}

export async function upsertRequirement(
  token: string,
  input: UpsertRequirementInput
): Promise<{
  state: TrackerState;
  requirement: HiringRequirement;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }

  const requirementPayload: Record<string, unknown> = {
    requirementId: input.requirementId?.trim() || undefined,
    jobTitle: input.jobTitle.trim(),
    department: input.department.trim(),
    location: input.location.trim(),
    openings: Math.max(1, Math.floor(Number(input.openings) || 1)),
    assignedRecruiterIds: Array.from(new Set(input.assignedRecruiterIds)),
    priority: input.priority,
    status: input.status,
  };

  if (input.companyId?.trim()) {
    requirementPayload.companyId = input.companyId.trim();
  }
  if (input.companyName !== undefined) {
    requirementPayload.companyName = input.companyName.trim();
  }
  if (input.experience !== undefined) {
    requirementPayload.experience = input.experience.trim();
  }
  if (input.skills !== undefined) {
    requirementPayload.skills = input.skills.trim();
  }
  if (input.jobDescription !== undefined) {
    requirementPayload.jobDescription = input.jobDescription.trim();
  }
  if (input.jdSource !== undefined) {
    requirementPayload.jdSource = input.jdSource;
  }

  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    requirement: HiringRequirement;
  }>('tracker.upsertRequirement', {
    token,
    requirement: requirementPayload,
  });

  return {
    state: normalizeTrackerState(remote.state),
    requirement: remote.requirement,
    meta: { backendSynced: true },
  };
}

export async function deleteRequirement(
  token: string,
  requirementId: string
): Promise<{
  deleted: true;
  requirementId: string;
  state: TrackerState;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const cleanId = String(requirementId || '').trim();
  if (!cleanId) {
    throw new TrackerApiError(
      'VALIDATION_ERROR',
      'Requirement ID is required.'
    );
  }

  const remote = await postAppsScriptTracker<{
    deleted?: boolean;
    requirementId?: string;
    state: TrackerState;
  }>('tracker.deleteRequirement', {
    token,
    requirementId: cleanId,
  });

  if (!remote || remote.deleted !== true) {
    throw new TrackerApiError(
      'DELETE_NOT_CONFIRMED',
      'The backend did not confirm deletion of this requirement.'
    );
  }

  return {
    deleted: true,
    requirementId: remote.requirementId || cleanId,
    state: normalizeTrackerState(remote.state),
    meta: { backendSynced: true },
  };
}

export async function generateRequirementJd(
  token: string,
  input: GenerateJdInput
): Promise<string> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }

  const payload = {
    jobTitle: input.jobTitle.trim(),
    companyName: input.companyName.trim(),
    location: input.location.trim(),
    experience: input.experience.trim(),
    skills: input.skills.trim(),
    department: input.department?.trim() || undefined,
    previousJd: input.previousJd?.trim() || undefined,
  };

  const remote = await postAppsScriptTracker<{ jobDescription?: string }>(
    'tracker.generateJd',
    {
      token,
      input: payload,
    }
  );

  const generated = (remote.jobDescription || '').trim();
  if (!generated) {
    throw new TrackerApiError(
      'AI_EMPTY_RESPONSE',
      'AI returned an empty Job Description. Please try again.'
    );
  }
  return generated;
}

export async function setDailyTarget(
  token: string,
  input: SetDailyTargetInput
): Promise<{ state: TrackerState; target: DailyTarget; meta: TrackerSyncMeta }> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    target: DailyTarget;
  }>('tracker.setDailyTarget', {
    token,
    target: {
      targetDate: input.targetDate,
      recruiterId: input.recruiterId,
      requirementId: input.requirementId,
      dailyTarget: Math.max(0, Math.floor(Number(input.dailyTarget) || 0)),
      updatedBy: input.updatedBy,
    },
  });

  return {
    state: normalizeTrackerState(remote.state),
    target: remote.target,
    meta: { backendSynced: true },
  };
}

export async function setMonthlyTarget(
  token: string,
  input: SetMonthlyTargetInput
): Promise<{
  state: TrackerState;
  monthlyTarget: MonthlyTarget;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    monthlyTarget: MonthlyTarget;
  }>('tracker.setMonthlyTarget', {
    token,
    target: {
      recruiterId: input.recruiterId.trim(),
      targetMonth: input.targetMonth,
      targetYear: input.targetYear,
      monthlyTarget: input.monthlyTarget,
      createOnly: Boolean(input.createOnly),
      updatedBy: input.updatedBy,
    },
  });

  return {
    state: normalizeTrackerState(remote.state),
    monthlyTarget: remote.monthlyTarget,
    meta: { backendSynced: true },
  };
}

export async function updateMonthlyTarget(
  token: string,
  input: UpdateMonthlyTargetInput
): Promise<{
  state: TrackerState;
  monthlyTarget: MonthlyTarget;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    monthlyTarget: MonthlyTarget;
  }>('tracker.updateMonthlyTarget', {
    token,
    target: {
      targetId: input.targetId.trim(),
      recruiterId: input.recruiterId?.trim(),
      targetMonth: input.targetMonth,
      targetYear: input.targetYear,
      monthlyTarget: input.monthlyTarget,
      updatedBy: input.updatedBy,
    },
  });

  return {
    state: normalizeTrackerState(remote.state),
    monthlyTarget: remote.monthlyTarget,
    meta: { backendSynced: true },
  };
}

export async function fetchMonthlyTargets(
  token: string,
  filters: MonthlyTargetFilters = {}
): Promise<MonthlyTarget[]> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{ monthlyTargets: MonthlyTarget[] }>(
    'tracker.getMonthlyTargets',
    {
      token,
      filters,
    }
  );
  return dedupeMonthlyTargets(
    Array.isArray(remote.monthlyTargets) ? remote.monthlyTargets : []
  );
}

export async function fetchRecruiterMonthlyPerformance(
  token: string,
  input: {
    companyId?: string;
    recruiterId?: string;
    targetMonth: number;
    targetYear: number;
  }
): Promise<RecruiterMonthlyPerformanceApiResult> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return postAppsScriptTracker<RecruiterMonthlyPerformanceApiResult>(
    'tracker.getRecruiterMonthlyPerformance',
    {
      token,
      input,
    }
  );
}

export async function upsertDailySubmission(
  token: string,
  input: UpsertSubmissionInput
): Promise<{
  state: TrackerState;
  submission: DailySubmission;
  meta: TrackerSyncMeta;
}> {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  const remote = await postAppsScriptTracker<{
    state: TrackerState;
    submission: DailySubmission;
  }>('tracker.upsertSubmission', {
    token,
    submission: {
      submissionDate: input.submissionDate,
      recruiterId: input.recruiterId,
      requirementId: input.requirementId,
      profilesSubmitted: Math.max(0, Math.floor(Number(input.profilesSubmitted) || 0)),
      notes: input.notes.trim(),
    },
  });

  return {
    state: normalizeTrackerState(remote.state),
    submission: remote.submission,
    meta: { backendSynced: true },
  };
}
