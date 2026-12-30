import { postAppsScriptTracker, TrackerApiError } from './trackerApi';
import type {
  AvailabilityCheckResult,
  CalendarConnectionMeta,
  CalendarProvider,
  CalendarStatusResponse,
  CandidateConsent,
  CommunicationLogEntry,
  FollowupConversation,
  FollowupOverviewResponse,
  FollowupRule,
  GenerateMeetLinkResult,
  InterviewScheduleRecord,
  ScheduleListResponse,
  ScheduleMutationResult,
  UpsertInterviewScheduleInput,
} from '../types/interviewAutomation';

function requireToken(token: string | null): string {
  if (!token) {
    throw new TrackerApiError('UNAUTHORIZED', 'Authentication required.');
  }
  return token;
}

export function isUnsupportedTrackerActionError(err: unknown): boolean {
  return (
    err instanceof TrackerApiError &&
    (err.code === 'UNKNOWN_ACTION' || err.message.startsWith('Unsupported tracker action:'))
  );
}

export async function postInterviewAutomationAction<T>(
  action: string,
  payload: Record<string, unknown> & { token: string }
): Promise<T> {
  try {
    return await postAppsScriptTracker<T>(action, payload);
  } catch (err) {
    if (isUnsupportedTrackerActionError(err)) {
      throw new TrackerApiError(
        'MODULE_NOT_DEPLOYED',
        'Interview Scheduling & Follow-up backend is not deployed on Apps Script yet. Deploy docs/Code.interviewAutomation.gs and updated docs/Code.tracker.gs.'
      );
    }
    throw err;
  }
}

export async function fetchCalendarStatus(token: string): Promise<CalendarStatusResponse> {
  requireToken(token);
  const gasStatus = await postInterviewAutomationAction<CalendarStatusResponse>(
    'tracker.calendar.getStatus',
    { token }
  );
  return {
    ...gasStatus,
    capabilities: {
      googleConfigured: Boolean(gasStatus.capabilities?.googleConfigured),
      microsoftConfigured: Boolean(gasStatus.capabilities?.microsoftConfigured),
      whatsappConfigured: Boolean(gasStatus.capabilities?.whatsappConfigured),
      geminiConfigured: Boolean(gasStatus.capabilities?.geminiConfigured),
    },
    masterCalendarAvailable: Boolean(gasStatus.masterCalendarAvailable),
    effectiveCalendarProvider: gasStatus.effectiveCalendarProvider,
    effectiveCalendarLabel: gasStatus.effectiveCalendarLabel || '',
  };
}

export async function startCalendarOAuthFlow(
  token: string,
  provider: CalendarProvider
): Promise<{ accountEmail: string; provider: CalendarProvider }> {
  requireToken(token);
  const returnOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  let authorizeUrl: string | null = null;

  try {
    const gasRes = await postInterviewAutomationAction<{ authorizeUrl?: string }>(
      'tracker.calendar.getAuthorizeUrl',
      { token, provider, returnOrigin }
    );
    if (gasRes?.authorizeUrl) {
      authorizeUrl = gasRes.authorizeUrl;
    }
  } catch (gasErr) {
    if (isUnsupportedTrackerActionError(gasErr)) {
      throw new TrackerApiError(
        'OAUTH_SERVER_UNAVAILABLE',
        'Calendar OAuth requires GOOGLE_CALENDAR_CLIENT_ID configured in Apps Script Properties. Universal .ics email invitations remain active.'
      );
    }
    throw gasErr;
  }

  if (!authorizeUrl) {
    throw new TrackerApiError(
      'CALENDAR_OAUTH_UNAVAILABLE',
      'Unable to initialize Calendar OAuth connection. Check OAuth credentials in Apps Script properties.'
    );
  }
  const popup = window.open(
    authorizeUrl,
    'ta360-calendar-oauth',
    'width=540,height=680,menubar=no,toolbar=no,status=no'
  );
  if (!popup) {
    throw new TrackerApiError(
      'POPUP_BLOCKED',
      'Popup window was blocked by your browser. Please allow popups and try again.'
    );
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new TrackerApiError('OAUTH_TIMEOUT', 'Calendar connection timed out.'));
    }, 180000);

    const pollClosed = window.setInterval(() => {
      if (popup.closed && !settled) {
        window.setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(
              new TrackerApiError(
                'OAUTH_CANCELLED',
                'Calendar connection window was closed before completion.'
              )
            );
          }
        }, 400);
      }
    }, 500);

    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (event.source !== popup) return;
      const data = event.data as {
        type?: string;
        success?: boolean;
        provider?: CalendarProvider;
        accountEmail?: string;
        message?: string;
        code?: string;
        state?: string;
        returnOrigin?: string;
      } | null;
      if (!data) return;

      if (data.type === 'TA360_CALENDAR_OAUTH_CODE' && data.code && data.state) {
        if (settled) return;
        settled = true;
        cleanup();
        void exchangeCalendarOAuthCode(token, {
          code: data.code,
          state: data.state,
          returnOrigin: data.returnOrigin || returnOrigin,
        })
          .then((conn) => {
            resolve({
              provider: conn.provider || provider,
              accountEmail: conn.accountEmail || '',
            });
          })
          .catch((err) => {
            reject(
              err instanceof TrackerApiError
                ? err
                : new TrackerApiError(
                    'OAUTH_FAILED',
                    err instanceof Error ? err.message : 'Calendar authorization exchange failed.'
                  )
            );
          });
        return;
      }

      if (data.type !== 'TA360_CALENDAR_OAUTH_RESULT') return;
      if (settled) return;
      settled = true;
      cleanup();
      if (data.success) {
        resolve({
          provider: data.provider || provider,
          accountEmail: data.accountEmail || '',
        });
      } else {
        reject(
          new TrackerApiError(
            'OAUTH_FAILED',
            data.message || 'Calendar authorization failed.'
          )
        );
      }
    }

    function cleanup() {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timeoutId);
      window.clearInterval(pollClosed);
    }

    window.addEventListener('message', onMessage);
  });
}

