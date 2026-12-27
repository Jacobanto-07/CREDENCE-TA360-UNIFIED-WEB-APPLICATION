import { useEffect, useState } from 'react';
import { AlertCircle, Loader2, Trash2, X } from 'lucide-react';

interface DeleteConfirmModalProps {
  isOpen: boolean;
  title: string;
  itemLabel: string;
  itemMeta?: string;
  warningText?: string;
  confirmLabel?: string;
  deleting?: boolean;
  error?: string | null;
  onConfirm?: () => void | Promise<void>;
  onClose: () => void;
}

const DELETE_PLACEHOLDER_MESSAGE =
  'Delete functionality will be enabled after backend integration.';

export function DeleteConfirmModal({
  isOpen,
  title,
  itemLabel,
  itemMeta,
  warningText,
  confirmLabel = 'Confirm Delete',
  deleting = false,
  error = null,
  onConfirm,
  onClose,
}: DeleteConfirmModalProps) {
  const [confirmedNotice, setConfirmedNotice] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setConfirmedNotice(false);
      return;
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !deleting) {
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, deleting, onClose]);

  if (!isOpen) return null;

  function handleConfirmClick() {
    if (deleting) return;
    if (onConfirm) {
      void onConfirm();
      return;
    }
    setConfirmedNotice(true);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="delete-modal-title"
                className="font-display text-base font-semibold text-slate-900"
              >
                {title}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {onConfirm
                  ? 'This action permanently removes this record'
                  : 'Confirm permanent removal request'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            aria-label="Close delete confirmation"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 shrink-0 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-700 leading-relaxed">
            {onConfirm
              ? 'Are you sure you want to permanently delete this record? This action cannot be undone.'
              : 'Are you sure you want to delete this record?'}
          </p>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-sm font-semibold text-slate-900 break-words">
              {itemLabel}
            </p>
            {itemMeta && (
              <p className="text-xs font-mono text-slate-600 mt-0.5 break-all">
                {itemMeta}
              </p>
            )}
          </div>

          {warningText && (
            <p className="text-xs text-slate-500 leading-relaxed">
              {warningText}
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
            >
              <AlertCircle
                className="h-4 w-4 text-red-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          {!onConfirm && confirmedNotice && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2"
            >
              <AlertCircle
                className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{DELETE_PLACEHOLDER_MESSAGE}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            {!onConfirm && confirmedNotice ? 'Close' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={deleting}
            aria-busy={deleting}
            onClick={handleConfirmClick}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            {deleting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{onConfirm ? confirmLabel : 'Confirm'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
