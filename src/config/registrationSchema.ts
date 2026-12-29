import type {
  CandidateFormValues,
  FieldErrorMap,
  RegistrationFieldConfig,
} from '../types/registration';

import { normalizeEndpointUrl } from '../utils/endpointUrl';

export { normalizeEndpointUrl };

const DEFAULT_APPS_SCRIPT_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec';

export const APPS_SCRIPT_ENDPOINT =
  normalizeEndpointUrl(import.meta.env?.VITE_APPS_SCRIPT_URL) ||
  DEFAULT_APPS_SCRIPT_ENDPOINT;

/**
 * JSON endpoint for company details (?action=companyDetails&companyId=...).
 * Uses VITE_COMPANY_DETAILS_URL when set, falling back to APPS_SCRIPT_ENDPOINT.
 */
export const COMPANY_DETAILS_ENDPOINT =
  normalizeEndpointUrl(import.meta.env?.VITE_COMPANY_DETAILS_URL) ||
  APPS_SCRIPT_ENDPOINT;

export const DEFAULT_COMPANY_ID =
  import.meta.env?.VITE_DEFAULT_COMPANY_ID?.trim() ||
  '6ceb9f13-e0a2-441c-928a-4adb21ad7b60';

export const RESUME_RULES = {
  maxSizeBytes: 1 * 1024 * 1024, // 1 MB
  maxSizeLabel: '1 MB',
  allowedExtensions: ['.pdf', '.doc', '.docx'] as const,
  allowedMimeTypes: [
    'application/pdf',
    'application/msword',
    'application/x-msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ] as const,
  acceptAttribute:
    '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * Candidate registration schema (9 profile fields + mandatory resume upload).
 *
 * Existing API payload keys and validation rules are preserved for compatibility
 * with the Google Apps Script `doPost(e)` handler and Android app.
 */
export const REGISTRATION_FIELDS: RegistrationFieldConfig[] = [
  {
    id: 'fullName',
    payloadKey: 'fullName',
    label: 'Full Name',
    type: 'text',
    placeholder: 'e.g. Priya Sharma',
    required: true,
    autoComplete: 'name',
    minLength: 2,
    maxLength: 100,
    pattern: /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ\s.'-]{1,99}$/,
    patternMessage: 'Enter a valid full name using letters, spaces, periods, or hyphens.',
    span: 'half',
  },
  {
    id: 'phone',
    payloadKey: 'phone',
    label: 'Contact Number',
    type: 'tel',
    placeholder: '+91 98765 43210',
    helperText: 'Include country code if applying outside your local region (10–15 digits).',
    required: true,
    autoComplete: 'tel',
    inputMode: 'tel',
    minLength: 10,
    maxLength: 20,
    span: 'half',
  },
  {
    id: 'email',
    payloadKey: 'email',
    label: 'Email ID',
    type: 'email',
    placeholder: 'name@example.com',
    required: true,
    autoComplete: 'email',
    inputMode: 'email',
    maxLength: 160,
    pattern: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
    patternMessage: 'Enter a valid email address.',
    span: 'half',
  },
  {
    id: 'totalExperience',
    payloadKey: 'totalExperience',
    label: 'Total Experience',
    type: 'number',
    placeholder: 'e.g. 3.5',
    helperText: 'Years of experience (enter 0 if fresher).',
    required: true,
    inputMode: 'decimal',
    min: 0,
    max: 50,
    step: '0.5',
    span: 'half',
  },
  {
    id: 'currentDesignation',
    payloadKey: 'currentDesignation',
    label: 'Applied Role',
    type: 'text',
    placeholder: 'e.g. Senior QA Engineer',
    required: true,
    autoComplete: 'organization-title',
    minLength: 2,
    maxLength: 120,
    span: 'half',
  },
  {
    id: 'currentCompany',
    payloadKey: 'currentCompany',
    label: 'Current Company',
    type: 'text',
    placeholder: 'Company name (optional)',
    required: false,
    autoComplete: 'organization',
    minLength: 2,
    maxLength: 120,
    span: 'half',
  },
  {
    id: 'currentCtc',
    payloadKey: 'currentCtc',
    label: 'Current CTC',
    type: 'text',
    placeholder: 'e.g. 8.5 LPA (optional)',
    required: false,
    maxLength: 60,
    span: 'half',
  },
  {
    id: 'expectedCtc',
    payloadKey: 'expectedCtc',
    label: 'Expected CTC',
    type: 'text',
    placeholder: 'e.g. 12 LPA (optional)',
    required: false,
    maxLength: 60,
    span: 'half',
  },
  {
    id: 'noticePeriod',
    payloadKey: 'noticePeriod',
    label: 'Notice Period',
    type: 'select',
    placeholder: 'Select notice period',
    required: true,
    options: [
      { label: 'Immediate / Available Now', value: 'Immediate' },
      { label: '15 Days or Less', value: '15 Days' },
      { label: '30 Days', value: '30 Days' },
      { label: '45 Days', value: '45 Days' },
      { label: '60 Days', value: '60 Days' },
      { label: '90 Days', value: '90 Days' },
      { label: 'Serving Notice Period', value: 'Serving Notice' },
    ],
    span: 'full',
  },
];

export function createInitialFormValues(): CandidateFormValues {
  return REGISTRATION_FIELDS.reduce<CandidateFormValues>((acc, field) => {
    acc[field.id] = '';
    return acc;
  }, {});
}

export function validateSingleField(
  field: RegistrationFieldConfig,
  rawValue: string
): string | null {
  const value = rawValue.trim();

  if (field.required && !value) {
    return `${field.label} is required.`;
  }

  if (!value) {
    return null;
  }

  if (field.id === 'phone') {
    const digitsOnly = value.replace(/\D/g, '');
    if (!/^[+\d][\d\s()-]{6,19}$/.test(value) || digitsOnly.length < 10 || digitsOnly.length > 15) {
      return 'Enter a valid phone number containing 10 to 15 digits.';
    }
    return null;
  }

  if (field.type === 'number') {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return `${field.label} must be a valid number.`;
    }
    if (field.min !== undefined && numeric < field.min) {
      return `${field.label} cannot be less than ${field.min}.`;
    }
    if (field.max !== undefined && numeric > field.max) {
      return `${field.label} cannot exceed ${field.max}.`;
    }
    return null;
  }

  if (field.minLength !== undefined && value.length < field.minLength) {
    return `${field.label} must be at least ${field.minLength} characters.`;
  }

  if (field.maxLength !== undefined && value.length > field.maxLength) {
    return `${field.label} must be ${field.maxLength} characters or fewer.`;
  }

  if (field.pattern && !field.pattern.test(value)) {
    return field.patternMessage ?? `Enter a valid ${field.label.toLowerCase()}.`;
  }

  return null;
}

export function validateAllFormFields(values: CandidateFormValues): FieldErrorMap {
  const errors: FieldErrorMap = {};
  for (const field of REGISTRATION_FIELDS) {
    const error = validateSingleField(field, values[field.id] ?? '');
    if (error) {
      errors[field.id] = error;
    }
  }
  return errors;
}
