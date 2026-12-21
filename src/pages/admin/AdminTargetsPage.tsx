import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Target } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  calculateAchievementPct,
  calculatePending,
  dedupeSubmissions,
  dedupeTargets,
  getActiveRecruiters,
  getTodayIsoDate,
} from '../../utils/trackerCalculations';

export function AdminTargetsPage() {
  const { user } = useAuth();
  const { state, saveDailyTarget } = useTracker();

  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

  const [targetDate, setTargetDate] = useState<string>(getTodayIsoDate);
  const [recruiterId, setRecruiterId] = useState<string>('');
  const [requirementId, setRequirementId] = useState<string>('');
  const [dailyTarget, setDailyTarget] = useState<string>('5');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    document.title = 'Daily Targets — Admin Portal | Credence TA360';
  }, []);

  useEffect(() => {
    if (!recruiterId && activeRecruiters.length > 0) {
      setRecruiterId(activeRecruiters[0].userId);
    }
  }, [recruiterId, activeRecruiters]);

  const assignedRequirements = useMemo(() => {
    if (!recruiterId) return [];
    return state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(recruiterId)
    );
  }, [state.requirements, recruiterId]);

  useEffect(() => {
    if (assignedRequirements.length === 0) {
      setRequirementId('');
      return;
    }
    if (!assignedRequirements.some((r) => r.requirementId === requirementId)) {
      setRequirementId(assignedRequirements[0].requirementId);
    }
  }, [assignedRequirements, requirementId]);

  const dateTargets = useMemo(
    () => dedupeTargets(state.targets).filter((t) => t.targetDate === targetDate),
    [state.targets, targetDate]
  );

  const dateSubmissions = useMemo(
    () =>
      dedupeSubmissions(state.submissions).filter(
        (s) => s.submissionDate === targetDate
      ),
    [state.submissions, targetDate]
  );

  useEffect(() => {
    if (!recruiterId || !requirementId) {
      setDailyTarget('0');
      return;
    }
    const existing = dateTargets.find(
      (t) => t.recruiterId === recruiterId && t.requirementId === requirementId
    );
    if (existing) {
      setDailyTarget(String(existing.dailyTarget));
    } else {
      setDailyTarget('0');
    }
  }, [recruiterId, requirementId, dateTargets]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    if (!recruiterId || !requirementId) {
      setFeedback({
        type: 'error',
        text: 'Select both a recruiter and an assigned requirement.',
      });
      return;
    }

    const numericTarget = Math.floor(Number(dailyTarget));
    if (!Number.isFinite(numericTarget) || numericTarget < 0) {
      setFeedback({
        type: 'error',
        text: 'Enter a valid non-negative daily target.',
      });
      return;
    }

    setSaving(true);
    try {
      await saveDailyTarget({
        targetDate,
        recruiterId,
        requirementId,
        dailyTarget: numericTarget,
        updatedBy: user?.id ?? 'Admin',
      });
      setFeedback({
        type: 'success',
        text: `Daily target saved for ${targetDate}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save daily target.',
      });
    } finally {
      setSaving(false);
    }
  }

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );
  const reqMap = useMemo(
    () => new Map(state.requirements.map((r) => [r.requirementId, r])),
    [state.requirements]
  );

  const assignmentRows = useMemo(() => {
    const rows: {
      key: string;
      recruiterId: string;
      recruiterName: string;
      requirementId: string;
      jobTitle: string;
      department: string;
      target: number;
      submitted: number;
      pending: number;
      achievementPct: number;
    }[] = [];

    for (const req of state.requirements) {
      if (req.status !== 'Open') continue;
      for (const recId of req.assignedRecruiterIds) {
        const tgt = dateTargets.find(
          (t) => t.recruiterId === recId && t.requirementId === req.requirementId
        );
        const sub = dateSubmissions.find(
          (s) => s.recruiterId === recId && s.requirementId === req.requirementId
        );
        const targetVal = tgt?.dailyTarget ?? 0;
        const submittedVal = sub?.profilesSubmitted ?? 0;
        rows.push({
          key: `${recId}::${req.requirementId}`,
          recruiterId: recId,
          recruiterName: userNameMap.get(recId) ?? recId,
          requirementId: req.requirementId,
          jobTitle: req.jobTitle,
          department: req.department,
          target: targetVal,
          submitted: submittedVal,
          pending: calculatePending(submittedVal, targetVal),
          achievementPct: calculateAchievementPct(submittedVal, targetVal),
        });
      }
    }
    return rows;
  }, [state.requirements, dateTargets, dateSubmissions, userNameMap]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Quota Allocation</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Daily Targets Assignment
          </h1>
        </div>

        <div>
          <label htmlFor="targets-date" className="sr-only">
            Target Date
          </label>
          <input
            id="targets-date"
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value || getTodayIsoDate())}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
        </div>
      </div>

      <section
        aria-label="Set daily target"
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
      >
        <div className="pb-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Assign Requirement Target
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Set specific daily submission targets per recruiter and assigned requirement.
          </p>
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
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

        {activeRecruiters.length === 0 ? (
          <div className="mt-5 text-xs text-slate-600 flex flex-wrap items-center gap-3">
            <span>Add an active recruiter first before assigning daily targets.</span>
            <Link to="/admin/recruiters" className="font-medium text-blue-700 hover:underline">
              Go to Recruiters
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div>
              <label htmlFor="target-recruiter" className="block text-xs font-medium text-slate-700 mb-1.5">
                Recruiter
              </label>
              <select
                id="target-recruiter"
                value={recruiterId}
                onChange={(e) => setRecruiterId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {activeRecruiters.map((r) => (
                  <option key={r.userId} value={r.userId}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="target-requirement" className="block text-xs font-medium text-slate-700 mb-1.5">
                Assigned Requirement
              </label>
              <select
                id="target-requirement"
                value={requirementId}
                disabled={assignedRequirements.length === 0}
                onChange={(e) => setRequirementId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {assignedRequirements.length === 0 ? (
                  <option value="">No open requirements assigned</option>
                ) : (
                  assignedRequirements.map((req) => (
                    <option key={req.requirementId} value={req.requirementId}>
                      {req.jobTitle} ({req.department})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="target-count" className="block text-xs font-medium text-slate-700 mb-1.5">
                Daily Profile Target
              </label>
              <input
                id="target-count"
                type="number"
                min={0}
                required
                value={dailyTarget}
                onChange={(e) => setDailyTarget(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <button
              type="submit"
              disabled={saving || assignedRequirements.length === 0}
              className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <Target className="h-4 w-4" aria-hidden="true" />
              <span>Save Target</span>
            </button>
          </form>
        )}
      </section>

      <section
        aria-label="Assigned targets for date"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Assigned Targets & Progress ({targetDate})
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {assignmentRows.length} assignments
          </span>
        </div>

        {assignmentRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No open requirements assigned to recruiters yet. Assign recruiters in Requirements first.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Recruiter</th>
                  <th className="py-3 px-4">Requirement</th>
                  <th className="py-3 px-4 text-right">Daily Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {assignmentRows.map((row) => {
                  const reqObj = reqMap.get(row.requirementId);
                  return (
                    <tr
                      key={row.key}
                      onClick={() => {
                        setRecruiterId(row.recruiterId);
                        setRequirementId(row.requirementId);
                        setDailyTarget(String(row.target));
                      }}
                      className="hover:bg-slate-50/70 cursor-pointer"
                    >
                      <td className="py-3.5 px-6 font-medium text-slate-900">
                        {row.recruiterName}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-900">{row.jobTitle}</p>
                        <p className="text-xs text-slate-500">
                          {reqObj?.department ?? row.department}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {row.target}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {row.submitted}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-amber-700">
                        {row.pending}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.achievementPct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
