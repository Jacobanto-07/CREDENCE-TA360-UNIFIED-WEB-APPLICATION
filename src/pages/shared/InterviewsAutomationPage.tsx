import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Settings2,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { CalendarConnectionCard } from '../../components/interviews/CalendarConnectionCard';
import { FollowupAutomationPanel } from '../../components/interviews/FollowupAutomationPanel';
import { InterviewCalendarView } from '../../components/interviews/InterviewCalendarView';
import { InterviewSchedulerModal } from '../../components/interviews/InterviewSchedulerModal';
import { getPortalLabelFromPath, getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  cancelInterviewSchedule,
  checkInterviewAvailability,
  completeInterviewSchedule,
  createInterviewSchedule,
  disconnectCalendarProvider,
  fetchCalendarStatus,
  fetchFollowupOverview,
  fetchInterviewSchedules,
  generateInterviewMeetLink,
  rescheduleInterviewSchedule,
  startCalendarOAuthFlow,
} from '../../services/interviewAutomationApi';
import { fetchProfileSubmissions } from '../../services/profileSubmissionApi';
import { isSessionInvalidError } from '../../services/trackerApi';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  BackendAutomationCapabilities,
  CalendarConnectionMeta,
  CalendarProvider,
  FollowupOverviewResponse,
  InterviewScheduleRecord,
  UpsertInterviewScheduleInput,
} from '../../types/interviewAutomation';
import { formatDateTimeRangeInTimeZone } from '../../utils/interviewTime';
import { getMeetingStatusInfo } from '../../utils/interviewMeeting';

interface InterviewsAutomationPageProps {
  mode: 'admin' | 'recruiter';
}

type ActiveTab = 'schedule' | 'rules';

function formatDateTimeRange(startIso: string, endIso: string, tz: string): string {
  return formatDateTimeRangeInTimeZone(startIso, endIso, tz);
}

function statusBadgeClass(status: string): string {
  if (status === 'Scheduled' || status === 'Rescheduled') {
    return 'border-blue-200 bg-blue-50 text-blue-800';
  }
  if (status === 'Completed') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  return 'border-red-200 bg-red-50 text-red-800';
}

const EMPTY_CAPABILITIES: BackendAutomationCapabilities = {
  googleConfigured: false,
  microsoftConfigured: false,
  whatsappConfigured: false,
  geminiConfigured: false,
};

