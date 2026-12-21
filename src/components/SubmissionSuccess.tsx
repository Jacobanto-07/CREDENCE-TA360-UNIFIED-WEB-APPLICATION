import { CheckCircle2, ExternalLink, RotateCcw } from 'lucide-react';
import type {
  CompanyDetails,
  RegistrationSuccessResult,
  ResumeAttachment,
} from '../types/registration';
import { formatFileSize } from '../utils/fileValidation';

interface SubmissionSuccessProps {
  company: CompanyDetails | null;
  companyId: string;
  candidateName: string;
  candidateEmail: string;
  resume: ResumeAttachment | null;
  result: RegistrationSuccessResult;
  onReset: () => void;
}

export function SubmissionSuccess({
  company,
  companyId,
  candidateName,
  candidateEmail,
  resume,
  result,
  onReset,
}: SubmissionSuccessProps) {
  const organizationLabel = company?.companyName || companyId || 'Credence TA360';

  return (
    <section
      aria-live="polite"
      className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 max-w-2xl mx-auto"
    >
      <div className="flex items-start gap-4">
        <div className="h-12 w-12 shrink-0 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-emerald-700">
            Registration Confirmed
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 mt-1 text-balance">
            Application received by {organizationLabel}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 mt-2 leading-relaxed">
            {result.message}
          </p>
        </div>
      </div>

      <dl className="mt-8 border-t border-slate-200 divide-y divide-slate-200 text-sm">
        <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
          <dt className="text-slate-500">Candidate Name</dt>
          <dd className="font-medium text-slate-900">{candidateName}</dd>
        </div>
        <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
          <dt className="text-slate-500">Email Address</dt>
          <dd className="font-medium text-slate-900 break-all">{candidateEmail}</dd>
        </div>
        <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
          <dt className="text-slate-500">Organization</dt>
          <dd className="font-medium text-slate-900">{organizationLabel}</dd>
        </div>

        {resume && (
          <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-slate-500">Uploaded Resume</dt>
            <dd className="font-medium text-slate-900 font-mono text-xs sm:text-sm tabular-nums">
              {resume.fileName} ({formatFileSize(resume.sizeBytes)})
            </dd>
          </div>
        )}
        {company?.interviewDateTime && (
          <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-slate-500">Interview Schedule</dt>
            <dd className="font-medium text-slate-900">{company.interviewDateTime}</dd>
          </div>
        )}
        {company?.companyWebsite && (
          <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-slate-500">Company Website</dt>
            <dd className="font-medium text-slate-900">
              <a
                href={
                  /^https?:\/\//i.test(company.companyWebsite.trim())
                    ? company.companyWebsite.trim()
                    : `https://${company.companyWebsite.trim()}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1.5"
              >
                <span>
                  {company.companyWebsite
                    .trim()
                    .replace(/^https?:\/\//i, '')
                    .replace(/\/$/, '')}
                </span>
                <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
              </a>
            </dd>
          </div>
        )}
        {result.candidateId && (
          <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-slate-500">Reference ID</dt>
            <dd className="font-mono font-medium text-slate-900 tabular-nums">
              {result.candidateId}
            </dd>
          </div>
        )}
      </dl>

      <div className="mt-8 pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="text-xs text-slate-500">
          Need to register another candidate for this organization?
        </p>
        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>Submit Another Application</span>
        </button>
      </div>
    </section>
  );
}
