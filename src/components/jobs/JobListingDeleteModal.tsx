import { useEffect } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import type { JobDistributionRecord } from '../../types/jobDistribution';

interface JobListingDeleteModalProps {
  job: JobDistributionRecord | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (job: JobDistributionRecord) => void;
}

export function JobListingDeleteModal({
  job,
  deleting,
  onCancel,
  onConfirm,
}: JobListingDeleteModalProps) {
  useEffect(() => {
    if (!job || deleting) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [job, deleting, onCancel]);

  if (!job) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-job-dist-title"
      onClick={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2
            id="delete-job-dist-title"
            className="font-display text-base font-semibold text-slate-900 flex items-center gap-2"
          >
            <Trash2 className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
            <span>Delete Job Listing</span>
          </h2>
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            aria-label="Close delete dialog"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-sm text-slate-600">
          <p>
            Are you sure you want to permanently delete this job listing from Job
            Distribution?
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <p className="font-semibold text-slate-900">{job.jobTitle}</p>
            <p className="text-slate-600">
              {job.companyName} · {job.location}
            </p>
            <p className="font-mono text-slate-500">{job.jobId}</p>
          </div>
          <p className="text-xs text-slate-500">
            This only removes the listing from the Job Distribution sheet. Recruiter
            requirements, candidate registrations, and performance records are not
            affected.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => onConfirm(job)}
            className="min-h-[38px] px-4 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {deleting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete Listing</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
