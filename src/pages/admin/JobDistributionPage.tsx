import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  EyeOff,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { JobApplicationsView } from '../../components/jobs/JobApplicationsView';
import { JobDistributionShareModal } from '../../components/jobs/JobDistributionShareModal';
import { JobListingDeleteModal } from '../../components/jobs/JobListingDeleteModal';
import { DEFAULT_COMPANY_ID } from '../../config/registrationSchema';
import { useAuth } from '../../context/AuthContext';
import {
  createJobListing,
  deleteJobListing,
  fetchJobApplications,
  fetchJobListingsWithCounts,
  isJobDistributionNotDeployedError,
  setJobListingStatus,
  updateJobListing,
} from '../../services/jobDistributionApi';
import type {
  JobApplicationRecord,
  JobDistributionRecord,
  JobDistributionStatus,
  JobEmploymentType,
  JobWorkMode,
} from '../../types/jobDistribution';
import {
  copyTextToClipboard,
  formatJobDate,
  getEmploymentTypeLabel,
  getJobStatusBadgeClass,
  getPublicJobPath,
  getPublicJobUrl,
  JOB_EMPLOYMENT_TYPE_OPTIONS,
  JOB_WORK_MODE_OPTIONS,
} from '../../utils/jobDistributionUtils';

type StatusFilter = 'All' | JobDistributionStatus;

