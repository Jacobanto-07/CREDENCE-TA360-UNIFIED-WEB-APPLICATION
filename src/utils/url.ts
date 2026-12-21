import { DEFAULT_COMPANY_ID } from '../config/registrationSchema';

export interface FormattedWebUrl {
  href: string;
  display: string;
}

/**
 * Generates the exact relative path for the public candidate registration portal.
 */
export function getCandidateRegistrationPath(companyId: string = DEFAULT_COMPANY_ID): string {
  return `/?companyId=${encodeURIComponent(companyId)}`;
}

/**
 * Generates the full shareable URL for the public candidate registration portal.
 */
export function getCandidateRegistrationUrl(companyId: string = DEFAULT_COMPANY_ID): string {
  const path = getCandidateRegistrationPath(companyId);
  if (typeof window === 'undefined') {
    return path;
  }
  return new URL(path, window.location.origin).toString();
}

/**
 * Normalizes a website address into an absolute HTTPS URL and a clean display label.
 * Returns null if the provided input is empty or invalid.
 */
export function formatWebUrl(rawUrl: string | null | undefined): FormattedWebUrl | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const display = trimmed.replace(/^https?:\/\//i, '').replace(/\/$/, '');

  return { href, display };
}
