import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { useTracker } from '../../context/TrackerContext';
import type {
  HiringRequirement,
  JdSource,
  RequirementPriority,
  RequirementStatus,
} from '../../types/tracker';
import { getActiveRecruiters } from '../../utils/trackerCalculations';

type JdEditorMode = 'Manual' | 'AI';

interface EditRequirementModalProps {
  requirement: HiringRequirement | null;
  onClose: () => void;
  onSaved: (requirement: HiringRequirement) => void;
}

export function EditRequirementModal({
  requirement,
  onClose,
  onSaved,
}: EditRequirementModalProps) {
  const { state, isCompanyReadOnly, saveRequirement, generateJd } = useTracker();
  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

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

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!requirement) return;
    setJobTitle(requirement.jobTitle);
    setCompanyName(requirement.companyName ?? '');
    setDepartment(requirement.department);
    setLocation(requirement.location);
    setExperience(requirement.experience ?? '');
    setSkills(requirement.skills ?? '');
    setOpenings(String(requirement.openings));
    setAssignedRecruiterIds(requirement.assignedRecruiterIds);
    setPriority(requirement.priority);
    setStatus(requirement.status);

    const existingJd = requirement.jobDescription ?? '';
    setJdMode(requirement.jdSource === 'AI' ? 'AI' : 'Manual');
    setJobDescription(existingJd);
    setJdApproved(Boolean(existingJd.trim()));
    setJdNotice(null);
    setFeedback(null);
  }, [requirement]);

  useEffect(() => {
    if (!requirement) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving && !generatingJd) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [requirement, saving, generatingJd, onClose]);

  if (!requirement) return null;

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
      text: 'Job Description approved and ready to save.',
    });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!requirement || isCompanyReadOnly) return;
    setFeedback(null);

    if (!jobTitle.trim() || !department.trim() || !location.trim()) {
      setFeedback('Enter job title, department, and location.');
      return;
    }

    const trimmedJd = jobDescription.trim();
    if (jdMode === 'AI') {
      if (!trimmedJd) {
        setFeedback(
          'Generate and approve an AI Job Description, or switch to Manual JD before saving.'
        );
        return;
      }
      if (!jdApproved) {
        setFeedback(
          'Please review and click "Approve JD" for the AI-generated Job Description before saving.'
        );
        return;
      }
    }

    const jdSourceToSave: JdSource = trimmedJd ? jdMode : '';

    setSaving(true);
    try {
      const saved = await saveRequirement({
        requirementId: requirement.requirementId,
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
      onSaved(saved);
      onClose();
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to save requirement changes.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-requirement-modal-title"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="edit-requirement-modal-title"
              className="font-display text-lg font-semibold text-slate-900"
            >
              Edit Hiring Requirement
            </h2>
            <p className="text-xs font-mono text-slate-500 mt-0.5">
              Job Posting ID: {requirement.requirementId}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close edit modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {feedback && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-center gap-2"
            >
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="modal-req-title" className="block text-xs font-medium text-slate-700 mb-1">
                Job Title <span className="text-red-600">*</span>
              </label>
              <input
                id="modal-req-title"
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-company" className="block text-xs font-medium text-slate-700 mb-1">
                Company Name
              </label>
              <input
                id="modal-req-company"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Credence Bright Labs"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-dept" className="block text-xs font-medium text-slate-700 mb-1">
                Department <span className="text-red-600">*</span>
              </label>
              <input
                id="modal-req-dept"
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-location" className="block text-xs font-medium text-slate-700 mb-1">
                Location <span className="text-red-600">*</span>
              </label>
              <input
                id="modal-req-location"
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-exp" className="block text-xs font-medium text-slate-700 mb-1">
                Experience
              </label>
              <input
                id="modal-req-exp"
                type="text"
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
                placeholder="e.g. 4–7 years"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-openings" className="block text-xs font-medium text-slate-700 mb-1">
                Number of Openings <span className="text-red-600">*</span>
              </label>
              <input
                id="modal-req-openings"
                type="number"
                min={1}
                required
                value={openings}
                onChange={(e) => setOpenings(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-skills" className="block text-xs font-medium text-slate-700 mb-1">
                Skills
              </label>
              <input
                id="modal-req-skills"
                type="text"
                value={skills}
                onChange={(e) => setSkills(e.target.value)}
                placeholder="e.g. Java, Spring Boot, SQL"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="modal-req-priority" className="block text-xs font-medium text-slate-700 mb-1">
                Priority
              </label>
              <select
                id="modal-req-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as RequirementPriority)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            <div>
              <label htmlFor="modal-req-status" className="block text-xs font-medium text-slate-700 mb-1">
                Requirement Status
              </label>
              <select
                id="modal-req-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as RequirementStatus)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="Open">Open</option>
                <option value="On Hold">On Hold</option>
                <option value="Closed">Closed</option>
              </select>
            </div>
          </div>

          {/* Job Description */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleJdModeChange('Manual')}
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors flex items-center gap-2.5 ${
                  jdMode === 'Manual'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <FileText className="h-4 w-4 text-slate-700 shrink-0" aria-hidden="true" />
                <span className="text-xs font-semibold text-slate-900">Manual JD</span>
              </button>
              <button
                type="button"
                onClick={() => handleJdModeChange('AI')}
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors flex items-center gap-2.5 ${
                  jdMode === 'AI'
                    ? 'border-blue-700 bg-blue-50/60'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <Sparkles className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                <span className="text-xs font-semibold text-blue-800">AI JD</span>
              </button>
            </div>

            {jdMode === 'AI' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={generatingJd}
                  onClick={() => void handleGenerateJd(Boolean(jobDescription.trim()))}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {generatingJd ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : jobDescription.trim() ? (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {generatingJd
                      ? 'Generating...'
                      : jobDescription.trim()
                        ? 'Regenerate JD'
                        : 'Generate JD'}
                  </span>
                </button>
                {jobDescription.trim() && (
                  <button
                    type="button"
                    disabled={generatingJd || jdApproved}
                    onClick={handleApproveJd}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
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
            )}

            {jdNotice && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
                  jdNotice.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : jdNotice.type === 'error'
                      ? 'border-red-200 bg-red-50 text-red-900'
                      : 'border-blue-200 bg-blue-50 text-blue-900'
                }`}
              >
                {jdNotice.type === 'error' ? (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{jdNotice.text}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="modal-req-jd" className="text-xs font-medium text-slate-700">
                  {jdMode === 'AI' ? 'AI-Generated Job Description' : 'Manual Job Description'}
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  {jobDescription.length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                id="modal-req-jd"
                rows={5}
                value={jobDescription}
                onChange={(e) => handleJdTextChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>

          {/* Assigned Recruiters */}
          {activeRecruiters.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <span className="block text-xs font-medium text-slate-700">
                Assign Recruiters ({assignedRecruiterIds.length} selected)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {activeRecruiters.map((recruiter) => {
                  const checked = assignedRecruiterIds.includes(recruiter.userId);
                  return (
                    <label
                      key={recruiter.userId}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-blue-700 bg-blue-50/60 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRecruiter(recruiter.userId)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                      />
                      <span className="truncate font-medium">{recruiter.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
            {!isCompanyReadOnly && (
              <button
                type="submit"
                disabled={saving}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Save Changes</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
