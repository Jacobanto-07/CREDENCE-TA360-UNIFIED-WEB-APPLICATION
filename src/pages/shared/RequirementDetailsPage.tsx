import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
} from 'lucide-react';
import { ProfileDetailModal } from '../../components/profiles/ProfileDetailModal';
import { ProfileFormModal } from '../../components/profiles/ProfileFormModal';
import { RequirementMatchModal } from '../../components/profiles/RequirementMatchModal';
import { getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  createProfileSubmission,
  fetchProfilesByRequirement,
  isProfileModuleNotDeployedError,
  updateProfileStage,
  updateProfileSubmission,
} from '../../services/profileSubmissionApi';
import type {
  CreateProfileSubmissionInput,
  ProfileSubmission,
  UpdateProfileStageInput,
  UpdateProfileSubmissionInput,
} from '../../types/profileSubmission';
import {
  computeProfileStageCounts,
  formatSubmissionDateTime,
  getStageStatusClass,
  isSafeHttpUrl,
} from '../../utils/profileSubmissionUtils';

interface RequirementDetailsPageProps {
  scopedToSelf?: boolean;
}

export function RequirementDetailsPage({ scopedToSelf = false }: RequirementDetailsPageProps) {
  const { requirementId = '' } = useParams();
  const location = useLocation();
  const basePath = getWorkspaceBasePath(location.pathname);
  const decodedReqId = decodeURIComponent(requirementId);
  const { token, user, handleAuthFailure } = useAuth();
  const {
    state,
    selectedCompanyId,
    isCompanyReadOnly,
    loading: trackerLoading,
    error: trackerError,
    backendSynced,
  } = useTracker();
  const companyScopeFilter =
    user?.role === 'SUPER_ADMIN' && selectedCompanyId !== 'ALL'
      ? selectedCompanyId
      : undefined;

  const [activeTab, setActiveTab] = useState<'overview' | 'profiles'>('profiles');
  const [profiles, setProfiles] = useState<ProfileSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moduleMissing, setModuleMissing] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ProfileSubmission | null>(null);
  const [detailProfile, setDetailProfile] = useState<ProfileSubmission | null>(null);
  const [matchOpen, setMatchOpen] = useState(false);

  const requirement = useMemo(
    () => state.requirements.find((r) => r.requirementId === decodedReqId) ?? null,
    [state.requirements, decodedReqId]
  );

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );

  const requirementTitleMap = useMemo(
    () => new Map(state.requirements.map((r) => [r.requirementId, r.jobTitle])),
    [state.requirements]
  );

  useEffect(() => {
    document.title = requirement
      ? `${requirement.jobTitle} — ${requirement.requirementId} | Credence TA360`
      : `Requirement Details | Credence TA360`;
  }, [requirement]);

  useEffect(() => {
    setFormOpen(false);
    setEditingProfile(null);
    setDetailProfile(null);
    setMatchOpen(false);
  }, [companyScopeFilter]);

  const loadRequirementProfiles = useCallback(async () => {
    if (!token || !decodedReqId) return;
    setLoading(true);
    setLoadError(null);
    setModuleMissing(false);
    try {
      const res = await fetchProfilesByRequirement(token, decodedReqId, companyScopeFilter);
      setProfiles(res.profiles);
    } catch (err) {
      handleAuthFailure(err);
      if (isProfileModuleNotDeployedError(err)) {
        setModuleMissing(true);
        setLoadError(
          'ProfileSubmissions.gs is not yet deployed on the live Apps Script /exec endpoint.'
        );
      } else {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load requirement profile submissions.'
        );
      }
      setProfiles([]);
    } finally {
      setLoading(false);
    }
  }, [token, decodedReqId, companyScopeFilter, handleAuthFailure]);

  useEffect(() => {
    void loadRequirementProfiles();
  }, [loadRequirementProfiles]);

  const counts = useMemo(() => computeProfileStageCounts(profiles), [profiles]);

  const assignedNames = useMemo(() => {
    if (!requirement) return [];
    return requirement.assignedRecruiterIds
      .map((id) => userNameMap.get(id) ?? id)
      .filter(Boolean);
  }, [requirement, userNameMap]);

  const backPath = scopedToSelf ? '/recruiter/requirements' : `${basePath}/requirements`;

  async function handleCreate(input: CreateProfileSubmissionInput) {
    if (!token) throw new Error('Authentication required.');
    const created = await createProfileSubmission(token, input);
    setProfiles((prev) => [created, ...prev]);
  }

  async function handleUpdate(input: UpdateProfileSubmissionInput) {
    if (!token) throw new Error('Authentication required.');
    const updated = await updateProfileSubmission(token, input);
    setProfiles((prev) =>
      prev.map((item) => (item.submissionId === updated.submissionId ? updated : item))
    );
    setDetailProfile((prev) =>
      prev && prev.submissionId === updated.submissionId ? updated : prev
    );
  }

  async function handleStageUpdate(input: UpdateProfileStageInput) {
    if (!token) throw new Error('Authentication required.');
    const result = await updateProfileStage(token, input);
    setProfiles((prev) =>
      prev.map((item) =>
        item.submissionId === result.profile.submissionId ? result.profile : item
      )
    );
    setDetailProfile(result.profile);
    return { profile: result.profile, history: result.history };
  }

  if (!requirement) {
    const isStillLoading = trackerLoading || (!backendSynced && !trackerError);
    return (
      <div className="space-y-4">
        <Link
          to={backPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Requirements</span>
        </Link>
        {isStillLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 flex flex-col items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-blue-700" aria-hidden="true" />
            <span>Loading requirement {decodedReqId}...</span>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600 space-y-1">
            <p>
              Requirement <span className="font-mono">{decodedReqId}</span> was not found or is not assigned to your account.
            </p>
            {trackerError && (
              <p className="text-xs text-red-700">{trackerError}</p>
            )}
          </div>
        )}
      </div>
    );
  }

  const canSubmitForReq =
    !isCompanyReadOnly &&
    requirement.status === 'Open' &&
    (!scopedToSelf || (user?.id ? requirement.assignedRecruiterIds.includes(user.id) : false));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to={backPath}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Requirements</span>
          </Link>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">
            {requirement.jobTitle}
          </h1>
          <p className="text-xs text-slate-500">
            <span className="font-mono text-slate-700">{requirement.requirementId}</span>
            {' · '}
            {[requirement.companyName, requirement.department, requirement.location]
              .filter(Boolean)
              .join(' · ')}
            {' · '}
            Assigned: {assignedNames.length > 0 ? assignedNames.join(', ') : 'Unassigned'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'overview'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Overview &amp; JD
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profiles')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'profiles'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Profile Submissions ({counts.totalSubmitted})
            </button>
          </div>

          {!scopedToSelf && (
            <button
              type="button"
              disabled={moduleMissing}
              onClick={() => setMatchOpen(true)}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Find Matching Candidates</span>
            </button>
          )}

          {canSubmitForReq && (
            <button
              type="button"
              disabled={moduleMissing}
              onClick={() => {
                setEditingProfile(null);
                setFormOpen(true);
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Profile</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'overview' ? (
        <section className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-slate-500">Requirement ID</dt>
              <dd className="font-mono text-slate-900 mt-0.5">{requirement.requirementId}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Status / Priority</dt>
              <dd className="text-slate-900 mt-0.5">
                {requirement.status} · {requirement.priority}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Openings</dt>
              <dd className="font-mono text-slate-900 mt-0.5">{requirement.openings}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Experience</dt>
              <dd className="text-slate-900 mt-0.5">{requirement.experience || '—'}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs font-medium text-slate-500">Assigned Recruiters</dt>
              <dd className="text-slate-900 mt-0.5">
                {assignedNames.length > 0 ? assignedNames.join(', ') : 'Unassigned'}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs font-medium text-slate-500">Skills</dt>
              <dd className="text-slate-900 mt-0.5">{requirement.skills || '—'}</dd>
            </div>
          </dl>

          <div className="pt-4 border-t border-slate-200 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 uppercase tracking-wide">
              <FileText className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <span>Job Description {requirement.jdSource ? `(${requirement.jdSource})` : ''}</span>
            </div>
            {requirement.jobDescription?.trim() ? (
              <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {requirement.jobDescription}
              </p>
            ) : (
              <p className="text-xs text-slate-500">No job description has been added yet.</p>
            )}
          </div>
        </section>
      ) : (
        <div className="space-y-5">
          {loadError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 flex items-center gap-2"
            >
              <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>{loadError}</span>
            </div>
          )}

          {/* Requirement-Wise Summary Figures */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Total Submitted</p>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {counts.totalSubmitted}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Shortlisted</p>
              <p className="font-mono text-xl font-semibold text-emerald-700 tabular-nums mt-1">
                {counts.shortlisted}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Rejected</p>
              <p className="font-mono text-xl font-semibold text-red-700 tabular-nums mt-1">
                {counts.rejected}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Interviewed</p>
              <p className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-1">
                {counts.interviewed}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Selected</p>
              <p className="font-mono text-xl font-semibold text-emerald-800 tabular-nums mt-1">
                {counts.selected}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Offered</p>
              <p className="font-mono text-xl font-semibold text-blue-800 tabular-nums mt-1">
                {counts.offered}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 col-span-2 sm:col-span-1">
              <p className="text-[11px] font-medium text-slate-500">Joined</p>
              <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {counts.joined}
              </p>
            </div>
          </div>

          {/* Individual Candidate Records */}
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Candidate Profiles — {requirement.jobTitle}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {scopedToSelf
                  ? 'Showing only profiles submitted by your account for this requirement.'
                  : 'Showing all recruiter-submitted candidate profiles for this requirement.'}
              </p>
            </div>

            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading profiles...</div>
            ) : profiles.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No candidate profiles submitted for {requirement.requirementId} yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                      <th className="py-3 px-6">Candidate</th>
                      {!scopedToSelf && <th className="py-3 px-4">Recruiter</th>}
                      <th className="py-3 px-4 whitespace-nowrap">Exp / Notice</th>
                      <th className="py-3 px-4">Stage Statuses</th>
                      <th className="py-3 px-4 whitespace-nowrap">Submitted</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {profiles.map((p) => (
                      <tr key={p.submissionId} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3.5 px-6">
                          <p className="font-medium text-slate-900">{p.candidateName}</p>
                          <p className="text-xs text-slate-500">{p.email}</p>
                          <p className="text-xs font-mono text-slate-500">{p.mobile}</p>
                        </td>
                        {!scopedToSelf && (
                          <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {userNameMap.get(p.recruiterId) ?? p.recruiterId}
                          </td>
                        )}
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          <p className="font-mono">{p.totalExperience} yrs</p>
                          <p className="text-slate-500">{p.noticePeriod}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-1 max-w-[260px]">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                                p.shortlistStatus
                              )}`}
                            >
                              SL: {p.shortlistStatus}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                                p.interviewStatus
                              )}`}
                            >
                              Int: {p.interviewStatus}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                                p.selectionStatus
                              )}`}
                            >
                              Sel: {p.selectionStatus}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getStageStatusClass(
                                p.offerStatus
                              )}`}
                            >
                              Off: {p.offerStatus}
                            </span>
                            {p.doj && (
                              <span className="px-2 py-0.5 rounded border text-[11px] font-mono font-medium bg-emerald-50 text-emerald-900 border-emerald-200">
                                DOJ: {p.doj}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs font-mono text-slate-600 whitespace-nowrap">
                          {formatSubmissionDateTime(p.createdAt)}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isSafeHttpUrl(p.resumeUrl) && (
                              <a
                                href={p.resumeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[32px] px-2 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => setDetailProfile(p)}
                              className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Details</span>
                            </button>
                            {!isCompanyReadOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingProfile(p);
                                  setFormOpen(true);
                                }}
                                aria-label={`Edit ${p.candidateName}`}
                                className="min-h-[32px] px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <ProfileFormModal
        isOpen={formOpen && !isCompanyReadOnly}
        editingProfile={editingProfile}
        defaultRequirementId={requirement.requirementId}
        onClose={() => {
          setFormOpen(false);
          setEditingProfile(null);
        }}
        onSubmitCreate={handleCreate}
        onSubmitUpdate={handleUpdate}
      />

      <ProfileDetailModal
        profile={detailProfile}
        readOnly={isCompanyReadOnly}
        recruiterName={
          detailProfile ? userNameMap.get(detailProfile.recruiterId) ?? detailProfile.recruiterId : ''
        }
        requirementTitle={requirement.jobTitle}
        onClose={() => setDetailProfile(null)}
        onEdit={(prof) => {
          setDetailProfile(null);
          setEditingProfile(prof);
          setFormOpen(true);
        }}
        onUpdateStage={handleStageUpdate}
      />

      {!scopedToSelf && (
        <RequirementMatchModal
          requirement={matchOpen ? requirement : null}
          readOnly={isCompanyReadOnly}
          recruiterNameMap={userNameMap}
          requirementTitleMap={requirementTitleMap}
          onClose={() => setMatchOpen(false)}
          onEditProfile={(prof) => {
            setMatchOpen(false);
            setEditingProfile(prof);
            setFormOpen(true);
          }}
          onUpdateStage={handleStageUpdate}
        />
      )}
    </div>
  );
}
