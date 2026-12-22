import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  SlidersHorizontal,
} from 'lucide-react';
import { CandidateMatchResultsPanel } from '../../components/profiles/CandidateMatchResultsPanel';
import { ProfileDetailModal } from '../../components/profiles/ProfileDetailModal';
import { ProfileFormModal } from '../../components/profiles/ProfileFormModal';
import { SubmissionTrackingTable } from '../../components/profiles/SubmissionTrackingTable';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { matchCandidates } from '../../services/candidateMatchingApi';
import {
  createProfileSubmission,
  fetchProfileSubmissionById,
  fetchProfileSubmissions,
  isProfileModuleNotDeployedError,
  updateProfileStage,
  updateProfileSubmission,
} from '../../services/profileSubmissionApi';
import type {
  CandidateMatchMode,
  CandidateMatchResponse,
  CandidateMatchResultItem,
  CreateProfileSubmissionInput,
  ProfileStageField,
  ProfileSubmission,
  UpdateProfileStageInput,
  UpdateProfileSubmissionInput,
} from '../../types/profileSubmission';
import {
  NOTICE_PERIOD_OPTIONS,
  STAGE_FIELD_LABELS,
  buildSubmissionTrackingRows,
  computeProfileStageCounts,
  displayOrDash,
  formatCompactDate,
  formatExperienceCompact,
  getDriveDownloadUrl,
  getStageFilterValueOptions,
  parseNumericValue,
} from '../../utils/profileSubmissionUtils';

