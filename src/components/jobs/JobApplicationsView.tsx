import { useMemo, useState } from 'react';
import { Download, ExternalLink, RefreshCw, Search } from 'lucide-react';
import type {
  JobApplicationRecord,
  JobDistributionRecord,
} from '../../types/jobDistribution';
import {
  formatJobDate,
  getJobResumeDownloadUrl,
  isSafePublicUrl,
} from '../../utils/jobDistributionUtils';

interface JobApplicationsViewProps {
  applications: JobApplicationRecord[];
  jobs: JobDistributionRecord[];
  selectedJobId: string;
  onSelectedJobIdChange: (jobId: string) => void;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

function dash(val: string | null | undefined): string {
  const trimmed = (val || '').trim();
  return trimmed || '-';
}

export function JobApplicationsView({
  applications,
  jobs,
  selectedJobId,
  onSelectedJobIdChange,
  loading,
  error,
  onRefresh,
}: JobApplicationsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const jobOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const job of jobs) {
      byId.set(job.jobId, `${job.jobTitle} (${job.jobId})`);
    }
    for (const app of applications) {
      if (!byId.has(app.jobId)) {
        byId.set(app.jobId, `${app.jobTitle || app.jobId} (${app.jobId})`);
      }
    }
    return Array.from(byId.entries()).map(([jobId, label]) => ({ jobId, label }));
  }, [jobs, applications]);

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((app) => {
      if (selectedJobId !== 'All' && app.jobId !== selectedJobId) return false;
      if (!q) return true;
      return (
        app.fullName.toLowerCase().includes(q) ||
        app.email.toLowerCase().includes(q) ||
        app.mobile.toLowerCase().includes(q) ||
        app.currentLocation.toLowerCase().includes(q) ||
        app.jobTitle.toLowerCase().includes(q) ||
        app.jobId.toLowerCase().includes(q) ||
        app.applicationId.toLowerCase().includes(q)
      );
    });
  }, [applications, selectedJobId, searchQuery]);

  return (
    <div>
      <div className="p-4 sm:px-6 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search applicant name, email, mobile, location, or Job ID..."
            aria-label="Search job applications"
            className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter applications by job listing"
            value={selectedJobId}
            onChange={(e) => onSelectedJobIdChange(e.target.value)}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 max-w-[260px]"
          >
            <option value="All">All Jobs ({applications.length})</option>
            {jobOptions.map((opt) => (
              <option key={opt.jobId} value={opt.jobId}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">
          Loading job applications...
        </div>
      ) : error ? (
        <div className="p-8 text-center space-y-2">
          <p className="text-sm font-medium text-red-700">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[36px] px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Retry
          </button>
        </div>
      ) : filteredApplications.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700">
            {applications.length === 0
              ? 'No direct job applications received yet.'
              : 'No applications match your current filter.'}
          </p>
          <p className="text-xs text-slate-500">
            {applications.length === 0
              ? 'Applications submitted via public job listing pages will appear here.'
              : 'Try selecting All Jobs or clearing the search query.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-6">Applicant</th>
                <th className="py-3 px-4">Job Listing</th>
                <th className="py-3 px-4 whitespace-nowrap">Location / Exp</th>
                <th className="py-3 px-4 whitespace-nowrap">Current / Expected CTC</th>
                <th className="py-3 px-4 whitespace-nowrap">Notice Period</th>
                <th className="py-3 px-4 whitespace-nowrap">Applied Date</th>
                <th className="py-3 px-6 text-right whitespace-nowrap">Resume</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredApplications.map((app) => {
                const downloadUrl = getJobResumeDownloadUrl(app.resumeUrl, app.resumeFileId);
                const viewUrl = isSafePublicUrl(app.resumeUrl) ? app.resumeUrl : '';
                return (
                  <tr key={app.applicationId} className="hover:bg-slate-50/70 align-top">
                    <td className="py-4 px-6 min-w-[210px]">
                      <p className="font-semibold text-slate-900">{app.fullName}</p>
                      <p className="text-xs text-slate-600 mt-0.5 break-all">{app.email}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">{app.mobile}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-1">
                        {app.applicationId}
                      </p>
                    </td>
                    <td className="py-4 px-4 min-w-[180px]">
                      <p className="text-xs font-medium text-slate-900">
                        {dash(app.jobTitle)}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {app.jobId}
                      </p>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                      <p>{dash(app.currentLocation)}</p>
                      <p className="text-slate-500 mt-0.5">{dash(app.totalExperience)}</p>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                      <p>Curr: {dash(app.currentCtc)}</p>
                      <p className="text-slate-500 mt-0.5">Exp: {dash(app.expectedCtc)}</p>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {dash(app.noticePeriod)}
                    </td>
                    <td className="py-4 px-4 text-xs font-mono text-slate-500 whitespace-nowrap">
                      {formatJobDate(app.appliedAt)}
                    </td>
                    <td className="py-4 px-6 text-right whitespace-nowrap">
                      {downloadUrl ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <a
                            href={downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={app.resumeFileName || undefined}
                            className="min-h-[32px] px-2.5 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Download</span>
                          </a>
                          {viewUrl && viewUrl !== downloadUrl && (
                            <a
                              href={viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`View resume for ${app.fullName}`}
                              title="Open resume in Google Drive"
                              className="min-h-[32px] px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
