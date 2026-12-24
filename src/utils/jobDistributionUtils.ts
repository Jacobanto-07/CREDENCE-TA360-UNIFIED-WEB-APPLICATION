import { DEFAULT_COMPANY_ID } from '../config/registrationSchema';
import type {
  JobDistributionStatus,
  JobEmploymentType,
  JobWorkMode,
  PublicJobListing,
} from '../types/jobDistribution';
import { getCanonicalJobUrl } from './sitemapUtils';

export const JOB_EMPLOYMENT_TYPE_OPTIONS: Array<{
  value: JobEmploymentType;
  label: string;
}> = [
  { value: 'FULL_TIME', label: 'Full-time' },
  { value: 'PART_TIME', label: 'Part-time' },
  { value: 'CONTRACTOR', label: 'Contract' },
  { value: 'TEMPORARY', label: 'Temporary' },
  { value: 'INTERN', label: 'Internship' },
  { value: 'OTHER', label: 'Other' },
];

export const JOB_WORK_MODE_OPTIONS: JobWorkMode[] = ['On-site', 'Hybrid', 'Remote'];

export function getEmploymentTypeLabel(type: JobEmploymentType): string {
  return (
    JOB_EMPLOYMENT_TYPE_OPTIONS.find((item) => item.value === type)?.label ??
    'Full-time'
  );
}

export function getJobStatusBadgeClass(status: JobDistributionStatus): string {
  if (status === 'Published') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'Unpublished') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function parseSkillsList(skills: string): string[] {
  return skills
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isSafePublicUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getJobResumeDownloadUrl(
  resumeUrl: string | null | undefined,
  resumeFileId: string | null | undefined
): string {
  const id = (resumeFileId || '').trim();
  if (id && /^[A-Za-z0-9_-]{10,80}$/.test(id)) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  }
  return isSafePublicUrl(resumeUrl) ? (resumeUrl as string).trim() : '';
}

export function getPublicJobPath(slug: string): string {
  return `/jobs/${encodeURIComponent(slug.trim())}`;
}

export function getPublicJobUrl(slug: string): string {
  const path = getPublicJobPath(slug);
  if (typeof window === 'undefined') return getCanonicalJobUrl(slug);
  return new URL(path, window.location.origin).toString();
}

/**
 * Connects the Apply button to the existing TA360 candidate registration form
 * without altering any registration payload or backend validation rules.
 */
export function getJobApplyPath(job: Pick<PublicJobListing, 'companyId' | 'jobId' | 'jobTitle'>): string {
  const companyId = job.companyId?.trim() || DEFAULT_COMPANY_ID;
  const params = new URLSearchParams();
  params.set('companyId', companyId);
  if (job.jobId) params.set('jobId', job.jobId);
  if (job.jobTitle) params.set('jobTitle', job.jobTitle);
  return `/register?${params.toString()}`;
}

export function getJobApplyUrl(job: Pick<PublicJobListing, 'companyId' | 'jobId' | 'jobTitle'>): string {
  const path = getJobApplyPath(job);
  if (typeof window === 'undefined') return path;
  return new URL(path, window.location.origin).toString();
}

export function buildJobShareCaption(job: PublicJobListing): string {
  const url = getPublicJobUrl(job.slug);
  const lines = [
    `We're Hiring: ${job.jobTitle}`,
    `Company: ${job.companyName}`,
    `Location: ${job.location}${job.workMode ? ` (${job.workMode})` : ''}`,
    `Experience: ${job.experience}`,
  ];
  if (job.salary?.trim()) {
    lines.push(`Salary: ${job.salary.trim()}`);
  }
  const skillTokens = parseSkillsList(job.skills);
  if (skillTokens.length > 0) {
    lines.push(`Skills: ${skillTokens.slice(0, 8).join(', ')}`);
  }
  lines.push('');
  lines.push(`View details & apply: ${url}`);
  return lines.join('\n');
}

export function buildExternalShareLinks(job: PublicJobListing): {
  linkedIn: string;
  whatsApp: string;
  xTwitter: string;
  email: string;
  richResultsTest: string;
} {
  const url = getPublicJobUrl(job.slug);
  const caption = buildJobShareCaption(job);
  const shortLine = `${job.jobTitle} at ${job.companyName} (${job.location}) — Apply now`;

  return {
    linkedIn: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
    whatsApp: `https://wa.me/?text=${encodeURIComponent(caption)}`,
    xTwitter: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shortLine)}&url=${encodeURIComponent(url)}`,
    email: `mailto:?subject=${encodeURIComponent(`${job.jobTitle} — ${job.companyName}`)}&body=${encodeURIComponent(caption)}`,
    richResultsTest: `https://search.google.com/test/rich-results?url=${encodeURIComponent(url)}`,
  };
}

