import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, AlertTriangle, ExternalLink, Loader2, Video, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { fetchInterviewSchedules } from '../../services/interviewAutomationApi';
import type { InterviewScheduleRecord } from '../../types/interviewAutomation';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  InterviewRecord,
  InterviewResult,
  OverallSelectionStatus,
  UpsertInterviewInput,
} from '../../types/offersOnboarding';
import {
  INTERVIEW_RESULT_OPTIONS,
  SELECTION_RESULT_OPTIONS,
  getOfferStatusBadgeClass,
} from '../../utils/offersOnboardingUtils';
import { getMeetingStatusInfo } from '../../utils/interviewMeeting';
import { formatDateTimeRangeInTimeZone } from '../../utils/interviewTime';
import { displayOrDash } from '../../utils/profileSubmissionUtils';

interface InterviewModalProps {
  open: boolean;
  candidate: ProfileSubmission | null;
  requirementTitle: string;
  interviews: InterviewRecord[];
  editingInterview: InterviewRecord | null;
  onClose: () => void;
  onSave: (input: UpsertInterviewInput) => Promise<void>;
}

const ROUND_PRESETS = ['Screening', 'Technical Round 1', 'Technical Round 2', 'Managerial Round', 'HR Round', 'Final Round'];

export function InterviewModal({
  open,
  candidate,
  requirementTitle,
  interviews,
  editingInterview,
  onClose,
  onSave,
}: InterviewModalProps) {
  const { token, user } = useAuth();
  const { selectedCompanyId } = useTracker();
  const companyScopeFilter =
    user?.role === 'SUPER_ADMIN' && selectedCompanyId !== 'ALL'
      ? selectedCompanyId
      : undefined;
  const [interviewRound, setInterviewRound] = useState('Technical Round 1');
  const [interviewDate, setInterviewDate] = useState('');
  const [interviewer, setInterviewer] = useState('');
  const [interviewFeedback, setInterviewFeedback] = useState('');
  const [interviewResult, setInterviewResult] = useState<InterviewResult>('Pending');
  const [overallSelectionStatus, setOverallSelectionStatus] = useState<OverallSelectionStatus>('Pending');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<InterviewScheduleRecord[]>([]);

  useEffect(() => {
    if (!open || !candidate) return;
    setError(null);
    if (editingInterview) {
      setInterviewRound(editingInterview.interviewRound);
      setInterviewDate(editingInterview.interviewDate);
      setInterviewer(editingInterview.interviewer);
      setInterviewFeedback(editingInterview.interviewFeedback);
      setInterviewResult(editingInterview.interviewResult);
      setOverallSelectionStatus(editingInterview.overallSelectionStatus);
    } else {
      setInterviewRound(ROUND_PRESETS[Math.min(interviews.length, ROUND_PRESETS.length - 1)]);
      setInterviewDate(new Date().toISOString().slice(0, 10));
      setInterviewer('');
      setInterviewFeedback('');
      setInterviewResult('Pending');
      setOverallSelectionStatus(
        candidate.selectionStatus === 'Selected' || candidate.selectionStatus === 'Not Selected'
          ? candidate.selectionStatus
          : 'Pending'
      );
    }
    let active = true;
    if (token) {
      fetchInterviewSchedules(token, candidate.submissionId, companyScopeFilter)
        .then((res) => {
          if (active) setSchedules(res.schedules);
        })
        .catch(() => {
          if (active) setSchedules([]);
        });
    } else {
      setSchedules([]);
    }
    return () => {
      active = false;
    };
  }, [open, candidate, editingInterview, interviews.length, token, companyScopeFilter]);

  if (!open || !candidate) return null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!candidate) return;
    setError(null);

    if (!interviewRound.trim()) {
      setError('Interview round is required.');
      return;
    }
    if (!interviewDate) {
      setError('Interview date is required.');
      return;
    }
    if (!interviewer.trim()) {
      setError('Interviewer name is required.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        interviewId: editingInterview?.interviewId,
        submissionId: candidate.submissionId,
        interviewRound: interviewRound.trim(),
        interviewDate,
        interviewer: interviewer.trim(),
        interviewFeedback: interviewFeedback.trim(),
        interviewResult,
        overallSelectionStatus,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save interview details.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {editingInterview ? 'Edit Interview Details' : 'Record Interview Details'}
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {candidate.candidateName} · {requirementTitle} ({candidate.submissionId})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close interview modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Interview Round *
                </label>
                <input
                  type="text"
                  list="oo-round-presets"
                  value={interviewRound}
                  onChange={(e) => setInterviewRound(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  placeholder="e.g. Technical Round 1"
                  required
                />
                <datalist id="oo-round-presets">
                  {ROUND_PRESETS.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Interview Date *
                </label>
                <input
                  type="date"
                  value={interviewDate}
                  onChange={(e) => setInterviewDate(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Interviewer *
                </label>
                <input
                  type="text"
                  value={interviewer}
                  onChange={(e) => setInterviewer(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  placeholder="Interviewer full name"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Interview Result
                </label>
                <select
                  value={interviewResult}
                  onChange={(e) => setInterviewResult(e.target.value as InterviewResult)}
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {INTERVIEW_RESULT_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Overall Selection Status
              </label>
              <select
                value={overallSelectionStatus}
                onChange={(e) => setOverallSelectionStatus(e.target.value as OverallSelectionStatus)}
                className="w-full sm:w-1/2 h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
              >
                {SELECTION_RESULT_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Updating selection status syncs automatically with the candidate&apos;s Profile Submissions record.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Interview Feedback
              </label>
              <textarea
                rows={3}
                value={interviewFeedback}
                onChange={(e) => setInterviewFeedback(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                placeholder="Key strengths, technical assessment, communication, or concerns..."
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] px-4 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Save Interview</span>
              </button>
            </div>
          </form>

          {schedules.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Scheduled Video Links ({schedules.length})
              </h3>
              <div className="space-y-2">
                {schedules.map((s) => {
                  const isActive =
                    s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled';
                  const meetInfo = getMeetingStatusInfo(s);
                  return (
                    <div
                      key={s.scheduleId}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-slate-900">
                          {s.roundName} · {s.scheduleStatus}
                        </p>
                        <p className="font-mono text-slate-600">
                          {formatDateTimeRangeInTimeZone(s.startTimeIso, s.endTimeIso, s.timezone)}
                        </p>
                        {isActive && meetInfo.status === 'pending' && (
                          <p className="text-amber-800 inline-flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{meetInfo.label}</span>
                          </p>
                        )}
                        {isActive && meetInfo.status === 'failed' && (
                          <p className="text-red-800 inline-flex items-center gap-1">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{meetInfo.label}</span>
                          </p>
                        )}
                      </div>
                      {isActive && meetInfo.status === 'ready' && (
                        <a
                          href={meetInfo.safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[32px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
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
            </div>
          )}

          {interviews.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Recorded Interview Rounds ({interviews.length})
              </h3>
              <div className="space-y-2">
                {interviews.map((item) => (
                  <div
                    key={item.interviewId}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {item.interviewRound} · {displayOrDash(item.interviewDate)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(item.interviewResult)}`}>
                          {item.interviewResult}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(item.overallSelectionStatus)}`}>
                          Selection: {item.overallSelectionStatus}
                        </span>
                      </div>
                    </div>
                    <p className="text-slate-600">Interviewer: {displayOrDash(item.interviewer)}</p>
                    {item.interviewFeedback && (
                      <p className="text-slate-700 whitespace-pre-wrap">{item.interviewFeedback}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