export async function disconnectCalendarProvider(
  token: string,
  provider?: CalendarProvider
): Promise<void> {
  requireToken(token);
  await postInterviewAutomationAction('tracker.calendar.disconnect', {
    token,
    provider,
  });
}

export async function saveCalendarConnection(
  token: string,
  input: {
    provider: CalendarProvider;
    accountEmail: string;
    accessToken: string;
    refreshToken?: string;
    displayName?: string;
    scopes?: string;
    expiresIn?: number;
  }
): Promise<CalendarConnectionMeta> {
  requireToken(token);
  const res = await postInterviewAutomationAction<{ connection: CalendarConnectionMeta }>(
    'tracker.calendar.saveConnection',
    { token, ...input }
  );
  return res.connection;
}

export async function exchangeCalendarOAuthCode(
  token: string,
  input: {
    code: string;
    state: string;
    returnOrigin: string;
  }
): Promise<CalendarConnectionMeta> {
  requireToken(token);
  const res = await postInterviewAutomationAction<{ connection: CalendarConnectionMeta }>(
    'tracker.calendar.exchangeCode',
    { token, ...input }
  );
  return res.connection;
}

export async function checkInterviewAvailability(
  token: string,
  input: {
    startTimeIso: string;
    endTimeIso: string;
    timezone: string;
    submissionId?: string;
    interviewerEmail?: string;
    excludeScheduleId?: string;
    companyId?: string;
  }
): Promise<AvailabilityCheckResult> {
  requireToken(token);
  return postInterviewAutomationAction<AvailabilityCheckResult>('tracker.calendar.checkAvailability', {
    token,
    ...input,
  });
}

export async function fetchInterviewSchedules(
  token: string,
  submissionId?: string,
  companyId?: string
): Promise<ScheduleListResponse> {
  requireToken(token);
  const payload: Record<string, unknown> & { token: string } = {
    token,
    submissionId,
  };
  if (companyId) payload.companyId = companyId;
  const res = await postInterviewAutomationAction<ScheduleListResponse>('tracker.schedule.list', payload);
  return {
    schedules: Array.isArray(res.schedules) ? res.schedules : [],
    calendarConnection: res.calendarConnection ?? null,
    capabilities: res.capabilities ?? {
      googleConfigured: false,
      microsoftConfigured: false,
      whatsappConfigured: false,
      geminiConfigured: false,
    },
    masterCalendarAvailable: Boolean(res.masterCalendarAvailable),
    effectiveCalendarProvider: res.effectiveCalendarProvider,
    effectiveCalendarLabel: res.effectiveCalendarLabel || '',
  };
}

export async function createInterviewSchedule(
  token: string,
  input: UpsertInterviewScheduleInput
): Promise<ScheduleMutationResult> {
  requireToken(token);
  const res = await postInterviewAutomationAction<ScheduleMutationResult>(
    'tracker.schedule.create',
    { token, ...input }
  );
  return {
    schedule: res.schedule,
    inviteDelivery: res.inviteDelivery,
    meetStatus: res.meetStatus ?? res.schedule?.meetStatus,
    meetError: res.meetError ?? res.schedule?.meetError,
  };
}

