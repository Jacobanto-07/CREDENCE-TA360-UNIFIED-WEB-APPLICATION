import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { CompanyLogo } from '../components/CompanyHeader';
import { ResumeUploadField } from '../components/ResumeUploadField';
import { SubmissionSuccess } from '../components/SubmissionSuccess';
import { usePublicRegistrationLayout } from '../layouts/PublicRegistrationLayout';
import { formatWebUrl } from '../utils/url';
import {
  APPS_SCRIPT_ENDPOINT,
  createInitialFormValues,
  DEFAULT_COMPANY_ID,
  REGISTRATION_FIELDS,
  RESUME_RULES,
  validateAllFormFields,
  validateSingleField,
} from '../config/registrationSchema';
import {
  fetchCompanyDetails,
  submitCandidateRegistration,
} from '../services/appsScriptApi';
import { parsePublicRegistrationResume } from '../services/resumeParsingApi';
import {
  ALLOWED_AUTOFILL_FIELDS,
  MANUAL_ONLY_REGISTRATION_FIELDS,
  mergeParsedFieldsIntoForm,
  sanitizeParsedResumeFields,
  type AllowedAutofillField,
} from '../utils/resumeParsingUtils';
import {
  RegistrationApiError,
  type CandidateFormValues,
  type CompanyDetails,
  type FieldErrorMap,
  type RegistrationErrorKind,
  type RegistrationFieldConfig,
  type RegistrationSuccessResult,
  type ResumeAttachment,
} from '../types/registration';

interface BannerAlert {
  kind: RegistrationErrorKind;
  title: string;
  message: string;
}

