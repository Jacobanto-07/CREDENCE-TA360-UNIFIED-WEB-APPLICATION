import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Download,
  ExternalLink,
  Eye,
  FileWarning,
  Info,
  Quote,
} from 'lucide-react';
import type {
  CandidateMatchResponse,
  CandidateMatchResultItem,
  CandidateMatchSortBy,
} from '../../types/profileSubmission';
import {
  displayOrDash,
  formatExperienceCompact,
  getDriveDownloadUrl,
  getDriveViewUrl,
  sortCandidateMatches,
} from '../../utils/profileSubmissionUtils';

interface CandidateMatchResultsPanelProps {
  result: CandidateMatchResponse;
  onViewProfile: (match: CandidateMatchResultItem) => void;
}

function getScoreBadgeClasses(score: number): string {
  if (score >= 75) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (score >= 50) return 'bg-blue-50 text-blue-800 border-blue-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

export function CandidateMatchResultsPanel({
  result,
  onViewProfile,
}: CandidateMatchResultsPanelProps) {
  const [sortBy, setSortBy] = useState<CandidateMatchSortBy>('relevance');

  const sortedMatches = useMemo(
    () => sortCandidateMatches(result.matches, sortBy),
    [result.matches, sortBy]
  );

  const summary = result.extractionSummary;
  const isCandidatePoolTruncated = summary.totalCandidates > result.totalEvaluated;
  const hasResumeWarnings =
    summary.missingResume > 0 ||
    summary.unreadable > 0 ||
    summary.unsupported > 0 ||
    summary.needsDriveApi > 0;

  return (
    <div className="space-y-4">
      {/* Header & Sort Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-900">
            {sortedMatches.length} matching{' '}
            {sortedMatches.length === 1 ? 'candidate' : 'candidates'}{' '}
            <span className="font-normal text-slate-500">
              {isCandidatePoolTruncated
                ? `(evaluated ${result.totalEvaluated} of ${summary.totalCandidates} submitted profiles)`
                : `(evaluated across ${result.totalEvaluated} submitted profiles)`}
            </span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 flex items-start gap-1">
            <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{result.disclaimer}</span>
          </p>
        </div>

        {sortedMatches.length > 1 && (
          <div className="inline-flex items-center gap-2 self-start sm:self-auto shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <label htmlFor="ai-match-sort" className="text-xs text-slate-500 whitespace-nowrap">
              Sort by
            </label>
            <select
              id="ai-match-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CandidateMatchSortBy)}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="relevance">Relevance (Match %)</option>
              <option value="experience">Total Experience</option>
            </select>
          </div>
        )}
      </div>

      {/* Candidate Pool Truncation Notice */}
      {isCandidatePoolTruncated && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[11px] text-amber-950 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-medium">
              Evaluation capped at {result.totalEvaluated} most recent candidates of{' '}
              {summary.totalCandidates} total submissions.
            </p>
            <p className="text-amber-800">
              AI matching evaluates up to {result.totalEvaluated} candidates per search.{' '}
              {summary.totalCandidates - result.totalEvaluated} older submitted{' '}
              {summary.totalCandidates - result.totalEvaluated === 1 ? 'profile was' : 'profiles were'}{' '}
              not included in this run.
            </p>
          </div>
        </div>
      )}

      {/* Extraction Status Notes */}
      {hasResumeWarnings && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[11px] text-amber-950 flex items-start gap-2">
          <FileWarning className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-medium">
              Resume text coverage: {summary.extractedOk} of {summary.totalCandidates} resumes readable
              {summary.cachedHits > 0 ? ` (${summary.cachedHits} from cache)` : ''}.
            </p>
            <p className="text-amber-800">
              {[
                summary.needsDriveApi > 0
                  ? `${summary.needsDriveApi} PDF(s) need Drive API enabled in Apps Script for full text extraction`
                  : null,
                summary.unreadable > 0
                  ? `${summary.unreadable} unreadable/scanned resume(s)`
                  : null,
                summary.unsupported > 0
                  ? `${summary.unsupported} unsupported file format(s)`
                  : null,
                summary.missingResume > 0
                  ? `${summary.missingResume} profile(s) without attached resumes`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              . Unreadable resumes are evaluated using available profile fields without penalizing candidates.
            </p>
          </div>
        </div>
      )}

      {/* Results List */}
      {sortedMatches.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-6 text-center text-xs text-slate-600">
          No strong matches were found in the submitted candidate pool for these criteria.
          Try broadening keywords or verify that resumes have been extracted.
        </div>
      ) : (
        <div className="space-y-3">
          {sortedMatches.map((m) => {
            const viewUrl = getDriveViewUrl(m.resumeUrl, m.resumeFileId);
            const downloadUrl = getDriveDownloadUrl(m.resumeUrl, m.resumeFileId);
            return (
              <article
                key={m.submissionId}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        {m.candidateName}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold tabular-nums ${getScoreBadgeClasses(
                          m.matchScore
                        )}`}
                      >
                        {m.matchScore}% match (indicative)
                      </span>
                      {m.extractionStatus !== 'ok' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-[10px] font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          Profile metadata only
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {displayOrDash(m.currentCompany)} · Applied for{' '}
                      <span className="text-slate-700 font-medium">
                        {m.requirementTitle || m.requirementId}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onViewProfile(m)}
                      className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Profile</span>
                    </button>
                    {viewUrl && (
                      <a
                        href={viewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View Resume</span>
                      </a>
                    )}
                    {downloadUrl ? (
                      <a
                        href={downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[32px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </a>
                    ) : (
                      !viewUrl && (
                        <span className="text-[11px] text-slate-400 px-1.5">No resume</span>
                      )
                    )}
                  </div>
                </div>

                {/* Compact Candidate Metadata Grid */}
                <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 rounded-lg bg-slate-50/80 border border-slate-200/70 px-3 py-2 text-xs">
                  <div>
                    <dt className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Experience
                    </dt>
                    <dd className="font-mono text-slate-900 mt-0.5">
                      {formatExperienceCompact(m.totalExperience)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Location
                    </dt>
                    <dd className="text-slate-900 mt-0.5 truncate">
                      {displayOrDash(m.location)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Current CTC
                    </dt>
                    <dd className="text-slate-900 mt-0.5 truncate">
                      {displayOrDash(m.currentCtc)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Expected CTC
                    </dt>
                    <dd className="text-slate-900 mt-0.5 truncate">
                      {displayOrDash(m.expectedCtc)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Notice Period
                    </dt>
                    <dd className="text-slate-900 mt-0.5 truncate">
                      {displayOrDash(m.noticePeriod)}
                    </dd>
                  </div>
                </dl>

                {/* Explanation */}
                {m.explanation && (
                  <p className="text-xs text-slate-700 leading-relaxed">{m.explanation}</p>
                )}

                {/* Education, Location & Previous Companies */}
                {(m.matchedEducation ||
                  (m.matchedCompanies && m.matchedCompanies.length > 0)) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {m.matchedEducation && (
                      <div>
                        <p className="text-[11px] font-medium text-slate-500 mb-0.5">
                          Education
                        </p>
                        <p className="text-slate-800 leading-relaxed">{m.matchedEducation}</p>
                      </div>
                    )}
                    {m.matchedCompanies && m.matchedCompanies.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-slate-500 mb-0.5">
                          Previous / Current Companies
                        </p>
                        <p className="text-slate-800 leading-relaxed">
                          {m.matchedCompanies.join(', ')}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Skills Comparison */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-emerald-800 mb-1">
                      Matching Skills
                    </p>
                    {m.matchingSkills.length > 0 ? (
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {m.matchingSkills.join(', ')}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">-</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-amber-800 mb-1">
                      Missing / Unverified Skills
                    </p>
                    {m.missingOrUnverifiedSkills.length > 0 ? (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {m.missingOrUnverifiedSkills.join(', ')}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">None flagged</p>
                    )}
                  </div>
                </div>

                {/* Supporting Evidence */}
                {m.supportingEvidence.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 space-y-1">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide flex items-center gap-1">
                      <Quote className="h-3 w-3" aria-hidden="true" />
                      <span>Supporting Evidence</span>
                    </p>
                    <ul className="space-y-1 text-xs text-slate-700 list-disc list-inside">
                      {m.supportingEvidence.map((snippet, idx) => (
                        <li key={`${m.submissionId}-ev-${idx}`} className="leading-snug">
                          {snippet}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
