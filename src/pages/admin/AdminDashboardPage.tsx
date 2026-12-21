import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Plus } from 'lucide-react';
import { useTracker } from '../../context/TrackerContext';
import {
  computeDashboardSummary,
  computeRecruiterPerformance,
  computeRequirementPerformance,
  getCurrentMonthPrefix,
  getTodayIsoDate,
} from '../../utils/trackerCalculations';

export function AdminDashboardPage() {
  const { state, loading } = useTracker();
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIsoDate);
  const currentMonth = getCurrentMonthPrefix();

  useEffect(() => {
    document.title = 'Dashboard — Admin Portal | Credence TA360';
  }, []);

  const summary = useMemo(
    () => computeDashboardSummary(state, selectedDate),
    [state, selectedDate]
  );

  const recruiterRows = useMemo(
    () =>
      computeRecruiterPerformance(
        state,
        'daily',
        selectedDate,
        currentMonth
      ),
    [state, selectedDate, currentMonth]
  );

  const requirementRows = useMemo(
    () =>
      computeRequirementPerformance(
        state,
        'daily',
        selectedDate,
        currentMonth
      ),
    [state, selectedDate, currentMonth]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Daily Requirement & Target Overview
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1 text-balance">
            Recruitment Performance Dashboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label htmlFor="dashboard-date" className="sr-only">
            Select Date
          </label>
          <input
            id="dashboard-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || getTodayIsoDate())}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
          <Link
            to="/admin/requirements"
            className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Requirement</span>
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Active Requirements</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {loading ? '—' : summary.activeRequirementsCount}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Total Recruiters</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {loading ? '—' : summary.activeRecruitersCount}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Assigned Target</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {loading ? '—' : summary.todayTarget}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Completed Profiles</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1.5">
            {loading ? '—' : summary.todaySubmitted}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Pending Profiles</p>
          <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1.5">
            {loading ? '—' : summary.todayPending}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Achievement</p>
          <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1.5">
            {loading ? '—' : `${summary.overallAchievementPct.toFixed(1)}%`}
          </p>
        </div>
      </div>

      {/* Recruiter-wise Performance Table */}
      <section
        aria-label="Recruiter-wise performance"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recruiter-Wise Performance
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              Date: {selectedDate}
            </p>
          </div>
          <Link
            to="/admin/targets"
            className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Assign Targets</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {recruiterRows.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">No recruiters added yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Add active recruiters to assign hiring requirements and daily profile targets.
            </p>
            <Link
              to="/admin/recruiters"
              className="mt-4 min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <span>Manage Recruiters</span>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Recruiter</th>
                  <th className="py-3 px-4 text-right">Active Reqs</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {recruiterRows.map((row) => (
                  <tr key={row.recruiterId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900">{row.recruiterName}</p>
                      <p className="text-xs text-slate-500">{row.recruiterEmail}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {row.assignedRequirementsCount}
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

      {/* Requirement-wise Performance Table */}
      <section
        aria-label="Requirement-wise performance"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Requirement-Wise Performance
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              Date: {selectedDate}
            </p>
          </div>
          <Link
            to="/admin/requirements"
            className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Manage Requirements</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {requirementRows.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">No requirements created yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Create your first hiring requirement and assign recruiters to start daily tracking.
            </p>
            <Link
              to="/admin/requirements"
              className="mt-4 min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <span>Create Requirement</span>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4">Assigned Recruiters</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-6 text-right">Achievement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {requirementRows.map((row) => (
                  <tr key={row.requirementId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900">{row.jobTitle}</p>
                      <p className="text-xs text-slate-500">
                        {row.department} · {row.location} · {row.openings} openings
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {row.assignedRecruiterNames.length > 0
                        ? row.assignedRecruiterNames.join(', ')
                        : 'Unassigned'}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {row.status} · {row.priority}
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
    </div>
  );
}
