import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { DeleteConfirmModal } from '../../components/tracker/DeleteConfirmModal';
import { JobDescriptionModal } from '../../components/tracker/JobDescriptionModal';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type {
  HiringRequirement,
  JdSource,
  RequirementPriority,
  RequirementStatus,
} from '../../types/tracker';
import { getActiveRecruiters } from '../../utils/trackerCalculations';

type FilterStatus = 'All' | RequirementStatus;
type JdEditorMode = 'Manual' | 'AI';

export function RequirementsPage() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole(['Admin']);
  const { state, saveRequirement, generateJd } = useTracker();
  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState('');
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

  const [viewingJdReq, setViewingJdReq] = useState<HiringRequirement | null>(null);
  const [deletingReq, setDeletingReq] = useState<HiringRequirement | null>(null);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    document.title = 'Requirements — Admin Portal | Credence TA360';
  }, []);

  function resetForm() {
    setEditingId(null);
    setJobTitle('');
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
  }

  function startEdit(req: HiringRequirement) {
    setEditingId(req.requirementId);
    setJobTitle(req.jobTitle);
    setCompanyName(req.companyName ?? '');
    setDepartment(req.department);
    setLocation(req.location);
    setExperience(req.experience ?? '');
    setSkills(req.skills ?? '');
    setOpenings(String(req.openings));
    setAssignedRecruiterIds(req.assignedRecruiterIds);
    setPriority(req.priority);
    setStatus(req.status);

    const existingJd = req.jobDescription ?? '';
    const mode: JdEditorMode = req.jdSource === 'AI' ? 'AI' : 'Manual';
    setJdMode(mode);
    setJobDescription(existingJd);
    setJdApproved(Boolean(existingJd.trim()));
    setJdNotice(null);
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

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
        requirementId: editingId ?? undefined,
        jobTitle,
        companyName,
        department,
        location,
        experience,
        skills,
        openings: Math.max(1, Number(openings) || 1),
        assignedRecruiterIds,
        priority,
        status,
        jobDescription: trimmedJd,
        jdSource: jdSourceToSave,
      });
      setFeedback({
        type: 'success',
        text: editingId
          ? `Requirement ${saved.requirementId} updated successfully.`
          : `Requirement ${saved.requirementId} created and saved${
              trimmedJd ? ' with Job Description' : ''
            }.`,
      });
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save requirement.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(req: HiringRequirement) {
    const nextStatus: RequirementStatus = req.status === 'Closed' ? 'Open' : 'Closed';
    setFeedback(null);
    try {
      await saveRequirement({
        requirementId: req.requirementId,
        jobTitle: req.jobTitle,
        companyName: req.companyName,
        department: req.department,
        location: req.location,
        experience: req.experience,
        skills: req.skills,
        openings: req.openings,
        assignedRecruiterIds: req.assignedRecruiterIds,
        priority: req.priority,
        status: nextStatus,
        jobDescription: req.jobDescription,
        jdSource: req.jdSource,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    }
  }

  const filteredRequirements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.requirements.filter((req) => {
      if (filterStatus !== 'All' && req.status !== filterStatus) return false;
      if (!q) return true;
      return (
        req.requirementId.toLowerCase().includes(q) ||
        req.jobTitle.toLowerCase().includes(q) ||
        (req.companyName ?? '').toLowerCase().includes(q) ||
        req.department.toLowerCase().includes(q) ||
        req.location.toLowerCase().includes(q)
      );
    });
  }, [state.requirements, filterStatus, searchQuery]);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Hiring Requisitions</p>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
          Requirements Management
        </h1>
      </div>

      {/* Create / Edit Requirement Form */}
      <section
        aria-label={editingId ? 'Edit requirement' : 'Create requirement'}
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {editingId ? 'Edit Requirement' : 'Create Hiring Requirement'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              {editingId
                ? `Job Posting ID: ${editingId}`
                : 'A unique Job Posting ID (REQ-...) is assigned when saved.'}
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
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

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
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
          </div>

          {/* Job Description Editor (Manual / AI-Generated) */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Job Description
              </h3>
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
                  to="/admin/recruiters"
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

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{editingId ? 'Save Changes' : 'Create Requirement'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Requirements List */}
      <section
        aria-label="Requirements directory"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            {(['All', 'Open', 'On Hold', 'Closed'] as FilterStatus[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterStatus(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterStatus === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID, job, company, location"
              aria-label="Search requirements"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        </div>

        {filteredRequirements.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No matching requirements found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4 text-right">Openings</th>
                  <th className="py-3 px-4">Priority / Status</th>
                  <th className="py-3 px-4">Assigned Recruiters</th>
                  <th className="py-3 px-4">Job Description</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredRequirements.map((req) => {
                  const recruiterNames = req.assignedRecruiterIds
                    .map((id) => userNameMap.get(id) ?? id)
                    .filter(Boolean);
                  const hasJd = Boolean((req.jobDescription || '').trim());

                  return (
                    <tr key={req.requirementId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <Link
                          to={`/admin/requirements/${encodeURIComponent(req.requirementId)}`}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                        >
                          {req.jobTitle}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {[req.companyName, req.department, req.location, req.experience]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {req.requirementId}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {req.openings}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            req.priority === 'High'
                              ? 'text-red-700'
                              : req.priority === 'Medium'
                                ? 'text-slate-900'
                                : 'text-slate-500'
                          }`}
                        >
                          {req.priority}
                        </span>
                        <span className="text-slate-300 mx-1.5" aria-hidden="true">
                          /
                        </span>
                        <span
                          className={`font-medium ${
                            req.status === 'Open'
                              ? 'text-emerald-700'
                              : req.status === 'On Hold'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {recruiterNames.length > 0
                          ? recruiterNames.join(', ')
                          : 'Unassigned'}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        {hasJd ? (
                          <button
                            type="button"
                            onClick={() => setViewingJdReq(req)}
                            className="min-h-[32px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-800 font-medium inline-flex items-center gap-1"
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              View ({req.jdSource === 'AI' ? 'AI' : 'Manual'})
                            </span>
                          </button>
                        ) : (
                          <span className="text-slate-400">Not added</span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap sm:flex-nowrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => startEdit(req)}
                            className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(req)}
                            className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                          >
                            {req.status === 'Closed' ? 'Reopen' : 'Close'}
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => setDeletingReq(req)}
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <JobDescriptionModal
        requirement={viewingJdReq}
        onClose={() => setViewingJdReq(null)}
      />

      <DeleteConfirmModal
        isOpen={Boolean(deletingReq && isAdmin)}
        title="Delete Requirement"
        itemLabel={deletingReq?.jobTitle ?? ''}
        itemMeta={deletingReq ? `Requirement ID: ${deletingReq.requirementId}` : undefined}
        onClose={() => setDeletingReq(null)}
      />
    </div>
  );
}
