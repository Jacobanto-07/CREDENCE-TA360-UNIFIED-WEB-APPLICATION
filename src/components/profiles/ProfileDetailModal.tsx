import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileSignature,
  History,
  Loader2,
  Pencil,
  Video,
  X,
} from 'lucide-react';
import { getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { fetchInterviewSchedules } from '../../services/interviewAutomationApi';
import { fetchProfileStageHistory } from '../../services/profileSubmissionApi';
import type { InterviewScheduleRecord } from '../../types/interviewAutomation';
import { getMeetingStatusInfo } from '../../utils/interviewMeeting';
import { formatDateTimeRangeInTimeZone } from '../../utils/interviewTime';
import type {
  InterviewStatus,
  OfferStatus,
  ProfileStageHistoryEntry,
  ProfileSubmission,
  SelectionStatus,
  ShortlistStatus,
  UpdateProfileStageInput,
} from '../../types/profileSubmission';
import {
  INTERVIEW_STATUS_OPTIONS,
  OFFER_STATUS_OPTIONS,
  SELECTION_STATUS_OPTIONS,
  SHORTLIST_STATUS_OPTIONS,
  STAGE_FIELD_LABELS,
  displayOrDash,
  formatSubmissionDateTime,
  getDriveDownloadUrl,
  getStageStatusClass,
  isSafeHttpUrl,
} from '../../utils/profileSubmissionUtils';

interface ProfileDetailModalProps {
  profile: ProfileSubmission | null;
  recruiterName: string;
  requirementTitle: string;
  readOnly?: boolean;
  onClose: () => void;
  onEdit: (profile: ProfileSubmission) => void;
  onUpdateStage: (
    input: UpdateProfileStageInput
  ) => Promise<{ profile: ProfileSubmission; history: ProfileStageHistoryEntry[] }>;
}

export function ProfileDetailModal({
  profile,
  recruiterName,
  requirementTitle,
  readOnly = false,
  onClose,
  onEdit,
  onUpdateStage,
}: ProfileDetailModalProps) {
  const { token, user, hasRole } = useAuth();
  const { selectedCompanyId, isCompanyReadOnly } = useTracker();
  const location = useLocation();
  const basePath = getWorkspaceBasePath(location.pathname);
  const canManageOffers = hasRole(['SUPER_ADMIN', 'ADMIN_MANAGER']);
  const effectiveReadOnly = Boolean(readOnly || isCompanyReadOnly);
  const companyScopeFilter =
    user?.role === 'SUPER_ADMIN' && selectedCompanyId !== 'ALL'
      ? selectedCompanyId
      : undefined;
  const [shortlistStatus, setShortlistStatus] = useState<ShortlistStatus>('Pending');
  const [interviewStatus, setInterviewStatus] = useState<InterviewStatus>('Pending');
  const [selectionStatus, setSelectionStatus] = useState<SelectionStatus>('Pending');
  const [offerStatus, setOfferStatus] = useState<OfferStatus>('Pending');
  const [doj, setDoj] = useState('');
  const [stageNotes, setStageNotes] = useState('');
  const [savingStage, setSavingStage] = useState(false);
  const [stageFeedback, setStageFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [history, setHistory] = useState<ProfileStageHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [schedules, setSchedules] = useState<InterviewScheduleRecord[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setShortlistStatus(profile.shortlistStatus);
    setInterviewStatus(profile.interviewStatus);
    setSelectionStatus(profile.selectionStatus);
    setOfferStatus(profile.offerStatus);
    setDoj(profile.doj || '');
    setStageNotes('');
    setStageFeedback(null);

    let active = true;
    if (token) {
      setLoadingHistory(true);
      setLoadingSchedules(true);
      fetchProfileStageHistory(token, profile.submissionId, companyScopeFilter)
        .then((items) => {
          if (active) setHistory(items);
        })
        .catch(() => {
          if (active) setHistory([]);
        })
        .finally(() => {
          if (active) setLoadingHistory(false);
        });
      fetchInterviewSchedules(token, profile.submissionId, companyScopeFilter)
        .then((res) => {
          if (active) setSchedules(res.schedules);
        })
        .catch(() => {
          if (active) setSchedules([]);
        })
        .finally(() => {
          if (active) setLoadingSchedules(false);
        });
    }
    return () => {
      active = false;
    };
  }, [profile, token, companyScopeFilter]);

  if (!profile) return null;

  const hasSafeResume = isSafeHttpUrl(profile.resumeUrl);
  const downloadResumeUrl = getDriveDownloadUrl(profile.resumeUrl, profile.resumeFileId);

  async function handleSaveStage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!profile || effectiveReadOnly) return;
    setStageFeedback(null);
    setSavingStage(true);
    try {
      const result = await onUpdateStage({
        submissionId: profile.submissionId,
        shortlistStatus,
        interviewStatus,
        selectionStatus,
        offerStatus,
        doj,
        notes: stageNotes.trim(),
      });
      setHistory(result.history);
      setStageNotes('');
      setStageFeedback({
        type: 'success',
        text: 'Recruitment stage updated and logged to history.',
      });
    } catch (err) {
      setStageFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Unable to update recruitment stage.',
      });
    } finally {
      setSavingStage(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-detail-modal-title"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="profile-detail-modal-title"
              className="font-display text-lg font-semibold text-slate-900 truncate"
            >
              {profile.candidateName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {requirementTitle} · <span className="font-mono">{profile.requirementId}</span> ·{' '}
              <span className="font-mono">{profile.submissionId}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to={`${basePath}/offers-onboarding?submissionId=${encodeURIComponent(profile.submissionId)}`}
              onClick={onClose}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-900 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{canManageOffers ? 'Offers & Onboarding' : 'Interview & Documents'}</span>
            </Link>
            {!effectiveReadOnly && (
              <button
                type="button"
                onClick={() => onEdit(profile)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit Profile</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Candidate Details Grid */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-slate-500">Mobile Number</dt>
              <dd className="text-slate-900 font-mono mt-0.5">{profile.mobile}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Email Address</dt>
              <dd className="text-slate-900 break-all mt-0.5">{profile.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Total Experience</dt>
              <dd className="text-slate-900 font-mono mt-0.5">{profile.totalExperience} yrs</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Current Company</dt>
              <dd className="text-slate-900 mt-0.5">{profile.currentCompany}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Current / Expected CTC</dt>
              <dd className="text-slate-900 mt-0.5">
                {profile.currentCtc} → {profile.expectedCtc}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Notice Period</dt>
              <dd className="text-slate-900 mt-0.5">{displayOrDash(profile.noticePeriod)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Location</dt>
              <dd className="text-slate-900 mt-0.5">{displayOrDash(profile.location)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Submitted By</dt>
              <dd className="text-slate-900 mt-0.5">{recruiterName}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Submitted Date &amp; Time</dt>
              <dd className="text-slate-900 font-mono text-xs mt-1">
                {formatSubmissionDateTime(profile.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Resume</dt>
              <dd className="mt-0.5">
                {hasSafeResume || downloadResumeUrl ? (
                  <a
                    href={downloadResumeUrl || profile.resumeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                  >
                    <span className="truncate max-w-[180px]">
                      {profile.resumeFileName || 'Download Resume'}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">Not attached</span>
                )}
              </dd>
            </div>
          </dl>

          {profile.remarks && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs font-medium text-slate-500">Recruiter Remarks</p>
              <p className="text-sm text-slate-800 mt-1 whitespace-pre-wrap">{profile.remarks}</p>
            </div>
          )}

          {/* Scheduled Interviews & Google Meet Links */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-blue-700" aria-hidden="true" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Scheduled Interviews
                </h3>
              </div>
              <Link
                to={`${basePath}/interviews`}
                onClick={onClose}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                Open Scheduler
              </Link>
            </div>

            {loadingSchedules ? (
              <p className="text-xs text-slate-500">Loading scheduled interviews...</p>
            ) : schedules.length === 0 ? (
              <p className="text-xs text-slate-500">
                No scheduled interviews recorded for this candidate yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {schedules.map((s) => {
                  const isActive =
                    s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled';
                  const meetInfo = getMeetingStatusInfo(s);
                  return (
                    <div
                      key={s.scheduleId}
                      className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{s.roundName}</span>
                          <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700">
                            {s.scheduleStatus}
                          </span>
                        </div>
                        <p className="font-mono text-slate-600">
                          {formatDateTimeRangeInTimeZone(s.startTimeIso, s.endTimeIso, s.timezone)}
                        </p>
                        <p className="text-slate-600">
                          Interviewer: {s.interviewerName} ({s.interviewerEmail})
                        </p>
                        {meetInfo.status === 'ready' && (
                          <p
                            title={meetInfo.safeUrl}
                            className="font-mono text-[11px] text-blue-700 truncate"
                          >
                            {meetInfo.label}: {meetInfo.safeUrl}
                          </p>
                        )}
                        {isActive && meetInfo.status === 'pending' && (
                          <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 inline-flex items-center gap-1 mt-1">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{meetInfo.description}</span>
                          </p>
                        )}
                        {isActive && meetInfo.status === 'failed' && (
                          <p className="text-red-800 bg-red-50 border border-red-200 rounded px-2 py-1 inline-flex items-center gap-1 mt-1">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{meetInfo.description}</span>
                          </p>
                        )}
                      </div>

                      {isActive && meetInfo.status === 'ready' && (
                        <a
                          href={meetInfo.safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                        >
                          <Video className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{meetInfo.buttonLabel}</span>
                          <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Stage Update Form */}
          <form
            onSubmit={handleSaveStage}
            className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5 space-y-4"
          >
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Recruitment Stage Status
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {effectiveReadOnly
                  ? 'Read-only inspection view of current candidate recruitment stages.'
                  : 'Each stage is tracked independently. Changes are recorded with timestamps.'}
              </p>
            </div>

            {stageFeedback && (
              <div
                role="status"
                className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                  stageFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {stageFeedback.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
                )}
                <span>{stageFeedback.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label
                  htmlFor="stage-shortlist"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shortlist Status
                </label>
                <select
                  id="stage-shortlist"
                  disabled={effectiveReadOnly}
                  value={shortlistStatus}
                  onChange={(e) => setShortlistStatus(e.target.value as ShortlistStatus)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {SHORTLIST_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="stage-interview"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Interview Status
                </label>
                <select
                  id="stage-interview"
                  disabled={effectiveReadOnly}
                  value={interviewStatus}
                  onChange={(e) => setInterviewStatus(e.target.value as InterviewStatus)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {INTERVIEW_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="stage-selection"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Selection Status
                </label>
                <select
                  id="stage-selection"
                  disabled={effectiveReadOnly}
                  value={selectionStatus}
                  onChange={(e) => setSelectionStatus(e.target.value as SelectionStatus)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {SELECTION_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="stage-offer"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Offer Status
                </label>
                <select
                  id="stage-offer"
                  disabled={effectiveReadOnly}
                  value={offerStatus}
                  onChange={(e) => setOfferStatus(e.target.value as OfferStatus)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {OFFER_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 lg:col-span-1">
                <label
                  htmlFor="stage-doj"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Date of Joining (DOJ)
                </label>
                <input
                  id="stage-doj"
                  type="date"
                  disabled={effectiveReadOnly}
                  value={doj}
                  onChange={(e) => setDoj(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              {!effectiveReadOnly && (
                <div className="sm:col-span-2 lg:col-span-1">
                  <label
                    htmlFor="stage-notes"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Update Note (Optional)
                  </label>
                  <input
                    id="stage-notes"
                    type="text"
                    value={stageNotes}
                    onChange={(e) => setStageNotes(e.target.value)}
                    placeholder="Reason or feedback"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              )}
            </div>

            {!effectiveReadOnly && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingStage}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {savingStage && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Save Stage Update</span>
                </button>
              </div>
            )}
          </form>

          {/* Stage Change History */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Stage Change History
              </h3>
            </div>

            {loadingHistory ? (
              <p className="text-xs text-slate-500">Loading history...</p>
            ) : history.length === 0 ? (
              <p className="text-xs text-slate-500">
                No stage changes have been recorded for this profile yet.
              </p>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 overflow-hidden">
                {history.map((entry) => {
                  const label =
                    STAGE_FIELD_LABELS[entry.field as keyof typeof STAGE_FIELD_LABELS] ??
                    entry.field;
                  return (
                    <div
                      key={entry.historyId}
                      className="px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-900">{label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                              entry.previousValue || 'Pending'
                            )}`}
                          >
                            {entry.previousValue || 'None'}
                          </span>
                          <span className="text-slate-400">→</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                              entry.newValue || 'Pending'
                            )}`}
                          >
                            {entry.newValue || 'Cleared'}
                          </span>
                        </div>
                        {entry.notes && (
                          <p className="text-slate-600">{entry.notes}</p>
                        )}
                      </div>
                      <div className="text-slate-500 font-mono whitespace-nowrap">
                        {formatSubmissionDateTime(entry.changedAt)} · {entry.changedBy}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
