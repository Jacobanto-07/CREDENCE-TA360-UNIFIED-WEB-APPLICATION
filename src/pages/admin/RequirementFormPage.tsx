import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { getPortalLabelFromPath, getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type {
  JdSource,
  RequirementPriority,
  RequirementStatus,
} from '../../types/tracker';
import { getActiveRecruiters } from '../../utils/trackerCalculations';

type JdEditorMode = 'Manual' | 'AI';

export function RequirementFormPage() {
  const { requirementId } = useParams();
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const basePath = getWorkspaceBasePath(routeLocation.pathname);
  const portalLabel = getPortalLabelFromPath(basePath);
  const decodedId = requirementId ? decodeURIComponent(requirementId) : null;
  const isEditMode = Boolean(decodedId);

  const {
    state,
    companies,
    selectedCompanyId,
    isCompanyReadOnly,
    loading: trackerLoading,
    error: trackerError,
    backendSynced,
    saveRequirement,
    generateJd,
  } = useTracker();
  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

  const existingRequirement = useMemo(() => {
    if (!decodedId) return null;
    return state.requirements.find((r) => r.requirementId === decodedId) ?? null;
  }, [decodedId, state.requirements]);

  const [jobTitle, setJobTitle] = useState('');
  const [targetCompanyId, setTargetCompanyId] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [experience, setExperience] = useState('');
  const [skills, setSkills] = useState('');
  const [openings, setOpenings] = useState('1');
  const [assignedRecruiterIds, setAssignedRecruiterIds] = useState<string[]>([]);
  const [priority, setPriority] = useState<RequirementPriority>('Medium');
  const [status, setStatus] = useState<RequirementStatus>('Open');

  const [jdMode, setJdMode] = useState<JdEditorMode>('Manual');
  const [jobDescription, setJobDescription] = useState('');
  const [jdApproved, setJdApproved] = useState(false);
  const [generatingJd, setGeneratingJd] = useState(false);
  const [jdNotice, setJdNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [initializedForId, setInitializedForId] = useState<string | null>(null);

  useEffect(() => {
    document.title = isEditMode
      ? `Edit Requirement${decodedId ? ` (${decodedId})` : ''} — ${portalLabel} | Credence TA360`
      : `Create Requirement — ${portalLabel} | Credence TA360`;
  }, [isEditMode, decodedId, portalLabel]);

  useEffect(() => {
    if (!isEditMode) {
      if (initializedForId !== '__new__') {
        setJobTitle('');
        setTargetCompanyId(
          selectedCompanyId && selectedCompanyId !== 'ALL'
            ? selectedCompanyId
            : companies[0]?.companyId ?? ''
        );
        setCompanyName('');
        setDepartment('');
        setLocation('');
        setExperience('');
        setSkills('');
        setOpenings('1');
        setAssignedRecruiterIds([]);
        setPriority('Medium');
        setStatus('Open');
        setJdMode('Manual');
        setJobDescription('');
        setJdApproved(false);
        setJdNotice(null);
        setFeedback(null);
        setInitializedForId('__new__');
      }
      return;
    }

    if (existingRequirement && initializedForId !== existingRequirement.requirementId) {
      setJobTitle(existingRequirement.jobTitle);
      setTargetCompanyId(existingRequirement.companyId ?? companies[0]?.companyId ?? '');
      setCompanyName(existingRequirement.companyName ?? '');
      setDepartment(existingRequirement.department);
      setLocation(existingRequirement.location);
      setExperience(existingRequirement.experience ?? '');
      setSkills(existingRequirement.skills ?? '');
      setOpenings(String(existingRequirement.openings));
      setAssignedRecruiterIds(existingRequirement.assignedRecruiterIds);
      setPriority(existingRequirement.priority);
      setStatus(existingRequirement.status);

      const existingJd = existingRequirement.jobDescription ?? '';
      const mode: JdEditorMode = existingRequirement.jdSource === 'AI' ? 'AI' : 'Manual';
      setJdMode(mode);
      setJobDescription(existingJd);
      setJdApproved(Boolean(existingJd.trim()));
      setJdNotice(null);
      setFeedback(null);
      setInitializedForId(existingRequirement.requirementId);
    }
  }, [isEditMode, existingRequirement, initializedForId, selectedCompanyId, companies]);

  function toggleRecruiter(recruiterId: string) {
    setAssignedRecruiterIds((prev) =>
      prev.includes(recruiterId)
        ? prev.filter((id) => id !== recruiterId)
        : [...prev, recruiterId]
    );
  }

  function handleJdModeChange(nextMode: JdEditorMode) {
    setJdMode(nextMode);
    setJdNotice(null);
    if (nextMode === 'AI' && jobDescription.trim()) {
      setJdApproved(false);
    }
  }

  function handleJdTextChange(nextText: string) {
    setJobDescription(nextText);
    if (jdMode === 'AI') {
      setJdApproved(false);
    }
    if (jdNotice?.type === 'error') {
      setJdNotice(null);
    }
  }

  async function handleGenerateJd(isRegenerate: boolean) {
    setJdNotice(null);
    setFeedback(null);

    const missing: string[] = [];
    if (!jobTitle.trim()) missing.push('Job Title');
    if (!companyName.trim()) missing.push('Company Name');
    if (!location.trim()) missing.push('Location');
    if (!experience.trim()) missing.push('Experience');
    if (!skills.trim()) missing.push('Skills');

    if (missing.length > 0) {
      setJdNotice({
        type: 'error',
        text: `Fill in ${missing.join(', ')} before generating an AI Job Description.`,
      });
      return;
    }

    setGeneratingJd(true);
    try {
      const generatedText = await generateJd({
        jobTitle,
        companyName,
        location,
        experience,
        skills,
        department,
        previousJd: isRegenerate ? jobDescription : undefined,
      });
      setJobDescription(generatedText);
      setJdApproved(false);
      setJdNotice({
        type: 'info',
        text: isRegenerate
          ? 'Regenerated JD draft. Edit if needed, then click Approve JD before saving.'
          : 'AI JD draft generated. Review or edit below, then click Approve JD before saving.',
      });
    } catch (err) {
      setJdNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to generate Job Description right now.',
      });
    } finally {
      setGeneratingJd(false);
    }
  }

  function handleApproveJd() {
    if (!jobDescription.trim()) {
      setJdNotice({
        type: 'error',
        text: 'Generate or enter a Job Description before approving.',
      });
      return;
    }
    setJdApproved(true);
    setJdNotice({
      type: 'success',
      text: 'Job Description approved and ready to save with this requirement.',
    });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isCompanyReadOnly) {
      setFeedback({
        type: 'error',
        text: 'Read-only company inspection mode: switch back to All Companies before creating or modifying requirements.',
      });
      return;
    }
    setFeedback(null);

    if (!jobTitle.trim() || !department.trim() || !location.trim()) {
      setFeedback({
        type: 'error',
        text: 'Enter job title, department, and location.',
      });
      return;
    }

    const trimmedJd = jobDescription.trim();
    if (jdMode === 'AI') {
      if (!trimmedJd) {
        setFeedback({
          type: 'error',
          text: 'Generate and approve an AI Job Description, or switch to Manual JD before saving.',
        });
        return;
      }
      if (!jdApproved) {
        setFeedback({
          type: 'error',
          text: 'Please review and click "Approve JD" for the AI-generated Job Description before saving.',
        });
        return;
      }
    }

    const jdSourceToSave: JdSource = trimmedJd ? jdMode : '';

    setSaving(true);
    try {
      const saved = await saveRequirement({
        requirementId: isEditMode && existingRequirement ? existingRequirement.requirementId : undefined,
        jobTitle,
        ...(isSuperAdmin && targetCompanyId ? { companyId: targetCompanyId } : {}),
        companyName,
        department,
        location,
        experience,
        skills,
        openings: Math.max(1, Number(openings) || 1),
        assignedRecruiterIds,
        priority,
        status: isEditMode ? status : 'Open',
        jobDescription: trimmedJd,
        jdSource: jdSourceToSave,
      });
      navigate(`${basePath}/requirements`, {
        replace: true,
        state: {
          feedback: {
            type: 'success',
            text: isEditMode
              ? `Requirement ${saved.requirementId} updated successfully.`
              : `Requirement ${saved.requirementId} created and saved${
                  trimmedJd ? ' with Job Description' : ''
                }.`,
          },
        },
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save requirement.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (isEditMode && !existingRequirement) {
    const isStillLoading = trackerLoading || (!backendSynced && !trackerError);
    return (
      <div className="space-y-4">
        <Link
          to={`${basePath}/requirements`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Requirements</span>
        </Link>
        {isStillLoading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-8 flex flex-col items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-blue-700" aria-hidden="true" />
            <span>Loading requirement {decodedId}...</span>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600 space-y-1">
            <p>
              Requirement <span className="font-mono">{decodedId}</span> was not found.
            </p>
            {trackerError && (
              <p className="text-xs text-red-700">{trackerError}</p>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to={`${basePath}/requirements`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Requirements</span>
          </Link>
          <p className="text-xs font-medium text-slate-500">Hiring Requisitions</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">
            {isEditMode ? 'Edit Hiring Requirement' : 'Create Hiring Requirement'}
          </h1>
          <p className="text-xs text-slate-500 font-mono">
            {isEditMode && existingRequirement
              ? `Job Posting ID: ${existingRequirement.requirementId}`
              : 'A unique Job Posting ID (REQ-...) is assigned when saved.'}
          </p>
        </div>
      </div>

      <section
        aria-label={isEditMode ? 'Edit requirement form' : 'Create requirement form'}
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
      >
        {isCompanyReadOnly && (
          <div
            role="status"
            className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950"
          >
            Read-only company inspection mode is active. Switch back to All Companies in the top bar before creating or editing requirements.
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`mb-5 rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="req-title" className="block text-xs font-medium text-slate-700 mb-1.5">
                Job Title <span className="text-red-600">*</span>
              </label>
              <input
                id="req-title"
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="e.g. Senior Java Developer"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            {isSuperAdmin && companies.length > 0 && (
              <div>
                <label
                  htmlFor="req-company-id"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Client Organization
                </label>
                <select
                  id="req-company-id"
                  value={targetCompanyId}
                  onChange={(e) => setTargetCompanyId(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {companies.map((c) => (
                    <option key={c.companyId} value={c.companyId}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="req-company" className="block text-xs font-medium text-slate-700 mb-1.5">
                Company Name {jdMode === 'AI' && <span className="text-red-600">*</span>}
              </label>
              <input
                id="req-company"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Credence Bright Labs"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="req-dept" className="block text-xs font-medium text-slate-700 mb-1.5">
                Department <span className="text-red-600">*</span>
              </label>
              <input
                id="req-dept"
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Engineering"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="req-location" className="block text-xs font-medium text-slate-700 mb-1.5">
                Location <span className="text-red-600">*</span>
              </label>
              <input
                id="req-location"
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bengaluru / Hybrid"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="req-experience" className="block text-xs font-medium text-slate-700 mb-1.5">
                Experience {jdMode === 'AI' && <span className="text-red-600">*</span>}
              </label>
              <input
                id="req-experience"
                type="text"
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
                placeholder="e.g. 4–7 years"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="req-openings" className="block text-xs font-medium text-slate-700 mb-1.5">
                Number of Openings <span className="text-red-600">*</span>
              </label>
              <input
                id="req-openings"
                type="number"
                min={1}
                required
                value={openings}
                onChange={(e) => setOpenings(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="req-skills" className="block text-xs font-medium text-slate-700 mb-1.5">
                Skills {jdMode === 'AI' && <span className="text-red-600">*</span>}
              </label>
              <input
                id="req-skills"
                type="text"
                value={skills}
                onChange={(e) => setSkills(e.target.value)}
                placeholder="e.g. Java, Spring Boot, Microservices, SQL"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="req-priority" className="block text-xs font-medium text-slate-700 mb-1.5">
                Priority
              </label>
              <select
                id="req-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as RequirementPriority)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            {isEditMode && (
              <div>
                <label htmlFor="req-status" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Requirement Status
                </label>
                <select
                  id="req-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as RequirementStatus)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  <option value="Open">Open</option>
                  <option value="On Hold">On Hold</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>
            )}
          </div>

          {/* Job Description Editor (Manual / AI-Generated) */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div>
              <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Job Description
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose Manual JD to write or paste your own text, or AI JD to generate and approve a draft using Job Title, Company Name, Location, Experience, and Skills.
              </p>

              <div
                role="tablist"
                aria-label="Job Description authoring mode"
                className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={jdMode === 'Manual'}
                  onClick={() => handleJdModeChange('Manual')}
                  className={`text-left px-4 py-3 rounded-lg border transition-colors flex items-start gap-3 ${
                    jdMode === 'Manual'
                      ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900/10'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <FileText
                    className={`h-4 w-4 mt-0.5 shrink-0 ${
                      jdMode === 'Manual' ? 'text-slate-900' : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-semibold ${
                        jdMode === 'Manual' ? 'text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      Manual JD
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Write, paste, and edit the job description directly.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={jdMode === 'AI'}
                  onClick={() => handleJdModeChange('AI')}
                  className={`text-left px-4 py-3 rounded-lg border transition-colors flex items-start gap-3 ${
                    jdMode === 'AI'
                      ? 'border-blue-700 bg-blue-50/60 ring-1 ring-blue-700/15'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <Sparkles
                    className={`h-4 w-4 mt-0.5 shrink-0 ${
                      jdMode === 'AI' ? 'text-blue-700' : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-semibold ${
                        jdMode === 'AI' ? 'text-blue-800' : 'text-slate-700'
                      }`}
                    >
                      AI JD
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Generate from role details, edit, and approve before saving.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {jdMode === 'AI' && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-700 space-y-0.5">
                  <p className="font-medium text-slate-900">
                    AI Job Description Generator
                  </p>
                  <p className="text-slate-600">
                    Uses Job Title, Company Name, Location, Experience, and Skills. Review, edit, and approve before saving.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={generatingJd}
                    onClick={() => void handleGenerateJd(Boolean(jobDescription.trim()))}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                  >
                    {generatingJd ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Generating JD...</span>
                      </>
                    ) : jobDescription.trim() ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Regenerate JD</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Generate JD</span>
                      </>
                    )}
                  </button>

                  {jobDescription.trim() && (
                    <button
                      type="button"
                      disabled={generatingJd || jdApproved}
                      onClick={handleApproveJd}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        jdApproved
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-emerald-700 bg-emerald-700 hover:bg-emerald-800 text-white'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{jdApproved ? 'Approved JD' : 'Approve JD'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {jdNotice && (
              <div
                role="status"
                className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                  jdNotice.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : jdNotice.type === 'error'
                      ? 'border-red-200 bg-red-50 text-red-900'
                      : 'border-blue-200 bg-blue-50 text-blue-900'
                }`}
              >
                {jdNotice.type === 'error' ? (
                  <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      jdNotice.type === 'success' ? 'text-emerald-700' : 'text-blue-700'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{jdNotice.text}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="req-jd"
                  className="block text-xs font-medium text-slate-700"
                >
                  {jdMode === 'AI'
                    ? 'AI-Generated Job Description (Editable)'
                    : 'Manual Job Description'}
                </label>
                <div className="flex items-center gap-3 text-xs">
                  {jdMode === 'AI' && jobDescription.trim() && (
                    <span
                      className={`font-medium ${
                        jdApproved ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {jdApproved ? 'Approved — Ready to Save' : 'Draft — Approval Required'}
                    </span>
                  )}
                  <span className="font-mono text-slate-500 tabular-nums">
                    {jobDescription.length.toLocaleString()} chars
                  </span>
                </div>
              </div>
              <textarea
                id="req-jd"
                rows={9}
                value={jobDescription}
                onChange={(e) => handleJdTextChange(e.target.value)}
                placeholder={
                  jdMode === 'AI'
                    ? 'Click "Generate JD" above to draft a Job Description from your role details, then review, edit, and approve before saving.'
                    : 'Write or paste the complete Job Description here (Role Summary, Key Responsibilities, Required Skills, Experience, Qualifications)...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <span className="text-xs font-medium text-slate-700">
                Assign Recruiters ({assignedRecruiterIds.length} selected)
              </span>
              {activeRecruiters.length === 0 && (
                <Link
                  to={`${basePath}/recruiters`}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Add Recruiters
                </Link>
              )}
            </div>

            {activeRecruiters.length === 0 ? (
              <p className="text-xs text-slate-500">
                No active recruiters yet. You can create the requirement now and assign recruiters once added.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {activeRecruiters.map((recruiter) => {
                  const checked = assignedRecruiterIds.includes(recruiter.userId);
                  return (
                    <label
                      key={recruiter.userId}
                      className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-sm cursor-pointer transition-colors ${
                        checked
                          ? 'border-blue-700 bg-blue-50/60 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRecruiter(recruiter.userId)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                      />
                      <span className="truncate font-medium">{recruiter.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <Link
              to={`${basePath}/requirements`}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 inline-flex items-center justify-center whitespace-nowrap"
            >
              Cancel
            </Link>
            {!isCompanyReadOnly && (
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
              >
                {isEditMode ? (
                  <Save className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isEditMode ? 'Save Changes' : 'Create Requirement'}</span>
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
