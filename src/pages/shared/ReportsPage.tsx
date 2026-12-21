import { useEffect, useMemo, useState } from 'react';
import { ProfilePipelineSummaryCard } from '../../components/profiles/ProfilePipelineSummaryCard';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  calculateAchievementPct,
  calculatePending,
  computeDateBreakdown,
  computeMonthlyRecruiterTargets,
  computeMonthlyTeamSummary,
  computeRecruiterPerformance,
  computeRequirementPerformance,
  formatMonthYearLabel,
  getCurrentMonthPrefix,
  getTodayIsoDate,
  getWeekDateBounds,
  parseMonthPrefix,
} from '../../utils/trackerCalculations';

type ReportMode = 'daily' | 'weekly' | 'monthly';

interface ReportsPageProps {
  scopedToSelf?: boolean;
}

export function ReportsPage({ scopedToSelf = false }: ReportsPageProps) {
  const { user } = useAuth();
  const { state } = useTracker();

  const [mode, setMode] = useState<ReportMode>('daily');
  const [anchorDate, setAnchorDate] = useState<string>(getTodayIsoDate);
  const [monthStr, setMonthStr] = useState<string>(getCurrentMonthPrefix);

  const scopedRecruiterId = scopedToSelf ? user?.id : undefined;

  useEffect(() => {
    document.title = scopedToSelf
      ? 'Performance Reports — Recruiter Portal | Credence TA360'
      : 'Performance Reports — Admin Portal | Credence TA360';
  }, [scopedToSelf]);

  const recruiterRows = useMemo(
    () =>
      computeRecruiterPerformance(
        state,
        mode,
        anchorDate,
        monthStr,
        scopedRecruiterId
      ),
    [state, mode, anchorDate, monthStr, scopedRecruiterId]
  );

  const requirementRows = useMemo(
    () =>
      computeRequirementPerformance(
        state,
        mode,
        anchorDate,
        monthStr,
        scopedRecruiterId
      ),
    [state, mode, anchorDate, monthStr, scopedRecruiterId]
  );

  const dateBreakdown = useMemo(
    () =>
      computeDateBreakdown(
        state,
        mode,
        anchorDate,
        monthStr,
        scopedRecruiterId
      ),
    [state, mode, anchorDate, monthStr, scopedRecruiterId]
  );

  const totals = useMemo(() => {
    const target = dateBreakdown.reduce((sum, r) => sum + r.target, 0);
    const submitted = dateBreakdown.reduce((sum, r) => sum + r.submitted, 0);
    return {
      target,
      submitted,
      pending: calculatePending(submitted, target),
      achievementPct: calculateAchievementPct(submitted, target),
    };
  }, [dateBreakdown]);

  const weekBounds = useMemo(() => getWeekDateBounds(anchorDate), [anchorDate]);

  const parsedMonth = useMemo(() => parseMonthPrefix(monthStr), [monthStr]);

  const monthlyTargetRows = useMemo(() => {
    if (mode !== 'monthly') return [];
    return computeMonthlyRecruiterTargets(
      state,
      parsedMonth.month,
      parsedMonth.year,
      scopedRecruiterId
    ).filter((row) => {
      if (scopedRecruiterId || row.hasTarget || row.actualSubmitted > 0) return true;
      const u = state.users.find((user) => user.userId === row.recruiterId);
      return !u || u.status === 'Active';
    });
  }, [mode, state, parsedMonth.month, parsedMonth.year, scopedRecruiterId]);

  const monthlyTeamSummary = useMemo(
    () => computeMonthlyTeamSummary(monthlyTargetRows),
    [monthlyTargetRows]
  );

  const monthlyPeriodLabel = formatMonthYearLabel(
    parsedMonth.month,
    parsedMonth.year
  );

  const profileDateRange = useMemo(() => {
    if (mode === 'daily') {
      return { dateFrom: anchorDate, dateTo: anchorDate };
    }
    if (mode === 'weekly') {
      return { dateFrom: weekBounds.start, dateTo: weekBounds.end };
    }
    const lastDay = new Date(parsedMonth.year, parsedMonth.month, 0).getDate();
    const prefix = `${parsedMonth.year}-${String(parsedMonth.month).padStart(2, '0')}`;
    return {
      dateFrom: `${prefix}-01`,
      dateTo: `${prefix}-${String(lastDay).padStart(2, '0')}`,
    };
  }, [mode, anchorDate, weekBounds.start, weekBounds.end, parsedMonth.year, parsedMonth.month]);

  const periodDescription =
    mode === 'daily'
      ? `Date: ${anchorDate}`
      : mode === 'weekly'
        ? `Week: ${weekBounds.start} to ${weekBounds.end}`
        : `Month: ${monthStr}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {scopedToSelf ? 'My Productivity Analytics' : 'Team Productivity Analytics'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Performance Reports
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['daily', 'weekly', 'monthly'] as ReportMode[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setMode(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  mode === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {mode === 'monthly' ? (
            <input
              type="month"
              aria-label="Select month"
              value={monthStr}
              onChange={(e) => setMonthStr(e.target.value || getCurrentMonthPrefix())}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          ) : (
            <input
              type="date"
              aria-label="Select date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value || getTodayIsoDate())}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          )}
        </div>
      </div>

      {/* Period Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Assigned Target</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {totals.target}
          </p>
          <p className="text-xs text-slate-500 font-mono mt-1">{periodDescription}</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Profiles Submitted</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1.5">
            {totals.submitted}
          </p>
          <p className="text-xs text-slate-500 mt-1">Deduplicated dated records</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Pending</p>
          <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1.5">
            {totals.pending}
          </p>
          <p className="text-xs text-slate-500 mt-1">Target − Submitted</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Achievement %</p>
          <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1.5">
            {totals.achievementPct.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-1">Submitted / Target × 100</p>
        </div>
      </div>

      {/* Monthly Targets vs Actual (Monthly MIS) */}
      {mode === 'monthly' && (
        <section
          aria-label="Monthly targets versus actual report"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Monthly Targets vs Actual (Monthly MIS)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {monthlyPeriodLabel} · Separate from summed daily targets above
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {monthlyTeamSummary.assignedCount} / {monthlyTeamSummary.totalRecruiters} assigned
            </span>
          </div>

          {!scopedToSelf && (
            <div className="px-6 py-3.5 bg-slate-50/60 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">Total Monthly Target</p>
                <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                  {monthlyTeamSummary.totalMonthlyTarget}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Total Actual Submitted</p>
                <p className="font-mono text-lg font-semibold text-emerald-700 tabular-nums mt-0.5">
                  {monthlyTeamSummary.totalActualSubmitted}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Remaining</p>
                <p className="font-mono text-lg font-semibold text-amber-700 tabular-nums mt-0.5">
                  {monthlyTeamSummary.totalRemaining}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Team Achievement %</p>
                <p className="font-mono text-lg font-semibold text-blue-700 tabular-nums mt-0.5">
                  {monthlyTeamSummary.totalMonthlyTarget > 0
                    ? `${monthlyTeamSummary.overallAchievementPct.toFixed(1)}%`
                    : '—'}
                </p>
              </div>
            </div>
          )}

          {monthlyTargetRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No monthly target records available for {monthlyPeriodLabel}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Recruiter</th>
                    <th className="py-3 px-4">Month / Year</th>
                    <th className="py-3 px-4 text-right">Monthly Target</th>
                    <th className="py-3 px-4 text-right">Actual Submitted</th>
                    <th className="py-3 px-4 text-right">Remaining</th>
                    <th className="py-3 px-6 text-right">Achievement %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {monthlyTargetRows.map((row) => (
                    <tr key={row.recruiterId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6">
                        <p className="font-medium text-slate-900">{row.recruiterName}</p>
                        <p className="text-xs text-slate-500">{row.recruiterEmail}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {monthlyPeriodLabel}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                        {row.hasTarget && row.monthlyTarget !== null ? (
                          row.monthlyTarget
                        ) : (
                          <span className="font-sans text-xs text-slate-400">
                            Not assigned
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {row.actualSubmitted}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                        {row.hasTarget ? row.remainingTarget : '—'}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.hasTarget ? `${row.achievementPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Recruiter Performance */}
      <section
        aria-label="Recruiter performance report"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Recruiter Performance ({mode})
          </h2>
          <span className="text-xs font-mono text-slate-500">{periodDescription}</span>
        </div>

        {recruiterRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No recruiter records available for this view.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Recruiter</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {recruiterRows.map((row) => (
                  <tr key={row.recruiterId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900">{row.recruiterName}</p>
                      <p className="text-xs text-slate-500">{row.recruiterEmail}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {row.target}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {row.submitted}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                      {row.pending}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.achievementPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Requirement-Wise Productivity */}
      <section
        aria-label="Requirement-wise productivity"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Requirement-Wise Productivity
          </h2>
          <span className="text-xs font-mono text-slate-500">
            {requirementRows.length} requirements
          </span>
        </div>

        {requirementRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No requirements found for this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {requirementRows.map((row) => (
                  <tr key={row.requirementId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900">{row.jobTitle}</p>
                      <p className="text-xs text-slate-500">
                        {row.department} · {row.location}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{row.status}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {row.target}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {row.submitted}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                      {row.pending}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.achievementPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dated Breakdown Ledger */}
      <section
        aria-label="Dated performance breakdown"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Dated Breakdown
          </h2>
        </div>

        {dateBreakdown.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No targets or submissions recorded for {periodDescription}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {dateBreakdown.map((row) => (
                  <tr key={row.date} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-mono tabular-nums text-slate-900">
                      {row.date}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {row.target}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {row.submitted}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                      {row.pending}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.achievementPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProfilePipelineSummaryCard
        mode={scopedToSelf ? 'recruiter' : 'admin'}
        title={`Profile Submissions MIS (${mode})`}
        subtitle={`${periodDescription} · Calculated from actual candidate records without altering daily/monthly target achievement`}
        dateFrom={profileDateRange.dateFrom}
        dateTo={profileDateRange.dateTo}
        showRecruiterBreakdown={!scopedToSelf}
        showRequirementBreakdown
        showTrackingTable
      />
    </div>
  );
}
