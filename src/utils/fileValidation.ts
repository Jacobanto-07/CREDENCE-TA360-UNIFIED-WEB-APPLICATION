import { RESUME_RULES } from '../config/registrationSchema';
import type { ResumeAttachment } from '../types/registration';

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const PROFILE_RESUME_RULES = {
  maxSizeBytes: 1 * 1024 * 1024, // 1 MB (matches Apps Script storage limit)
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

export function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  if (dotIndex === -1) return '';
  return fileName.slice(dotIndex).toLowerCase();
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function validateResumeFile(file: File): string | null {
  const ext = getFileExtension(file.name);
  const allowedExtensions: readonly string[] = RESUME_RULES.allowedExtensions;
  const allowedMimes: readonly string[] = RESUME_RULES.allowedMimeTypes;

  if (!allowedExtensions.includes(ext)) {
    return 'Unsupported file format. Please upload a PDF, DOC, or DOCX resume.';
  }

  // Some mobile browsers leave file.type blank or report application/octet-stream
  const normalizedType = file.type.toLowerCase();
  if (
    normalizedType &&
    normalizedType !== 'application/octet-stream' &&
    !allowedMimes.includes(normalizedType)
  ) {
    return 'Invalid file MIME type. Only PDF, DOC, or DOCX documents are accepted.';
  }

  if (file.size === 0) {
    return 'The selected file is empty. Please choose a valid resume document.';
  }

  if (file.size > RESUME_RULES.maxSizeBytes) {
    return `Resume exceeds the ${RESUME_RULES.maxSizeLabel} limit (${formatFileSize(file.size)} selected).`;
  }

  return null;
}

export function validateProfileResumeFile(file: File): string | null {
  const ext = getFileExtension(file.name);
  const allowedExtensions: readonly string[] = PROFILE_RESUME_RULES.allowedExtensions;
  const allowedMimes: readonly string[] = PROFILE_RESUME_RULES.allowedMimeTypes;

  if (!allowedExtensions.includes(ext)) {
    return 'Unsupported file format. Please upload a PDF, DOC, or DOCX resume.';
  }

  const normalizedType = file.type.toLowerCase();
  if (
    normalizedType &&
    normalizedType !== 'application/octet-stream' &&
    !allowedMimes.includes(normalizedType)
  ) {
    return 'Invalid file type. Only PDF, DOC, or DOCX resumes are accepted.';
  }

  if (file.size === 0) {
    return 'The selected file is empty. Please choose a valid resume document.';
  }

  if (file.size > PROFILE_RESUME_RULES.maxSizeBytes) {
    return `Resume exceeds the ${PROFILE_RESUME_RULES.maxSizeLabel} limit (${formatFileSize(file.size)} selected).`;
  }

  return null;
}

export function readResumeAsAttachment(file: File): Promise<ResumeAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Unable to read the selected resume file.'));
        return;
      }

      const commaIndex = reader.result.indexOf(',');
      const base64Content =
        commaIndex >= 0 ? reader.result.slice(commaIndex + 1) : reader.result;

      if (!base64Content) {
        reject(new Error('Resume file appears to be empty or unreadable.'));
        return;
      }

      const ext = getFileExtension(file.name);
      const normalizedMime =
        file.type &&
        file.type !== 'application/octet-stream' &&
        file.type.toLowerCase() !== 'application/x-msword'
          ? file.type
          : EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream';

      resolve({
        fileName: file.name,
        mimeType: normalizedMime,
        sizeBytes: file.size,
        base64Content,
      });
    };

    reader.onerror = () => {
      reject(new Error('Failed to read the resume file. Please try selecting it again.'));
    };

    reader.readAsDataURL(file);
  });
}
