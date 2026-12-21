export type FieldInputType = 'text' | 'email' | 'tel' | 'number' | 'select' | 'textarea';

export interface FieldOption {
  label: string;
  value: string;
}

export interface RegistrationFieldConfig {
  /** Internal field identifier */
  id: string;
  /** Exact JSON key expected by the Google Apps Script doPost payload */
  payloadKey: string;
  label: string;
  type: FieldInputType;
  placeholder: string;
  helperText?: string;
  required: boolean;
  autoComplete?: string;
  inputMode?: 'text' | 'email' | 'tel' | 'decimal' | 'numeric';
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: string;
  options?: FieldOption[];
  /** Optional regex pattern string for client validation */
  pattern?: RegExp;
  patternMessage?: string;
  /** Layout hint for desktop 2-column grid */
  span?: 'half' | 'full';
}

export type CandidateFormValues = Record<string, string>;
export type FieldErrorMap = Record<string, string>;

export interface ResumeAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64Content: string;
}

export interface CompanyDetails {
  companyId: string;
  companyName: string;
  recruiterName?: string | null;
  recruiterRole?: string | null;
  logoDataUri: string | null;
  interviewDateTime?: string | null;
  companyWebsite?: string | null;
}

export interface RegistrationSuccessResult {
  message: string;
  candidateId?: string;
  submittedAt?: string;
}

export type RegistrationErrorKind =
  | 'duplicate'
  | 'validation'
  | 'config'
  | 'network'
  | 'server';

export class RegistrationApiError extends Error {
  readonly kind: RegistrationErrorKind;
  readonly fieldErrors: FieldErrorMap;
  readonly code?: string;

  constructor(
    kind: RegistrationErrorKind,
    message: string,
    fieldErrors: FieldErrorMap = {},
    code?: string
  ) {
    super(message);
    this.name = 'RegistrationApiError';
    this.kind = kind;
    this.fieldErrors = fieldErrors;
    this.code = code;
  }
}
