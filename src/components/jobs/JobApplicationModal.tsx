import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_COMPANY_ID } from '../../config/registrationSchema';
import { submitJobApplication } from '../../services/jobDistributionApi';
import type {
  JobApplicationResumePayload,
  PublicJobListing,
  SubmitJobApplicationResult,
} from '../../types/jobDistribution';

interface JobApplicationModalProps {
  job: PublicJobListing | null;
  onClose: () => void;
}

const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_EXTENSIONS = new Set(['pdf', 'doc', 'docx']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/msword',
  'application/vnd.ms-office',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/zip',
  'application/octet-stream',
  '',
]);

const NOTICE_OPTIONS = [
  'Immediate',
  '15 Days',
  '30 Days',
  '45 Days',
  '60 Days',
  '90 Days',
  'Serving Notice',
];

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getFileExtension(fileName: string): string {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(
  file: File,
  onProgress?: (percent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx !== -1 ? result.slice(commaIdx + 1) : result;
      if (!base64) {
        reject(new Error('Could not read resume file contents.'));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => {
      reject(new Error('Failed to read the selected resume file. Please try selecting it again.'));
    };
    reader.readAsDataURL(file);
  });
}

export function JobApplicationModal({ job, onClose }: JobApplicationModalProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [currentLocation, setCurrentLocation] = useState('');
  const [totalExperience, setTotalExperience] = useState('');
  const [currentCtc, setCurrentCtc] = useState('');
  const [expectedCtc, setExpectedCtc] = useState('');
  const [noticePeriod, setNoticePeriod] = useState('');
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState<'idle' | 'reading' | 'uploading' | 'saving'>('idle');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [submittedResult, setSubmittedResult] = useState<SubmitJobApplicationResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);
  const clientRequestIdRef = useRef<string>(createRequestId());

  useEffect(() => {
    if (!job) return;
    setFullName('');
    setEmail('');
    setMobile('');
    setCurrentLocation('');
    setTotalExperience('');
    setCurrentCtc('');
    setExpectedCtc('');
    setNoticePeriod('');
    setResumeFile(null);
    setResumeError(null);
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
    setUploadStage('idle');
    setUploadPercent(0);
    setSubmittedResult(null);
    submitLockRef.current = false;
    clientRequestIdRef.current = createRequestId();
  }, [job]);

  useEffect(() => {
    if (!job) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [job, submitting, onClose]);

  if (!job) return null;

  function validateForm(): boolean {
    const errors: Record<string, string> = {};
    const nameTrim = fullName.trim();
    const emailTrim = email.trim();
    const mobileTrim = mobile.trim();

    if (!nameTrim || nameTrim.length < 2) {
      errors.fullName = 'Enter your full name.';
    }
    if (!emailTrim) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailTrim)) {
      errors.email = 'Enter a valid email address.';
    }
    const digitsOnly = mobileTrim.replace(/\D/g, '');
    if (!mobileTrim) {
      errors.mobile = 'Mobile number is required.';
    } else if (
      !/^[+\d][\d\s()-]{6,24}$/.test(mobileTrim) ||
      digitsOnly.length < 10 ||
      digitsOnly.length > 15
    ) {
      errors.mobile = 'Enter a valid mobile number (10 to 15 digits).';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0 && !resumeError;
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setResumeError(null);
    setSubmitError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setResumeFile(null);
      return;
    }

    const ext = getFileExtension(file.name);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      setResumeFile(null);
      setResumeError('Only PDF, DOC, or DOCX resume files are supported.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (!ALLOWED_MIMES.has((file.type || '').toLowerCase())) {
      setResumeFile(null);
      setResumeError('Invalid file type. Please select a valid PDF, DOC, or DOCX document.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (file.size === 0) {
      setResumeFile(null);
      setResumeError('The selected file is empty.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_RESUME_BYTES) {
      setResumeFile(null);
      setResumeError('Resume file must be 5 MB or smaller.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setResumeFile(file);
  }

  function clearResume() {
    setResumeFile(null);
    setResumeError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!job || submitLockRef.current || submitting || submittedResult) return;

    setSubmitError(null);
    if (!validateForm()) return;

    submitLockRef.current = true;
    setSubmitting(true);
    setUploadPercent(0);

    try {
      let resumePayload: JobApplicationResumePayload | undefined;
      if (resumeFile) {
        setUploadStage('reading');
        const base64Data = await readFileAsBase64(resumeFile, (pct) => {
          setUploadPercent(Math.round(pct * 0.25));
        });
        resumePayload = {
          fileName: resumeFile.name,
          mimeType: resumeFile.type || '',
          base64Data,
          sizeBytes: resumeFile.size,
        };
      }

      setUploadStage(resumeFile ? 'uploading' : 'saving');
      const result = await submitJobApplication(
        {
          jobId: job.jobId,
          companyId: job.companyId?.trim() || DEFAULT_COMPANY_ID,
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          mobile: mobile.trim(),
          currentLocation: currentLocation.trim(),
          totalExperience: totalExperience.trim(),
          currentCtc: currentCtc.trim(),
          expectedCtc: expectedCtc.trim(),
          noticePeriod: noticePeriod.trim(),
          clientRequestId: clientRequestIdRef.current,
          ...(resumePayload ? { resume: resumePayload } : {}),
        },
        (pct) => {
          if (resumeFile) {
            setUploadPercent(25 + Math.round(pct * 0.75));
            if (pct >= 100) {
              setUploadStage('saving');
            }
          }
        }
      );

      setUploadPercent(100);
      setSubmittedResult(result);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your application right now. Please try again.'
      );
      setUploadStage('idle');
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="job-apply-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="job-apply-modal-title"
              className="font-display text-lg font-semibold text-slate-900 truncate"
            >
              Apply for {job.jobTitle}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {job.companyName} · <span className="font-mono">{job.jobId}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close application form"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
          {submittedResult ? (
            <div className="py-8 text-center space-y-4">
              <div className="h-12 w-12 mx-auto rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Your application has been submitted successfully.
                </h3>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Thank you for applying for <span className="font-medium text-slate-800">{submittedResult.jobTitle || job.jobTitle}</span> at {job.companyName}.
                </p>
                <p className="text-xs font-mono text-slate-500 pt-1">
                  Reference ID: {submittedResult.applicationId}
                </p>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-6 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form id="direct-job-application-form" onSubmit={handleSubmit} noValidate className="space-y-4">
              {submitError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-900 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="app-full-name" className="block text-xs font-medium text-slate-700">
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-full-name"
                    type="text"
                    required
                    disabled={submitting}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (fieldErrors.fullName) setFieldErrors((p) => ({ ...p, fullName: '' }));
                    }}
                    placeholder="e.g. Rahul Sharma"
                    className={`w-full min-h-[42px] rounded-lg border bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50 ${
                      fieldErrors.fullName ? 'border-red-400' : 'border-slate-300'
                    }`}
                  />
                  {fieldErrors.fullName && (
                    <p className="text-[11px] text-red-700">{fieldErrors.fullName}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-email" className="block text-xs font-medium text-slate-700">
                    Email Address <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-email"
                    type="email"
                    required
                    disabled={submitting}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
                    }}
                    placeholder="name@example.com"
                    className={`w-full min-h-[42px] rounded-lg border bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50 ${
                      fieldErrors.email ? 'border-red-400' : 'border-slate-300'
                    }`}
                  />
                  {fieldErrors.email && (
                    <p className="text-[11px] text-red-700">{fieldErrors.email}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-mobile" className="block text-xs font-medium text-slate-700">
                    Mobile Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-mobile"
                    type="tel"
                    required
                    disabled={submitting}
                    autoComplete="tel"
                    inputMode="tel"
                    value={mobile}
                    onChange={(e) => {
                      setMobile(e.target.value);
                      if (fieldErrors.mobile) setFieldErrors((p) => ({ ...p, mobile: '' }));
                    }}
                    placeholder="+91 98765 43210"
                    className={`w-full min-h-[42px] rounded-lg border bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50 ${
                      fieldErrors.mobile ? 'border-red-400' : 'border-slate-300'
                    }`}
                  />
                  {fieldErrors.mobile && (
                    <p className="text-[11px] text-red-700">{fieldErrors.mobile}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-location" className="block text-xs font-medium text-slate-700">
                    Current Location
                  </label>
                  <input
                    id="app-location"
                    type="text"
                    disabled={submitting}
                    value={currentLocation}
                    onChange={(e) => setCurrentLocation(e.target.value)}
                    placeholder="e.g. Bengaluru"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-experience" className="block text-xs font-medium text-slate-700">
                    Total Experience
                  </label>
                  <input
                    id="app-experience"
                    type="text"
                    disabled={submitting}
                    value={totalExperience}
                    onChange={(e) => setTotalExperience(e.target.value)}
                    placeholder="e.g. 5 years"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-notice" className="block text-xs font-medium text-slate-700">
                    Notice Period
                  </label>
                  <select
                    id="app-notice"
                    disabled={submitting}
                    value={noticePeriod}
                    onChange={(e) => setNoticePeriod(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50"
                  >
                    <option value="">Select notice period</option>
                    {NOTICE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-current-ctc" className="block text-xs font-medium text-slate-700">
                    Current CTC
                  </label>
                  <input
                    id="app-current-ctc"
                    type="text"
                    disabled={submitting}
                    value={currentCtc}
                    onChange={(e) => setCurrentCtc(e.target.value)}
                    placeholder="e.g. ₹8 LPA"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="app-expected-ctc" className="block text-xs font-medium text-slate-700">
                    Expected CTC
                  </label>
                  <input
                    id="app-expected-ctc"
                    type="text"
                    disabled={submitting}
                    value={expectedCtc}
                    onChange={(e) => setExpectedCtc(e.target.value)}
                    placeholder="e.g. ₹12 LPA"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-50"
                  />
                </div>
              </div>

              {/* Resume Upload */}
              <div className="space-y-1.5 pt-1">
                <label htmlFor="app-resume" className="block text-xs font-medium text-slate-700">
                  Resume Upload <span className="text-slate-400 font-normal">(PDF, DOC, DOCX · max 5 MB)</span>
                </label>

                {!resumeFile ? (
                  <label
                    htmlFor="app-resume"
                    className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 cursor-pointer transition-colors ${
                      resumeError
                        ? 'border-red-300 bg-red-50/40'
                        : 'border-slate-300 bg-slate-50/60 hover:bg-slate-100/70'
                    } ${submitting ? 'pointer-events-none opacity-60' : ''}`}
                  >
                    <Upload className="h-5 w-5 text-slate-500" aria-hidden="true" />
                    <span className="text-xs font-medium text-slate-700">
                      Click to upload resume
                    </span>
                    <span className="text-[11px] text-slate-500">
                      PDF, DOC, or DOCX up to 5 MB
                    </span>
                  </label>
                ) : (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/50 px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 truncate">
                          {resumeFile.name}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {formatFileSize(resumeFile.size)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={clearResume}
                      aria-label="Remove resume"
                      className="min-h-[30px] px-2 rounded-md text-xs font-medium text-slate-600 hover:bg-white hover:text-red-700 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  id="app-resume"
                  type="file"
                  disabled={submitting}
                  accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleFileChange}
                  className="sr-only"
                />

                {resumeError && (
                  <p className="text-[11px] text-red-700">{resumeError}</p>
                )}
              </div>

              {/* Upload Progress */}
              {submitting && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-blue-900">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                      {uploadStage === 'reading'
                        ? 'Preparing resume...'
                        : uploadStage === 'uploading'
                          ? 'Uploading resume...'
                          : 'Submitting application...'}
                    </span>
                    {resumeFile && (
                      <span className="font-mono tabular-nums">{uploadPercent}%</span>
                    )}
                  </div>
                  {resumeFile && (
                    <div className="h-1.5 w-full rounded-full bg-blue-100 overflow-hidden">
                      <div
                        className="h-full bg-blue-700 transition-all duration-150"
                        style={{ width: `${Math.max(5, uploadPercent)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer */}
        {!submittedResult && (
          <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50/60 flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="direct-job-application-form"
              disabled={submitting}
              className="min-h-[40px] px-5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Submitting...</span>
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Submit Application</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