export function PublicRegistrationPage() {
  const [searchParams] = useSearchParams();
  const { companyId: routeCompanyId } = useParams<{ companyId?: string }>();
  const layoutContext = usePublicRegistrationLayout();
  const setBranding = layoutContext?.setBranding;

  const companyId = useMemo(() => {
    return (
      searchParams.get('companyId')?.trim() ||
      searchParams.get('companyid')?.trim() ||
      routeCompanyId?.trim() ||
      DEFAULT_COMPANY_ID
    );
  }, [searchParams, routeCompanyId]);

  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [companyLoading, setCompanyLoading] = useState<boolean>(Boolean(companyId));
  const [companyNotice, setCompanyNotice] = useState<string | null>(null);

  const [values, setValues] = useState<CandidateFormValues>(createInitialFormValues);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  const [resume, setResume] = useState<ResumeAttachment | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [parseState, setParseState] = useState<{
    status: 'idle' | 'parsing' | 'success' | 'error';
    message: string | null;
  }>({ status: 'idle', message: null });
  const [autoFilledFields, setAutoFilledFields] = useState<Record<string, boolean>>({});

  const [poolConsentGranted, setPoolConsentGranted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<BannerAlert | null>(null);
  const [successResult, setSuccessResult] = useState<RegistrationSuccessResult | null>(
    null
  );

  const alertRef = useRef<HTMLDivElement>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const editedDuringParseRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setBranding?.(company, companyLoading);
  }, [company, companyLoading, setBranding]);

  useEffect(() => {
    if (!companyId) {
      setCompanyLoading(false);
      document.title = 'Candidate Registration | Credence TA360';
      return;
    }

    const controller = new AbortController();
    setCompanyLoading(true);
    setCompanyNotice(null);

    fetchCompanyDetails(companyId, controller.signal)
      .then((details) => {
        setCompany(details);
        document.title = `${details.companyName} — Candidate Registration | Credence TA360`;
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to load company branding.';
        setCompanyNotice(message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCompanyLoading(false);
        }
      });

    return () => controller.abort();
  }, [companyId]);

  function handleFieldChange(field: RegistrationFieldConfig, nextValue: string) {
    editedDuringParseRef.current.add(field.id);
    setValues((prev) => ({ ...prev, [field.id]: nextValue }));
    setAutoFilledFields((prev) => {
      if (!prev[field.id]) return prev;
      const next = { ...prev };
      delete next[field.id];
      return next;
    });
    setSubmitBanner(null);

    if (touched[field.id] || fieldErrors[field.id]) {
      const err = validateSingleField(field, nextValue);
      setFieldErrors((prev) => {
        const next = { ...prev };
        if (err) {
          next[field.id] = err;
        } else {
          delete next[field.id];
        }
        return next;
      });
    }
  }

  function handleFieldBlur(field: RegistrationFieldConfig) {
    setTouched((prev) => ({ ...prev, [field.id]: true }));
    const err = validateSingleField(field, values[field.id] ?? '');
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (err) {
        next[field.id] = err;
      } else {
        delete next[field.id];
      }
      return next;
    });
  }

  function scrollToFirstError(errors: FieldErrorMap, hasResumeError: boolean) {
    const firstField = REGISTRATION_FIELDS.find((f) => Boolean(errors[f.id]));
    if (firstField) {
      const el = document.getElementById(`field-${firstField.id}`);
      el?.focus({ preventScroll: false });
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (hasResumeError) {
      const el = document.getElementById('resume-upload-section');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmitting) return;

    setSubmitBanner(null);

    const allTouched: Record<string, boolean> = {};
    for (const f of REGISTRATION_FIELDS) {
      allTouched[f.id] = true;
    }
    setTouched(allTouched);

    const clientErrors = validateAllFormFields(values);
    const missingResumeMsg = resume
      ? null
      : `Please upload your resume in PDF, DOC, or DOCX format (max ${RESUME_RULES.maxSizeLabel}).`;

    setFieldErrors(clientErrors);
    setResumeError(missingResumeMsg);

    if (!companyId) {
      setSubmitBanner({
        kind: 'validation',
        title: 'Company link required',
        message:
          'This registration page requires a valid companyId query parameter in the URL.',
      });
      alertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (Object.keys(clientErrors).length > 0 || missingResumeMsg || !resume) {
      setSubmitBanner({
        kind: 'validation',
        title: 'Please review the highlighted fields',
        message:
          'Complete all required candidate fields and attach a valid resume before submitting.',
      });
      scrollToFirstError(clientErrors, Boolean(missingResumeMsg));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitCandidateRegistration(companyId, values, resume, {
        poolConsentGranted,
      });
      setSuccessResult(result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof RegistrationApiError) {
        if (Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors((prev) => ({ ...prev, ...err.fieldErrors }));
        }

        const title =
          err.kind === 'duplicate'
            ? 'Duplicate registration detected'
            : err.kind === 'validation'
              ? 'Registration validation failed'
              : err.kind === 'config'
                ? 'Endpoint configuration required'
                : 'Unable to submit registration';

        setSubmitBanner({
          kind: err.kind,
          title,
          message: err.message,
        });
      } else {
        setSubmitBanner({
          kind: 'server',
          title: 'Unexpected submission error',
          message:
            'An unexpected error occurred while submitting your profile. Please try again.',
        });
      }
      requestAnimationFrame(() => {
        alertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResumeSelected(parsed: ResumeAttachment) {
    parseAbortRef.current?.abort();
    const controller = new AbortController();
    parseAbortRef.current = controller;
    editedDuringParseRef.current.clear();

    setResume(parsed);
    setResumeError(null);
    setSubmitBanner(null);
    setAutoFilledFields({});
    setParseState({
      status: 'parsing',
      message: 'Extracting details from your resume...',
    });

    try {
      const result = await parsePublicRegistrationResume(
        companyId,
        parsed,
        controller.signal
      );
      if (controller.signal.aborted) return;

      const sanitizedFields = sanitizeParsedResumeFields(result.fields);
      const editedDuringParse = editedDuringParseRef.current;
      const uneditedFields: Partial<Record<AllowedAutofillField, string>> = {};
      for (const key of ALLOWED_AUTOFILL_FIELDS) {
        const extractedVal = sanitizedFields[key];
        if (!editedDuringParse.has(key) && extractedVal?.trim()) {
          uneditedFields[key] = extractedVal;
        }
      }

      const extractedList = ALLOWED_AUTOFILL_FIELDS.filter((key) =>
        Boolean(sanitizedFields[key]?.trim())
      );
      const appliedList = ALLOWED_AUTOFILL_FIELDS.filter((key) =>
        Boolean(uneditedFields[key]?.trim())
      );

      setValues((prev) => mergeParsedFieldsIntoForm(prev, uneditedFields).nextValues);

      if (extractedList.length > 0) {
        const flags: Record<string, boolean> = {};
        setFieldErrors((prev) => {
          const next = { ...prev };
          for (const key of appliedList) {
            flags[key] = true;
            delete next[key];
          }
          return next;
        });
        setAutoFilledFields(flags);
        setParseState({
          status: 'success',
          message:
            appliedList.length > 0
              ? `Auto-filled ${appliedList.length} ${
                  appliedList.length === 1 ? 'field' : 'fields'
                } from your resume. Please review and edit as needed. Current CTC, Expected CTC, and Notice Period must be entered manually.`
              : 'Resume details were extracted, and your manual edits were preserved. Current CTC, Expected CTC, and Notice Period must be entered manually.',
        });
      } else {
        setParseState({
          status: 'error',
          message:
            'No matching fields could be extracted from this resume. Please fill in your details manually.',
        });
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setParseState({
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to auto-fill from this resume. Please fill in your details manually.',
      });
    }
  }

  function handleResetForm() {
    parseAbortRef.current?.abort();
    setValues(createInitialFormValues());
    setTouched({});
    setFieldErrors({});
    setResume(null);
    setResumeError(null);
    setParseState({ status: 'idle', message: null });
    setAutoFilledFields({});
    setSubmitBanner(null);
    setSuccessResult(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const effectiveInterview = useMemo(() => {
    if (company?.interviewDateTime) return company.interviewDateTime;
    for (const k of [
      'interviewDateTime',
      'interview_date_time',
      'interviewSchedule',
      'interviewDate',
      'interviewTime',
      'interview',
    ]) {
      const val = searchParams.get(k)?.trim();
      if (val) return val;
    }
    return null;
  }, [company?.interviewDateTime, searchParams]);

  const effectiveWebsite = useMemo(() => {
    if (company?.companyWebsite) return company.companyWebsite;
    for (const k of ['companyWebsite', 'website', 'websiteUrl', 'url']) {
      const val = searchParams.get(k)?.trim();
      if (val) return val;
    }
    return null;
  }, [company?.companyWebsite, searchParams]);

  const appliedJobTitle = searchParams.get('jobTitle')?.trim() || null;
  const appliedJobId = searchParams.get('jobId')?.trim() || null;

  const organizationTitle = company?.companyName || 'Candidate Registration';
  const websiteInfo = useMemo(
    () => formatWebUrl(effectiveWebsite),
    [effectiveWebsite]
  );

  const companyWithDetails = useMemo(() => {
    if (!company) return null;
    return {
      ...company,
      interviewDateTime: effectiveInterview,
      companyWebsite: effectiveWebsite,
    };
  }, [company, effectiveInterview, effectiveWebsite]);

  if (successResult) {
    return (
      <SubmissionSuccess
        company={companyWithDetails}
        companyId={companyId}
        candidateName={values.fullName}
        candidateEmail={values.email}
        resume={resume}
        result={successResult}
        onReset={handleResetForm}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Company Identity Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <CompanyLogo
              companyName={company?.companyName || 'Credence TA360'}
              logoDataUri={company?.logoDataUri ?? null}
              loading={companyLoading}
              size="md"
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">
                Credence TA360 Portal
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight text-balance mt-0.5">
                {companyLoading ? 'Loading company...' : organizationTitle}
              </h1>
              {websiteInfo && (
                <div className="mt-1">
                  <a
                    href={websiteInfo.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-blue-700 hover:text-blue-800 hover:underline transition-colors"
                  >
                    <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="truncate max-w-[240px] sm:max-w-md">{websiteInfo.display}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>

        <p className="text-sm text-slate-600 mt-3.5 leading-relaxed">
          Complete your candidate profile and attach your current resume to
          register directly with the hiring team.
        </p>

        {appliedJobTitle && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-start sm:items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
              <Briefcase className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-500">Applying for</p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5 break-words">
                {appliedJobTitle}
                {appliedJobId && (
                  <span className="ml-2 text-xs font-mono font-normal text-slate-500">
                    ({appliedJobId})
                  </span>
                )}
              </p>
            </div>
          </div>
        )}

        {/* Dynamic Interview Schedule (hidden when not configured) */}
        {effectiveInterview && (
          <div className="mt-4 rounded-xl border border-blue-200/80 bg-blue-50/70 p-3.5 sm:p-4 flex items-start sm:items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-blue-100 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <Calendar className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-blue-800">
                Interview Schedule
              </p>
              <p className="text-sm sm:text-base font-semibold text-slate-900 mt-0.5 break-words">
                {effectiveInterview}
              </p>
            </div>
          </div>
        )}

        {!companyId && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5"
          >
            <AlertTriangle
              className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">Missing companyId in URL</p>
              <p className="mt-1 text-amber-800 leading-relaxed">
                Open this link with <span className="font-mono">?companyId=...</span>{' '}
                to load company branding and enable submission.
              </p>
            </div>
          </div>
        )}

        {companyId && companyNotice && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 flex items-start gap-2.5"
          >
            <AlertCircle
              className="h-4 w-4 text-slate-500 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{companyNotice}</span>
          </div>
        )}

        {!APPS_SCRIPT_ENDPOINT && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1"
          >
            <p className="font-semibold text-slate-800">
              Endpoint configuration needed
            </p>
            <p className="leading-relaxed">
              Set <span className="font-mono">VITE_APPS_SCRIPT_URL</span> in
              your deployment environment variables to connect your Google Apps
              Script backend.
            </p>
          </div>
        )}
      </div>

      {/* Registration Form Card */}
      <section
        aria-label="Candidate registration form"
        className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-8"
      >
        <div className="border-b border-slate-200 pb-5 mb-6">
          <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-900">
            Candidate Information
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            All fields marked with <span className="text-red-600">*</span> are
            required for registration.
          </p>
        </div>

        {submitBanner && (
          <div
            ref={alertRef}
            role="alert"
            className={`mb-6 rounded-xl border p-4 flex items-start gap-3 ${
              submitBanner.kind === 'duplicate'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-red-200 bg-red-50 text-red-950'
            }`}
          >
            {submitBanner.kind === 'duplicate' ? (
              <AlertTriangle
                className="h-5 w-5 text-amber-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="h-5 w-5 text-red-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 text-sm">
              <p className="font-semibold">{submitBanner.title}</p>
              <p className="mt-1 leading-relaxed opacity-90">
                {submitBanner.message}
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          <div className="pb-5 border-b border-slate-200 space-y-3">
            <ResumeUploadField
              attachment={resume}
              error={resumeError}
              disabled={isSubmitting}
              autoFillNote="Upload your resume (PDF, DOC, or DOCX) to auto-fill details below (editable). Current CTC, Expected CTC, and Notice Period remain manual."
              onSelect={(parsed) => {
                void handleResumeSelected(parsed);
              }}
              onClear={() => {
                parseAbortRef.current?.abort();
                setResume(null);
                setParseState({ status: 'idle', message: null });
                setAutoFilledFields({});
              }}
              onError={(msg) => {
                parseAbortRef.current?.abort();
                setResume(null);
                setResumeError(msg);
                setParseState({ status: 'idle', message: null });
                setAutoFilledFields({});
              }}
            />

            {parseState.status === 'parsing' && (
              <div
                role="status"
                className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 flex items-center gap-2"
              >
                <Loader2 className="h-4 w-4 animate-spin text-blue-700 shrink-0" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}

            {parseState.status === 'success' && parseState.message && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 flex items-start gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}

            {parseState.status === 'error' && parseState.message && (
              <div
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{parseState.message}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-5">
            {REGISTRATION_FIELDS.map((field) => {
              const value = values[field.id] ?? '';
              const error = fieldErrors[field.id];
              const inputId = `field-${field.id}`;
              const errorId = `${inputId}-error`;
              const helpId = `${inputId}-help`;
              const colSpanClass =
                field.span === 'full' ? 'sm:col-span-2' : 'sm:col-span-1';
              const isManualOnly = (
                MANUAL_ONLY_REGISTRATION_FIELDS as readonly string[]
              ).includes(field.id);
              const isAutoFilled = Boolean(autoFilledFields[field.id]);

              const baseInputClasses = `w-full rounded-xl border bg-white px-3.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-700/20 ${
                error
                  ? 'border-red-400 focus:border-red-500'
                  : 'border-slate-300 focus:border-blue-700'
              }`;

              return (
                <div key={field.id} className={`${colSpanClass} space-y-1.5`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor={inputId}
                      className="block text-sm font-medium text-slate-800"
                    >
                      {field.label}{' '}
                      {field.required && (
                        <>
                          <span className="text-red-600" aria-hidden="true">
                            *
                          </span>
                          <span className="sr-only"> (required)</span>
                        </>
                      )}
                    </label>
                    {isManualOnly ? (
                      <span className="text-[11px] font-medium text-slate-500 shrink-0">
                        Manual entry
                      </span>
                    ) : isAutoFilled ? (
                      <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1 shrink-0">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        <span>Auto-filled</span>
                      </span>
                    ) : null}
                  </div>

                  {field.type === 'select' ? (
                    <select
                      id={inputId}
                      name={field.payloadKey}
                      value={value}
                      required={field.required}
                      disabled={isSubmitting}
                      onChange={(e) =>
                        handleFieldChange(field, e.target.value)
                      }
                      onBlur={() => handleFieldBlur(field)}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? errorId : field.helperText ? helpId : undefined}
                      className={`${baseInputClasses} min-h-[44px] py-2.5`}
                    >
                      <option value="">{field.placeholder}</option>
                      {field.options?.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : field.type === 'textarea' ? (
                    <textarea
                      id={inputId}
                      name={field.payloadKey}
                      value={value}
                      required={field.required}
                      disabled={isSubmitting}
                      rows={3}
                      placeholder={field.placeholder}
                      maxLength={field.maxLength}
                      onChange={(e) =>
                        handleFieldChange(field, e.target.value)
                      }
                      onBlur={() => handleFieldBlur(field)}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? errorId : field.helperText ? helpId : undefined}
                      className={`${baseInputClasses} py-2.5 min-h-[96px] resize-y`}
                    />
                  ) : (
                    <input
                      id={inputId}
                      name={field.payloadKey}
                      type={field.type}
                      value={value}
                      required={field.required}
                      disabled={isSubmitting}
                      placeholder={field.placeholder}
                      autoComplete={field.autoComplete}
                      inputMode={field.inputMode}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      maxLength={field.maxLength}
                      onChange={(e) =>
                        handleFieldChange(field, e.target.value)
                      }
                      onBlur={() => handleFieldBlur(field)}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? errorId : field.helperText ? helpId : undefined}
                      className={`${baseInputClasses} min-h-[44px] py-2.5`}
                    />
                  )}

                  {error ? (
                    <p
                      id={errorId}
                      role="alert"
                      className="text-xs font-medium text-red-700 flex items-start gap-1.5"
                    >
                      <AlertCircle
                        className="h-3.5 w-3.5 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{error}</span>
                    </p>
                  ) : field.helperText ? (
                    <p id={helpId} className="text-xs text-slate-500">
                      {field.helperText}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={poolConsentGranted}
              disabled={isSubmitting}
              onChange={(e) => setPoolConsentGranted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>
              Optional: Allow authorised hiring companies on Credence TA360 to discover my profile and resume for relevant job opportunities. You can withdraw consent at any time.
            </span>
          </label>

          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-xs text-slate-500 flex items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 text-slate-400 shrink-0"
                aria-hidden="true"
              />
              <span>
                Submitted directly to {company?.companyName || 'the hiring team'} via Credence TA360.
              </span>
            </p>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-800 active:scale-[0.99] text-white text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Submitting Application...</span>
                </>
              ) : (
                <>
                  <span>Submit Registration</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
