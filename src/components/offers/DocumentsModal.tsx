import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  OfferRecord,
  OnboardingDocumentRecord,
  OnboardingDocumentStatus,
  OnboardingDocumentType,
  UpsertDocumentInput,
} from '../../types/offersOnboarding';
import {
  DOCUMENT_STATUS_OPTIONS,
  DOCUMENT_TYPE_OPTIONS,
  getOfferDownloadUrl,
  getOfferStatusBadgeClass,
  isValidSafeUrl,
  readFileAsDocumentAttachment,
  validateOnboardingDocumentFile,
} from '../../utils/offersOnboardingUtils';

interface DocumentsModalProps {
  open: boolean;
  isAdmin: boolean;
  candidate: ProfileSubmission | null;
  offer: OfferRecord | null;
  documents: OnboardingDocumentRecord[];
  onClose: () => void;
  onSaveDocument: (input: UpsertDocumentInput) => Promise<void>;
}

export function DocumentsModal({
  open,
  isAdmin,
  candidate,
  offer,
  documents,
  onClose,
  onSaveDocument,
}: DocumentsModalProps) {
  const [documentType, setDocumentType] = useState<OnboardingDocumentType>('Government ID proof');
  const [documentLabel, setDocumentLabel] = useState('');
  const [status, setStatus] = useState<OnboardingDocumentStatus>('Submitted');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setSelectedFile(null);
    setDocumentLabel('');
    setNotes('');
    setStatus('Submitted');
  }, [open, offer?.offerId]);

  if (!open || !candidate || !offer) return null;

  const isAccepted = offer.offerStatus === 'Accepted' || offer.candidateResponse === 'Accepted';
  const availableStatuses: OnboardingDocumentStatus[] = isAdmin
    ? DOCUMENT_STATUS_OPTIONS
    : ['Pending', 'Submitted'];

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setFeedback(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const err = validateOnboardingDocumentFile(file);
    if (err) {
      setSelectedFile(null);
      e.target.value = '';
      setFeedback({ type: 'error', text: err });
      return;
    }
    setSelectedFile(file);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!candidate || !offer) return;
    setFeedback(null);

    if (!isAccepted) {
      setFeedback({ type: 'error', text: 'Document collection opens only after the candidate accepts the offer.' });
      return;
    }

    setSaving(true);
    try {
      const attachment = selectedFile ? await readFileAsDocumentAttachment(selectedFile) : undefined;
      await onSaveDocument({
        offerId: offer.offerId,
        submissionId: candidate.submissionId,
        documentType,
        documentLabel: documentLabel.trim(),
        status,
        notes: notes.trim(),
        file: attachment,
      });
      setSelectedFile(null);
      setDocumentLabel('');
      setNotes('');
      setFeedback({ type: 'success', text: `${documentType} saved successfully.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save document.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatus(doc: OnboardingDocumentRecord, nextStatus: OnboardingDocumentStatus) {
    setFeedback(null);
    setUpdatingId(doc.documentId);
    try {
      await onSaveDocument({
        documentId: doc.documentId,
        offerId: doc.offerId,
        submissionId: doc.submissionId,
        documentType: doc.documentType,
        documentLabel: doc.documentLabel,
        status: nextStatus,
        notes: doc.notes,
      });
      setFeedback({ type: 'success', text: `${doc.documentType} marked as ${nextStatus}.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to update document status.' });
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Document Collection
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {candidate.candidateName} · Offer {offer.offerNumber} ({offer.offerStatus})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close documents modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {!isAccepted ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              Document collection becomes available only after the candidate accepts the offer.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Type *
                  </label>
                  <select
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value as OnboardingDocumentType)}
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    {DOCUMENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as OnboardingDocumentStatus)}
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    {availableStatuses.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Label / Details (optional)
                  </label>
                  <input
                    type="text"
                    value={documentLabel}
                    onChange={(e) => setDocumentLabel(e.target.value)}
                    placeholder="e.g. Aadhaar Card / Relieving Letter"
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Upload File (PDF/PNG/JPG/DOC/DOCX, max 2 MB)
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                    onChange={handleFileChange}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-900 file:text-white file:text-xs file:font-medium hover:file:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional verification or collection note"
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Save Document</span>
                </button>
              </div>
            </form>
          )}

          {/* Checklist */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
              Document Checklist
            </h3>
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 overflow-hidden">
              {DOCUMENT_TYPE_OPTIONS.map((type) => {
                const matched = documents.filter((d) => d.documentType === type);
                if (matched.length === 0) {
                  return (
                    <div
                      key={type}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white text-sm"
                    >
                      <span className="text-slate-700 font-medium">{type}</span>
                      <span className="px-2 py-0.5 rounded border text-xs font-medium bg-slate-100 text-slate-600 border-slate-200">
                        Pending
                      </span>
                    </div>
                  );
                }

                return matched.map((doc) => {
                  const dlUrl = getOfferDownloadUrl(doc.fileUrl, doc.fileId);
                  return (
                    <div
                      key={doc.documentId}
                      className="px-4 py-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">{doc.documentType}</span>
                          {doc.documentLabel && (
                            <span className="text-xs text-slate-500">({doc.documentLabel})</span>
                          )}
                          <span className={`px-2 py-0.5 rounded border text-xs font-medium ${getOfferStatusBadgeClass(doc.status)}`}>
                            {doc.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {doc.fileName || 'No file attached'}
                          {doc.verifiedBy ? ` · Verified by ${doc.verifiedBy}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {doc.fileUrl && isValidSafeUrl(doc.fileUrl) && (
                          <a
                            href={doc.fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>View</span>
                          </a>
                        )}
                        {dlUrl && (
                          <a
                            href={dlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Download</span>
                          </a>
                        )}
                        {isAdmin && (
                          <select
                            aria-label={`Verification status for ${doc.documentType}`}
                            value={doc.status}
                            disabled={updatingId === doc.documentId}
                            onChange={(e) =>
                              void handleQuickStatus(doc, e.target.value as OnboardingDocumentStatus)
                            }
                            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs focus:border-blue-600 focus:outline-none"
                          >
                            {DOCUMENT_STATUS_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  );
                });
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