export function JobDistributionPage() {
  const { token } = useAuth();

  const [jobs, setJobs] = useState<JobDistributionRecord[]>([]);
  const [applicationCounts, setApplicationCounts] = useState<Record<string, number>>({});
  const [activeView, setActiveView] = useState<'listings' | 'applications'>('listings');
  const [applications, setApplications] = useState<JobApplicationRecord[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [selectedAppJobId, setSelectedAppJobId] = useState<string>('All');
  const [loading, setLoading] = useState(true);
  const [moduleNotDeployed, setModuleNotDeployed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [location, setLocation] = useState('');
  const [workMode, setWorkMode] = useState<JobWorkMode>('On-site');
  const [employmentType, setEmploymentType] = useState<JobEmploymentType>('FULL_TIME');
  const [experience, setExperience] = useState('');
  const [salary, setSalary] = useState('');
  const [skills, setSkills] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [validThrough, setValidThrough] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [savingMode, setSavingMode] = useState<'none' | 'Draft' | 'Published'>('none');

  const [filterStatus, setFilterStatus] = useState<StatusFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [copiedJobId, setCopiedJobId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [shareJob, setShareJob] = useState<JobDistributionRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JobDistributionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    document.title = 'Job Distribution — Admin Portal | Credence TA360';
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadJobs = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setModuleNotDeployed(false);
    try {
      const res = await fetchJobListingsWithCounts(token);
      setJobs(res.jobs);
      setApplicationCounts(res.applicationCounts);
    } catch (err) {
      if (isJobDistributionNotDeployedError(err)) {
        setModuleNotDeployed(true);
      } else {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load job listings.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadApplications = useCallback(async () => {
    if (!token || moduleNotDeployed) return;
    setAppsLoading(true);
    setAppsError(null);
    try {
      const list = await fetchJobApplications(token);
      setApplications(list);
      const nextCounts: Record<string, number> = {};
      for (const app of list) {
        if (!app.jobId) continue;
        nextCounts[app.jobId] = (nextCounts[app.jobId] || 0) + 1;
      }
      setApplicationCounts(nextCounts);
    } catch (err) {
      if (isJobDistributionNotDeployedError(err)) {
        setModuleNotDeployed(true);
      }
      setAppsError(
        err instanceof Error
          ? err.message
          : 'Unable to load job applications.'
      );
    } finally {
      setAppsLoading(false);
    }
  }, [token, moduleNotDeployed]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (activeView === 'applications' && token && !moduleNotDeployed) {
      void loadApplications();
    }
  }, [activeView, token, moduleNotDeployed, loadApplications]);

  const totalApplications = useMemo(
    () =>
      Object.values(applicationCounts).reduce(
        (sum, count) => sum + (Number.isFinite(count) ? count : 0),
        0
      ),
    [applicationCounts]
  );

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    let unpublished = 0;
    for (const job of jobs) {
      if (job.status === 'Published') published += 1;
      else if (job.status === 'Unpublished') unpublished += 1;
      else draft += 1;
    }
    return { total: jobs.length, published, draft, unpublished };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filterStatus !== 'All' && job.status !== filterStatus) return false;
      if (!q) return true;
      return (
        job.jobTitle.toLowerCase().includes(q) ||
        job.companyName.toLowerCase().includes(q) ||
        job.location.toLowerCase().includes(q) ||
        job.skills.toLowerCase().includes(q) ||
        job.jobId.toLowerCase().includes(q)
      );
    });
  }, [jobs, filterStatus, searchQuery]);

  function resetForm() {
    setEditingId(null);
    setCompanyName('');
    setJobTitle('');
    setLocation('');
    setWorkMode('On-site');
    setEmploymentType('FULL_TIME');
    setExperience('');
    setSalary('');
    setSkills('');
    setCompanyWebsite('');
    setValidThrough('');
    setJobDescription('');
  }

  function openCreateForm() {
    resetForm();
    setFormOpen(true);
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function startEdit(job: JobDistributionRecord) {
    setEditingId(job.jobId);
    setCompanyName(job.companyName);
    setJobTitle(job.jobTitle);
    setLocation(job.location);
    setWorkMode(job.workMode || 'On-site');
    setEmploymentType(job.employmentType || 'FULL_TIME');
    setExperience(job.experience);
    setSalary(job.salary || '');
    setSkills(job.skills);
    setCompanyWebsite(job.companyWebsite || '');
    setValidThrough(job.validThrough || '');
    setJobDescription(job.jobDescription);
    setFormOpen(true);
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveListing(targetStatus?: JobDistributionStatus) {
    if (!token) return;
    setFeedback(null);

    if (
      !companyName.trim() ||
      !jobTitle.trim() ||
      !location.trim() ||
      !experience.trim() ||
      !skills.trim() ||
      !jobDescription.trim()
    ) {
      setFeedback({
        type: 'error',
        text: 'Please fill in Company Name, Job Title, Location, Experience, Skills, and Job Description.',
      });
      return;
    }

    const mode: 'Draft' | 'Published' = targetStatus === 'Published' ? 'Published' : 'Draft';
    setSavingMode(mode);

    try {
      const payload = {
        companyName: companyName.trim(),
        jobTitle: jobTitle.trim(),
        location: location.trim(),
        workMode,
        employmentType,
        experience: experience.trim(),
        salary: salary.trim(),
        skills: skills.trim(),
        jobDescription: jobDescription.trim(),
        companyWebsite: companyWebsite.trim(),
        companyId: DEFAULT_COMPANY_ID,
        validThrough: validThrough.trim(),
        ...(targetStatus ? { status: targetStatus } : {}),
      };

      if (editingId) {
        const updated = await updateJobListing(token, {
          jobId: editingId,
          ...payload,
        });
        setJobs((prev) =>
          prev.map((item) => (item.jobId === updated.jobId ? updated : item))
        );
        setFeedback({
          type: 'success',
          text:
            targetStatus === 'Published'
              ? `Updated and published "${updated.jobTitle}".`
              : `Updated "${updated.jobTitle}".`,
        });
      } else {
        const created = await createJobListing(token, {
          ...payload,
          status: targetStatus ?? 'Draft',
        });
        setJobs((prev) => [created, ...prev]);
        setFeedback({
          type: 'success',
          text:
            created.status === 'Published'
              ? `Published "${created.jobTitle}" — public job link is ready to share.`
              : `Saved "${created.jobTitle}" as a Draft.`,
        });
      }

      resetForm();
      setFormOpen(false);
    } catch (err) {
      if (isJobDistributionNotDeployedError(err)) {
        setModuleNotDeployed(true);
      }
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save job listing.',
      });
    } finally {
      setSavingMode('none');
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const editingJob = editingId ? jobs.find((j) => j.jobId === editingId) : null;
    void saveListing(editingJob ? editingJob.status : 'Draft');
  }

  async function handleTogglePublish(job: JobDistributionRecord) {
    if (!token) return;
    const nextStatus: JobDistributionStatus =
      job.status === 'Published' ? 'Unpublished' : 'Published';
    setBusyJobId(job.jobId);
    setFeedback(null);
    try {
      const updated = await setJobListingStatus(token, job.jobId, nextStatus);
      setJobs((prev) =>
        prev.map((item) => (item.jobId === updated.jobId ? updated : item))
      );
      setFeedback({
        type: 'success',
        text:
          nextStatus === 'Published'
            ? `"${updated.jobTitle}" is now published and publicly accessible.`
            : `"${updated.jobTitle}" has been unpublished.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Unable to update listing status.',
      });
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleCopyLink(job: JobDistributionRecord) {
    const ok = await copyTextToClipboard(getPublicJobUrl(job.slug));
    if (!ok) {
      setFeedback({
        type: 'error',
        text: 'Could not copy link automatically. Open the Share dialog to copy manually.',
      });
      return;
    }
    setCopiedJobId(job.jobId);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedJobId(null);
    }, 2000);
  }

  async function handleConfirmDelete(job: JobDistributionRecord) {
    if (!token) return;
    setDeleting(true);
    setFeedback(null);
    try {
      await deleteJobListing(token, job.jobId);
      setJobs((prev) => prev.filter((item) => item.jobId !== job.jobId));
      if (editingId === job.jobId) {
        resetForm();
        setFormOpen(false);
      }
      setDeleteTarget(null);
      setFeedback({
        type: 'success',
        text: `Deleted "${job.jobTitle}" from Job Distribution.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete job listing.',
      });
    } finally {
      setDeleting(false);
    }
  }

  const editingJob = editingId
    ? jobs.find((item) => item.jobId === editingId) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
            Job Distribution
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Create independent public job listings, generate SEO-ready links, and
            share them across LinkedIn, Naukri, and other portals.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadJobs()}
            disabled={loading}
            className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            disabled={moduleNotDeployed}
            className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Job Listing</span>
          </button>
        </div>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Total Listings</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {counts.total}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Published</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1">
            {counts.published}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Drafts</p>
          <p className="font-mono text-2xl font-semibold text-slate-700 tabular-nums mt-1">
            {counts.draft}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Unpublished</p>
          <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1">
            {counts.unpublished}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedAppJobId('All');
            setActiveView('applications');
          }}
          className="col-span-2 lg:col-span-1 text-left bg-white rounded-xl border border-slate-200 hover:border-blue-300 p-4 transition-colors"
        >
          <p className="text-xs font-medium text-slate-500">Applications</p>
          <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1">
            {totalApplications}
          </p>
        </button>
      </div>

      {/* Backend Not Deployed Banner */}
      {moduleNotDeployed && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 flex items-start gap-2.5"
        >
          <AlertCircle
            className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1 leading-relaxed">
            <p className="font-semibold">
              Standalone Job Distribution backend setup required
            </p>
            <p className="text-amber-900">
              Deploy the files in{' '}
              <span className="font-mono">docs/job-distribution-apps-script/</span>{' '}
              as a separate Google Apps Script project, run{' '}
              <span className="font-mono">setupJobDistributionSpreadsheet()</span>{' '}
              once, configure <span className="font-mono">TA360_AUTH_ENDPOINT</span>,
              and set <span className="font-mono">VITE_JOB_DISTRIBUTION_API_URL</span>{' '}
              to the new Web App <span className="font-mono">/exec</span> URL. Your
              existing TA360 backend and spreadsheet remain untouched.
            </p>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-700" aria-hidden="true" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="text-current opacity-60 hover:opacity-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Create / Edit Form */}
      {formOpen && (
        <section
          aria-label={editingId ? 'Edit job listing' : 'Create job listing'}
          className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {editingId ? 'Edit Job Listing' : 'Create Public Job Listing'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Independent from recruiter requirements. Published listings receive a
                unique public link with a built-in direct application form.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setFormOpen(false);
              }}
              aria-label="Close form"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="jd-company-name"
                  className="block text-xs font-medium text-slate-700"
                >
                  Company Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="jd-company-name"
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Credence Solutions"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="jd-job-title"
                  className="block text-xs font-medium text-slate-700"
                >
                  Job Title <span className="text-red-600">*</span>
                </label>
                <input
                  id="jd-job-title"
                  type="text"
                  required
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Senior React Developer"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="jd-location"
                  className="block text-xs font-medium text-slate-700"
                >
                  Location <span className="text-red-600">*</span>
                </label>
                <input
                  id="jd-location"
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Bengaluru, Karnataka"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="jd-experience"
                  className="block text-xs font-medium text-slate-700"
                >
                  Experience <span className="text-red-600">*</span>
                </label>
                <input
                  id="jd-experience"
                  type="text"
                  required
                  value={experience}
                  onChange={(e) => setExperience(e.target.value)}
                  placeholder="e.g. 3–6 years"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="jd-salary"
                  className="block text-xs font-medium text-slate-700"
                >
                  Salary <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  id="jd-salary"
                  type="text"
                  value={salary}
                  onChange={(e) => setSalary(e.target.value)}
                  placeholder="e.g. ₹12–18 LPA"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="jd-work-mode"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Work Mode
                  </label>
                  <select
                    id="jd-work-mode"
                    value={workMode}
                    onChange={(e) => setWorkMode(e.target.value as JobWorkMode)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    {JOB_WORK_MODE_OPTIONS.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="jd-emp-type"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Type
                  </label>
                  <select
                    id="jd-emp-type"
                    value={employmentType}
                    onChange={(e) =>
                      setEmploymentType(e.target.value as JobEmploymentType)
                    }
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    {JOB_EMPLOYMENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
                <label
                  htmlFor="jd-skills"
                  className="block text-xs font-medium text-slate-700"
                >
                  Skills <span className="text-red-600">*</span>
                </label>
                <input
                  id="jd-skills"
                  type="text"
                  required
                  value={skills}
                  onChange={(e) => setSkills(e.target.value)}
                  placeholder="e.g. React, TypeScript, REST APIs, Tailwind CSS"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="jd-valid-through"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Valid Until <span className="text-slate-400 font-normal">(opt)</span>
                  </label>
                  <input
                    id="jd-valid-through"
                    type="date"
                    value={validThrough}
                    onChange={(e) => setValidThrough(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="jd-company-website"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Website <span className="text-slate-400 font-normal">(opt)</span>
                  </label>
                  <input
                    id="jd-company-website"
                    type="text"
                    value={companyWebsite}
                    onChange={(e) => setCompanyWebsite(e.target.value)}
                    placeholder="https://..."
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="jd-description"
                className="block text-xs font-medium text-slate-700"
              >
                Job Description <span className="text-red-600">*</span>
              </label>
              <textarea
                id="jd-description"
                required
                rows={7}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Write the role summary, responsibilities, requirements, and qualifications. Lines starting with '- ' render as clean bullet points on the public job page."
                className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={savingMode !== 'none'}
                onClick={() => {
                  resetForm();
                  setFormOpen(false);
                }}
                className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>

              {(!editingJob || editingJob.status !== 'Published') && (
                <button
                  type="button"
                  disabled={savingMode !== 'none'}
                  onClick={() => void saveListing('Draft')}
                  className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {savingMode === 'Draft' && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>{editingId ? 'Save Changes' : 'Save as Draft'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={savingMode !== 'none'}
                onClick={() => void saveListing('Published')}
                className="min-h-[40px] px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {savingMode === 'Published' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {editingJob?.status === 'Published'
                    ? 'Save & Keep Published'
                    : 'Save & Publish'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* View Switcher + Content */}
      <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-6 pt-3 border-b border-slate-200 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveView('listings')}
            className={`px-3 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeView === 'listings'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Job Listings ({jobs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('applications')}
            className={`px-3 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeView === 'applications'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Applications ({totalApplications})</span>
          </button>
        </div>

        {activeView === 'applications' ? (
          <JobApplicationsView
            applications={applications}
            jobs={jobs}
            selectedJobId={selectedAppJobId}
            onSelectedJobIdChange={setSelectedAppJobId}
            loading={appsLoading}
            error={appsError}
            onRefresh={() => void loadApplications()}
          />
        ) : (
        <>
        <div className="p-4 sm:px-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, company, location, or skills..."
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(['All', 'Published', 'Draft', 'Unpublished'] as StatusFilter[]).map(
              (status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilterStatus(status)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    filterStatus === status
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status}
                </button>
              )
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Loading job listings...
          </div>
        ) : loadError ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-red-700">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadJobs()}
              className="min-h-[36px] px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Retry
            </button>
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">
              {jobs.length === 0
                ? 'No job listings yet.'
                : 'No job listings match your filter.'}
            </p>
            <p className="text-xs text-slate-500">
              {jobs.length === 0
                ? 'Create your first independent listing to generate a shareable public job page.'
                : 'Try clearing the search query or switching status filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Job Listing</th>
                  <th className="py-3 px-4 whitespace-nowrap">Location / Exp</th>
                  <th className="py-3 px-4 whitespace-nowrap">Salary</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Updated</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredJobs.map((job) => {
                  const isBusy = busyJobId === job.jobId;
                  const isCopied = copiedJobId === job.jobId;
                  return (
                    <tr key={job.jobId} className="hover:bg-slate-50/70 align-top">
                      <td className="py-4 px-6 min-w-[220px]">
                        <p className="font-semibold text-slate-900">{job.jobTitle}</p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {job.companyName} · {getEmploymentTypeLabel(job.employmentType)}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 mt-1 truncate max-w-[280px]">
                          /jobs/{job.slug}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                        <p>
                          {job.location}
                          {job.workMode ? ` · ${job.workMode}` : ''}
                        </p>
                        <p className="text-slate-500 mt-0.5">{job.experience}</p>
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {job.salary || '—'}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-xs font-medium ${getJobStatusBadgeClass(
                            job.status
                          )}`}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-xs font-mono text-slate-500 whitespace-nowrap">
                        {formatJobDate(job.updatedAt || job.createdAt)}
                      </td>
                      <td className="py-4 px-6 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTogglePublish(job)}
                            className={`min-h-[32px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50 ${
                              job.status === 'Published'
                                ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                                : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : job.status === 'Published' ? (
                              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {job.status === 'Published' ? 'Unpublish' : 'Publish'}
                            </span>
                          </button>

                          {job.status === 'Published' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCopyLink(job)}
                                title="Copy public job link"
                                className={`min-h-[32px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                                  isCopied
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                    : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                                }`}
                              >
                                {isCopied ? (
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{isCopied ? 'Copied' : 'Copy'}</span>
                              </button>
                              <a
                                href={getPublicJobPath(job.slug)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open public job page"
                                aria-label={`Open public page for ${job.jobTitle}`}
                                className="min-h-[32px] px-2 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              </a>
                            </>
                          )}

                          {(job.status === 'Published' || (applicationCounts[job.jobId] ?? 0) > 0) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAppJobId(job.jobId);
                                setActiveView('applications');
                              }}
                              title="View direct applications for this job"
                              className="min-h-[32px] px-2.5 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Users className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Applications ({applicationCounts[job.jobId] ?? 0})</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setShareJob(job)}
                            title="Share on LinkedIn, Naukri & other portals"
                            className="min-h-[32px] px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Share</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => startEdit(job)}
                            aria-label={`Edit ${job.jobTitle}`}
                            className="min-h-[32px] px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="hidden xl:inline">Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteTarget(job)}
                            aria-label={`Delete ${job.jobTitle}`}
                            className="min-h-[32px] px-2 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
        </>
        )}
      </section>

      <JobDistributionShareModal job={shareJob} onClose={() => setShareJob(null)} />
      <JobListingDeleteModal
        job={deleteTarget}
        deleting={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={(job) => void handleConfirmDelete(job)}
      />
    </div>
  );
}
