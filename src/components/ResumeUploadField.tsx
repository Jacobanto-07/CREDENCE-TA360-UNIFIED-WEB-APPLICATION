import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { AlertCircle, FileText, Trash2, Upload } from 'lucide-react';
import { RESUME_RULES } from '../config/registrationSchema';
import type { ResumeAttachment } from '../types/registration';
import {
  formatFileSize,
  getFileExtension,
  readResumeAsAttachment,
  validateResumeFile,
} from '../utils/fileValidation';

interface ResumeUploadFieldProps {
  attachment: ResumeAttachment | null;
  error: string | null;
  disabled?: boolean;
  autoFillNote?: string;
  onSelect: (attachment: ResumeAttachment) => void;
  onClear: () => void;
  onError: (message: string) => void;
}

export function ResumeUploadField({
  attachment,
  error,
  disabled = false,
  autoFillNote,
  onSelect,
  onClear,
  onError,
}: ResumeUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);

  async function handleFile(file: File | undefined) {
    if (!file || disabled) return;

    const validationError = validateResumeFile(file);
    if (validationError) {
      onError(validationError);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
      return;
    }

    setIsReading(true);
    try {
      const parsed = await readResumeAsAttachment(file);
      onSelect(parsed);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not read the selected resume file.';
      onError(msg);
    } finally {
      setIsReading(false);
    }
  }

  function handleInputChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    void handleFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  }

  function handleBrowseClick() {
    if (disabled || isReading) return;
    inputRef.current?.click();
  }

  function handleRemove() {
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    onClear();
  }

  const extLabel = attachment
    ? getFileExtension(attachment.fileName).replace('.', '').toUpperCase()
    : '';

  return (
    <div id="resume-upload-section" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label
          htmlFor="resume-upload-input"
          className="block text-sm font-medium text-slate-800"
        >
          Resume / CV <span className="text-red-600" aria-hidden="true">*</span>
          <span className="sr-only"> (required)</span>
        </label>
        <span className="text-xs text-slate-500">
          PDF, DOC, DOCX · Max {RESUME_RULES.maxSizeLabel}
        </span>
      </div>

      <input
        ref={inputRef}
        id="resume-upload-input"
        type="file"
        accept={RESUME_RULES.acceptAttribute}
        onChange={handleInputChange}
        disabled={disabled || isReading}
        className="sr-only"
        aria-describedby={error ? 'resume-upload-error' : 'resume-upload-help'}
      />

      {attachment ? (
        <div
          className={`rounded-xl border p-4 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            error ? 'border-red-300' : 'border-slate-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="h-11 w-11 shrink-0 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 truncate">
                {attachment.fileName}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {extLabel} · {formatFileSize(attachment.sizeBytes)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleBrowseClick}
              disabled={disabled || isReading}
              className="min-h-[44px] px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={handleRemove}
              disabled={disabled || isReading}
              aria-label="Remove uploaded resume"
              className="min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed p-5 sm:p-6 text-center transition-colors ${
            error
              ? 'border-red-400 bg-red-50/40'
              : isDragging
                ? 'border-blue-600 bg-blue-50/60'
                : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
          }`}
        >
          <div className="mx-auto h-11 w-11 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center mb-3">
            <Upload className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-slate-900">
            {isReading ? 'Preparing resume file...' : 'Upload your resume'}
          </p>
          <p id="resume-upload-help" className="text-xs text-slate-500 mt-1">
            {autoFillNote ||
              'Tap to choose a file from your device or drag and drop here'}
          </p>
          <button
            type="button"
            onClick={handleBrowseClick}
            disabled={disabled || isReading}
            className="mt-4 min-h-[44px] px-5 py-2.5 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 transition-all inline-flex items-center justify-center whitespace-nowrap disabled:opacity-50"
          >
            {isReading ? 'Reading File...' : 'Choose Resume File'}
          </button>
        </div>
      )}

      {error && (
        <p
          id="resume-upload-error"
          role="alert"
          className="text-xs font-medium text-red-700 flex items-start gap-1.5 pt-1"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