export async function rescheduleInterviewSchedule(
  token: string,
  input: UpsertInterviewScheduleInput & { scheduleId: string }
): Promise<ScheduleMutationResult> {
  requireToken(token);
  const res = await postInterviewAutomationAction<ScheduleMutationResult>(
    'tracker.schedule.reschedule',
    { token, ...input }
  );
  return {
    schedule: res.schedule,
    inviteDelivery: res.inviteDelivery,
    meetStatus: res.meetStatus ?? res.schedule?.meetStatus,
    meetError: res.meetError ?? res.schedule?.meetError,
  };
}

export async function generateInterviewMeetLink(
  token: string,
  input: {
    scheduleId?: string;
    submissionId?: string;
    existingEventId?: string;
    roundName?: string;
    startTimeIso?: string;
    endTimeIso?: string;
    timezone?: string;
    companyId?: string;
  }
): Promise<GenerateMeetLinkResult> {
  requireToken(token);
  return postInterviewAutomationAction<GenerateMeetLinkResult>(
    'tracker.calendar.generateMeetLink',
    { token, ...input }
  );
}

export async function cancelInterviewSchedule(
  token: string,
  scheduleId: string,
  reason: string
): Promise<ScheduleMutationResult> {
  requireToken(token);
  const res = await postInterviewAutomationAction<ScheduleMutationResult>(
    'tracker.schedule.cancel',
    { token, scheduleId, reason }
  );
  return {
    schedule: res.schedule,
    inviteDelivery: res.inviteDelivery,
  };
}

export async function completeInterviewSchedule(
  token: string,
  input: {
    scheduleId: string;
    interviewFeedback?: string;
    interviewResult?: 'Pending' | 'Pass' | 'Fail' | 'On Hold';
    overallSelectionStatus?: 'Pending' | 'Selected' | 'Not Selected' | 'On Hold';
  }
): Promise<InterviewScheduleRecord> {
  requireToken(token);
  const res = await postInterviewAutomationAction<{ schedule: InterviewScheduleRecord }>(
    'tracker.schedule.complete',
    { token, ...input }
  );
  return res.schedule;
}

export async function fetchFollowupOverview(
  token: string,
  submissionId?: string,
  companyId?: string
): Promise<FollowupOverviewResponse> {
  requireToken(token);
  const payload: Record<string, unknown> & { token: string } = {
    token,
    submissionId,
  };
  if (companyId) payload.companyId = companyId;
  const res = await postInterviewAutomationAction<FollowupOverviewResponse>('tracker.followup.overview', payload);
  return {
    rules: Array.isArray(res.rules) ? res.rules : [],
    consents: Array.isArray(res.consents) ? res.consents : [],
    conversations: Array.isArray(res.conversations) ? res.conversations : [],
    logs: Array.isArray(res.logs) ? res.logs : [],
    capabilities: res.capabilities ?? {
      googleConfigured: false,
      microsoftConfigured: false,
      whatsappConfigured: false,
      geminiConfigured: false,
    },
  };
}

export async function updateFollowupRule(
  token: string,
  rule: {
    ruleId: string;
    delayMinutes: number;
    channel: 'email' | 'whatsapp' | 'both';
    enabled: boolean;
    subjectTemplate: string;
    templateText: string;
    companyId?: string;
  }
): Promise<FollowupRule> {
  requireToken(token);
  const res = await postInterviewAutomationAction<{ rule: FollowupRule }>('tracker.followup.updateRule', {
    token,
    ...rule,
  });
  return res.rule;
}

export async function updateCandidateConsent(
  token: string,
  input: {
    submissionId: string;
    emailConsent?: boolean;
    whatsappConsent?: boolean;
    optOutReason?: string;
  }
): Promise<CandidateConsent> {
  requireToken(token);
  const res = await postInterviewAutomationAction<{ consent: CandidateConsent }>(
    'tracker.followup.setConsent',
    { token, ...input }
  );
  return res.consent;
}

export async function sendManualFollowupMessage(
  token: string,
  input: {
    submissionId: string;
    channel: 'email' | 'whatsapp';
    subject?: string;
    message: string;
    stage?: string;
  }
): Promise<{ log: CommunicationLogEntry; conversation: FollowupConversation }> {
  requireToken(token);
  return postInterviewAutomationAction<{ log: CommunicationLogEntry; conversation: FollowupConversation }>(
    'tracker.followup.sendManual',
    { token, ...input }
  );
}

export async function runScheduledFollowupsNow(
  token: string,
  companyId?: string
): Promise<{ evaluated: number; dispatched: number; executedAt: string }> {
  requireToken(token);
  return postInterviewAutomationAction<{ evaluated: number; dispatched: number; executedAt: string }>(
    'tracker.followup.runScheduler',
    {
      token,
      ...(companyId ? { companyId } : {}),
    }
  );
}
