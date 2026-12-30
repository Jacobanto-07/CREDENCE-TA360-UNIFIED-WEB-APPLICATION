import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { matchCandidates } from '../../services/candidateMatchingApi';
import {
  fetchProfileSubmissionById,
  updateProfileStage,
} from '../../services/profileSubmissionApi';
import type {
  CandidateMatchResponse,
  CandidateMatchResultItem,
  ProfileSubmission,
  UpdateProfileStageInput,
} from '../../types/profileSubmission';
import { CandidateMatchResultsPanel } from './CandidateMatchResultsPanel';
import { ProfileDetailModal } from './ProfileDetailModal';

interface DashboardResumeSearchCardProps {
  mode: 'admin' | 'recruiter';
}

const EXAMPLE_QUERIES = [
  'Java, Spring Boot developer with 4+ years in Bangalore',
  'B.Tech CSE or MCA with React and Node.js experience',
  'HR recruiter with experience at TCS, Infosys, or Wipro',
];

export function DashboardResumeSearchCard({
  mode,
}: DashboardResumeSearchCardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = getWorkspaceBasePath(location.pathname);
  const { token, user, handleAuthFailure } = useAuth();
  const { state, selectedCompanyId, isCompanyReadOnly } = useTracker();
  const companyScopeFilter =
    user?.role === 'SUPER_ADMIN' && selectedCompanyId !== 'ALL'
      ? selectedCompanyId
      : undefined;

  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CandidateMatchResponse | null>(null);
  const [detailProfile, setDetailProfile] = useState<ProfileSubmission | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  useEffect(() => {
    setResult(null);
    setDetailProfile(null);
    setError(null);
  }, [selectedCompanyId]);

  const recruiterNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of state.users) {
      map.set(u.userId, u.name);
    }
    return map;
  }, [state.users]);

  const requirementTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of state.requirements) {
      map.set(r.requirementId, r.jobTitle);
    }
    return map;
  }, [state.requirements]);

  async function runSearch(nextQuery: string, refreshCache = false) {
    const trimmed = nextQuery.trim();
    if (!token) {
      setError('Authentication required. Please sign in again.');
      return;
    }
    if (!trimmed) {
      setError(
        'Enter a natural-language query describing skills, experience, education, location, or previous companies.'
      );
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await matchCandidates(token, {
        mode: 'keyword',
        query: trimmed,
        companyId: companyScopeFilter,
        refreshCache,
      });
      setResult(response);
    } catch (err) {
      handleAuthFailure(err);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to search Google Drive resumes right now.'
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void runSearch(query, false);
  }

  function handleClear() {
    setQuery('');
    setResult(null);
    setError(null);
  }

  async function handleViewProfile(match: CandidateMatchResultItem) {
    if (!token) return;
    setLoadingProfile(true);
    setError(null);
    try {
      const res = await fetchProfileSubmissionById(token, match.submissionId, companyScopeFilter);
      setDetailProfile(res.profile);
    } catch (err) {
      handleAuthFailure(err);
      setError(
        err instanceof Error
          ? err.message
          : `Unable to load profile details for ${match.candidateName}.`
      );
    } finally {
      setLoadingProfile(false);
    }
  }

  async function handleStageUpdate(input: UpdateProfileStageInput) {
    if (!token) {
      throw new Error('Authentication required.');
    }
    const updated = await updateProfileStage(token, input);
    setDetailProfile(updated.profile);
    return updated;
  }

  const scopeLabel =
    mode === 'admin'
      ? 'Searches PDF, DOC & DOCX resumes stored in Google Drive across all candidate submissions.'
      : 'Searches PDF, DOC & DOCX resumes stored in Google Drive from your submitted candidates.';

  return (
    <>
      <section
        aria-label="AI Resume Search"
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                AI Resume Search
              </h2>
            </div>
            <p className="text-xs text-slate-500">{scopeLabel}</p>
          </div>

          {result && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loading}
                onClick={() => void runSearch(result.query, true)}
                title="Re-scan resumes in Google Drive and re-run search"
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 inline-flex items-center gap-1"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by skills, experience, education, location, or previous companies..."
                aria-label="Natural-language AI resume search query"
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Searching Resumes...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Search Resumes</span>
                </>
              )}
            </button>
          </div>

          {!result && !loading && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
              <span className="font-medium text-slate-400">Try:</span>
              {EXAMPLE_QUERIES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => {
                    setQuery(example);
                    void runSearch(example, false);
                  }}
                  className="text-left text-blue-700 hover:text-blue-800 hover:underline transition-colors"
                >
                  &ldquo;{example}&rdquo;
                </button>
              ))}
            </div>
          )}
        </form>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading && (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500 border-t border-slate-100">
            <Loader2 className="h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />
            <span>
              Matching skills, experience, education, location, and previous companies across Google Drive resumes...
            </span>
          </div>
        )}

        {!loading && result && (
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <CandidateMatchResultsPanel
              result={result}
              onViewProfile={(match) => void handleViewProfile(match)}
            />
            {loadingProfile && (
              <p className="text-xs text-slate-500 text-center">
                Loading candidate profile...
              </p>
            )}
          </div>
        )}
      </section>

      {detailProfile && (
        <ProfileDetailModal
          profile={detailProfile}
          readOnly={isCompanyReadOnly}
          recruiterName={
            recruiterNameMap.get(detailProfile.recruiterId) ?? detailProfile.recruiterId
          }
          requirementTitle={
            requirementTitleMap.get(detailProfile.requirementId) ??
            detailProfile.requirementId
          }
          onClose={() => setDetailProfile(null)}
          onEdit={() => {
            setDetailProfile(null);
            navigate(mode === 'admin' ? `${basePath}/profiles` : '/recruiter/profiles');
          }}
          onUpdateStage={handleStageUpdate}
        />
      )}
    </>
  );
}