export function buildJobMetaDescription(job: PublicJobListing): string {
  const salaryBit = job.salary?.trim() ? ` Salary: ${job.salary.trim()}.` : '';
  const summary = `Apply for ${job.jobTitle} at ${job.companyName} in ${job.location} (${job.experience} experience).${salaryBit} Submit your application online.`;
  if (summary.length <= 160) return summary;
  return `${summary.slice(0, 157).trimEnd()}...`;
}

export function formatJobDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const trimmed = isoOrDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return trimmed;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Safely parses unambiguous salary strings into a Schema.org MonetaryAmount.
 * Returns null if the string cannot be cleanly mapped (never invents figures).
 */
export function parseSalaryToSchema(salaryText: string | undefined): Record<string, unknown> | null {
  const raw = (salaryText ?? '').trim();
  if (!raw) return null;

  const isInr = /₹|\bINR\b|\bRs\.?\b|\bLPA\b|\blakh/i.test(raw);
  const isUsd = /\$|\bUSD\b/i.test(raw);
  const isGbp = /£|\bGBP\b/i.test(raw);
  const isEur = /€|\bEUR\b/i.test(raw);

  const currency = isInr ? 'INR' : isUsd ? 'USD' : isGbp ? 'GBP' : isEur ? 'EUR' : '';
  if (!currency) return null;

  const isLpa = /\bLPA\b|\blakhs?\b/i.test(raw);
  const isMonth = /\bmonth|\/mo|\bpm\b/i.test(raw);
  const isHour = /\bhour|\/hr|\bph\b/i.test(raw);
  const unitText = isHour ? 'HOUR' : isMonth ? 'MONTH' : 'YEAR';

  const matches = raw.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!matches || matches.length === 0) return null;

  const numbers = matches
    .map((m) => Number(m.replace(/,/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (numbers.length === 0) return null;

  const multiplier = isLpa ? 100000 : 1;
  const minVal = Math.round(numbers[0] * multiplier);
  const maxVal = numbers.length >= 2 ? Math.round(numbers[1] * multiplier) : null;

  if (maxVal !== null && maxVal < minVal) {
    return null;
  }

  return {
    '@type': 'MonetaryAmount',
    currency,
    value:
      maxVal !== null && maxVal !== minVal
        ? {
            '@type': 'QuantitativeValue',
            minValue: minVal,
            maxValue: maxVal,
            unitText,
          }
        : {
            '@type': 'QuantitativeValue',
            value: minVal,
            unitText,
          },
  };
}

function escapeHtmlForJsonLd(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatPlainTextDescriptionToHtml(description: string): string {
  const blocks = description
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return `<p>${escapeHtmlForJsonLd(description.trim())}</p>`;
  }

  return blocks
    .map((block) => {
      const lines = block
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const isBulletBlock = lines.every((l) => /^[-*•]\s+/.test(l));
      if (isBulletBlock) {
        const items = lines
          .map((l) => `<li>${escapeHtmlForJsonLd(l.replace(/^[-*•]\s+/, ''))}</li>`)
          .join('');
        return `<ul>${items}</ul>`;
      }
      return `<p>${lines.map(escapeHtmlForJsonLd).join('<br />')}</p>`;
    })
    .join('\n');
}

export function buildJobPostingJsonLd(
  job: PublicJobListing,
  canonicalUrl: string
): Record<string, unknown> {
  const datePosted = job.publishedAt || job.updatedAt || new Date().toISOString();
  const skillsList = parseSkillsList(job.skills);
  const localityParts = job.location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const hiringOrganization: Record<string, unknown> = {
    '@type': 'Organization',
    name: job.companyName,
  };
  if (isSafePublicUrl(job.companyWebsite)) {
    hiringOrganization.sameAs = job.companyWebsite;
  }

  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: job.jobTitle,
    description: formatPlainTextDescriptionToHtml(job.jobDescription),
    identifier: {
      '@type': 'PropertyValue',
      name: job.companyName,
      value: job.jobId,
    },
    datePosted,
    employmentType: job.employmentType || 'FULL_TIME',
    hiringOrganization,
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: localityParts[0] || job.location,
        ...(localityParts.length > 1
          ? { addressRegion: localityParts[1] }
          : {}),
      },
    },
    directApply: true,
    url: canonicalUrl,
  };

  if (job.workMode === 'Remote') {
    schema.jobLocationType = 'TELECOMMUTE';
  }

  if (job.validThrough && /^\d{4}-\d{2}-\d{2}$/.test(job.validThrough)) {
    schema.validThrough = `${job.validThrough}T23:59:59Z`;
  }

  if (skillsList.length > 0) {
    schema.skills = skillsList.join(', ');
  }

  const baseSalary = parseSalaryToSchema(job.salary);
  if (baseSalary) {
    schema.baseSalary = baseSalary;
  }

  return schema;
}

/**
 * Serializes JSON-LD safely for embedding inside a <script type="application/ld+json"> tag.
 * Escapes `<`, `>`, `&`, and line separators to prevent script breakout.
 */
export function serializeJsonLdSafely(data: Record<string, unknown>): string {
  return JSON.stringify(data, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}
