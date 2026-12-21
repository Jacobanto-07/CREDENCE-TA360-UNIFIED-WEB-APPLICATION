import { useEffect, useState } from 'react';
import { Check, Copy, FileText, X } from 'lucide-react';
import type { HiringRequirement } from '../../types/tracker';
import { copyTextToClipboard } from '../../utils/clipboard';

interface JobDescriptionModalProps {
  requirement: HiringRequirement | null;
  onClose: () => void;
}

export function JobDescriptionModal({
  requirement,
  onClose,
}: JobDescriptionModalProps) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  useEffect(() => {
    setCopyStatus('idle');
  }, [requirement?.requirementId]);

  useEffect(() => {
    if (!requirement) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [requirement, onClose]);

  if (!requirement) return null;

  const jdText = (requirement.jobDescription || '').trim();

  async function handleCopyJd() {
    if (!jdText) return;
    const ok = await copyTextToClipboard(jdText);
    setCopyStatus(ok ? 'copied' : 'error');
    window.setTimeout(() => {
      setCopyStatus('idle');
    }, 2200);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jd-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
              <span>Job Posting ID: {requirement.requirementId}</span>
              {requirement.jdSource && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {requirement.jdSource === 'AI' ? 'AI-Generated JD' : 'Manual JD'}
                  </span>
                </>
              )}
            </div>
            <h2
              id="jd-modal-title"
              className="font-display text-lg font-semibold text-slate-900 mt-0.5 truncate"
            >
              {requirement.jobTitle}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {[
                requirement.companyName,
                requirement.department,
                requirement.location,
                requirement.experience ? `${requirement.experience} exp` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close job description"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {requirement.skills && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <span className="font-medium text-slate-900">Key Skills: </span>
              <span>{requirement.skills}</span>
            </div>
          )}

          {jdText ? (
            <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-800 leading-relaxed whitespace-pre-wrap font-sans">
              {jdText}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
              <FileText className="h-5 w-5 text-slate-400 mx-auto mb-2" aria-hidden="true" />
              No Job Description has been saved for this requirement yet.
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            {jdText ? `${jdText.length.toLocaleString()} characters` : 'No JD content'}
          </span>
          <div className="flex items-center gap-2">
            {jdText && (
              <button
                type="button"
                onClick={() => void handleCopyJd()}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  copyStatus === 'copied'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : copyStatus === 'error'
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-blue-700 bg-blue-700 hover:bg-blue-800 text-white'
                }`}
              >
                {copyStatus === 'copied' ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {copyStatus === 'copied'
                    ? 'Copied JD'
                    : copyStatus === 'error'
                      ? 'Copy Failed'
                      : 'Copy JD'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