export function InterviewsAutomationPage({ mode }: InterviewsAutomationPageProps) {
  const isAdmin = mode === 'admin';
  const location = useLocation();
  const portalLabel = getPortalLabelFromPath(getWorkspaceBasePath(location.pathname));
  const { token, user, handleAuthFailure } = useAuth();
  const { state, selectedCompanyId, isCompanyReadOnly } = useTracker();
  const companyScopeFilter = user?.role === 'SUPER_ADMIN' ? selectedCompanyId : undefined;

  const [activeTab, setActiveTab] = useState<ActiveTab>('schedule');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<ProfileSubmission[]>([]);
  const [schedules, setSchedules] = useState<InterviewScheduleRecord[]>([]);
  const [calendarConnection, setCalendarConnection] = useState<CalendarConnectionMeta | null>(null);
  const [masterCalendarAvailable, setMasterCalendarAvailable] = useState(false);
  const [effectiveCalendarLabel, setEffectiveCalendarLabel] = useState('');
  const [capabilities, setCapabilities] = useState<BackendAutomationCapabilities>(EMPTY_CAPABILITIES);
  const [followupOverview, setFollowupOverview] = useState<FollowupOverviewResponse>({
    rules: [],
    consents: [],
    conversations: [],
    logs: [],
    capabilities: EMPTY_CAPABILITIES,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'Completed' | 'Cancelled'>('active');

  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<InterviewScheduleRecord | null>(null);
  const [scheduleDisplayMode, setScheduleDisplayMode] = useState<'calendar' | 'table'>('calendar');

  const [cancelTarget, setCancelTarget] = useState<InterviewScheduleRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('Rescheduling / schedule change requested.');
  const [cancelling, setCancelling] = useState(false);

  const [completeTarget, setCompleteTarget] = useState<InterviewScheduleRecord | null>(null);
  const [completeFeedback, setCompleteFeedback] = useState('');
  const [completeResult, setCompleteResult] = useState<'Pending' | 'Pass' | 'Fail' | 'On Hold'>('Pass');
  const [completeSelection, setCompleteSelection] = useState<'Pending' | 'Selected' | 'Not Selected' | 'On Hold'>('Pending');
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    document.title = `Interviews & Follow-up — ${portalLabel} | Credence TA360`;
  }, [portalLabel]);

  useEffect(() => {
    setSchedulerOpen(false);
    setEditingSchedule(null);
    setCancelTarget(null);
    setCompleteTarget(null);
  }, [companyScopeFilter]);

  const loadWorkspace = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [profilesRes, schedRes, calRes, fuRes] = await Promise.all([
        fetchProfileSubmissions(token, companyScopeFilter ? { companyId: companyScopeFilter } : {}),
        fetchInterviewSchedules(token, undefined, companyScopeFilter),
        fetchCalendarStatus(token),
        fetchFollowupOverview(token, undefined, companyScopeFilter),
      ]);
      setCandidates(profilesRes);
      setSchedules(schedRes.schedules);
      setCalendarConnection(calRes.connection);
      setMasterCalendarAvailable(Boolean(calRes.masterCalendarAvailable ?? schedRes.masterCalendarAvailable));
      setEffectiveCalendarLabel(calRes.effectiveCalendarLabel || schedRes.effectiveCalendarLabel || '');
      setCapabilities(calRes.capabilities);
      setFollowupOverview(fuRes);
    } catch (err) {
      if (isSessionInvalidError(err)) {
        handleAuthFailure(err instanceof Error ? err.message : undefined);
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load Interview Scheduling & Follow-up workspace.'
      );
    } finally {
      setLoading(false);
    }
  }, [token, companyScopeFilter, handleAuthFailure]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const requirementMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of state.requirements) {
      map.set(r.requirementId, r.jobTitle);
    }
    return map;
  }, [state.requirements]);

  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return schedules.filter((s) => {
      if (statusFilter === 'active') {
        if (s.scheduleStatus !== 'Scheduled' && s.scheduleStatus !== 'Rescheduled') {
          return false;
        }
      } else if (statusFilter !== 'all' && s.scheduleStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.candidateName.toLowerCase().includes(q) ||
        s.candidateEmail.toLowerCase().includes(q) ||
        s.interviewerName.toLowerCase().includes(q) ||
        s.interviewerEmail.toLowerCase().includes(q) ||
        s.roundName.toLowerCase().includes(q) ||
        (requirementMap.get(s.requirementId) || '').toLowerCase().includes(q)
      );
    });
  }, [schedules, statusFilter, searchQuery, requirementMap]);

  async function handleConnectProvider(provider: CalendarProvider) {
    if (!token || isCompanyReadOnly) return;
    setError(null);
    setBanner(null);
    try {
      const result = await startCalendarOAuthFlow(token, provider);
      await loadWorkspace();
      setBanner(
        `Connected ${result.provider === 'google' ? 'Google Calendar' : 'Microsoft Outlook'} (${result.accountEmail}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect calendar.');
    }
  }

  async function handleDisconnectProvider(provider?: CalendarProvider) {
    if (!token || isCompanyReadOnly) return;
    setError(null);
    setBanner(null);
    try {
      await disconnectCalendarProvider(token, provider);
      await loadWorkspace();
      setBanner('Calendar disconnected. Universal .ics email invitations remain active.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect calendar.');
    }
  }

  async function handleSaveSchedule(
    input: UpsertInterviewScheduleInput,
    isReschedule: boolean
  ) {
    if (isCompanyReadOnly) {
      throw new Error('Company inspection view is read-only.');
    }
    if (!token) return;
    setBanner(null);
    setError(null);
    const result =
      isReschedule && input.scheduleId
        ? await rescheduleInterviewSchedule(token, { ...input, scheduleId: input.scheduleId })
        : await createInterviewSchedule(token, input);

    const actionWord = isReschedule ? 'rescheduled' : 'scheduled';
    const shouldHaveSent = input.sendInvites !== false;
    const delivery = result.inviteDelivery;
    const meetInfo = getMeetingStatusInfo({
      meetUrl: result.schedule.meetUrl,
      meetingProvider: result.schedule.meetingProvider,
      meetStatus: result.meetStatus ?? result.schedule.meetStatus,
      meetError: result.meetError ?? result.schedule.meetError,
      calendarProvider: result.schedule.calendarProvider,
    });
    const meetWarning =
      meetInfo.status === 'pending'
        ? ` ${meetInfo.description}`
        : meetInfo.status === 'failed'
          ? ` Google Meet link could not be generated: ${meetInfo.description}`
          : '';
    const meetSavedNote =
      meetInfo.status === 'ready'
        ? ` ${meetInfo.label} link saved and attached to invitations.`
        : '';

    if (meetInfo.status === 'failed' || meetInfo.status === 'pending') {
      const emailPart =
        shouldHaveSent && delivery?.sent
          ? ` Invitations sent via ${delivery.providerUsed}.`
          : shouldHaveSent && delivery && !delivery.sent
            ? ` Email invitations also failed: ${delivery.error || 'Unknown email dispatch error.'}`
            : '';
      setError(`Interview was ${actionWord}.${meetWarning}${emailPart}`);
    } else if (!shouldHaveSent) {
      setBanner(`Interview ${actionWord}.${meetSavedNote} Email invitations were not requested.`);
    } else if (delivery?.sent) {
      const recipientList = delivery.recipients.length
        ? delivery.recipients.join(', ')
        : 'candidate and interviewer';
      setBanner(
        `Interview ${actionWord} and calendar invitations sent via ${delivery.providerUsed} to ${recipientList}.${meetSavedNote}`
      );
    } else if (delivery && !delivery.sent) {
      setError(
        `Interview was ${actionWord},${meetSavedNote} but email invitations could NOT be sent: ${
          delivery.error || 'Unknown email dispatch error.'
        }`
      );
    } else if (result.schedule.inviteSentAt) {
      setBanner(`Interview ${actionWord} and calendar invitations sent.${meetSavedNote}`);
    } else {
      setError(
        `Interview was ${actionWord},${meetSavedNote} but email invitation delivery was not confirmed by the server. Verify Apps Script email permissions and quota.`
      );
    }

    await loadWorkspace();
  }

  async function handleConfirmCancel() {
    if (!token || !cancelTarget || isCompanyReadOnly) return;
    setCancelling(true);
    setError(null);
    setBanner(null);
    try {
      const result = await cancelInterviewSchedule(
        token,
        cancelTarget.scheduleId,
        cancelReason.trim()
      );
      setCancelTarget(null);
      if (result.inviteDelivery?.sent) {
        setBanner(
          `Interview cancelled and cancellation (.ics) notice emailed via ${result.inviteDelivery.providerUsed} to ${result.inviteDelivery.recipients.join(', ')}.`
        );
      } else if (result.inviteDelivery && !result.inviteDelivery.sent) {
        setError(
          `Interview cancelled, but cancellation email could NOT be sent: ${
            result.inviteDelivery.error || 'Unknown email dispatch error.'
          }`
        );
      } else {
        setBanner('Interview cancelled. Cancellation email delivery was not confirmed.');
      }
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel interview.');
    } finally {
      setCancelling(false);
    }
  }

  async function handleConfirmComplete() {
    if (!token || !completeTarget || isCompanyReadOnly) return;
    setCompleting(true);
    setError(null);
    try {
      await completeInterviewSchedule(token, {
        scheduleId: completeTarget.scheduleId,
        interviewFeedback: completeFeedback.trim(),
        interviewResult: completeResult,
        overallSelectionStatus: completeSelection,
      });
      setCompleteTarget(null);
      setCompleteFeedback('');
      setBanner('Interview marked as completed and feedback recorded.');
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete interview.');
    } finally {
      setCompleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {isAdmin ? 'Team Interview & Automation Hub' : 'My Interviews & Follow-up Automation'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Interviews &amp; Follow-up Automation
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadWorkspace()}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {!isCompanyReadOnly && (
            <button
              type="button"
              onClick={() => {
                setEditingSchedule(null);
                setSchedulerOpen(true);
              }}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              <span>Schedule Interview</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="border-b border-slate-200 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('schedule')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            activeTab === 'schedule'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Interview Schedule &amp; Calendar</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('rules')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            activeTab === 'rules'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Follow-up Rules, Consent &amp; History</span>
        </button>
      </div>

      {banner && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
          <span>{banner}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2"
        >
          <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {activeTab === 'schedule' ? (
        <div className="space-y-5">
          <CalendarConnectionCard
            loginEmail={user?.email || ''}
            connection={calendarConnection}
            capabilities={capabilities}
            masterCalendarAvailable={masterCalendarAvailable}
            effectiveCalendarLabel={effectiveCalendarLabel}
            busy={loading}
            readOnly={isCompanyReadOnly}
            onConnect={handleConnectProvider}
            onDisconnect={handleDisconnectProvider}
          />

                    <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-xl border border-slate-200 p-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {isAdmin ? 'Team Interview Schedule' : 'My Interview Schedule'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {filteredSchedules.length} interview(s) matching current filters
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search candidate, interviewer, round..."
                  className="h-9 rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
                />
                <select
                  aria-label="Filter interview status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'active' | 'all' | 'Completed' | 'Cancelled')
                  }
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="active">Upcoming / Active</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                  <option value="all">All Interviews</option>
                </select>

                <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setScheduleDisplayMode('calendar')}
                    className={`px-3 py-1.5 rounded-md transition-colors ${
                      scheduleDisplayMode === 'calendar' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Calendar Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleDisplayMode('table')}
                    className={`px-3 py-1.5 rounded-md transition-colors ${
                      scheduleDisplayMode === 'table' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Table View
                  </button>
                </div>
              </div>
            </div>

            {scheduleDisplayMode === 'calendar' ? (
              <InterviewCalendarView
                schedules={filteredSchedules}
                requirementMap={requirementMap}
                readOnly={isCompanyReadOnly}
                onScheduleClick={(s) => {
                  if (isCompanyReadOnly) return;
                  setEditingSchedule(s);
                  setSchedulerOpen(true);
                }}
                onNewSchedule={() => {
                  if (isCompanyReadOnly) return;
                  setEditingSchedule(null);
                  setSchedulerOpen(true);
                }}
              />
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                {loading && schedules.length === 0 ? (
                  <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Loading interview schedule...</span>
                  </div>
                ) : filteredSchedules.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-900">No scheduled interviews found</p>
                    <p className="text-xs text-slate-500">
                      Use Schedule Interview to check availability and send calendar invites to candidates and interviewers on any email provider.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[920px] text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="py-3 px-4">Candidate &amp; Role</th>
                          <th className="py-3 px-4">Round</th>
                          <th className="py-3 px-4">Date &amp; Time</th>
                          <th className="py-3 px-4">Interviewer</th>
                          <th className="py-3 px-4">Meeting</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredSchedules.map((s) => {
                          const isActive =
                            s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled';
                          return (
                            <tr key={s.scheduleId} className="hover:bg-slate-50/70 align-top">
                              <td className="py-3.5 px-4">
                                <p className="font-semibold text-slate-900 text-sm">{s.candidateName}</p>
                                <p className="text-slate-600">{requirementMap.get(s.requirementId) || s.requirementId}</p>
                                <p className="text-[11px] text-slate-500 font-mono mt-0.5">{s.candidateEmail}</p>
                              </td>
                              <td className="py-3.5 px-4">
                                <p className="font-medium text-slate-900">{s.roundName}</p>
                                <p className="text-[11px] text-slate-500 font-mono">Seq #{s.icsSequence}</p>
                              </td>
                              <td className="py-3.5 px-4 font-mono text-slate-700">
                                {formatDateTimeRange(s.startTimeIso, s.endTimeIso, s.timezone)}
                              </td>
                              <td className="py-3.5 px-4">
                                <p className="font-medium text-slate-900">{s.interviewerName}</p>
                                <p className="text-[11px] text-slate-500 font-mono">{s.interviewerEmail}</p>
                              </td>
                              <td className="py-3.5 px-4">
                                {(() => {
                                  const meetInfo = getMeetingStatusInfo(s);
                                  if (meetInfo.status === 'ready' && isActive) {
                                    return (
                                      <div className="space-y-1">
                                        <a
                                          href={meetInfo.safeUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium whitespace-nowrap"
                                        >
                                          <Video className="h-3.5 w-3.5" />
                                          <span>{meetInfo.buttonLabel}</span>
                                          <ExternalLink className="h-3 w-3 opacity-80" />
                                        </a>
                                        <p
                                          title={meetInfo.safeUrl}
                                          className="text-[11px] font-mono text-slate-500 max-w-[190px] truncate"
                                        >
                                          {meetInfo.safeUrl}
                                        </p>
                                      </div>
                                    );
                                  }
                                  if (meetInfo.status === 'pending' && isActive) {
                                    return (
                                      <div className="space-y-1">
                                        <span
                                          title={meetInfo.description}
                                          className="inline-block px-2 py-1 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-medium whitespace-nowrap"
                                        >
                                          {meetInfo.label}
                                        </span>
                                        <p className="text-[11px] text-amber-800 max-w-[200px] leading-snug">
                                          {meetInfo.description}
                                        </p>
                                      </div>
                                    );
                                  }
                                  if (meetInfo.status === 'failed' && isActive) {
                                    return (
                                      <div className="space-y-1">
                                        <span
                                          title={meetInfo.description}
                                          className="inline-block px-2 py-1 rounded border border-red-200 bg-red-50 text-red-800 text-[11px] font-medium whitespace-nowrap"
                                        >
                                          {meetInfo.label}
                                        </span>
                                        <p className="text-[11px] text-red-700 max-w-[200px] leading-snug">
                                          {meetInfo.description}
                                        </p>
                                      </div>
                                    );
                                  }
                                  if (meetInfo.status === 'ready' && !isActive) {
                                    return (
                                      <span className="text-slate-600 font-medium">
                                        {meetInfo.label}
                                      </span>
                                    );
                                  }
                                  return (
                                    <span className="text-slate-500 capitalize">
                                      {s.calendarProvider.replace('_', ' ')}
                                    </span>
                                  );
                                })()}
                              </td>
                              <td className="py-3.5 px-4">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${statusBadgeClass(
                                    s.scheduleStatus
                                  )}`}
                                >
                                  {s.scheduleStatus}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-1.5">
                                {isActive && !isCompanyReadOnly ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingSchedule(s);
                                        setSchedulerOpen(true);
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700"
                                    >
                                      Reschedule
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setCompleteTarget(s)}
                                      className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 font-medium text-emerald-800"
                                    >
                                      Complete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setCancelTarget(s)}
                                      className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 font-medium text-red-700 inline-flex items-center gap-1"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      <span>Cancel</span>
                                    </button>
                                  </>
                                ) : isCompanyReadOnly ? (
                                  <span className="text-[11px] text-slate-400">Read-only</span>
                                ) : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : token ? (
        <FollowupAutomationPanel
          token={token}
          isAdmin={isAdmin}
          readOnly={isCompanyReadOnly}
          companyId={companyScopeFilter}
          candidates={candidates}
          overview={followupOverview}
          onRefreshOverview={loadWorkspace}
        />
      ) : null}

      <InterviewSchedulerModal
        open={schedulerOpen && !isCompanyReadOnly}
        candidates={candidates}
        requirements={state.requirements}
        editingSchedule={editingSchedule}
        calendarConnection={calendarConnection}
        masterCalendarAvailable={masterCalendarAvailable}
        effectiveCalendarLabel={effectiveCalendarLabel}
        onClose={() => {
          setSchedulerOpen(false);
          setEditingSchedule(null);
        }}
        onCheckAvailability={(input) =>
          checkInterviewAvailability(token || '', { ...input, companyId: companyScopeFilter })
        }
        onGenerateMeetLink={(input) =>
          generateInterviewMeetLink(token || '', { ...input, companyId: companyScopeFilter })
        }
        onMeetGenerated={(updated) => {
          setSchedules((prev) =>
            prev.map((s) => (s.scheduleId === updated.scheduleId ? updated : s))
          );
          setEditingSchedule((prev) =>
            prev && prev.scheduleId === updated.scheduleId ? updated : prev
          );
        }}
        onSave={handleSaveSchedule}
      />

      {/* Cancel Confirmation Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Cancel Scheduled Interview?
              </h2>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Cancelling <strong>{cancelTarget.roundName}</strong> for{' '}
              <strong>{cancelTarget.candidateName}</strong> will remove any connected calendar event and email a cancellation notice (.ics) to all attendees.
            </p>
            <div>
              <label htmlFor="cancel-reason" className="block text-xs font-medium text-slate-700 mb-1">
                Cancellation Reason
              </label>
              <input
                id="cancel-reason"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                disabled={cancelling}
                className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
              >
                Keep Interview
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                {cancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Confirm Cancel</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mark Interview Completed Modal */}
      {completeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Complete Interview &amp; Record Outcome
              </h2>
              <button
                type="button"
                onClick={() => setCompleteTarget(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              {completeTarget.candidateName} · {completeTarget.roundName}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Round Result
                </label>
                <select
                  value={completeResult}
                  onChange={(e) =>
                    setCompleteResult(e.target.value as 'Pending' | 'Pass' | 'Fail' | 'On Hold')
                  }
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="Pass">Pass</option>
                  <option value="Fail">Fail</option>
                  <option value="On Hold">On Hold</option>
                  <option value="Pending">Pending</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Overall Selection
                </label>
                <select
                  value={completeSelection}
                  onChange={(e) =>
                    setCompleteSelection(
                      e.target.value as 'Pending' | 'Selected' | 'Not Selected' | 'On Hold'
                    )
                  }
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="Pending">Pending</option>
                  <option value="Selected">Selected</option>
                  <option value="Not Selected">Not Selected</option>
                  <option value="On Hold">On Hold</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Interviewer Feedback
              </label>
              <textarea
                rows={3}
                value={completeFeedback}
                onChange={(e) => setCompleteFeedback(e.target.value)}
                placeholder="Key evaluation notes..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompleteTarget(null)}
                disabled={completing}
                className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={completing}
                onClick={() => void handleConfirmComplete()}
                className="h-9 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                {completing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Mark Completed</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
