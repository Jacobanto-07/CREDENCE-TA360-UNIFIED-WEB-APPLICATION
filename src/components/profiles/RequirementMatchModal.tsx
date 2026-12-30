import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { matchCandidates } from '../../services/candidateMatchingApi';
import { fetchProfileSubmissionById } from '../../services/profileSubmissionApi';
import type {
  CandidateMatchResponse,
  CandidateMatchResultItem,
  ProfileSubmission,
} from '../../types/profileSubmission';
import type { HiringRequirement } from '../../types/tracker';
import { CandidateMatchResultsPanel } from './CandidateMatchResultsPanel';
import { ProfileDetailModal } from './ProfileDetailModal';

interface RequirementMatchModalProps {
  requirement: HiringRequirement | null;
  recruiterNameMap: Map<string, string>;
  requirementTitleMap: Map<string, string>;
  readOnly?: boolean;
  onClose: () => void;
  onUpdateStage?: Parameters<typeof ProfileDetailModal>[0]['onUpdateStage'];
  onEditProfile?: (profile: ProfileSubmission) => void;
}

export function RequirementMatchModal({
  requirement,
  recruiterNameMap,
  requirementTitleMap,
  readOnly = false,
  onClose,
  onUpdateStage,
  onEditProfile,
}: RequirementMatchModalProps) {
  const { token, user, handleAuthFailure } = useAuth();
  const { selectedCompanyId, isCompanyReadOnly } = useTracker();
  const effectiveReadOnly = Boolean(readOnly || isCompanyReadOnly);
  const companyScopeFilter =
    requirement?.companyId ||
    (user?.role === 'SUPER_ADMIN' && selectedCompanyId !== 'ALL' ? selectedCompanyId : undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CandidateMatchResponse | null>(null);
  const [detailProfile, setDetailProfile] = useState<ProfileSubmission | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const jdQuery = useMemo(() => {
    if (!requirement) return '';
    const approvedJd = (requirement.jobDescription || '').trim();
    if (approvedJd) {
      return [
        `Role: ${requirement.jobTitle}`,
        requirement.location ? `Location: ${requirement.location}` : '',
        requirement.experience ? `Experience: ${requirement.experience}` : '',
        requirement.skills ? `Key Skills: ${requirement.skills}` : '',
        '',
        'Approved Job Description:',
        approvedJd,
      ]
        .filter((line) => line !== undefined)
        .join('\n')
        .trim();
    }
    return [
      `Role: ${requirement.jobTitle}`,
      requirement.companyName ? `Company: ${requirement.companyName}` : '',
      requirement.location ? `Location: ${requirement.location}` : '',
      requirement.experience ? `Experience: ${requirement.experience}` : '',
      requirement.skills ? `Key Skills: ${requirement.skills}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }, [requirement]);

  async function runMatch(refreshCache = false) {
    if (!requirement || !token || !jdQuery) return;
    setLoading(true);
    setError(null);
    try {
      const response = await matchCandidates(token, {
        mode: 'jd',
        query: jdQuery,
        companyId: companyScopeFilter,
        requirementId: requirement.requirementId,
        refreshCache,
      });
      setResult(response);
    } catch (err) {
      handleAuthFailure(err);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to find matching candidates right now.'
      );
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!requirement) {
      setResult(null);
      setError(null);
      setDetailProfile(null);
      return;
    }
    void runMatch(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requirement?.requirementId]);

  async function handleViewProfile(match: CandidateMatchResultItem) {
    if (!token) return;
    setLoadingProfile(true);
    try {
      const res = await fetchProfileSubmissionById(token, match.submissionId, companyScopeFilter);
      setDetailProfile(res.profile);
    } catch (err) {
      handleAuthFailure(err);
      setError(
        err instanceof Error ? err.message : 'Unable to load candidate profile details.'
      );
    } finally {
      setLoadingProfile(false);
    }
  }

  if (!requirement) return null;

  const hasApprovedJd = Boolean((requirement.jobDescription || '').trim());

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
        role="dialog"
        aria-modal="true"
        aria-labelledby="req-match-modal-title"
      >
        <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                <h2
                  id="req-match-modal-title"
                  className="font-display text-base font-semibold text-slate-900 truncate"
                >
                  Matching Candidates — {requirement.jobTitle}
                </h2>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                <span className="font-mono">{requirement.requirementId}</span>
                {hasApprovedJd
                  ? ' · Using approved Job Description'
                  : ' · Using requirement title, experience, location & skills (no full JD saved yet)'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loading}
                onClick={() => void runMatch(true)}
                title="Re-extract resumes and rerun match"
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
            {loading && (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-blue-700" aria-hidden="true" />
                <span>Scanning submitted candidate resumes against this requirement...</span>
              </div>
            )}

            {!loading && error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 flex items-start gap-2.5"
              >
                <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">AI Candidate Matching Unavailable</p>
                  <p>{error}</p>
                </div>
              </div>
            )}

            {!loading && !error && result && (
              <CandidateMatchResultsPanel
                result={result}
                onViewProfile={(match) => void handleViewProfile(match)}
              />
            )}

            {loadingProfile && (
              <p className="text-xs text-slate-500 text-center">Loading candidate profile...</p>
            )}
          </div>
        </div>
      </div>

      {detailProfile && (
        <ProfileDetailModal
          profile={detailProfile}
          readOnly={effectiveReadOnly}
          recruiterName={
            recruiterNameMap.get(detailProfile.recruiterId) ?? detailProfile.recruiterId
          }
          requirementTitle={
            requirementTitleMap.get(detailProfile.requirementId) ??
            detailProfile.requirementId
          }
          onClose={() => setDetailProfile(null)}
          onEdit={(prof) => {
            setDetailProfile(null);
            onEditProfile?.(prof);
          }}
          onUpdateStage={
            onUpdateStage ??
            (async () => ({ profile: detailProfile, history: [] }))
          }
        />
      )}
    </>
  );
}
