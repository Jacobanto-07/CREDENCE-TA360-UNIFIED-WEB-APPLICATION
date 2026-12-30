import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Video,
  X,
} from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type { HiringRequirement } from '../../types/tracker';
import type {
  AvailabilityCheckResult,
  CalendarConnectionMeta,
  GenerateMeetLinkResult,
  InterviewScheduleRecord,
  UpsertInterviewScheduleInput,
} from '../../types/interviewAutomation';
import {
  defaultStartLocalInTimeZone,
  formatDateTimeRangeInTimeZone,
  localDateTimeInTimeZoneToUtcIso,
  utcIsoToLocalDateTimeInput,
} from '../../utils/interviewTime';
import { getMeetingStatusInfo, isSafeMeetingUrl } from '../../utils/interviewMeeting';

interface InterviewSchedulerModalProps {
  open: boolean;
  candidates: ProfileSubmission[];
  requirements: HiringRequirement[];
  editingSchedule: InterviewScheduleRecord | null;
  preselectedSubmissionId?: string;
  calendarConnection: CalendarConnectionMeta | null;
  masterCalendarAvailable?: boolean;
  effectiveCalendarLabel?: string;
  onClose: () => void;
  onCheckAvailability: (input: {
    startTimeIso: string;
    endTimeIso: string;
    timezone: string;
    submissionId?: string;
    interviewerEmail?: string;
    excludeScheduleId?: string;
  }) => Promise<AvailabilityCheckResult>;
  onGenerateMeetLink?: (input: {
    scheduleId?: string;
    submissionId?: string;
    existingEventId?: string;
    roundName?: string;
    startTimeIso?: string;
    endTimeIso?: string;
    timezone?: string;
  }) => Promise<GenerateMeetLinkResult>;
  onMeetGenerated?: (schedule: InterviewScheduleRecord) => void;
  onSave: (
    input: UpsertInterviewScheduleInput,
    isReschedule: boolean
  ) => Promise<void>;
}

const ROUND_PRESETS = [
  'Screening',
  'Technical Round 1',
  'Technical Round 2',
  'Managerial Round',
  'HR Round',
  'Final Round',
];

const TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Dubai',
  'Asia/Singapore',
];

function defaultStartLocal(tz: string): string {
  return defaultStartLocalInTimeZone(tz);
}

