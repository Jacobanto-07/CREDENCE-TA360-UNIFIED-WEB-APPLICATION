import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, CheckCircle2, Copy, FileText } from 'lucide-react';
import { ProfilePipelineSummaryCard } from '../../components/profiles/ProfilePipelineSummaryCard';
import { JobDescriptionModal } from '../../components/tracker/JobDescriptionModal';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { HiringRequirement } from '../../types/tracker';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  MONTH_NAMES,
  calculateAchievementPct,
  calculatePending,
  computeMonthlyRecruiterTargets,
  dedupeSubmissions,
  dedupeTargets,
  formatMonthYearLabel,
  getCurrentMonthYear,
  getTodayIsoDate,
} from '../../utils/trackerCalculations';

export function RecruiterDashboardPage() {
  const { user } = useAuth();
  const { state, saveDailySubmission } = useTracker();
  const today = getTodayIsoDate();
  const currentMonthYear = useMemo(() => getCurrentMonthYear(), []);

  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonthYear.month);
  const [selectedYear, setSelectedYear] = useState<number>(currentMonthYear.year);
  const [draftCounts, setDraftCounts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [viewingJdReq, setViewingJdReq] = useState<HiringRequirement | null>(null);
  const [copiedReqId, setCopiedReqId] = useState<string | null>(null);

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = currentMonthYear.year - 2; y <= currentMonthYear.year + 2; y += 1) {
      years.push(y);
    }
    return years;
  }, [currentMonthYear.year]);

  useEffect(() => {
    document.title = 'Dashboard — Recruiter Portal | Credence TA360';
  }, []);

  const assignedRequirements = useMemo(() => {
    if (!user?.id) return [];
    return state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(user.id)
    );
  }, [state.requirements, user?.id]);

  const todayTargets = useMemo(() => {
    if (!user?.id) return [];
    return dedupeTargets(state.targets).filter(
      (t) => t.targetDate === today && t.recruiterId === user.id
    );
  }, [state.targets, today, user?.id]);

  const todaySubmissions = useMemo(() => {
    if (!user?.id) return [];
    return dedupeSubmissions(state.submissions).filter(
      (s) => s.submissionDate === today && s.recruiterId === user.id
    );
  }, [state.submissions, today, user?.id]);

  const rows = useMemo(() => {
    return assignedRequirements.map((req) => {
      const targetObj = todayTargets.find((t) => t.requirementId === req.requirementId);
      const subObj = todaySubmissions.find((s) => s.requirementId === req.requirementId);
      const target = targetObj?.dailyTarget ?? 0;
      const submitted = subObj?.profilesSubmitted ?? 0;
      return {
        requirement: req,
        target,
        submitted,
        pending: calculatePending(submitted, target),
        achievementPct: calculateAchievementPct(submitted, target),
        notes: subObj?.notes ?? '',
      };
    });
  }, [assignedRequirements, todayTargets, todaySubmissions]);

  const totals = useMemo(() => {
    const target = rows.reduce((sum, r) => sum + r.target, 0);
    const submitted = rows.reduce((sum, r) => sum + r.submitted, 0);
    return {
      target,
      submitted,
      pending: calculatePending(submitted, target),
      achievementPct: calculateAchievementPct(submitted, target),
    };
  }, [rows]);

  const myMonthlyPerformance = useMemo(() => {
    if (!user?.id) return null;
    const computed = computeMonthlyRecruiterTargets(
      state,
      selectedMonth,
      selectedYear,
      user.id
    );
    return (
      computed[0] ?? {
        recruiterId: user.id,
        recruiterName: user.name,
        recruiterEmail: user.email,
        targetId: null,
        targetMonth: selectedMonth,
        targetYear: selectedYear,
        monthlyTarget: null,
        hasTarget: false,
        actualSubmitted: 0,
        remainingTarget: 0,
        achievementPct: 0,
        updatedAt: null,
        updatedBy: null,
      }
    );
  }, [state, selectedMonth, selectedYear, user?.id, user?.name, user?.email]);

  const selectedMonthLabel = formatMonthYearLabel(selectedMonth, selectedYear);

  async function handleQuickSave(requirementId: string, existingNotes: string) {
    if (!user?.id) return;
    const raw = draftCounts[requirementId];
    const currentVal =
      todaySubmissions.find((s) => s.requirementId === requirementId)
        ?.profilesSubmitted ?? 0;
    const parsed = raw !== undefined ? Math.max(0, Math.floor(Number(raw) || 0)) : currentVal;

    setSavingId(requirementId);
    setSavedBanner(null);
    setErrorBanner(null);
    try {
      await saveDailySubmission({
        submissionDate: today,
        recruiterId: user.id,
        requirementId,
        profilesSubmitted: parsed,
        notes: existingNotes,
      });
      setSavedBanner('Submission count updated.');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to save submission.'
      );
    } finally {
      setSavingId(null);
    }
  }

  async function handleCopyJd(req: HiringRequirement) {
    const jdText = (req.jobDescription || '').trim();
    if (!jdText) return;
    const ok = await copyTextToClipboard(jdText);
    if (ok) {
      setCopiedReqId(req.requirementId);
      window.setTimeout(() => {
        setCopiedReqId((prev) => (prev === req.requirementId ? null : prev));
      }, 2000);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 font-mono">
            Today · {today}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            My Daily Targets & Submissions
          </h1>
        </div>

        <Link
          to="/recruiter/targets"
          className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto transition-colors"
        >
          <span>Full Submission Sheet</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Assigned Reqs</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {assignedRequirements.length}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Target</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {totals.target}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Profiles Submitted</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1.5">
            {totals.submitted}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Pending</p>
          <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1.5">
            {totals.pending}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">Achievement</p>
          <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1.5">
            {totals.achievementPct.toFixed(1)}%
          </p>
        </div>
      </div>

      {/* Monthly Target & Progress (self-scoped) */}
      <section
        aria-label="My monthly target and progress"
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              My Monthly Target &amp; Progress
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {selectedMonthLabel} · Profile submissions counted from daily tracker entries
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="recruiter-monthly-month" className="sr-only">
              Select month
            </label>
            <select
              id="recruiter-monthly-month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>

            <label htmlFor="recruiter-monthly-year" className="sr-only">
              Select year
            </label>
            <select
              id="recruiter-monthly-year"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5">
            <p className="text-xs font-medium text-slate-500">Monthly Target</p>
            <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {myMonthlyPerformance?.hasTarget && myMonthlyPerformance.monthlyTarget !== null ? (
                myMonthlyPerformance.monthlyTarget
              ) : (
                <span className="font-sans text-sm font-medium text-slate-500">
                  Not assigned
                </span>
              )}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5">
            <p className="text-xs font-medium text-slate-500">Submitted This Month</p>
            <p className="font-mono text-xl font-semibold text-emerald-700 tabular-nums mt-1">
              {myMonthlyPerformance?.actualSubmitted ?? 0}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5">
            <p className="text-xs font-medium text-slate-500">Remaining Target</p>
            <p className="font-mono text-xl font-semibold text-amber-700 tabular-nums mt-1">
              {myMonthlyPerformance?.hasTarget ? myMonthlyPerformance.remainingTarget : '—'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5">
            <p className="text-xs font-medium text-slate-500">Monthly Achievement</p>
            <p className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-1">
              {myMonthlyPerformance?.hasTarget
                ? `${myMonthlyPerformance.achievementPct.toFixed(1)}%`
                : '—'}
            </p>
          </div>
        </div>

        {myMonthlyPerformance?.hasTarget && myMonthlyPerformance.monthlyTarget !== null ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>Progress toward {selectedMonthLabel} goal</span>
              <span className="font-mono tabular-nums font-medium text-slate-800">
                {myMonthlyPerformance.actualSubmitted} / {myMonthlyPerformance.monthlyTarget} profiles
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={`Monthly achievement for ${selectedMonthLabel}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(Math.min(100, Math.max(0, myMonthlyPerformance.achievementPct)))}
              className="h-2 w-full rounded-full bg-slate-200 overflow-hidden"
            >
              <svg
                className="h-full w-full block"
                viewBox="0 0 100 8"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <rect
                  x="0"
                  y="0"
                  height="8"
                  rx="4"
                  width={Math.min(100, Math.max(0, myMonthlyPerformance.achievementPct))}
                  className="fill-blue-700 transition-all"
                />
              </svg>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No monthly target has been assigned for {selectedMonthLabel} yet. Your submitted profiles are still tracked above.
          </p>
        )}
      </section>

      {savedBanner && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>{savedBanner}</span>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center gap-2"
        >
          <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      )}

      <section
        aria-label="Today's assigned requirements"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Update Today&apos;s Submissions
          </h2>
          <Link
            to="/recruiter/reports"
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
          >
            View Performance Reports
          </Link>
        </div>

        {rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No open requirements are currently assigned to your account ({user?.email}).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-4 text-right">Achievement</th>
                  <th className="py-3 px-6 text-right">Quick Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {rows.map((row) => {
                  const reqId = row.requirement.requirementId;
                  const inputVal = draftCounts[reqId] ?? String(row.submitted);
                  return (
                    <tr key={reqId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900">
                          {row.requirement.jobTitle}
                        </p>
                        <p className="text-xs text-slate-500">
                          {[
                            row.requirement.companyName,
                            row.requirement.department,
                            row.requirement.location,
                            row.requirement.priority,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {Boolean((row.requirement.jobDescription || '').trim()) && (
                          <div className="mt-1.5 inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingJdReq(row.requirement)}
                              className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-[11px] font-medium text-blue-800 inline-flex items-center gap-1"
                            >
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              <span>View JD</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyJd(row.requirement)}
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 ${
                                copiedReqId === reqId
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              {copiedReqId === reqId ? (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{copiedReqId === reqId ? 'Copied' : 'Copy JD'}</span>
                            </button>
                          </div>
                        )}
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
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.achievementPct.toFixed(1)}%
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Profiles submitted for ${row.requirement.jobTitle}`}
                            value={inputVal}
                            onChange={(e) =>
                              setDraftCounts((prev) => ({
                                ...prev,
                                [reqId]: e.target.value,
                              }))
                            }
                            className="w-20 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                          />
                          <button
                            type="button"
                            disabled={savingId === reqId}
                            onClick={() => void handleQuickSave(reqId, row.notes)}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-60"
                          >
                            {savingId === reqId ? 'Saving...' : 'Update'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProfilePipelineSummaryCard
        mode="recruiter"
        title="My Profile Submissions & Stage Progress"
        subtitle="Your candidate profiles grouped by recruitment stage and requirement"
        showRecruiterBreakdown={false}
        showRequirementBreakdown
      />

      <JobDescriptionModal
        requirement={viewingJdReq}
        onClose={() => setViewingJdReq(null)}
      />
    </div>
  );
}
