import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  fetchProfileSummary,
  isProfileModuleNotDeployedError,
} from '../../services/profileSubmissionApi';
import type { ProfileSummaryResult } from '../../types/profileSubmission';
import { SubmissionTrackingTable } from './SubmissionTrackingTable';

interface ProfilePipelineSummaryCardProps {
  mode: 'admin' | 'recruiter';
  title?: string;
  subtitle?: string;
  dateFrom?: string;
  dateTo?: string;
  showRecruiterBreakdown?: boolean;
  showRequirementBreakdown?: boolean;
  showTrackingTable?: boolean;
}

export function ProfilePipelineSummaryCard({
  mode,
  title = 'Profile Submissions & Stage Pipeline',
  subtitle = 'Calculated directly from actual candidate profile records',
  dateFrom,
  dateTo,
  showRecruiterBreakdown = mode === 'admin',
  showRequirementBreakdown = true,
  showTrackingTable = false,
}: ProfilePipelineSummaryCardProps) {
  const { token, user, handleAuthFailure } = useAuth();
  const { state, selectedCompanyId } = useTracker();
  const location = useLocation();
  const basePath = getWorkspaceBasePath(location.pathname);
  const companyScopeFilter = user?.role === 'SUPER_ADMIN' ? selectedCompanyId : undefined;

  const [summary, setSummary] = useState<ProfileSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );

  const reqMap = useMemo(
    () => new Map(state.requirements.map((r) => [r.requirementId, r])),
    [state.requirements]
  );

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    setUnavailable(false);
    fetchProfileSummary(token, {
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      ...(companyScopeFilter ? { companyId: companyScopeFilter } : {}),
    })
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        handleAuthFailure(err);
        if (active) {
          if (isProfileModuleNotDeployedError(err)) {
            setUnavailable(true);
          }
          setSummary(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, dateFrom, dateTo, companyScopeFilter, handleAuthFailure]);

  const totals = summary?.totals ?? {
    totalSubmitted: 0,
    shortlisted: 0,
    rejected: 0,
    interviewed: 0,
    selected: 0,
    offered: 0,
    joined: 0,
  };

  const managePath = mode === 'admin' ? `${basePath}/profiles` : '/recruiter/profiles';
  const reqBasePath =
    mode === 'admin' ? `${basePath}/requirements` : '/recruiter/requirements';

  return (
    <div className="space-y-4">
      <section
        aria-label={title}
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <Link
            to={managePath}
            className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Open Profile Submissions</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {unavailable ? (
          <div className="p-6 text-xs text-amber-900 bg-amber-50/70">
            Deploy <span className="font-mono">ProfileSubmissions.gs</span> in Google Apps Script and re-run{' '}
            <span className="font-mono">setupTrackerSheets()</span> to activate live profile submission counts.
          </div>
        ) : (
          <>
            {/* Stage Totals Strip */}
            <div className="px-6 py-4 bg-slate-50/60 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              <div>
                <p className="text-[11px] font-medium text-slate-500">Submitted</p>
                <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                  {loading ? '—' : totals.totalSubmitted}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Shortlisted</p>
                <p className="font-mono text-xl font-semibold text-emerald-700 tabular-nums mt-0.5">
                  {loading ? '—' : totals.shortlisted}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Rejected</p>
                <p className="font-mono text-xl font-semibold text-red-700 tabular-nums mt-0.5">
                  {loading ? '—' : totals.rejected}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Interviewed</p>
                <p className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-0.5">
                  {loading ? '—' : totals.interviewed}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Selected</p>
                <p className="font-mono text-xl font-semibold text-emerald-800 tabular-nums mt-0.5">
                  {loading ? '—' : totals.selected}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Offered</p>
                <p className="font-mono text-xl font-semibold text-blue-800 tabular-nums mt-0.5">
                  {loading ? '—' : totals.offered}
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-[11px] font-medium text-slate-500">Joined (DOJ)</p>
                <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                  {loading ? '—' : totals.joined}
                </p>
              </div>
            </div>

            {showRecruiterBreakdown && summary && summary.byRecruiter.length > 0 && (
              <div className="border-b border-slate-200">
                <div className="px-6 py-2.5 bg-slate-50/40 border-b border-slate-100">
                  <h3 className="text-xs font-semibold text-slate-700">
                    Recruiter-Wise Profile Submissions
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                        <th className="py-2.5 px-6">Recruiter</th>
                        <th className="py-2.5 px-3 text-right">Submitted</th>
                        <th className="py-2.5 px-3 text-right">Shortlisted</th>
                        <th className="py-2.5 px-3 text-right">Rejected</th>
                        <th className="py-2.5 px-3 text-right">Interviewed</th>
                        <th className="py-2.5 px-3 text-right">Selected</th>
                        <th className="py-2.5 px-3 text-right">Offered</th>
                        <th className="py-2.5 px-6 text-right">Joined</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {summary.byRecruiter.map((row) => (
                        <tr key={row.recruiterId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-6 font-medium text-slate-900">
                            {userNameMap.get(row.recruiterId) ?? row.recruiterId}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.totalSubmitted}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                            {row.shortlisted}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                            {row.rejected}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-700">
                            {row.interviewed}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">
                            {row.selected}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800">
                            {row.offered}
                          </td>
                          <td className="py-2.5 px-6 text-right font-mono tabular-nums font-medium text-slate-900">
                            {row.joined}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {showRequirementBreakdown && summary && summary.byRequirement.length > 0 && (
              <div>
                <div className="px-6 py-2.5 bg-slate-50/40 border-b border-slate-100">
                  <h3 className="text-xs font-semibold text-slate-700">
                    Requirement-Wise Profile Submissions
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                        <th className="py-2.5 px-6">Requirement</th>
                        <th className="py-2.5 px-3 text-right">Submitted</th>
                        <th className="py-2.5 px-3 text-right">Shortlisted</th>
                        <th className="py-2.5 px-3 text-right">Rejected</th>
                        <th className="py-2.5 px-3 text-right">Interviewed</th>
                        <th className="py-2.5 px-3 text-right">Selected</th>
                        <th className="py-2.5 px-3 text-right">Offered</th>
                        <th className="py-2.5 px-6 text-right">Joined</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {summary.byRequirement.map((row) => {
                        const req = reqMap.get(row.requirementId);
                        return (
                          <tr key={row.requirementId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-6">
                              <Link
                                to={`${reqBasePath}/${encodeURIComponent(row.requirementId)}`}
                                className="font-medium text-blue-700 hover:underline"
                              >
                                {req?.jobTitle ?? row.requirementId}
                              </Link>
                              <span className="ml-2 font-mono text-[11px] text-slate-400">
                                {row.requirementId}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {row.totalSubmitted}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                              {row.shortlisted}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                              {row.rejected}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-700">
                              {row.interviewed}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">
                              {row.selected}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800">
                              {row.offered}
                            </td>
                            <td className="py-2.5 px-6 text-right font-mono tabular-nums font-medium text-slate-900">
                              {row.joined}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {!loading && summary && totals.totalSubmitted === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">
                No candidate profile submissions recorded for this period yet.
              </div>
            )}
          </>
        )}
      </section>

      {showTrackingTable && !unavailable && summary && (
        <SubmissionTrackingTable
          rows={summary.trackingRows}
          userNameMap={userNameMap}
          title="Submission Tracking Table"
          subtitle="Compact recruiter-wise summary for the selected period"
        />
      )}
    </div>
  );
}
