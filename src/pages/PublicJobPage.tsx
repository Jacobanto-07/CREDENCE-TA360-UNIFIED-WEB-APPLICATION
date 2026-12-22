import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Banknote,
  Briefcase,
  Building2,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchPublicJobListing,
  isJobDistributionNotDeployedError,
} from '../services/jobDistributionApi';
import type { PublicJobListing } from '../types/jobDistribution';
import {
  buildJobMetaDescription,
  buildJobPostingJsonLd,
  copyTextToClipboard,
  formatJobDate,
  getEmploymentTypeLabel,
  getJobApplyPath,
  getPublicJobUrl,
  isSafePublicUrl,
  parseSkillsList,
  serializeJsonLdSafely,
} from '../utils/jobDistributionUtils';

const JSON_LD_SCRIPT_ID = 'ta360-jobposting-jsonld';
const DEFAULT_TITLE = 'Candidate Registration | Credence TA360';
const DEFAULT_DESCRIPTION =
  'Mobile-friendly standalone candidate registration portal for Credence TA360.';

function upsertMetaTag(
  attr: 'name' | 'property',
  key: string,
  content: string
): void {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  let el = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function removeDynamicSeoNodes(): void {
  document.getElementById(JSON_LD_SCRIPT_ID)?.remove();
  document.querySelector('link[rel="canonical"]')?.remove();
  document.querySelector('meta[name="robots"]')?.remove();
  document.querySelector('meta[property="og:url"]')?.remove();
  document.querySelector('meta[property="og:site_name"]')?.remove();
  document.querySelector('meta[name="twitter:title"]')?.remove();
  document.querySelector('meta[name="twitter:description"]')?.remove();
  document.title = DEFAULT_TITLE;
  upsertMetaTag('name', 'description', DEFAULT_DESCRIPTION);
  upsertMetaTag('property', 'og:title', DEFAULT_TITLE);
  upsertMetaTag('property', 'og:description', DEFAULT_DESCRIPTION);
  upsertMetaTag('property', 'og:type', 'website');
}

function renderDescriptionBlocks(description: string) {
  const blocks = description
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return blocks.map((block, blockIdx) => {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const isBulletList = lines.length > 0 && lines.every((l) => /^[-*•]\s+/.test(l));

    if (isBulletList) {
      return (
        <ul key={blockIdx} className="list-disc pl-5 space-y-1.5 text-slate-700 leading-relaxed">
          {lines.map((line, lineIdx) => (
            <li key={lineIdx}>{line.replace(/^[-*•]\s+/, '')}</li>
          ))}
        </ul>
      );
    }

    const isShortHeading =
      lines.length === 1 &&
      lines[0].length <= 64 &&
      !/[.!?]$/.test(lines[0]) &&
      !lines[0].startsWith('-');

    if (isShortHeading) {
      return (
        <h3
          key={blockIdx}
          className="font-display text-base font-semibold text-slate-900 pt-2"
        >
          {lines[0]}
        </h3>
      );
    }

    return (
      <p key={blockIdx} className="text-slate-700 leading-relaxed whitespace-pre-line">
        {lines.join('\n')}
      </p>
    );
  });
}

export function PublicJobPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [job, setJob] = useState<PublicJobListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      removeDynamicSeoNodes();
    };
  }, []);

  useEffect(() => {
    if (!slug.trim()) {
      setJob(null);
      setErrorMessage('Job listing link is invalid.');
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setErrorMessage(null);
    setJob(null);

    fetchPublicJobListing(slug)
      .then((loaded) => {
        if (!active) return;
        setJob(loaded);
      })
      .catch((err) => {
        if (!active) return;
        if (isJobDistributionNotDeployedError(err)) {
          setErrorMessage(
            'This job board is being configured. Please check back shortly.'
          );
        } else {
          setErrorMessage(
            'This job listing is no longer accepting applications or could not be found.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!job) {
      if (!loading) {
        document.title = 'Job Not Available | Credence TA360';
        upsertMetaTag('name', 'robots', 'noindex, nofollow');
        document.getElementById(JSON_LD_SCRIPT_ID)?.remove();
      }
      return;
    }

    const canonicalUrl = getPublicJobUrl(job.slug);
    const pageTitle = `${job.jobTitle} at ${job.companyName} — ${job.location} | Credence TA360`;
    const metaDescription = buildJobMetaDescription(job);

    document.title = pageTitle;
    upsertMetaTag('name', 'description', metaDescription);
    upsertMetaTag('name', 'robots', 'index, follow');
    upsertMetaTag('property', 'og:type', 'website');
    upsertMetaTag('property', 'og:title', pageTitle);
    upsertMetaTag('property', 'og:description', metaDescription);
    upsertMetaTag('property', 'og:url', canonicalUrl);
    upsertMetaTag('property', 'og:site_name', 'Credence TA360');
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', pageTitle);
    upsertMetaTag('name', 'twitter:description', metaDescription);
    upsertCanonicalLink(canonicalUrl);

    const jsonLdData = buildJobPostingJsonLd(job, canonicalUrl);
    let scriptEl = document.getElementById(JSON_LD_SCRIPT_ID) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = JSON_LD_SCRIPT_ID;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }
    scriptEl.textContent = serializeJsonLdSafely(jsonLdData);
  }, [job, loading]);

  const skillsList = useMemo(() => (job ? parseSkillsList(job.skills) : []), [job]);
  const applyPath = useMemo(() => (job ? getJobApplyPath(job) : ''), [job]);

  async function handleCopyLink() {
    if (!job) return;
    const ok = await copyTextToClipboard(getPublicJobUrl(job.slug));
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <span className="font-display text-sm sm:text-base font-bold text-slate-900 tracking-tight truncate">
            {job?.companyName || 'Credence TA360'}
          </span>
          {job && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  copied
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Copy Link</span>
                  </>
                )}
              </button>
              <Link
                to={applyPath}
                className="hidden sm:inline-flex min-h-[34px] px-3.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold items-center gap-1.5 whitespace-nowrap"
              >
                <span>Apply Now</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10 pb-28 sm:pb-12">
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">Loading job details...</p>
          </div>
        ) : !job ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center space-y-4">
            <div className="h-12 w-12 mx-auto rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
              <Briefcase className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-xl font-semibold text-slate-900">
                Job Listing Unavailable
              </h1>
              <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
                {errorMessage ||
                  'This job listing is no longer accepting applications or could not be found.'}
              </p>
            </div>
          </div>
        ) : (
          <article className="space-y-5">
            {/* Hero Job Card */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-8 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>{job.companyName}</span>
                  </span>
                  {isSafePublicUrl(job.companyWebsite) && (
                    <a
                      href={job.companyWebsite}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                    >
                      <span>Website</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                  {job.jobTitle}
                </h1>
              </div>

              {/* Key Facts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <MapPin className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="text-slate-800">
                    {job.location}
                    {job.workMode ? ` (${job.workMode})` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <Briefcase className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="text-slate-800">
                    {getEmploymentTypeLabel(job.employmentType)}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <Clock className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="text-slate-800">{job.experience}</span>
                </div>
                {job.salary && (
                  <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                    <Banknote className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <span className="text-slate-800">{job.salary}</span>
                  </div>
                )}
              </div>

              {/* Dates */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Posted: {formatJobDate(job.publishedAt || job.updatedAt)}</span>
                </span>
                {job.validThrough && (
                  <span>Apply before: {formatJobDate(job.validThrough)}</span>
                )}
                <span className="font-mono text-slate-400">Ref: {job.jobId}</span>
              </div>

              {/* Desktop Primary Apply CTA */}
              <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-3">
                <Link
                  to={applyPath}
                  className="w-full sm:w-auto min-h-[46px] px-7 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>Apply for this Role</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <p className="text-xs text-slate-500 inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>Applies via the official Credence TA360 registration form.</span>
                </p>
              </div>
            </section>

            {/* Skills */}
            {skillsList.length > 0 && (
              <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-3">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Required Skills
                </h2>
                <div className="flex flex-wrap gap-2">
                  {skillsList.map((skill, idx) => (
                    <span
                      key={`${skill}-${idx}`}
                      className="px-3 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-800"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Job Description */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-8 space-y-4">
              <h2 className="font-display text-lg font-semibold text-slate-900 border-b border-slate-200 pb-3">
                Job Description
              </h2>
              <div className="space-y-3 text-sm sm:text-[15px]">
                {renderDescriptionBlocks(job.jobDescription)}
              </div>

              <div className="pt-5 mt-5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Interested in this position at {job.companyName}?
                </p>
                <Link
                  to={applyPath}
                  className="w-full sm:w-auto min-h-[44px] px-6 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>Apply Now</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </section>
          </article>
        )}
      </main>

      {/* Sticky Mobile Apply Bar */}
      {job && (
        <div className="sm:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur border-t border-slate-200 p-3 z-20">
          <Link
            to={applyPath}
            className="w-full min-h-[46px] px-5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <span>Apply Now</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      )}

      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Credence TA360 Careers</span>
          <span>Secure Candidate Application</span>
        </div>
      </footer>
    </div>
  );
}