export function InterviewSchedulerModal({
  open,
  candidates,
  requirements,
  editingSchedule,
  preselectedSubmissionId,
  calendarConnection,
  masterCalendarAvailable = false,
  effectiveCalendarLabel = '',
  onClose,
  onCheckAvailability,
  onGenerateMeetLink,
  onMeetGenerated,
  onSave,
}: InterviewSchedulerModalProps) {
  const isReschedule = Boolean(editingSchedule);

  const [submissionId, setSubmissionId] = useState('');
  const [roundName, setRoundName] = useState('Technical Round 1');
  const [roundNumber, setRoundNumber] = useState(1);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [startLocal, setStartLocal] = useState(() => defaultStartLocal('Asia/Kolkata'));
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [interviewerName, setInterviewerName] = useState('');
  const [interviewerEmail, setInterviewerEmail] = useState('');
  const [attendeeEmails, setAttendeeEmails] = useState('');
  const [customMeetUrl, setCustomMeetUrl] = useState('');
  const [showCustomLink, setShowCustomLink] = useState(false);
  const [notes, setNotes] = useState('');
  const [sendInvites, setSendInvites] = useState(true);
  const [overrideConflict, setOverrideConflict] = useState(false);

  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityCheckResult | null>(null);
  const [generatingMeet, setGeneratingMeet] = useState(false);
  const [generatedMeet, setGeneratedMeet] = useState<GenerateMeetLinkResult | null>(null);
  const [copiedGeneratedUrl, setCopiedGeneratedUrl] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [copiedMeetUrl, setCopiedMeetUrl] = useState(false);

  const reqTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of requirements) {
      map.set(r.requirementId, r.jobTitle);
    }
    return map;
  }, [requirements]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setAvailability(null);
    setOverrideConflict(false);
    setCopiedMeetUrl(false);
    setGeneratedMeet(null);
    setCopiedGeneratedUrl(false);
    setGeneratingMeet(false);

    if (editingSchedule) {
      const targetTz = editingSchedule.timezone || 'Asia/Kolkata';
      setSubmissionId(editingSchedule.submissionId);
      setRoundName(editingSchedule.roundName);
      setRoundNumber(editingSchedule.roundNumber || 1);
      setStartLocal(utcIsoToLocalDateTimeInput(editingSchedule.startTimeIso, targetTz));
      const sMs = Date.parse(editingSchedule.startTimeIso);
      const eMs = Date.parse(editingSchedule.endTimeIso);
      setDurationMinutes(
        Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs
          ? Math.max(15, Math.round((eMs - sMs) / 60000))
          : 45
      );
      setTimezone(targetTz);
      setInterviewerName(editingSchedule.interviewerName);
      setInterviewerEmail(editingSchedule.interviewerEmail);
      setAttendeeEmails(editingSchedule.attendeeEmails || '');
      setCustomMeetUrl(
        editingSchedule.meetingProvider === 'custom' ? editingSchedule.meetUrl : ''
      );
      setShowCustomLink(
        editingSchedule.meetingProvider === 'custom' && Boolean(editingSchedule.meetUrl)
      );
      setNotes(editingSchedule.notes || '');
      setSendInvites(true);
    } else {
      setSubmissionId(preselectedSubmissionId || candidates[0]?.submissionId || '');
      setRoundName('Technical Round 1');
      setRoundNumber(1);
      setTimezone('Asia/Kolkata');
      setStartLocal(defaultStartLocal('Asia/Kolkata'));
      setDurationMinutes(45);
      setInterviewerName('');
      setInterviewerEmail('');
      setAttendeeEmails('');
      setCustomMeetUrl('');
      setShowCustomLink(false);
      setNotes('');
      setSendInvites(true);
      setIdempotencyKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `sch-${crypto.randomUUID()}`
          : `sch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      );
    }
  }, [open, editingSchedule, preselectedSubmissionId, candidates]);

  if (!open) return null;

  const selectedCandidate = candidates.find((c) => c.submissionId === submissionId) || null;

  function computeIsoWindow(): { startTimeIso: string; endTimeIso: string } | null {
    if (!startLocal) return null;
    const startTimeIso = localDateTimeInTimeZoneToUtcIso(startLocal, timezone);
    if (!startTimeIso) return null;
    const startMs = Date.parse(startTimeIso);
    if (!Number.isFinite(startMs)) return null;
    const endTimeIso = new Date(startMs + durationMinutes * 60000).toISOString();
    return { startTimeIso, endTimeIso };
  }

  const previewWindow = computeIsoWindow();

  async function handleRunAvailabilityCheck() {
    setError(null);
    const windowIso = computeIsoWindow();
    if (!windowIso) {
      setError('Select a valid start date and time first.');
      return;
    }

    setCheckingAvail(true);
    try {
      const res = await onCheckAvailability({
        ...windowIso,
        timezone,
        submissionId,
        interviewerEmail: interviewerEmail.trim() || undefined,
        excludeScheduleId: editingSchedule?.scheduleId,
      });
      setAvailability(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to check calendar availability.'
      );
    } finally {
      setCheckingAvail(false);
    }
  }

  async function handleGenerateMeetLink() {
    if (!onGenerateMeetLink) return;
    setError(null);
    setCopiedGeneratedUrl(false);

    if (!isReschedule && !submissionId) {
      setGeneratedMeet({
        meetUrl: '',
        meetStatus: 'failed',
        meetError: 'Select a candidate before generating a Google Meet link.',
        externalEventId: '',
        calendarEventLink: '',
        calendarProvider: 'ics_email',
        organizerLabel: '',
        usedMasterCalendar: false,
      });
      return;
    }

    const windowIso = computeIsoWindow();
    setGeneratingMeet(true);
    try {
      const res = await onGenerateMeetLink({
        scheduleId: editingSchedule?.scheduleId,
        submissionId: editingSchedule?.submissionId || submissionId,
        existingEventId: !isReschedule ? (generatedMeet?.externalEventId || undefined) : undefined,
        roundName: roundName.trim() || 'Interview',
        startTimeIso: windowIso?.startTimeIso,
        endTimeIso: windowIso?.endTimeIso,
        timezone,
      });
      setGeneratedMeet(res);
      if (res.meetStatus === 'ready' && res.meetUrl) {
        // Clear custom link override so the freshly generated Google Meet link is used
        setCustomMeetUrl('');
        setShowCustomLink(false);
      }
      if (res.schedule && onMeetGenerated) {
        onMeetGenerated(res.schedule);
      }
    } catch (err) {
      setGeneratedMeet({
        meetUrl: '',
        meetStatus: 'failed',
        meetError:
          err instanceof Error
            ? err.message
            : 'Unable to generate Google Meet link. Verify Google Calendar connection and retry.',
        externalEventId: generatedMeet?.externalEventId || '',
        calendarEventLink: '',
        calendarProvider: 'google',
        organizerLabel: '',
        usedMasterCalendar: false,
      });
    } finally {
      setGeneratingMeet(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!submissionId) {
      setError('Please select a candidate.');
      return;
    }
    const windowIso = computeIsoWindow();
    if (!windowIso) {
      setError('Valid interview start date and time are required.');
      return;
    }
    if (!interviewerName.trim()) {
      setError('Interviewer name is required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(interviewerEmail.trim())) {
      setError('Enter a valid interviewer email address (any email provider supported).');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          scheduleId: editingSchedule?.scheduleId,
          submissionId,
          roundName: roundName.trim(),
          roundNumber,
          startTimeIso: windowIso.startTimeIso,
          endTimeIso: windowIso.endTimeIso,
          timezone,
          interviewerName: interviewerName.trim(),
          interviewerEmail: interviewerEmail.trim().toLowerCase(),
          attendeeEmails: attendeeEmails.trim(),
          customMeetUrl: customMeetUrl.trim() || undefined,
          notes: notes.trim(),
          ignoreConflicts: overrideConflict,
          sendInvites,
          idempotencyKey: isReschedule ? undefined : (idempotencyKey || undefined),
          pregeneratedEventId: !isReschedule ? (generatedMeet?.externalEventId || undefined) : undefined,
          pregeneratedUseMaster: !isReschedule ? Boolean(generatedMeet?.usedMasterCalendar) : undefined,
        },
        isReschedule
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save interview schedule.'
      );
    } finally {
      setSaving(false);
    }
  }

  const autoMeetNote =
    calendarConnection?.status === 'Connected'
      ? calendarConnection.provider === 'google'
        ? isReschedule
          ? `Connected Google Calendar (${calendarConnection.accountEmail}) will preserve your existing Google Meet link or generate a new one automatically if missing.`
          : `Connected Google Calendar (${calendarConnection.accountEmail}) will generate a unique Google Meet link automatically.`
        : `Connected Microsoft Outlook (${calendarConnection.accountEmail}) will generate a unique Microsoft Teams link automatically.`
      : masterCalendarAvailable
        ? isReschedule
          ? `Connected master Google Calendar (${effectiveCalendarLabel || 'Organization Calendar'}) will preserve the existing Google Meet link or generate a new one automatically if missing.`
          : `Connected master Google Calendar (${effectiveCalendarLabel || 'Organization Calendar'}) will generate a unique Google Meet link automatically.`
        : 'No Google Calendar is connected yet. Connect Google Calendar (or have Super Admin connect the master Google Calendar) to generate Google Meet links automatically. Universal .ics email invitations will still be sent.';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 z-10">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {isReschedule ? 'Reschedule Interview & Update Invite' : 'Schedule Interview'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Works with GoDaddy, Outlook, Yahoo, Gmail, and custom email domains.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scheduler"
            className="min-h-[36px] min-w-[36px] rounded-lg text-slate-500 hover:bg-slate-100 inline-flex items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 flex items-start gap-2">
            <Video className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{autoMeetNote}</span>
          </div>

          {editingSchedule && editingSchedule.scheduleStatus !== 'Cancelled' && (() => {
            const meetInfo = getMeetingStatusInfo(editingSchedule);
            const hasSafeCalLink = isSafeMeetingUrl(editingSchedule.calendarEventLink);
            if (meetInfo.status === 'ready') {
              return (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-emerald-900">
                      {meetInfo.label}
                    </p>
                    <p className="font-mono text-[11px] text-emerald-800 truncate">{meetInfo.safeUrl}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={meetInfo.safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Video className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{meetInfo.buttonLabel}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        if (navigator.clipboard?.writeText) {
                          void navigator.clipboard.writeText(meetInfo.safeUrl).then(() => {
                            setCopiedMeetUrl(true);
                            window.setTimeout(() => setCopiedMeetUrl(false), 1800);
                          });
                        }
                      }}
                      className="min-h-[32px] px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 text-xs font-medium inline-flex items-center gap-1"
                    >
                      {copiedMeetUrl ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    {hasSafeCalLink && (
                      <a
                        href={editingSchedule.calendarEventLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[32px] px-3 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 text-xs font-medium inline-flex items-center"
                      >
                        Calendar Event
                      </a>
                    )}
                  </div>
                </div>
              );
            }
            if (meetInfo.status === 'pending') {
              return (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">{meetInfo.label}</p>
                    <p className="mt-0.5">{meetInfo.description}</p>
                  </div>
                </div>
              );
            }
            if (meetInfo.status === 'failed') {
              return (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">{meetInfo.label}</p>
                    <p className="mt-0.5">{meetInfo.description}</p>
                  </div>
                </div>
              );
            }
            return null;
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="sched-candidate" className="block text-xs font-medium text-slate-700 mb-1">
                Candidate <span className="text-red-600">*</span>
              </label>
              <select
                id="sched-candidate"
                value={submissionId}
                disabled={isReschedule || candidates.length === 0}
                onChange={(e) => {
                  setSubmissionId(e.target.value);
                  if (!isReschedule) {
                    setGeneratedMeet(null);
                    setCopiedGeneratedUrl(false);
                  }
                }}
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100 focus:border-blue-700 focus:outline-none"
              >
                {candidates.length === 0 ? (
                  <option value="">No eligible candidate profiles found in this scope</option>
                ) : (
                  <>
                    <option value="">Select candidate...</option>
                    {candidates.map((c) => (
                      <option key={c.submissionId} value={c.submissionId}>
                        {c.candidateName} ({c.email}) — {reqTitleMap.get(c.requirementId) || c.requirementId}
                      </option>
                    ))}
                  </>
                )}
              </select>
              {candidates.length === 0 && (
                <p className="text-[11px] text-amber-700 mt-1 font-medium">
                  Note: Candidates must be submitted under requirements in your organization scope to schedule interviews.
                </p>
              )}
              {selectedCandidate && (
                <p className="text-[11px] text-slate-500 mt-1 font-mono">
                  Invite recipient: {selectedCandidate.email}
                  {selectedCandidate.mobile ? ` · ${selectedCandidate.mobile}` : ''}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="sched-round" className="block text-xs font-medium text-slate-700 mb-1">
                Interview Round <span className="text-red-600">*</span>
              </label>
              <select
                id="sched-round"
                value={roundName}
                onChange={(e) => {
                  const val = e.target.value;
                  setRoundName(val);
                  const idx = ROUND_PRESETS.indexOf(val);
                  if (idx !== -1) setRoundNumber(idx + 1);
                }}
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              >
                {ROUND_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-tz" className="block text-xs font-medium text-slate-700 mb-1">
                Timezone
              </label>
              <select
                id="sched-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sched-start" className="block text-xs font-medium text-slate-700 mb-1">
                Start Date &amp; Time <span className="text-red-600">*</span>
              </label>
              <input
                id="sched-start"
                type="datetime-local"
                value={startLocal}
                onChange={(e) => {
                  setStartLocal(e.target.value);
                  setAvailability(null);
                }}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900 focus:border-blue-700 focus:outline-none"
                required
              />
              {previewWindow && (
                <p className="text-[11px] text-slate-600 mt-1 font-mono">
                  Saved as: {formatDateTimeRangeInTimeZone(previewWindow.startTimeIso, previewWindow.endTimeIso, timezone)}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="sched-duration" className="block text-xs font-medium text-slate-700 mb-1">
                Duration
              </label>
              <select
                id="sched-duration"
                value={durationMinutes}
                onChange={(e) => {
                  setDurationMinutes(Number(e.target.value));
                  setAvailability(null);
                }}
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              >
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={90}>90 minutes</option>
              </select>
            </div>

            <div>
              <label htmlFor="sched-int-name" className="block text-xs font-medium text-slate-700 mb-1">
                Interviewer Name <span className="text-red-600">*</span>
              </label>
              <input
                id="sched-int-name"
                type="text"
                value={interviewerName}
                onChange={(e) => setInterviewerName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                required
              />
            </div>

            <div>
              <label htmlFor="sched-int-email" className="block text-xs font-medium text-slate-700 mb-1">
                Interviewer Email (Any Domain) <span className="text-red-600">*</span>
              </label>
              <input
                id="sched-int-email"
                type="email"
                value={interviewerEmail}
                onChange={(e) => {
                  setInterviewerEmail(e.target.value);
                  setAvailability(null);
                }}
                placeholder="interviewer@company.com"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                required
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="sched-attendees" className="block text-xs font-medium text-slate-700 mb-1">
                Additional Attendees (comma-separated emails, any provider)
              </label>
              <input
                id="sched-attendees"
                type="text"
                value={attendeeEmails}
                onChange={(e) => setAttendeeEmails(e.target.value)}
                placeholder="panelist@outlook.com, hiring.lead@godaddy-domain.com"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              {!showCustomLink && !customMeetUrl ? (
                <button
                  type="button"
                  onClick={() => setShowCustomLink(true)}
                  className="text-xs font-medium text-slate-600 hover:text-blue-700 underline underline-offset-2"
                >
                  Use a different meeting link instead of auto-generated Google Meet (optional)
                </button>
              ) : (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="sched-meet-url" className="block text-xs font-medium text-slate-700">
                      Custom Meeting Link Override (optional)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomMeetUrl('');
                        setShowCustomLink(false);
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                    >
                      Use auto-generated Google Meet
                    </button>
                  </div>
                  <input
                    id="sched-meet-url"
                    type="url"
                    value={customMeetUrl}
                    onChange={(e) => setCustomMeetUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900 focus:border-blue-700 focus:outline-none"
                  />
                </div>
              )}

              {onGenerateMeetLink && (
                <div className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={generatingMeet || saving}
                      onClick={() => void handleGenerateMeetLink()}
                      className="min-h-[38px] px-3.5 py-2 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-800 inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {generatingMeet ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Video className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {generatingMeet
                          ? 'Generating Google Meet Link...'
                          : generatedMeet?.meetStatus === 'pending'
                            ? 'Check Meet Link Status'
                            : generatedMeet?.meetStatus === 'failed'
                              ? 'Retry Generate Google Meet Link'
                              : 'Generate Google Meet Link'}
                      </span>
                    </button>
                    {generatedMeet?.meetStatus === 'ready' && generatedMeet.preserved && (
                      <span className="text-[11px] text-emerald-700 font-medium">
                        Existing Meet link preserved
                      </span>
                    )}
                  </div>

                  {generatedMeet?.meetStatus === 'ready' && isSafeMeetingUrl(generatedMeet.meetUrl) && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-emerald-900 inline-flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                          <span>
                            {generatedMeet.preserved
                              ? 'Google Meet Link Verified & Preserved'
                              : 'Google Meet Link Generated'}
                          </span>
                        </p>
                        <p className="font-mono text-[11px] text-emerald-800 truncate mt-0.5">
                          {generatedMeet.meetUrl}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <a
                          href={generatedMeet.meetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[32px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Video className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Open</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.clipboard?.writeText) {
                              void navigator.clipboard.writeText(generatedMeet.meetUrl).then(() => {
                                setCopiedGeneratedUrl(true);
                                window.setTimeout(() => setCopiedGeneratedUrl(false), 1800);
                              });
                            }
                          }}
                          className="min-h-[32px] px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 text-xs font-medium inline-flex items-center gap-1"
                        >
                          {copiedGeneratedUrl ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {generatedMeet?.meetStatus === 'pending' && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="font-semibold">Google Meet Generation Pending</p>
                        <p className="mt-0.5">
                          {generatedMeet.meetError ||
                            'Google Calendar is still provisioning the Meet link. Click Check Meet Link Status shortly.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {generatedMeet?.meetStatus === 'failed' && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                    >
                      <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="font-semibold">Google Meet Generation Failed</p>
                        <p className="mt-0.5">
                          {generatedMeet.meetError ||
                            'Unable to generate a real Google Meet link from the connected Google Calendar.'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="sched-notes" className="block text-xs font-medium text-slate-700 mb-1">
                Interview Instructions / Agenda
              </label>
              <textarea
                id="sched-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Topics to cover, portfolio link, or joining instructions..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              />
            </div>
          </div>

          {/* Availability Check Section */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <span className="text-xs font-semibold text-slate-800">
                  Calendar Availability Verification
                </span>
              </div>
              <button
                type="button"
                disabled={checkingAvail}
                onClick={() => void handleRunAvailabilityCheck()}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {checkingAvail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Check Availability</span>
              </button>
            </div>

            {availability && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs space-y-1 ${
                  availability.available
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-1.5 font-medium">
                  {availability.available ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  )}
                  <span>
                    {availability.available
                      ? `Slot is open (${availability.providerChecked === 'ta360_internal' ? 'TA360 internal schedule' : availability.providerChecked + ' + TA360'}).`
                      : 'Scheduling conflict detected in selected time window.'}
                  </span>
                </div>
                {availability.internalConflicts.map((c) => (
                  <p key={c.scheduleId} className="text-[11px] pl-5">
                    • {c.reason}: {c.candidateName} ({c.roundName})
                  </p>
                ))}
                {availability.externalBusySlots.map((b, idx) => (
                  <p key={`${b.start}-${idx}`} className="text-[11px] pl-5">
                    • Connected calendar busy: {b.start} – {b.end} ({b.account})
                  </p>
                ))}
                {availability.warning && (
                  <p className="text-[11px] pl-5 text-amber-800">{availability.warning}</p>
                )}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={overrideConflict}
                onChange={(e) => setOverrideConflict(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Proceed even if a calendar conflict is detected (double-book override)</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sendInvites}
                onChange={(e) => setSendInvites(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Send calendar (.ics) invitations to candidate, interviewer, and attendees</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || generatingMeet}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>Confirm &amp; Notify</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
