export const CANONICAL_SITE_ORIGIN = 'https://ta360.credencebrightlabs.in';

export const WORKER_BUILD_CONFIG_PATH = '/__ta360_worker_env.json';

export const DEFAULT_SEO_TITLE = 'Candidate Registration | Credence TA360';
export const DEFAULT_SEO_DESCRIPTION =
  'Mobile-friendly standalone candidate registration portal for Credence TA360.';

export const PUBLIC_JOB_ROUTE_REGEX = /^\/jobs\/([^/?#]+)\/?$/;

export interface PublicJobSitemapEntry {
  slug?: string | null;
  status?: string | null;
  publishedAt?: string | null;
  updatedAt?: string | null;
  validThrough?: string | null;
}

export const ROBOTS_TXT_CONTENT = [
  'User-agent: *',
  'Allow: /jobs/',
  'Disallow: /admin',
  'Disallow: /admin/',
  'Disallow: /recruiter',
  'Disallow: /recruiter/',
  'Disallow: /login',
  'Disallow: /unauthorized',
  'Disallow: /register',
  'Disallow: /register/',
  'Disallow: /api/',
  '',
  `Sitemap: ${CANONICAL_SITE_ORIGIN}/sitemap.xml`,
  '',
].join('\n');

export function extractPublicJobSlug(pathname: string): string | null {
  const cleanPath = String(pathname || '').split('?')[0].split('#')[0];
  const match = PUBLIC_JOB_ROUTE_REGEX.exec(cleanPath);
  if (!match || !match[1]) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return match[1].trim() || null;
  }
}

export function isPublicJobPath(pathname: string): boolean {
  return extractPublicJobSlug(pathname) !== null;
}

export function getCanonicalJobUrl(
  slug: string,
  origin: string = CANONICAL_SITE_ORIGIN
): string {
  const base = origin.replace(/\/+$/, '');
  return `${base}/jobs/${encodeURIComponent(slug.trim())}`;
}

export function getTodayIsoDateInTimeZone(
  referenceDate: Date = new Date(),
  timeZone: string = 'Asia/Kolkata'
): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const formatted = formatter.format(referenceDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fall back to UTC date below
  }
  return referenceDate.toISOString().slice(0, 10);
}

function isValidIsoDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isJobExpired(
  validThrough?: string | null,
  referenceDate: Date = new Date()
): boolean {
  const cleaned = String(validThrough ?? '').trim();
  if (!cleaned || !isValidIsoDateString(cleaned)) {
    return false;
  }
  const todayIso = getTodayIsoDateInTimeZone(referenceDate);
  return cleaned < todayIso;
}

export function isPublicJobIndexable(
  job: PublicJobSitemapEntry | null | undefined,
  referenceDate: Date = new Date()
): boolean {
  if (!job) return false;
  const slug = String(job.slug ?? '').trim();
  if (!slug || slug.includes('/') || slug.includes('?') || slug.includes('#')) {
    return false;
  }
  const rawStatus = job.status == null ? '' : String(job.status).trim();
  if (rawStatus && rawStatus !== 'Published') {
    return false;
  }
  if (isJobExpired(job.validThrough, referenceDate)) {
    return false;
  }
  return true;
}

export function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatLastModIso(
  updatedAt?: string | null,
  publishedAt?: string | null
): string | null {
  const raw = String(updatedAt || publishedAt || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && isValidIsoDateString(raw)) {
    return raw;
  }
  const timestamp = Date.parse(raw);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp).toISOString();
}

export function buildJobSitemapXml(
  jobs: PublicJobSitemapEntry[],
  origin: string = CANONICAL_SITE_ORIGIN,
  referenceDate: Date = new Date()
): string {
  const seenSlugs = new Set<string>();
  const activeJobs: Array<{
    loc: string;
    lastmod: string | null;
    sortMs: number;
  }> = [];

  for (const job of jobs) {
    if (!isPublicJobIndexable(job, referenceDate)) {
      continue;
    }
    const slug = String(job.slug ?? '').trim();
    const dedupeKey = slug.toLowerCase();
    if (seenSlugs.has(dedupeKey)) {
      continue;
    }
    seenSlugs.add(dedupeKey);

    const loc = getCanonicalJobUrl(slug, origin);
    const lastmod = formatLastModIso(job.updatedAt, job.publishedAt);
    const sortMs = Date.parse(String(job.updatedAt || job.publishedAt || '')) || 0;
    activeJobs.push({ loc, lastmod, sortMs });
  }

  activeJobs.sort((a, b) => b.sortMs - a.sortMs);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];

  for (const entry of activeJobs) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    if (entry.lastmod) {
      lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    }
    lines.push('    <changefreq>daily</changefreq>');
    lines.push('    <priority>0.8</priority>');
    lines.push('  </url>');
  }

  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}

export function isStaticAssetPath(pathname: string): boolean {
  if (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/node_modules/') ||
    pathname.startsWith('/@')
  ) {
    return true;
  }
  return /\.(js|mjs|ts|tsx|jsx|css|png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|map|json|txt|xml)$/i.test(
    pathname
  );
}

export function rewriteHtmlForPublicJob(
  html: string,
  slug: string,
  origin: string = CANONICAL_SITE_ORIGIN
): string {
  const canonicalUrl = getCanonicalJobUrl(slug, origin);
  let output = html.replace(
    /<meta\s+name=["']robots["']\s+content=["'][^"']*["']\s*\/?>/i,
    '<meta name="robots" content="index, follow" />'
  );
  if (!/<link\s+rel=["']canonical["']/i.test(output)) {
    output = output.replace(
      '</head>',
      `  <link rel="canonical" href="${escapeXml(canonicalUrl)}" />\n  </head>`
    );
  }
  return output;
}

