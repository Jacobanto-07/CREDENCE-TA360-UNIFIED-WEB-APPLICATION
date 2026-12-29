import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  getSharedPoolCandidate,
  searchSharedCandidatePool,
} from '../../services/profileSubmissionApi';
import { parseResumeForRegistration } from '../../services/resumeParsingApi';
import { TrackerApiError } from '../../services/trackerApi';
import type { ResumeAttachment } from '../../types/registration';
import type {
  CreateProfileSubmissionInput,
  ProfileSubmission,
  SharedPoolCandidate,
  UpdateProfileSubmissionInput,
} from '../../types/profileSubmission';
import {
  PROFILE_RESUME_RULES,
  formatFileSize,
  readResumeAsAttachment,
  validateProfileResumeFile,
} from '../../utils/fileValidation';
import { NOTICE_PERIOD_OPTIONS } from '../../utils/profileSubmissionUtils';
import {
  mergeParsedResumeIntoProfileForm,
  type ProfileAutofillField,
} from '../../utils/resumeParsingUtils';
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
  const { token, user, hasRole } = useAuth();
  const isAdmin = hasRole(['SUPER_ADMIN', 'ADMIN_MANAGER']);
  const { state } = useTracker();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const prevOpenKeyRef = useRef<string | null>(null);
  const editedDuringParseRef = useRef<Set<ProfileAutofillField>>(new Set());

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
  const [parseState, setParseState] = useState<{
    status: 'idle' | 'parsing' | 'success' | 'error';
    message: string | null;
  }>({ status: 'idle', message: null });
  const [autoFilledFields, setAutoFilledFields] = useState<
    Partial<Record<ProfileAutofillField, boolean>>
  >({});
  const [isDraggingResume, setIsDraggingResume] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicatePoolCandidateId, setDuplicatePoolCandidateId] = useState<string | null>(null);
  const [poolQuery, setPoolQuery] = useState('');
  const [poolResults, setPoolResults] = useState<SharedPoolCandidate[]>([]);
  const [poolSearching, setPoolSearching] = useState(false);
  const [poolSearchError, setPoolSearchError] = useState<string | null>(null);
  const [selectedPoolCandidate, setSelectedPoolCandidate] = useState<SharedPoolCandidate | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const latestValuesRef = useRef({
    candidateName,
    mobile,
    email,
    totalExperience,
    currentCompany,
    location,
    currentCtc,
    expectedCtc,
    noticePeriod,
  });
  latestValuesRef.current = {
    candidateName,
    mobile,
    email,
    totalExperience,
    currentCompany,
    location,
    currentCtc,
    expectedCtc,
    noticePeriod,
  };

  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      parseAbortRef.current?.abort();
      prevOpenKeyRef.current = null;
      return;
    }
    const openKey = editingProfile ? `edit:${editingProfile.submissionId}` : `new:${defaultRequirementId ?? ''}`;
    if (prevOpenKeyRef.current === openKey) {
      return;
    }
    prevOpenKeyRef.current = openKey;
    editedDuringParseRef.current.clear();
    parseAbortRef.current?.abort();
    setFormError(null);
    setDuplicatePoolCandidateId(null);
    setPoolQuery('');
    setPoolResults([]);
    setPoolSearchError(null);
    setSelectedPoolCandidate(null);
    setResumeError(null);
    setResume(null);
    setIsDraggingResume(false);
    setParseState({ status: 'idle', message: null });
    setAutoFilledFields({});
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

  function clearAutoFilledFlag(field: ProfileAutofillField) {
    editedDuringParseRef.current.add(field);
    setAutoFilledFields((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleResumeDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDraggingResume(false);
    if (submitting) return;
    const file = e.dataTransfer.files?.[0] ?? null;
    void handleFileChange(file);
  }

  function handleRemoveResume() {
    parseAbortRef.current?.abort();
    editedDuringParseRef.current.clear();
    setResume(null);
    setResumeError(null);
    setParseState({ status: 'idle', message: null });
    setAutoFilledFields({});
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handleFileChange(file: File | null) {
    parseAbortRef.current?.abort();
    setResumeError(null);
    setAutoFilledFields({});

    if (!file) {
      setResume(null);
      setParseState({ status: 'idle', message: null });
      return;
    }

    const validationError = validateProfileResumeFile(file);
    if (validationError) {
      setResume(null);
      setResumeError(validationError);
      setParseState({ status: 'idle', message: null });
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    let attachment: ResumeAttachment;
    try {
      attachment = await readResumeAsAttachment(file);
    } catch (err) {
      setResume(null);
      setResumeError(
        err instanceof Error ? err.message : 'Unable to read resume file.'
      );
      setParseState({ status: 'idle', message: null });
      return;
    }

    const controller = new AbortController();
    parseAbortRef.current = controller;
    editedDuringParseRef.current.clear();

    setResume(attachment);
    setParseState({
      status: 'parsing',
      message: 'Extracting candidate details from resume...',
    });

    try {
      const parsed = await parseResumeForRegistration(
        attachment,
        controller.signal,
        token
      );
      if (controller.signal.aborted) return;

      const merged = mergeParsedResumeIntoProfileForm(latestValuesRef.current, parsed);
      const editedDuringParse = editedDuringParseRef.current;
      const appliedFields = merged.populatedFields.filter(
        (key) => !editedDuringParse.has(key)
      );

      if (merged.populatedFields.length > 0) {
        if (appliedFields.includes('candidateName')) setCandidateName(merged.nextValues.candidateName);
        if (appliedFields.includes('mobile')) setMobile(merged.nextValues.mobile);
        if (appliedFields.includes('email')) setEmail(merged.nextValues.email);
        if (appliedFields.includes('totalExperience')) setTotalExperience(merged.nextValues.totalExperience);
        if (appliedFields.includes('currentCompany')) setCurrentCompany(merged.nextValues.currentCompany);
        if (appliedFields.includes('location')) setLocation(merged.nextValues.location);

        const nextFlags: Partial<Record<ProfileAutofillField, boolean>> = {};
        for (const key of appliedFields) {
          nextFlags[key] = true;
        }
        setAutoFilledFields(nextFlags);
        setParseState({
          status: 'success',
          message:
            appliedFields.length > 0
              ? `Auto-filled ${appliedFields.length} ${
                  appliedFields.length === 1 ? 'field' : 'fields'
                } from the resume. Review and edit any details before saving. Current CTC, Expected CTC, and Notice Period remain manual.`
              : 'Resume details were extracted, and your manual edits were preserved. Current CTC, Expected CTC, and Notice Period remain manual.',
        });
      } else {
        setParseState({
          status: 'error',
          message:
            'No matching candidate fields could be extracted from this resume. Please enter the details manually.',
        });
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      setParseState({
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to auto-fill from this resume. Please enter details manually.',
      });
    }
  }

  function applySelectedPoolCandidate(candidate: SharedPoolCandidate) {
    parseAbortRef.current?.abort();
    setSelectedPoolCandidate(candidate);
    setDuplicatePoolCandidateId(null);
    setFormError(null);
    setResume(null);
    setResumeError(null);
    setParseState({ status: 'idle', message: null });
    setAutoFilledFields({});
    if (fileInputRef.current) fileInputRef.current.value = '';
    setCandidateName(candidate.fullName || '');
    setMobile(candidate.mobile || '');
    setEmail(candidate.email || '');
    setTotalExperience(candidate.totalExperience || '');
    setCurrentCompany(candidate.currentCompany || '');
    if (candidate.location) setLocation(candidate.location);
  }

  async function handlePoolSearch() {
    if (!token) return;
    setPoolSearching(true);
    setPoolSearchError(null);
    try {
      const res = await searchSharedCandidatePool(token, { query: poolQuery.trim() });
      setPoolResults(res.candidates);
      if (res.candidates.length === 0) {
        setPoolSearchError('No matching consented candidates found in the shared pool.');
      }
    } catch (err) {
      setPoolSearchError(
        err instanceof Error ? err.message : 'Unable to search shared hiring pool.'
      );
      setPoolResults([]);
    } finally {
      setPoolSearching(false);
    }
  }

  async function handleUseDuplicatePoolCandidate(candidateId: string) {
    if (!token) return;
    setPoolSearching(true);
    setFormError(null);
    try {
      const candidate = await getSharedPoolCandidate(token, candidateId);
      applySelectedPoolCandidate(candidate);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to load existing pool candidate.'
      );
    } finally {
      setPoolSearching(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    setDuplicatePoolCandidateId(null);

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
    if (
      totalExperience.trim() === '' ||
      !Number.isFinite(expNum) ||
      expNum < 0 ||
      expNum > 50
    ) {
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
          candidateId: selectedPoolCandidate?.candidateId || undefined,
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
          resume: selectedPoolCandidate ? undefined : (resume ?? undefined),
        });
      }
      onClose();
    } catch (err) {
      if (
        err instanceof TrackerApiError &&
        err.code === 'DUPLICATE_IN_POOL' &&
        typeof err.data?.candidateId === 'string' &&
        err.data.candidateId.trim()
      ) {
        setDuplicatePoolCandidateId(err.data.candidateId.trim());
      }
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
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{formError}</span>
              </div>
              {duplicatePoolCandidateId && !editingProfile && (
                <button
                  type="button"
                  disabled={poolSearching}
                  onClick={() => void handleUseDuplicatePoolCandidate(duplicatePoolCandidateId)}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <span>Select Existing Candidate ({duplicatePoolCandidateId})</span>
                </button>
              )}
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

          {!editingProfile && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Shared Hiring Pool (Avoid Duplicate Uploads)
                </span>
                {selectedPoolCandidate && (
                  <button
                    type="button"
                    onClick={() => setSelectedPoolCandidate(null)}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    Clear Selection
                  </button>
                )}
              </div>

              {selectedPoolCandidate ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-950 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">
                      Linked: {selectedPoolCandidate.fullName}{' '}
                      <span className="font-mono font-normal text-emerald-800">
                        ({selectedPoolCandidate.candidateId})
                      </span>
                    </p>
                    <p className="text-[11px] text-emerald-900 mt-0.5">
                      Reusing central resume — no duplicate upload required. Enter your company-private CTC, Notice Period, and Remarks below.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={poolQuery}
                      onChange={(e) => setPoolQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handlePoolSearch();
                        }
                      }}
                      placeholder="Search existing pool by name, email, skill, or role..."
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                    <button
                      type="button"
                      disabled={poolSearching}
                      onClick={() => void handlePoolSearch()}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-blue-200 bg-white hover:bg-blue-50 text-xs font-medium text-blue-700 inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                    >
                      {poolSearching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Search Pool</span>
                    </button>
                  </div>
                  {poolSearchError && (
                    <p className="text-[11px] text-slate-600">{poolSearchError}</p>
                  )}
                  {poolResults.length > 0 && (
                    <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                      {poolResults.map((cand) => (
                        <div
                          key={cand.candidateId}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {cand.fullName}{' '}
                              <span className="font-mono text-[11px] text-slate-500">
                                {cand.candidateId}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {[cand.currentDesignation, cand.currentCompany, cand.totalExperience ? `${cand.totalExperience} yrs` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => applySelectedPoolCandidate(cand)}
                            className="min-h-[30px] px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-medium shrink-0"
                          >
                            Select Existing
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Resume Upload + Automatic Resume Parsing (skipped when selecting existing pool candidate) */}
          {!selectedPoolCandidate && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!submitting) setIsDraggingResume(true);
            }}
            onDragLeave={() => setIsDraggingResume(false)}
            onDrop={handleResumeDrop}
            className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
              isDraggingResume
                ? 'border-blue-600 bg-blue-50/60'
                : 'border-slate-200 bg-slate-50/70'
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="profile-resume"
                className="block text-xs font-medium text-slate-800"
              >
                Resume Upload &amp; Auto-Fill (Optional, PDF / DOC / DOCX up to{' '}
                {PROFILE_RESUME_RULES.maxSizeLabel})
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Upload a candidate resume to extract details automatically. Current CTC, Expected CTC, and Notice Period must always be entered manually.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer">
                <FileUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>{resume ? 'Replace Resume' : 'Choose Resume (PDF / DOC / DOCX)'}</span>
                <input
                  ref={fileInputRef}
                  id="profile-resume"
                  type="file"
                  accept={PROFILE_RESUME_RULES.acceptAttribute}
                  disabled={submitting}
                  className="sr-only"
                  onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
                />
              </label>
              {resume ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-emerald-700 truncate max-w-[240px]">
                    {resume.fileName} ({formatFileSize(resume.sizeBytes)})
                  </span>
                  <button
                    type="button"
                    onClick={handleRemoveResume}
                    disabled={submitting}
                    aria-label="Remove uploaded resume"
                    className="min-h-[32px] px-2 py-1 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              ) : editingProfile?.resumeFileName ? (
                <span className="text-xs text-slate-500 truncate">
                  Current file: {editingProfile.resumeFileName}
                </span>
              ) : (
                <span className="text-xs text-slate-400">No file selected</span>
              )}
            </div>

            {resumeError && (
              <p role="alert" className="text-xs text-red-700 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{resumeError}</span>
              </p>
            )}

            {parseState.status === 'parsing' && (
              <div
                role="status"
                className="rounded-lg border border-blue-200 bg-blue-50/80 px-3 py-2 text-xs text-blue-900 flex items-center gap-2"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700 shrink-0" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}

            {parseState.status === 'success' && parseState.message && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900 flex items-start gap-2"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}

            {parseState.status === 'error' && parseState.message && (
              <div
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950 flex items-start gap-2"
              >
                <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}
          </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-name"
                  className="block text-xs font-medium text-slate-700"
                >
                  Candidate Name <span className="text-red-600">*</span>
                </label>
                {autoFilledFields.candidateName && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-name"
                type="text"
                required
                value={candidateName}
                onChange={(e) => {
                  setCandidateName(e.target.value);
                  clearAutoFilledFlag('candidateName');
                }}
                placeholder="e.g. Priya Sharma"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-mobile"
                  className="block text-xs font-medium text-slate-700"
                >
                  Mobile Number <span className="text-red-600">*</span>
                </label>
                {autoFilledFields.mobile && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-mobile"
                type="tel"
                required
                value={mobile}
                onChange={(e) => {
                  setMobile(e.target.value);
                  clearAutoFilledFlag('mobile');
                }}
                placeholder="+91 98765 43210"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Email Address <span className="text-red-600">*</span>
                </label>
                {autoFilledFields.email && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-email"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  clearAutoFilledFlag('email');
                }}
                placeholder="candidate@example.com"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-exp"
                  className="block text-xs font-medium text-slate-700"
                >
                  Total Experience (Years) <span className="text-red-600">*</span>
                </label>
                {autoFilledFields.totalExperience && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-exp"
                type="number"
                step="0.5"
                min={0}
                max={50}
                required
                value={totalExperience}
                onChange={(e) => {
                  setTotalExperience(e.target.value);
                  clearAutoFilledFlag('totalExperience');
                }}
                placeholder="e.g. 4.5"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-company"
                  className="block text-xs font-medium text-slate-700"
                >
                  Current Company <span className="text-red-600">*</span>
                </label>
                {autoFilledFields.currentCompany && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-company"
                type="text"
                required
                value={currentCompany}
                onChange={(e) => {
                  setCurrentCompany(e.target.value);
                  clearAutoFilledFlag('currentCompany');
                }}
                placeholder="e.g. Acme Technologies"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-notice"
                  className="block text-xs font-medium text-slate-700"
                >
                  Notice Period <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-medium text-slate-500 shrink-0">
                  Manual entry
                </span>
              </div>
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
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-current-ctc"
                  className="block text-xs font-medium text-slate-700"
                >
                  Current CTC <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-medium text-slate-500 shrink-0">
                  Manual entry
                </span>
              </div>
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
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-expected-ctc"
                  className="block text-xs font-medium text-slate-700"
                >
                  Expected CTC <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] font-medium text-slate-500 shrink-0">
                  Manual entry
                </span>
              </div>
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
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="profile-location"
                  className="block text-xs font-medium text-slate-700"
                >
                  Current Location (Optional)
                </label>
                {autoFilledFields.location && (
                  <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Auto-filled</span>
                  </span>
                )}
              </div>
              <input
                id="profile-location"
                type="text"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  clearAutoFilledFlag('location');
                }}
                placeholder="e.g. Bengaluru, Chennai, Hyderabad"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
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
