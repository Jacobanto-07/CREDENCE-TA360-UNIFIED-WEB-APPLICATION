export const DEFAULT_SEO_TITLE = 'Candidate Registration | Credence TA360';
export const DEFAULT_SEO_DESCRIPTION =
  'Mobile-friendly standalone candidate registration portal for Credence TA360.';
const JSON_LD_SCRIPT_ID = 'ta360-jobposting-jsonld';

export function upsertMetaTag(
  attr: 'name' | 'property',
  key: string,
  content: string
): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export function removeCanonicalAndStructuredSeo(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(JSON_LD_SCRIPT_ID)?.remove();
  document.querySelector('link[rel="canonical"]')?.remove();
  document.querySelector('meta[property="og:url"]')?.remove();
  document.querySelector('meta[property="og:site_name"]')?.remove();
  document.querySelector('meta[name="twitter:title"]')?.remove();
  document.querySelector('meta[name="twitter:description"]')?.remove();
}

export function applyNoindexSeo(
  title: string = DEFAULT_SEO_TITLE,
  description: string = DEFAULT_SEO_DESCRIPTION
): void {
  if (typeof document === 'undefined') return;
  removeCanonicalAndStructuredSeo();
  document.title = title;
  upsertMetaTag('name', 'robots', 'noindex, nofollow');
  upsertMetaTag('name', 'description', description);
  upsertMetaTag('property', 'og:title', title);
  upsertMetaTag('property', 'og:description', description);
  upsertMetaTag('property', 'og:type', 'website');
}
