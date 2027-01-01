export const COMPANY_LOGO_MAX_BYTES = 512_000; // 500 KB

export const COMPANY_LOGO_ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type AllowedCompanyLogoMime = (typeof COMPANY_LOGO_ALLOWED_MIME_TYPES)[number];

export const COMPANY_LOGO_ACCEPT_ATTR =
  'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

export interface ValidatedCompanyLogoPayload {
  fileName: string;
  mimeType: AllowedCompanyLogoMime;
  base64Content: string;
  dataUri: string;
  sizeBytes: number;
}

export function normalizeCompanyLogoMime(rawMime?: string): AllowedCompanyLogoMime | '' {
  const normalized = String(rawMime || '').trim().toLowerCase();
  if (normalized === 'image/jpg') return 'image/jpeg';
  if (
    normalized === 'image/png' ||
    normalized === 'image/jpeg' ||
    normalized === 'image/webp'
  ) {
    return normalized;
  }
  return '';
}

function inferLogoMimeFromFileName(fileName?: string): AllowedCompanyLogoMime | '' {
  const lower = String(fileName || '').trim().toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return '';
}

export function verifyCompanyLogoMagicBytes(
  bytes: Uint8Array,
  mimeType: AllowedCompanyLogoMime
): boolean {
  if (!bytes || bytes.length < 12) return false;
  if (mimeType === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export function validateCompanyLogoFileMeta(file: {
  name?: string;
  type?: string;
  size: number;
}): { valid: true; mimeType: AllowedCompanyLogoMime } | { valid: false; error: string } {
  const rawType = String(file.type || '').trim().toLowerCase();
  if (rawType.includes('svg')) {
    return {
      valid: false,
      error: 'SVG files are not allowed. Upload a PNG, JPEG, or WebP logo image.',
    };
  }
  const mimeFromType = normalizeCompanyLogoMime(rawType);
  const mimeFromExt = !rawType ? inferLogoMimeFromFileName(file.name) : '';
  const resolvedMime = mimeFromType || mimeFromExt;

  if (!resolvedMime) {
    return {
      valid: false,
      error: 'Company logo must be a PNG, JPEG, or WebP image.',
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Selected image file is empty.',
    };
  }

  if (file.size > COMPANY_LOGO_MAX_BYTES) {
    return {
      valid: false,
      error: 'Company logo must be 500 KB or smaller.',
    };
  }

  return { valid: true, mimeType: resolvedMime };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function readAndValidateCompanyLogoFile(
  file: File
): Promise<ValidatedCompanyLogoPayload> {
  const metaCheck = validateCompanyLogoFileMeta({
    name: file.name,
    type: file.type,
    size: file.size,
  });
  if (!metaCheck.valid) {
    throw new Error(metaCheck.error);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.length > COMPANY_LOGO_MAX_BYTES) {
    throw new Error('Company logo must be 500 KB or smaller.');
  }
  if (!verifyCompanyLogoMagicBytes(bytes, metaCheck.mimeType)) {
    throw new Error(
      'Uploaded file content does not match a valid PNG, JPEG, or WebP image.'
    );
  }

  const base64Content = uint8ArrayToBase64(bytes);
  const dataUri = `data:${metaCheck.mimeType};base64,${base64Content}`;
  return {
    fileName: file.name || 'company-logo.png',
    mimeType: metaCheck.mimeType,
    base64Content,
    dataUri,
    sizeBytes: bytes.length,
  };
}

export function getSafeCompanyLogoPreviewUrl(rawUrl?: string): string {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(val)) {
    return val;
  }
  return '';
}
