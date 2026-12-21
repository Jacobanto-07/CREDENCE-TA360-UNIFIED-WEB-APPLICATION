import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { ProfileDetailModal } from '../../components/profiles/ProfileDetailModal';
import { ProfileFormModal } from '../../components/profiles/ProfileFormModal';
import { SubmissionTrackingTable } from '../../components/profiles/SubmissionTrackingTable';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  createProfileSubmission,
  fetchProfileSubmissions,
  isProfileModuleNotDeployedError,
  updateProfileStage,
  updateProfileSubmission,
} from '../../services/profileSubmissionApi';
import type {
  CreateProfileSubmissionInput,
  ProfileStageField,
  ProfileSubmission,
  UpdateProfileStageInput,
  UpdateProfileSubmissionInput,
} from '../../types/profileSubmission';
import {
  STAGE_FIELD_LABELS,
  buildSubmissionTrackingRows,
  computeProfileStageCounts,
  formatSubmissionDateTime,
  getStageFilterValueOptions,
  getStageStatusClass,
  isSafeHttpUrl,
} from '../../utils/profileSubmissionUtils';

interface ProfileSubmissionsPageProps {
  mode: 'admin' | 'recruiter';
}

const PAGE_SIZE_OPTIONS = [10, 25, 50];

export function ProfileSubmissionsPage({ mode }: ProfileSubmissionsPageProps) {
  const isAdmin = mode === 'admin';
  const { token, user, handleAuthFailure } = useAuth();
  const { state } = useTracker();

  const [profiles, setProfiles] = useState<ProfileSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moduleMissing, setModuleMissing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [filterRecruiterId, setFilterRecruiterId] = useState('all');
  const [filterRequirementId, setFilterRequirementId] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [stageField, setStageField] = useState<ProfileStageField | ''>('');
  const [stageValue, setStageValue] = useState('');

  // View tab & pagination
  const [activeTab, setActiveTab] = useState<'profiles' | 'summary'>('profiles');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ProfileSubmission | null>(null);
  const [detailProfile, setDetailProfile] = useState<ProfileSubmission | null>(null);

  useEffect(() => {
    document.title = isAdmin
      ? 'Profile Submissions — Admin Portal | Credence TA360'
      : 'Profile Submissions — Recruiter Portal | Credence TA360';
  }, [isAdmin]);

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );

  const reqMap = useMemo(
    () => new Map(state.requirements.map((r) => [r.requirementId, r])),
    [state.requirements]
  );

  const loadProfiles = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    setModuleMissing(false);
    try {
      const items = await fetchProfileSubmissions(token);
      setProfiles(items);
    } catch (err) {
      handleAuthFailure(err);
      if (isProfileModuleNotDeployedError(err)) {
        setModuleMissing(true);
        setLoadError(
          'The Profile Submissions Apps Script module (docs/Code.profileSubmissions.gs) has not been deployed on the live /exec endpoint yet.'
        );
      } else {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load profile submissions.'
        );
      }
      setProfiles([]);
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthFailure]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (isAdmin && filterRecruiterId !== 'all' && p.recruiterId !== filterRecruiterId) {
        return false;
      }
      if (filterRequirementId !== 'all' && p.requirementId !== filterRequirementId) {
        return false;
      }
      const createdDate = (p.createdAt || '').slice(0, 10);
      if (dateFrom && (!createdDate || createdDate < dateFrom)) return false;
      if (dateTo && (!createdDate || createdDate > dateTo)) return false;
      if (stageField && stageValue) {
        if (stageField === 'doj') {
          if (stageValue === 'Joined' && !p.doj) return false;
          if (stageValue === 'Pending' && p.doj) return false;
        } else if (p[stageField] !== stageValue) {
          return false;
        }
      }
      if (q) {
        const hay = [
          p.candidateName,
          p.email,
          p.mobile,
          p.submissionId,
          p.currentCompany,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    profiles,
    isAdmin,
    filterRecruiterId,
    filterRequirementId,
    dateFrom,
    dateTo,
    stageField,
    stageValue,
    search,
  ]);

  const counts = useMemo(
    () => computeProfileStageCounts(filteredProfiles),
    [filteredProfiles]
  );

  const trackingRows = useMemo(
    () => buildSubmissionTrackingRows(filteredProfiles),
    [filteredProfiles]
  );

  const totalPages = Math.max(1, Math.ceil(filteredProfiles.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedProfiles = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredProfiles.slice(start, start + pageSize);
  }, [filteredProfiles, safePage, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [search, filterRecruiterId, filterRequirementId, dateFrom, dateTo, stageField, stageValue, pageSize]);

  const selectableRequirements = useMemo(() => {
    if (isAdmin) return state.requirements;
    if (!user?.id) return [];
    return state.requirements.filter((r) => r.assignedRecruiterIds.includes(user.id));
  }, [state.requirements, isAdmin, user?.id]);

  const stageValueOptions = useMemo(
    () => getStageFilterValueOptions(stageField),
    [stageField]
  );

  const hasActiveFilters =
    Boolean(search.trim()) ||
    filterRecruiterId !== 'all' ||
    filterRequirementId !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(stageField);

  function resetFilters() {
    setSearch('');
    setFilterRecruiterId('all');
    setFilterRequirementId('all');
    setDateFrom('');
    setDateTo('');
    setStageField('');
    setStageValue('');
  }

  async function handleCreate(input: CreateProfileSubmissionInput) {
    if (!token) throw new Error('Authentication required.');
    const created = await createProfileSubmission(token, input);
    setProfiles((prev) => [created, ...prev]);
    setBanner({
      type: 'success',
      text: `Profile ${created.submissionId} submitted for ${created.candidateName}.`,
    });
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
    setBanner({
      type: 'success',
      text: `Profile ${updated.submissionId} updated successfully.`,
    });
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

  const reqBasePath = isAdmin ? '/admin/requirements' : '/recruiter/requirements';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {isAdmin ? 'Candidate Pipeline Administration' : 'My Candidate Pipeline'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Profile Submissions
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isAdmin
              ? 'Review all recruiter-submitted candidate profiles, resumes, stages, and audit history.'
              : 'Submit candidate profiles for your assigned requirements and track recruitment stages.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingProfile(null);
            setFormOpen(true);
          }}
          disabled={moduleMissing}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Candidate Profile</span>
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className={`rounded-xl border p-4 text-xs flex items-start gap-2.5 ${
            moduleMissing
              ? 'border-amber-200 bg-amber-50 text-amber-950'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <AlertCircle
            className={`h-4 w-4 shrink-0 mt-0.5 ${
              moduleMissing ? 'text-amber-700' : 'text-red-700'
            }`}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-medium">{loadError}</p>
            {moduleMissing && (
              <p className="text-amber-800">
                Add <span className="font-mono">docs/Code.profileSubmissions.gs</span> as{' '}
                <span className="font-mono">ProfileSubmissions.gs</span> in Google Apps Script, update{' '}
                <span className="font-mono">Tracker.gs</span>, run{' '}
                <span className="font-mono">setupTrackerSheets()</span>, and deploy a new Web App version.
              </p>
            )}
          </div>
        </div>
      )}

      {banner && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Stage Totals Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Submitted</p>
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
          <p className="text-[11px] font-medium text-slate-500">Joined (DOJ)</p>
          <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
            {counts.joined}
          </p>
        </div>
      </div>

      {/* Filters Card */}
      <section
        aria-label="Filter profile submissions"
        className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, mobile..."
              aria-label="Search candidate profiles"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          {isAdmin && (
            <select
              aria-label="Filter by recruiter"
              value={filterRecruiterId}
              onChange={(e) => setFilterRecruiterId(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Recruiters</option>
              {state.users
                .filter((u) => u.role === 'Recruiter' || profiles.some((p) => p.recruiterId === u.userId))
                .map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name}
                  </option>
                ))}
            </select>
          )}

          <select
            aria-label="Filter by requirement"
            value={filterRequirementId}
            onChange={(e) => setFilterRequirementId(e.target.value)}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          >
            <option value="all">All Requirements</option>
            {selectableRequirements.map((r) => (
              <option key={r.requirementId} value={r.requirementId}>
                {r.jobTitle} ({r.requirementId})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by stage field"
              value={stageField}
              onChange={(e) => {
                const next = e.target.value as ProfileStageField | '';
                setStageField(next);
                setStageValue('');
              }}
              className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="">All Stages</option>
              {(Object.keys(STAGE_FIELD_LABELS) as ProfileStageField[]).map((k) => (
                <option key={k} value={k}>
                  {STAGE_FIELD_LABELS[k]}
                </option>
              ))}
            </select>

            {stageField && (
              <select
                aria-label="Filter by stage status"
                value={stageValue}
                onChange={(e) => setStageValue(e.target.value)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="">Any Status</option>
                {stageValueOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700"
              >
                Clear Filters
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('profiles')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'profiles'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Candidate Profiles ({filteredProfiles.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'summary'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tracking Summary ({trackingRows.length})
            </button>
          </div>
        </div>
      </section>

      {activeTab === 'summary' ? (
        <SubmissionTrackingTable
          rows={trackingRows}
          userNameMap={userNameMap}
          title="Submission Tracking Table"
          subtitle="Compact recruiter-wise summary grouped by submission date (no candidate names shown here)"
        />
      ) : (
        <section
          aria-label="Submitted candidate profiles"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Candidate Records
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {loading ? 'Loading...' : `${filteredProfiles.length} records`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="profile-page-size" className="text-xs text-slate-500 hidden sm:inline">
                Per page
              </label>
              <select
                id="profile-page-size"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono text-slate-800"
              >
                {PAGE_SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Loading candidate profile submissions...
            </div>
          ) : paginatedProfiles.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {moduleMissing
                ? 'Deploy ProfileSubmissions.gs to enable live profile submission storage.'
                : hasActiveFilters
                  ? 'No submitted profiles match your current filters.'
                  : 'No candidate profiles submitted yet. Click "Add Candidate Profile" to get started.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Candidate</th>
                    <th className="py-3 px-4">Requirement</th>
                    {isAdmin && <th className="py-3 px-4">Recruiter</th>}
                    <th className="py-3 px-4 whitespace-nowrap">Exp / Notice</th>
                    <th className="py-3 px-4">Stages</th>
                    <th className="py-3 px-4 whitespace-nowrap">Submitted</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginatedProfiles.map((p) => {
                    const req = reqMap.get(p.requirementId);
                    const hasResume = isSafeHttpUrl(p.resumeUrl);
                    return (
                      <tr key={p.submissionId} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3.5 px-6">
                          <p className="font-medium text-slate-900">{p.candidateName}</p>
                          <p className="text-xs text-slate-500">{p.email}</p>
                          <p className="text-xs font-mono text-slate-500">{p.mobile}</p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {p.submissionId}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <Link
                            to={`${reqBasePath}/${encodeURIComponent(p.requirementId)}`}
                            className="font-medium text-blue-700 hover:underline text-xs"
                          >
                            {req?.jobTitle ?? p.requirementId}
                          </Link>
                          <p className="text-[11px] font-mono text-slate-400">
                            {p.requirementId}
                          </p>
                        </td>
                        {isAdmin && (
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
                            {hasResume && (
                              <a
                                href={p.resumeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open resume for ${p.candidateName}`}
                                title="Open Resume"
                                className="min-h-[32px] px-2 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                <span className="hidden xl:inline">CV</span>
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
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Footer */}
          {filteredProfiles.length > 0 && (
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3 text-xs text-slate-600">
              <span className="font-mono tabular-nums">
                Page {safePage} of {totalPages} ({filteredProfiles.length} total)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <ProfileFormModal
        isOpen={formOpen}
        editingProfile={editingProfile}
        defaultRequirementId={filterRequirementId !== 'all' ? filterRequirementId : undefined}
        onClose={() => {
          setFormOpen(false);
          setEditingProfile(null);
        }}
        onSubmitCreate={handleCreate}
        onSubmitUpdate={handleUpdate}
      />

      <ProfileDetailModal
        profile={detailProfile}
        recruiterName={
          detailProfile ? userNameMap.get(detailProfile.recruiterId) ?? detailProfile.recruiterId : ''
        }
        requirementTitle={
          detailProfile
            ? reqMap.get(detailProfile.requirementId)?.jobTitle ?? detailProfile.requirementId
            : ''
        }
        onClose={() => setDetailProfile(null)}
        onEdit={(prof) => {
          setDetailProfile(null);
          setEditingProfile(prof);
          setFormOpen(true);
        }}
        onUpdateStage={handleStageUpdate}
      />
    </div>
  );
}
