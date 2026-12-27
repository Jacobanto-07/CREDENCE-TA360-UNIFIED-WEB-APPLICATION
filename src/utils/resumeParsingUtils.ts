import type { CandidateFormValues } from '../types/registration';

/**
 * Fields that MUST NEVER be auto-filled from resume parsing.
 * Candidates must always enter these values manually.
 */
export const MANUAL_ONLY_REGISTRATION_FIELDS = [
  'currentCtc',
  'expectedCtc',
  'noticePeriod',
] as const;

export const ALLOWED_AUTOFILL_FIELDS = [
  'fullName',
  'phone',
  'email',
  'totalExperience',
  'currentDesignation',
  'currentCompany',
] as const;

export type AllowedAutofillField = (typeof ALLOWED_AUTOFILL_FIELDS)[number];
export type ManualOnlyField = (typeof MANUAL_ONLY_REGISTRATION_FIELDS)[number];

const FORBIDDEN_KEY_PATTERN =
  /(ctc|salary|compensation|remuneration|package|pay|expected|notice|availability|joining)/i;

export interface ParsedResumeFields {
  fullName?: string;
  phone?: string;
  email?: string;
  totalExperience?: string;
  currentDesignation?: string;
  currentCompany?: string;
}

export interface ParsedResumeSummary {
  location?: string;
  education?: string;
  skills?: string[];
  previousCompanies?: string[];
}

export interface ParsedResumeResult {
  fields: ParsedResumeFields;
  summary: ParsedResumeSummary;
}

function cleanText(value: unknown, maxLength: number): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function normalizePhone(raw: unknown): string {
  const cleaned = cleanText(raw, 28).replace(/[^\d+\s()-]/g, '').trim();
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return cleaned.slice(0, 20);
}

function normalizeEmail(raw: unknown): string {
  const cleaned = cleanText(raw, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned) ? cleaned : '';
}

function normalizeExperience(raw: unknown): string {
  const cleaned = cleanText(raw, 40);
  if (!cleaned) return '';
  if (/fresher|entry[\s-]?level/i.test(cleaned)) return '0';
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return '';
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num < 0 || num > 50) return '';
  // Round to nearest 0.5 step to match registration input constraints
  const rounded = Math.round(num * 2) / 2;
  return String(rounded);
}

function normalizeName(raw: unknown): string {
  const cleaned = cleanText(raw, 100);
  if (cleaned.length < 2) return '';
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ\s.'-]{1,99}$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function normalizeStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const cleaned = cleanText(item, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/**
 * Strictly allowlists safe candidate registration fields from parsed resume JSON.
 * Any compensation, CTC, salary, or notice period keys are always dropped.
 */
export function sanitizeParsedResumeFields(raw: unknown): ParsedResumeFields {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const source = raw as Record<string, unknown>;
  const safe: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(source)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) {
      continue;
    }
    if ((ALLOWED_AUTOFILL_FIELDS as readonly string[]).includes(key)) {
      safe[key] = value;
    }
  }

  const result: ParsedResumeFields = {};

  const fullName = normalizeName(safe.fullName);
  if (fullName) result.fullName = fullName;

  const phone = normalizePhone(safe.phone);
  if (phone) result.phone = phone;

  const email = normalizeEmail(safe.email);
  if (email) result.email = email;

  const totalExperience = normalizeExperience(safe.totalExperience);
  if (totalExperience) result.totalExperience = totalExperience;

  const currentDesignation = cleanText(safe.currentDesignation, 120);
  if (currentDesignation.length >= 2) {
    result.currentDesignation = currentDesignation;
  }

  const currentCompany = cleanText(safe.currentCompany, 120);
  if (currentCompany.length >= 2) {
    result.currentCompany = currentCompany;
  }

  return result;
}

export function sanitizeParsedResumeSummary(raw: unknown): ParsedResumeSummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const source = raw as Record<string, unknown>;
  const summary: ParsedResumeSummary = {};

  const location = cleanText(source.location, 120);
  if (location) summary.location = location;

  const education = cleanText(source.education, 180);
  if (education) summary.education = education;

  const skills = normalizeStringList(source.skills, 12, 60);
  if (skills.length > 0) summary.skills = skills;

  const previousCompanies = normalizeStringList(source.previousCompanies, 6, 80);
  if (previousCompanies.length > 0) summary.previousCompanies = previousCompanies;

  return summary;
}

/**
 * Merges sanitized parsed resume fields into registration form values while
 * strictly preserving manual-only fields (`currentCtc`, `expectedCtc`, `noticePeriod`).
 */
export function mergeParsedFieldsIntoForm(
  currentValues: CandidateFormValues,
  rawParsed: unknown
): { nextValues: CandidateFormValues; populatedFields: AllowedAutofillField[] } {
  const sanitized = sanitizeParsedResumeFields(rawParsed);
  const nextValues: CandidateFormValues = { ...currentValues };
  const populatedFields: AllowedAutofillField[] = [];

  for (const field of ALLOWED_AUTOFILL_FIELDS) {
    const val = sanitized[field];
    if (typeof val === 'string' && val.trim().length > 0) {
      nextValues[field] = val.trim();
      populatedFields.push(field);
    }
  }

  // Hard guard: never overwrite or auto-fill manual-only fields
  for (const manualField of MANUAL_ONLY_REGISTRATION_FIELDS) {
    nextValues[manualField] = currentValues[manualField] ?? '';
  }

  return { nextValues, populatedFields };
}

export const PROFILE_AUTOFILL_FIELDS = [
  'candidateName',
  'mobile',
  'email',
  'totalExperience',
  'currentCompany',
  'location',
] as const;

export type ProfileAutofillField = (typeof PROFILE_AUTOFILL_FIELDS)[number];

export interface ProfileFormAutofillState {
  candidateName: string;
  mobile: string;
  email: string;
  totalExperience: string;
  currentCompany: string;
  location: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
}

/**
 * Merges sanitized parsed resume details into Profile Submission form fields.
 * Strictly preserves manual-only fields (`currentCtc`, `expectedCtc`, `noticePeriod`).
 */
export function mergeParsedResumeIntoProfileForm(
  currentValues: ProfileFormAutofillState,
  rawParsed: Partial<ParsedResumeResult> | null | undefined
): {
  nextValues: ProfileFormAutofillState;
  populatedFields: ProfileAutofillField[];
} {
  const fields = sanitizeParsedResumeFields(rawParsed?.fields);
  const summary = sanitizeParsedResumeSummary(rawParsed?.summary);

  const extractedMap: Partial<Record<ProfileAutofillField, string>> = {
    candidateName: fields.fullName,
    mobile: fields.phone,
    email: fields.email,
    totalExperience: fields.totalExperience,
    currentCompany: fields.currentCompany,
    location: summary.location,
  };

  const nextValues: ProfileFormAutofillState = { ...currentValues };
  const populatedFields: ProfileAutofillField[] = [];

  for (const field of PROFILE_AUTOFILL_FIELDS) {
    const val = extractedMap[field];
    if (typeof val === 'string' && val.trim().length > 0) {
      nextValues[field] = val.trim();
      populatedFields.push(field);
    }
  }

  // Hard guard: never overwrite or auto-fill manual-only fields
  for (const manualField of MANUAL_ONLY_REGISTRATION_FIELDS) {
    nextValues[manualField] = currentValues[manualField] ?? '';
  }

  return { nextValues, populatedFields };
}

