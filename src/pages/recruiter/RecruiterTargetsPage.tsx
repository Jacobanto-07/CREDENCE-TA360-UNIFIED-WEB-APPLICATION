import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Save } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  calculateAchievementPct,
  calculatePending,
  dedupeSubmissions,
  dedupeTargets,
  getTodayIsoDate,
} from '../../utils/trackerCalculations';

export function RecruiterTargetsPage() {
  const { user } = useAuth();
  const { state, saveDailySubmission } = useTracker();

  const [selectedDate, setSelectedDate] = useState<string>(getTodayIsoDate);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    document.title = 'Daily Targets — Recruiter Portal | Credence TA360';
  }, []);

  const assignedRequirements = useMemo(() => {
    if (!user?.id) return [];
    return state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(user.id)
    );
  }, [state.requirements, user?.id]);

  const dateTargets = useMemo(() => {
    if (!user?.id) return [];
    return dedupeTargets(state.targets).filter(
      (t) => t.targetDate === selectedDate && t.recruiterId === user.id
    );
  }, [state.targets, selectedDate, user?.id]);

  const dateSubmissions = useMemo(() => {
    if (!user?.id) return [];
    return dedupeSubmissions(state.submissions).filter(
      (s) => s.submissionDate === selectedDate && s.recruiterId === user.id
    );
  }, [state.submissions, selectedDate, user?.id]);

  useEffect(() => {
    const nextCounts: Record<string, string> = {};
    const nextNotes: Record<string, string> = {};
    for (const req of assignedRequirements) {
      const existing = dateSubmissions.find(
        (s) => s.requirementId === req.requirementId
      );
      nextCounts[req.requirementId] = String(existing?.profilesSubmitted ?? 0);
      nextNotes[req.requirementId] = existing?.notes ?? '';
    }
    setCounts(nextCounts);
    setNotes(nextNotes);
  }, [assignedRequirements, dateSubmissions, selectedDate]);

  async function handleSaveSubmission(requirementId: string) {
    if (!user?.id) return;
    setFeedback(null);

    const parsedCount = Math.floor(Number(counts[requirementId] ?? 0));
    if (!Number.isFinite(parsedCount) || parsedCount < 0) {
      setFeedback({
        type: 'error',
        text: 'Profiles submitted must be 0 or greater.',
      });
      return;
    }

    setSavingId(requirementId);
    try {
      await saveDailySubmission({
        submissionDate: selectedDate,
        recruiterId: user.id,
        requirementId,
        profilesSubmitted: parsedCount,
        notes: notes[requirementId] ?? '',
      });
      setFeedback({
        type: 'success',
        text: `Saved dated submission record for ${selectedDate}. Duplicate counts are prevented automatically.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save submission.',
      });
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Dated Submission Log</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Daily Targets & Submissions
          </h1>
        </div>

        <div>
          <label htmlFor="recruiter-submission-date" className="sr-only">
            Submission Date
          </label>
          <input
            id="recruiter-submission-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || getTodayIsoDate())}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {assignedRequirements.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
          No open requirements assigned to you yet. Ask an Admin to assign requirements to {user?.email}.
        </div>
      ) : (
        <div className="space-y-4">
          {assignedRequirements.map((req) => {
            const targetVal =
              dateTargets.find((t) => t.requirementId === req.requirementId)
                ?.dailyTarget ?? 0;
            const liveSubmitted =
              dateSubmissions.find((s) => s.requirementId === req.requirementId)
                ?.profilesSubmitted ?? 0;
            const pending = calculatePending(liveSubmitted, targetVal);
            const pct = calculateAchievementPct(liveSubmitted, targetVal);

            return (
              <div
                key={req.requirementId}
                className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      {req.jobTitle}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {req.department} · {req.location} · {req.openings} openings ·{' '}
                      {req.priority} priority
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 text-xs">
                    <div>
                      <span className="text-slate-500 block">Daily Target</span>
                      <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                        {targetVal}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Completed</span>
                      <span className="font-mono text-base font-semibold text-emerald-700 tabular-nums">
                        {liveSubmitted}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Pending</span>
                      <span className="font-mono text-base font-semibold text-amber-700 tabular-nums">
                        {pending}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Achievement</span>
                      <span className="font-mono text-base font-semibold text-blue-700 tabular-nums">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`sub-count-${req.requirementId}`}
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Profiles Submitted ({selectedDate})
                    </label>
                    <input
                      id={`sub-count-${req.requirementId}`}
                      type="number"
                      min={0}
                      value={counts[req.requirementId] ?? '0'}
                      onChange={(e) =>
                        setCounts((prev) => ({
                          ...prev,
                          [req.requirementId]: e.target.value,
                        }))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>

                  <div className="sm:col-span-6">
                    <label
                      htmlFor={`sub-notes-${req.requirementId}`}
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Remarks (Optional)
                    </label>
                    <input
                      id={`sub-notes-${req.requirementId}`}
                      type="text"
                      value={notes[req.requirementId] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [req.requirementId]: e.target.value,
                        }))
                      }
                      placeholder="Short note on sourcing status"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>

                  <div className="sm:col-span-3 flex justify-end">
                    <button
                      type="button"
                      disabled={savingId === req.requirementId}
                      onClick={() => void handleSaveSubmission(req.requirementId)}
                      className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {savingId === req.requirementId ? 'Saving...' : 'Save Submission'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