interface ProfileSubmissionsPageProps {
  mode: 'admin' | 'recruiter';
}

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export function ProfileSubmissionsPage({ mode }: ProfileSubmissionsPageProps) {
  const isAdmin = mode === 'admin';
  const { token, user, handleAuthFailure } = useAuth();
  const { state } = useTracker();

  const [profiles, setProfiles] = useState<ProfileSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moduleMissing, setModuleMissing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters across all candidate records
  const [search, setSearch] = useState('');
  const [filterRecruiterId, setFilterRecruiterId] = useState('all');
  const [filterRequirementId, setFilterRequirementId] = useState('all');
  const [filterLocation, setFilterLocation] = useState('');
  const [expMin, setExpMin] = useState('');
  const [expMax, setExpMax] = useState('');
  const [currentCtcMin, setCurrentCtcMin] = useState('');
  const [currentCtcMax, setCurrentCtcMax] = useState('');
  const [expectedCtcMin, setExpectedCtcMin] = useState('');
  const [expectedCtcMax, setExpectedCtcMax] = useState('');
  const [filterNoticePeriod, setFilterNoticePeriod] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [stageField, setStageField] = useState<ProfileStageField | ''>('');
  const [stageValue, setStageValue] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // View tab & pagination
  const [activeTab, setActiveTab] = useState<'profiles' | 'summary'>('profiles');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  // Admin-only AI Resume Search state
  const [aiExpanded, setAiExpanded] = useState(true);
  const [aiMode, setAiMode] = useState<CandidateMatchMode>('keyword');
  const [aiQuery, setAiQuery] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<CandidateMatchResponse | null>(null);
  const [loadingMatchProfile, setLoadingMatchProfile] = useState(false);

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

  const locationSuggestions = useMemo(() => {
    const unique = new Set<string>();
    for (const p of profiles) {
      const loc = (p.location || '').trim();
      if (loc) unique.add(loc);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [profiles]);

  const noticeOptions = useMemo(() => {
    const values = new Set<string>(NOTICE_PERIOD_OPTIONS.map((o) => o.value));
    for (const p of profiles) {
      const np = (p.noticePeriod || '').trim();
      if (np) values.add(np);
    }
    return Array.from(values);
  }, [profiles]);

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const locFilter = filterLocation.trim().toLowerCase();
    const expMinNum = expMin.trim() !== '' ? Number(expMin) : null;
    const expMaxNum = expMax.trim() !== '' ? Number(expMax) : null;
    const curMinNum = currentCtcMin.trim() !== '' ? Number(currentCtcMin) : null;
    const curMaxNum = currentCtcMax.trim() !== '' ? Number(currentCtcMax) : null;
    const expCtcMinNum = expectedCtcMin.trim() !== '' ? Number(expectedCtcMin) : null;
    const expCtcMaxNum = expectedCtcMax.trim() !== '' ? Number(expectedCtcMax) : null;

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

      if (locFilter && !(p.location || '').toLowerCase().includes(locFilter)) {
        return false;
      }

      if (filterNoticePeriod !== 'all') {
        const np = (p.noticePeriod || '').trim().toLowerCase();
        if (np !== filterNoticePeriod.toLowerCase()) return false;
      }

      if (expMinNum !== null && Number.isFinite(expMinNum)) {
        const candExp = parseNumericValue(p.totalExperience);
        if (candExp === null || candExp < expMinNum) return false;
      }
      if (expMaxNum !== null && Number.isFinite(expMaxNum)) {
        const candExp = parseNumericValue(p.totalExperience);
        if (candExp === null || candExp > expMaxNum) return false;
      }

      if (curMinNum !== null && Number.isFinite(curMinNum)) {
        const curCtc = parseNumericValue(p.currentCtc);
        if (curCtc === null || curCtc < curMinNum) return false;
      }
      if (curMaxNum !== null && Number.isFinite(curMaxNum)) {
        const curCtc = parseNumericValue(p.currentCtc);
        if (curCtc === null || curCtc > curMaxNum) return false;
      }

      if (expCtcMinNum !== null && Number.isFinite(expCtcMinNum)) {
        const expCtcVal = parseNumericValue(p.expectedCtc);
        if (expCtcVal === null || expCtcVal < expCtcMinNum) return false;
      }
      if (expCtcMaxNum !== null && Number.isFinite(expCtcMaxNum)) {
        const expCtcVal = parseNumericValue(p.expectedCtc);
        if (expCtcVal === null || expCtcVal > expCtcMaxNum) return false;
      }

      if (stageField && stageValue) {
        if (stageField === 'doj') {
          if (stageValue === 'Joined' && !p.doj) return false;
          if (stageValue === 'Pending' && p.doj) return false;
        } else if (p[stageField] !== stageValue) {
          return false;
        }
      }

      if (q) {
        const reqTitle = reqMap.get(p.requirementId)?.jobTitle ?? '';
        const hay = [
          p.candidateName,
          p.email,
          p.mobile,
          p.submissionId,
          p.currentCompany,
          p.location || '',
          p.currentCtc || '',
          p.expectedCtc || '',
          p.noticePeriod || '',
          reqTitle,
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
    filterLocation,
    filterNoticePeriod,
    expMin,
    expMax,
    currentCtcMin,
    currentCtcMax,
    expectedCtcMin,
    expectedCtcMax,
    dateFrom,
    dateTo,
    stageField,
    stageValue,
    search,
    reqMap,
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
  }, [
    search,
    filterRecruiterId,
    filterRequirementId,
    filterLocation,
    filterNoticePeriod,
    expMin,
    expMax,
    currentCtcMin,
    currentCtcMax,
    expectedCtcMin,
    expectedCtcMax,
    dateFrom,
    dateTo,
    stageField,
    stageValue,
    pageSize,
  ]);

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
    Boolean(filterLocation.trim()) ||
    filterNoticePeriod !== 'all' ||
    Boolean(expMin.trim()) ||
    Boolean(expMax.trim()) ||
    Boolean(currentCtcMin.trim()) ||
    Boolean(currentCtcMax.trim()) ||
    Boolean(expectedCtcMin.trim()) ||
    Boolean(expectedCtcMax.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(stageField);

  const advancedFilterCount = [
    filterLocation.trim(),
    filterNoticePeriod !== 'all' ? filterNoticePeriod : '',
    expMin.trim(),
    expMax.trim(),
    currentCtcMin.trim(),
    currentCtcMax.trim(),
    expectedCtcMin.trim(),
    expectedCtcMax.trim(),
  ].filter(Boolean).length;

  function resetFilters() {
    setSearch('');
    setFilterRecruiterId('all');
    setFilterRequirementId('all');
    setFilterLocation('');
    setFilterNoticePeriod('all');
    setExpMin('');
    setExpMax('');
    setCurrentCtcMin('');
    setCurrentCtcMax('');
    setExpectedCtcMin('');
    setExpectedCtcMax('');
    setDateFrom('');
    setDateTo('');
    setStageField('');
    setStageValue('');
  }

  async function runAiSearch(refreshCache = false) {
    if (!isAdmin || !token) return;
    const trimmed = aiQuery.trim();
    if (!trimmed) {
      setAiError(
        aiMode === 'jd'
          ? 'Paste a complete Job Description before searching.'
          : 'Enter skills or keywords (e.g., Java, Spring Boot, AWS, 5+ years).'
      );
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const response = await matchCandidates(token, {
        mode: aiMode,
        query: trimmed,
        refreshCache,
      });
      setAiResult(response);
    } catch (err) {
      handleAuthFailure(err);
      setAiError(
        err instanceof Error ? err.message : 'Unable to execute AI Resume Search.'
      );
    } finally {
      setAiLoading(false);
    }
  }

  function handleAiFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void runAiSearch(false);
  }

  async function handleViewMatchedProfile(match: CandidateMatchResultItem) {
    const existing = profiles.find((p) => p.submissionId === match.submissionId);
    if (existing) {
      setDetailProfile(existing);
      return;
    }
    if (!token) {
      setBanner({
        type: 'error',
        text: 'Authentication required to open candidate profile details.',
      });
      return;
    }
    setLoadingMatchProfile(true);
    setAiError(null);
    try {
      const res = await fetchProfileSubmissionById(token, match.submissionId);
      setDetailProfile(res.profile);
    } catch (err) {
      handleAuthFailure(err);
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : `Unable to load profile ${match.submissionId}.`,
      });
    } finally {
      setLoadingMatchProfile(false);
    }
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

  const showingStart =
    filteredProfiles.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const showingEnd = Math.min(safePage * pageSize, filteredProfiles.length);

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
              ? 'Compact candidate pipeline across all submissions with combined filtering and AI resume matching.'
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

      {/* Admin-Only AI Resume Search Section (Above Candidate Table) */}
      {isAdmin && (
        <section
          aria-label="AI Resume Search"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/60">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  AI Resume Search
                </h2>
                <p className="text-[11px] text-slate-500">
                  Admin-only semantic search across all submitted candidate resumes (ignores pagination).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAiExpanded((prev) => !prev)}
              className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 shrink-0"
            >
              <span>{aiExpanded ? 'Hide' : 'Open'}</span>
              {aiExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {aiExpanded && (
            <div className="p-5 space-y-4">
              <form onSubmit={handleAiFormSubmit} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setAiMode('keyword');
                        setAiError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        aiMode === 'keyword'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Keyword Search
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAiMode('jd');
                        setAiError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        aiMode === 'jd'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Job Description Search
                    </button>
                  </div>

                  {aiResult && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => void runAiSearch(true)}
                        className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${aiLoading ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>Re-scan Resumes</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAiResult(null);
                          setAiError(null);
                        }}
                        className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700"
                      >
                        Clear Results
                      </button>
                    </div>
                  )}
                </div>

                {aiMode === 'keyword' ? (
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={aiQuery}
                      onChange={(e) => setAiQuery(e.target.value)}
                      placeholder="e.g., Java, Spring Boot, AWS, Microservices, 5+ years"
                      aria-label="AI resume keyword search"
                      className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                    <button
                      type="submit"
                      disabled={aiLoading || moduleMissing}
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      {aiLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{aiLoading ? 'Matching...' : 'Find Matching Candidates'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <textarea
                      rows={4}
                      value={aiQuery}
                      onChange={(e) => setAiQuery(e.target.value)}
                      placeholder="Paste the complete Job Description here to rank matching candidates across all uploaded resumes..."
                      aria-label="Job Description for AI resume search"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={aiLoading || moduleMissing}
                        className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        {aiLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{aiLoading ? 'Matching...' : 'Match Against JD'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </form>

              {aiError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{aiError}</span>
                </div>
              )}

              {aiResult && (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <CandidateMatchResultsPanel
                    result={aiResult}
                    onViewProfile={(match) => void handleViewMatchedProfile(match)}
                  />
                  {loadingMatchProfile && (
                    <p className="text-xs text-slate-500 text-center">
                      Loading candidate profile...
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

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
              placeholder="Search name, email, location, role..."
              aria-label="Search candidate profiles"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <select
            aria-label="Filter by requirement or job title"
            value={filterRequirementId}
            onChange={(e) => setFilterRequirementId(e.target.value)}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          >
            <option value="all">All Requirements / Job Titles</option>
            {selectableRequirements.map((r) => (
              <option key={r.requirementId} value={r.requirementId}>
                {r.jobTitle} ({r.requirementId})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="Applied date from"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              aria-label="Applied date to"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          {isAdmin ? (
            <select
              aria-label="Filter by recruiter"
              value={filterRecruiterId}
              onChange={(e) => setFilterRecruiterId(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Recruiters</option>
              {state.users
                .filter(
                  (u) =>
                    u.role === 'Recruiter' ||
                    profiles.some((p) => p.recruiterId === u.userId)
                )
                .map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name}
                  </option>
                ))}
            </select>
          ) : (
            <select
              aria-label="Filter by notice period"
              value={filterNoticePeriod}
              onChange={(e) => setFilterNoticePeriod(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Notice Periods</option>
              {noticeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Combinable Candidate Field Filters */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label
                htmlFor="filter-location"
                className="block text-[11px] font-medium text-slate-500 mb-1"
              >
                Location
              </label>
              <input
                id="filter-location"
                type="text"
                list="ta360-candidate-locations"
                value={filterLocation}
                onChange={(e) => setFilterLocation(e.target.value)}
                placeholder="Any location"
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
              <datalist id="ta360-candidate-locations">
                {locationSuggestions.map((loc) => (
                  <option key={loc} value={loc} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Experience (Years)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Minimum experience years"
                  value={expMin}
                  onChange={(e) => setExpMin(e.target.value)}
                  placeholder="Min"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
                <span className="text-[11px] text-slate-400">–</span>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Maximum experience years"
                  value={expMax}
                  onChange={(e) => setExpMax(e.target.value)}
                  placeholder="Max"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Current CTC (LPA)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Minimum current CTC"
                  value={currentCtcMin}
                  onChange={(e) => setCurrentCtcMin(e.target.value)}
                  placeholder="Min"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
                <span className="text-[11px] text-slate-400">–</span>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Maximum current CTC"
                  value={currentCtcMax}
                  onChange={(e) => setCurrentCtcMax(e.target.value)}
                  placeholder="Max"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Expected CTC (LPA)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Minimum expected CTC"
                  value={expectedCtcMin}
                  onChange={(e) => setExpectedCtcMin(e.target.value)}
                  placeholder="Min"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
                <span className="text-[11px] text-slate-400">–</span>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  aria-label="Maximum expected CTC"
                  value={expectedCtcMax}
                  onChange={(e) => setExpectedCtcMax(e.target.value)}
                  placeholder="Max"
                  className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="filter-notice-period"
                className="block text-[11px] font-medium text-slate-500 mb-1"
              >
                Notice Period
              </label>
              <select
                id="filter-notice-period"
                value={filterNoticePeriod}
                onChange={(e) => setFilterNoticePeriod(e.target.value)}
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="all">All Notice Periods</option>
                {noticeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className={`min-h-[36px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                showAdvancedFilters || advancedFilterCount > 0
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                More Filters
                {advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ''}
              </span>
            </button>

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
                {loading
                  ? 'Loading...'
                  : `${filteredProfiles.length} total candidates${
                      filteredProfiles.length > 0
                        ? ` · Showing ${showingStart}–${showingEnd}`
                        : ''
                    }`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor="profile-page-size"
                className="text-xs text-slate-500 hidden sm:inline"
              >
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
              <table className="w-full min-w-[860px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Candidate Name</th>
                    <th className="py-3 px-4 whitespace-nowrap">Applied Date</th>
                    <th className="py-3 px-4 whitespace-nowrap">Location</th>
                    <th className="py-3 px-4 whitespace-nowrap">Total Experience</th>
                    <th className="py-3 px-4 whitespace-nowrap">Current CTC</th>
                    <th className="py-3 px-4 whitespace-nowrap">Expected CTC</th>
                    <th className="py-3 px-4 whitespace-nowrap">Notice Period</th>
                    <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginatedProfiles.map((p) => {
                    const downloadUrl = getDriveDownloadUrl(p.resumeUrl, p.resumeFileId);
                    return (
                      <tr key={p.submissionId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-6">
                          <button
                            type="button"
                            onClick={() => setDetailProfile(p)}
                            className="font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left"
                          >
                            {displayOrDash(p.candidateName)}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-700 whitespace-nowrap tabular-nums">
                          {formatCompactDate(p.createdAt)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {displayOrDash(p.location)}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-800 whitespace-nowrap tabular-nums">
                          {formatExperienceCompact(p.totalExperience)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {displayOrDash(p.currentCtc)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap tabular-nums">
                          {displayOrDash(p.expectedCtc)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {displayOrDash(p.noticePeriod)}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailProfile(p)}
                              className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>View Details</span>
                            </button>
                            {downloadUrl ? (
                              <a
                                href={downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Download resume for ${p.candidateName}`}
                                title="Download Resume"
                                className="min-h-[32px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                <span className="hidden lg:inline">Resume</span>
                              </a>
                            ) : (
                              <span
                                title="No resume attached"
                                className="min-h-[32px] px-2 py-1 inline-flex items-center text-xs text-slate-400"
                              >
                                -
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProfile(p);
                                setFormOpen(true);
                              }}
                              aria-label={`Edit ${p.candidateName}`}
                              title="Edit Profile"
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
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <span className="font-mono tabular-nums">
                Page {safePage} of {totalPages} ({filteredProfiles.length} total candidates)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Previous</span>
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
