import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Mail,
  MessageCircle,
  Share2,
  X,
} from 'lucide-react';
import type { JobDistributionRecord } from '../../types/jobDistribution';
import {
  buildExternalShareLinks,
  buildJobPostingJsonLd,
  buildJobShareCaption,
  copyTextToClipboard,
  getPublicJobUrl,
} from '../../utils/jobDistributionUtils';

interface JobDistributionShareModalProps {
  job: JobDistributionRecord | null;
  onClose: () => void;
}

type CopyTarget = 'none' | 'url' | 'caption' | 'schema';

export function JobDistributionShareModal({
  job,
  onClose,
}: JobDistributionShareModalProps) {
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget>('none');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopiedTarget('none');
  }, [job?.jobId]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!job) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [job, onClose]);

  const publicUrl = useMemo(() => (job ? getPublicJobUrl(job.slug) : ''), [job]);
  const caption = useMemo(() => (job ? buildJobShareCaption(job) : ''), [job]);
  const shareLinks = useMemo(
    () => (job ? buildExternalShareLinks(job) : null),
    [job]
  );

  if (!job || !shareLinks) return null;

  async function handleCopy(target: CopyTarget, value: string) {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopiedTarget(target);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopiedTarget('none');
    }, 2200);
  }

  function handleCopySchema() {
    if (!job) return;
    const schema = buildJobPostingJsonLd(job, publicUrl);
    void handleCopy('schema', JSON.stringify(schema, null, 2));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-job-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="share-job-modal-title"
              className="font-display text-base font-semibold text-slate-900 flex items-center gap-2"
            >
              <Share2 className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
              <span>Share Job Listing</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {job.jobTitle} · {job.companyName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {job.status !== 'Published' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              This listing is currently <strong>{job.status}</strong>. Publish it
              before sharing — unpublished links will not be visible to candidates
              or search engines.
            </div>
          )}

          {/* Public Job URL */}
          <div className="space-y-1.5">
            <label
              htmlFor="share-job-public-url"
              className="block text-xs font-semibold text-slate-700"
            >
              Public Job Page URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="share-job-public-url"
                type="text"
                readOnly
                value={publicUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy('url', publicUrl)}
                  className={`min-h-[40px] px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    copiedTarget === 'url'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  {copiedTarget === 'url' ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy URL</span>
                    </>
                  )}
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>Open</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          {/* Quick Share Platforms */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Share to Social &amp; Messaging
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <a
                href={shareLinks.linkedIn}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-1.5"
              >
                <span>LinkedIn</span>
                <ExternalLink className="h-3 w-3 text-slate-400" aria-hidden="true" />
              </a>
              <a
                href={shareLinks.whatsApp}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-1.5"
              >
                <MessageCircle className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
              <a
                href={shareLinks.xTwitter}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-1.5"
              >
                <span>X / Twitter</span>
                <ExternalLink className="h-3 w-3 text-slate-400" aria-hidden="true" />
              </a>
              <a
                href={shareLinks.email}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-1.5"
              >
                <Mail className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Email</span>
              </a>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              For <strong>Naukri</strong>, <strong>Indeed</strong>, and other job
              portals, copy the link or post text below and paste it manually into
              your employer posting. Listings are not automatically published to
              third-party portals.
            </p>
          </div>

          {/* Ready-to-Paste Post Text */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="share-job-caption"
                className="block text-xs font-semibold text-slate-700"
              >
                Ready-to-Paste Job Post Text
              </label>
              <button
                type="button"
                onClick={() => void handleCopy('caption', caption)}
                className={`min-h-[30px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1 ${
                  copiedTarget === 'caption'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                {copiedTarget === 'caption' ? (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Copied Text</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy Text</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              id="share-job-caption"
              readOnly
              rows={6}
              value={caption}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs text-slate-800 font-mono leading-relaxed resize-y focus:outline-none"
            />
          </div>

          {/* Google JobPosting SEO Check */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800">
                Google JobPosting Structured Data
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Published pages automatically include Schema.org JobPosting JSON-LD
                for search engine eligibility.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopySchema}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                  copiedTarget === 'schema'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                {copiedTarget === 'schema' ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedTarget === 'schema' ? 'Copied' : 'Copy JSON-LD'}</span>
              </button>
              <a
                href={shareLinks.richResultsTest}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>Test</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
