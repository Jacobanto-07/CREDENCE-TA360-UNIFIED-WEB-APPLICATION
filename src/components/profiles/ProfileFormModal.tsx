import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, FileUp, Loader2, X } from 'lucide-react';
import { RESUME_RULES } from '../../config/registrationSchema';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { ResumeAttachment } from '../../types/registration';
import type {
  CreateProfileSubmissionInput,
  ProfileSubmission,
  UpdateProfileSubmissionInput,
} from '../../types/profileSubmission';
import {
  formatFileSize,
  readResumeAsAttachment,
  validateResumeFile,
} from '../../utils/fileValidation';
import { NOTICE_PERIOD_OPTIONS } from '../../utils/profileSubmissionUtils';
import { getActiveRecruiters } from '../../utils/trackerCalculations';

interface ProfileFormModalProps {
  isOpen: boolean;
  editingProfile: ProfileSubmission | null;
  defaultRequirementId?: string;
  onClose: () => void;
  onSubmitCreate: (input: CreateProfileSubmissionInput) => Promise<void>;
  onSubmitUpdate: (input: UpdateProfileSubmissionInput) => Promise<void>;
}

export function ProfileFormModal({
  isOpen,
  editingProfile,
  defaultRequirementId,
  onClose,
  onSubmitCreate,
  onSubmitUpdate,
}: ProfileFormModalProps) {
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole(['Admin']);
  const { state } = useTracker();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectableRequirements = useMemo(() => {
    if (isAdmin) {
      return state.requirements.filter((r) => r.status === 'Open');
    }
    if (!user?.id) return [];
    return state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(user.id)
    );
  }, [state.requirements, isAdmin, user?.id]);

  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

  const [requirementId, setRequirementId] = useState('');
  const [recruiterId, setRecruiterId] = useState('');
  const [candidateName, setCandidateName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [totalExperience, setTotalExperience] = useState('');
  const [currentCompany, setCurrentCompany] = useState('');
  const [currentCtc, setCurrentCtc] = useState('');
  const [expectedCtc, setExpectedCtc] = useState('');
  const [noticePeriod, setNoticePeriod] = useState('');
  const [location, setLocation] = useState('');
  const [remarks, setRemarks] = useState('');
  const [resume, setResume] = useState<ResumeAttachment | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setResumeError(null);
    setResume(null);
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (editingProfile) {
      setRequirementId(editingProfile.requirementId);
      setRecruiterId(editingProfile.recruiterId);
      setCandidateName(editingProfile.candidateName);
      setMobile(editingProfile.mobile);
      setEmail(editingProfile.email);
      setTotalExperience(editingProfile.totalExperience);
      setCurrentCompany(editingProfile.currentCompany);
      setCurrentCtc(editingProfile.currentCtc);
      setExpectedCtc(editingProfile.expectedCtc);
      setNoticePeriod(editingProfile.noticePeriod);
      setLocation(editingProfile.location ?? '');
      setRemarks(editingProfile.remarks);
    } else {
      const initialReq =
        defaultRequirementId &&
        selectableRequirements.some((r) => r.requirementId === defaultRequirementId)
          ? defaultRequirementId
          : selectableRequirements[0]?.requirementId ?? '';
      setRequirementId(initialReq);
      setRecruiterId(
        isAdmin ? activeRecruiters[0]?.userId ?? user?.id ?? '' : user?.id ?? ''
      );
      setCandidateName('');
      setMobile('');
      setEmail('');
      setTotalExperience('');
      setCurrentCompany('');
      setCurrentCtc('');
      setExpectedCtc('');
      setNoticePeriod('');
      setLocation('');
      setRemarks('');
    }
  }, [
    isOpen,
    editingProfile,
    defaultRequirementId,
    selectableRequirements,
    isAdmin,
    activeRecruiters,
    user?.id,
  ]);

  if (!isOpen) return null;

  async function handleFileChange(file: File | null) {
    setResumeError(null);
    if (!file) {
      setResume(null);
      return;
    }
    const validationError = validateResumeFile(file);
    if (validationError) {
      setResume(null);
      setResumeError(validationError);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    try {
      const attachment = await readResumeAsAttachment(file);
      setResume(attachment);
    } catch (err) {
      setResume(null);
      setResumeError(
        err instanceof Error ? err.message : 'Unable to read resume file.'
      );
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    if (!editingProfile && !requirementId) {
      setFormError('Select an assigned Open requirement.');
      return;
    }
    if (candidateName.trim().length < 2) {
      setFormError('Enter candidate full name (at least 2 characters).');
      return;
    }
    const phoneDigits = mobile.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      setFormError('Enter a valid mobile number containing 10 to 15 digits.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Enter a valid email address.');
      return;
    }
    const expNum = Number(totalExperience);
    if (totalExperience.trim() === '' || !Number.isFinite(expNum) || expNum < 0 || expNum > 50) {
      setFormError('Enter valid total experience between 0 and 50 years.');
      return;
    }
    if (
      !currentCompany.trim() ||
      !currentCtc.trim() ||
      !expectedCtc.trim() ||
      !noticePeriod.trim()
    ) {
      setFormError('Complete all required candidate profile fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingProfile) {
        await onSubmitUpdate({
          submissionId: editingProfile.submissionId,
          candidateName: candidateName.trim(),
          mobile: mobile.trim(),
          email: email.trim().toLowerCase(),
          totalExperience: totalExperience.trim(),
          currentCompany: currentCompany.trim(),
          currentCtc: currentCtc.trim(),
          expectedCtc: expectedCtc.trim(),
          noticePeriod: noticePeriod.trim(),
          location: location.trim(),
          remarks: remarks.trim(),
          resume: resume ?? undefined,
        });
      } else {
        await onSubmitCreate({
          requirementId,
          recruiterId: isAdmin ? recruiterId : undefined,
          candidateName: candidateName.trim(),
          mobile: mobile.trim(),
          email: email.trim().toLowerCase(),
          totalExperience: totalExperience.trim(),
          currentCompany: currentCompany.trim(),
          currentCtc: currentCtc.trim(),
          expectedCtc: expectedCtc.trim(),
          noticePeriod: noticePeriod.trim(),
          location: location.trim() || undefined,
          remarks: remarks.trim(),
          resume: resume ?? undefined,
        });
      }
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to save candidate profile.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-form-modal-title"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2
              id="profile-form-modal-title"
              className="font-display text-base font-semibold text-slate-900"
            >
              {editingProfile ? 'Edit Candidate Profile' : 'Submit Candidate Profile'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              {editingProfile
                ? `${editingProfile.submissionId} · ${editingProfile.requirementId}`
                : 'New profiles start with all recruitment stages set to Pending.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-center gap-2"
            >
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {!editingProfile && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className={isAdmin ? '' : 'sm:col-span-2'}>
                <label
                  htmlFor="profile-req"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Requirement <span className="text-red-600">*</span>
                </label>
                <select
                  id="profile-req"
                  required
                  value={requirementId}
                  onChange={(e) => setRequirementId(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                >
                  {selectableRequirements.length === 0 ? (
                    <option value="">No assigned open requirements</option>
                  ) : (
                    selectableRequirements.map((r) => (
                      <option key={r.requirementId} value={r.requirementId}>
                        {r.jobTitle} ({r.requirementId})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {isAdmin && (
                <div>
                  <label
                    htmlFor="profile-recruiter"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Submitted By Recruiter <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="profile-recruiter"
                    required
                    value={recruiterId}
                    onChange={(e) => setRecruiterId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  >
                    {activeRecruiters.map((u) => (
                      <option key={u.userId} value={u.userId}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="profile-name"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Candidate Name <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-name"
                type="text"
                required
                value={candidateName}
                onChange={(e) => setCandidateName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-mobile"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Mobile Number <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-mobile"
                type="tel"
                required
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-email"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Email Address <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="candidate@example.com"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-exp"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Total Experience (Years) <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-exp"
                type="number"
                step="0.5"
                min={0}
                max={50}
                required
                value={totalExperience}
                onChange={(e) => setTotalExperience(e.target.value)}
                placeholder="e.g. 4.5"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-company"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Current Company <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-company"
                type="text"
                required
                value={currentCompany}
                onChange={(e) => setCurrentCompany(e.target.value)}
                placeholder="e.g. Acme Technologies"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-notice"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Notice Period <span className="text-red-600">*</span>
              </label>
              <select
                id="profile-notice"
                required
                value={noticePeriod}
                onChange={(e) => setNoticePeriod(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                <option value="">Select notice period</option>
                {NOTICE_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="profile-current-ctc"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Current CTC <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-current-ctc"
                type="text"
                required
                value={currentCtc}
                onChange={(e) => setCurrentCtc(e.target.value)}
                placeholder="e.g. 8.5 LPA"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="profile-expected-ctc"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Expected CTC <span className="text-red-600">*</span>
              </label>
              <input
                id="profile-expected-ctc"
                type="text"
                required
                value={expectedCtc}
                onChange={(e) => setExpectedCtc(e.target.value)}
                placeholder="e.g. 12 LPA"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="profile-location"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Current Location (Optional)
              </label>
              <input
                id="profile-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bengaluru, Chennai, Hyderabad"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-resume"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Resume Attachment (Optional, PDF up to {RESUME_RULES.maxSizeLabel})
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <label className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer self-start">
                <FileUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>{resume ? 'Replace PDF' : 'Choose PDF Resume'}</span>
                <input
                  ref={fileInputRef}
                  id="profile-resume"
                  type="file"
                  accept={RESUME_RULES.acceptAttribute}
                  className="sr-only"
                  onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
                />
              </label>
              {resume ? (
                <span className="text-xs text-emerald-700 truncate">
                  {resume.fileName} ({formatFileSize(resume.sizeBytes)})
                </span>
              ) : editingProfile?.resumeFileName ? (
                <span className="text-xs text-slate-500 truncate">
                  Current file: {editingProfile.resumeFileName}
                </span>
              ) : (
                <span className="text-xs text-slate-400">No file selected</span>
              )}
            </div>
            {resumeError && (
              <p className="text-xs text-red-700 mt-1.5">{resumeError}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-remarks"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Recruiter Remarks (Optional)
            </label>
            <textarea
              id="profile-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Key skills match, interview availability, or notes..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (!editingProfile && selectableRequirements.length === 0)}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{editingProfile ? 'Save Changes' : 'Submit Profile'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
