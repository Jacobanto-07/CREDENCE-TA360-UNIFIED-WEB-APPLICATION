import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type { HiringRequirement } from '../../types/tracker';
import type {
  CandidateOfferResponse,
  InterviewRecord,
  OfferAuditEntry,
  OfferEmploymentType,
  OfferRecord,
  SaveOfferInput,
} from '../../types/offersOnboarding';
import {
  CANDIDATE_RESPONSE_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  getOfferDownloadUrl,
  getOfferStatusBadgeClass,
  isValidSafeUrl,
} from '../../utils/offersOnboardingUtils';
import { displayOrDash, formatSubmissionDateTime } from '../../utils/profileSubmissionUtils';

interface OfferFormModalProps {
  open: boolean;
  candidates: ProfileSubmission[];
  requirements: HiringRequirement[];
  interviewsBySubmission: Map<string, InterviewRecord[]>;
  existingOffers: OfferRecord[];
  initialSubmissionId: string;
  editingOffer: OfferRecord | null;
  auditHistory: OfferAuditEntry[];
  onClose: () => void;
  onSaveOffer: (input: SaveOfferInput) => Promise<OfferRecord>;
  onSubmitForApproval: (offerId: string, notes?: string) => Promise<OfferRecord>;
  onApprove: (offerId: string, notes?: string) => Promise<OfferRecord>;
  onReject: (offerId: string, notes: string) => Promise<OfferRecord>;
  onGeneratePdf: (offerId: string) => Promise<OfferRecord>;
  onMarkSent: (offerId: string, notes?: string) => Promise<OfferRecord>;
  onRecordResponse: (
    offerId: string,
    response: CandidateOfferResponse,
    notes?: string
  ) => Promise<OfferRecord>;
}

export function OfferFormModal({
  open,
  candidates,
  requirements,
  interviewsBySubmission,
  existingOffers,
  initialSubmissionId,
  editingOffer,
  auditHistory,
  onClose,
  onSaveOffer,
  onSubmitForApproval,
  onApprove,
  onReject,
  onGeneratePdf,
  onMarkSent,
  onRecordResponse,
}: OfferFormModalProps) {
  const [submissionId, setSubmissionId] = useState('');
  const [offerVersion, setOfferVersion] = useState(1);
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [employmentType, setEmploymentType] = useState<OfferEmploymentType>('Full-Time');
  const [offeredCtc, setOfferedCtc] = useState('');
  const [salaryStructure, setSalaryStructure] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [actionNotes, setActionNotes] = useState('');
  const [candidateResponse, setCandidateResponse] = useState<CandidateOfferResponse>('Awaiting Response');

  const [activeOffer, setActiveOffer] = useState<OfferRecord | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const reqMap = useMemo(
    () => new Map(requirements.map((r) => [r.requirementId, r])),
    [requirements]
  );

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.submissionId === submissionId) ?? null,
    [candidates, submissionId]
  );

  const selectedReq = selectedCandidate ? reqMap.get(selectedCandidate.requirementId) ?? null : null;
  const candidateInterviews = selectedCandidate
    ? interviewsBySubmission.get(selectedCandidate.submissionId) ?? []
    : [];

  const offerHistory = useMemo(() => {
    if (!activeOffer) return [];
    return auditHistory
      .filter((h) => h.offerId === activeOffer.offerId)
      .sort((a, b) => String(b.changedAt).localeCompare(String(a.changedAt)));
  }, [auditHistory, activeOffer]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setActionNotes('');
    if (editingOffer) {
      setActiveOffer(editingOffer);
      setSubmissionId(editingOffer.submissionId);
      setOfferVersion(editingOffer.offerVersion);
      setDesignation(editingOffer.designation);
      setDepartment(editingOffer.department);
      setEmploymentType(editingOffer.employmentType);
      setOfferedCtc(editingOffer.offeredCtc);
      setSalaryStructure(editingOffer.salaryStructure);
      setJoiningDate(editingOffer.joiningDate);
      setApprovalNotes(editingOffer.approvalNotes || '');
      setCandidateResponse(editingOffer.candidateResponse);
    } else {
      setActiveOffer(null);
      const nextSubId = initialSubmissionId || candidates[0]?.submissionId || '';
      setSubmissionId(nextSubId);
      const cand = candidates.find((c) => c.submissionId === nextSubId);
      const req = cand ? reqMap.get(cand.requirementId) : undefined;
      const candVersions = existingOffers
        .filter((o) => o.submissionId === nextSubId)
        .map((o) => o.offerVersion);
      setOfferVersion(candVersions.length > 0 ? Math.max(...candVersions) + 1 : 1);
      setDesignation(req?.jobTitle || '');
      setDepartment(req?.department || '');
      setEmploymentType('Full-Time');
      setOfferedCtc(cand?.expectedCtc || '');
      setSalaryStructure('');
      setJoiningDate('');
      setApprovalNotes('');
      setCandidateResponse('Awaiting Response');
    }
  }, [open, editingOffer, initialSubmissionId, candidates, existingOffers, reqMap]);

  if (!open) return null;

  function handleCandidateChange(nextSubId: string) {
    setSubmissionId(nextSubId);
    const cand = candidates.find((c) => c.submissionId === nextSubId);
    const req = cand ? reqMap.get(cand.requirementId) : undefined;
    const candVersions = existingOffers
      .filter((o) => o.submissionId === nextSubId)
      .map((o) => o.offerVersion);
    setOfferVersion(candVersions.length > 0 ? Math.max(...candVersions) + 1 : 1);
    setDesignation(req?.jobTitle || '');
    setDepartment(req?.department || '');
    setOfferedCtc(cand?.expectedCtc || '');
  }

  async function saveWithMode(submitForApproval: boolean) {
    setFeedback(null);
    if (!submissionId) {
      setFeedback({ type: 'error', text: 'Select a candidate from Profile Submissions.' });
      return;
    }
    if (!designation.trim() || !department.trim() || !offeredCtc.trim() || !joiningDate) {
      setFeedback({
        type: 'error',
        text: 'Designation, department, offered CTC, and joining date are required.',
      });
      return;
    }

    setBusyAction(submitForApproval ? 'submit' : 'draft');
    try {
      const saved = await onSaveOffer({
        offerId: activeOffer?.offerId,
        submissionId,
        offerVersion: Math.max(1, Math.floor(Number(offerVersion) || 1)),
        designation: designation.trim(),
        department: department.trim(),
        employmentType,
        offeredCtc: offeredCtc.trim(),
        salaryStructure: salaryStructure.trim(),
        joiningDate,
        approvalNotes: approvalNotes.trim(),
        submitForApproval,
      });
      setActiveOffer(saved);
      setCandidateResponse(saved.candidateResponse);
      setFeedback({
        type: 'success',
        text: submitForApproval
          ? 'Offer submitted for Admin approval.'
          : 'Offer saved successfully as ' + saved.offerStatus + '.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save offer.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function runOfferAction(
    key: string,
    fn: () => Promise<OfferRecord>,
    successMsg: string
  ) {
    setFeedback(null);
    setBusyAction(key);
    try {
      const updated = await fn();
      setActiveOffer(updated);
      setCandidateResponse(updated.candidateResponse);
      setActionNotes('');
      setFeedback({ type: 'success', text: successMsg });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  const isLockedAccepted = activeOffer?.offerStatus === 'Accepted';
  const canSubmitApproval =
    activeOffer && (activeOffer.offerStatus === 'Draft' || activeOffer.offerStatus === 'Rejected');
  const canDecide =
    activeOffer && (activeOffer.offerStatus === 'Draft' || activeOffer.offerStatus === 'Pending Approval');
  const canGeneratePdf =
    activeOffer &&
    (activeOffer.offerStatus === 'Approved' ||
      activeOffer.offerStatus === 'Sent' ||
      activeOffer.offerStatus === 'Accepted');
  const canMarkSent =
    activeOffer &&
    (activeOffer.offerStatus === 'Approved' || activeOffer.offerStatus === 'Sent') &&
    Boolean(activeOffer.pdfFileId || activeOffer.pdfUrl);
  const canRecordResponse =
    activeOffer &&
    (activeOffer.offerStatus === 'Approved' ||
      activeOffer.offerStatus === 'Sent' ||
      activeOffer.offerStatus === 'Accepted' ||
      activeOffer.offerStatus === 'Rejected');

  const downloadPdfUrl = activeOffer
    ? getOfferDownloadUrl(activeOffer.pdfUrl, activeOffer.pdfFileId)
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {activeOffer ? `Offer ${activeOffer.offerNumber} (v${activeOffer.offerVersion})` : 'Create Offer'}
              </h2>
              {activeOffer && (
                <span className={`px-2 py-0.5 rounded border text-xs font-medium ${getOfferStatusBadgeClass(activeOffer.offerStatus)}`}>
                  {activeOffer.offerStatus}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Offers require Admin approval before generating or sending the Offer Letter PDF.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close offer modal"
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

          {/* Candidate Summary */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Candidate (from Profile Submissions) *
                </label>
                <select
                  value={submissionId}
                  onChange={(e) => handleCandidateChange(e.target.value)}
                  disabled={Boolean(activeOffer)}
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100 disabled:text-slate-600 focus:border-blue-600 focus:outline-none"
                >
                  {candidates.map((c) => {
                    const req = reqMap.get(c.requirementId);
                    return (
                      <option key={c.submissionId} value={c.submissionId}>
                        {c.candidateName} — {req?.jobTitle || c.requirementId} ({c.submissionId})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Offer Version *
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={offerVersion}
                  disabled={Boolean(activeOffer)}
                  onChange={(e) => setOfferVersion(Number(e.target.value) || 1)}
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono disabled:bg-slate-100"
                />
              </div>
            </div>

            {selectedCandidate && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 text-xs">
                <div>
                  <dt className="text-slate-500">Email</dt>
                  <dd className="text-slate-900 font-medium break-all mt-0.5">{displayOrDash(selectedCandidate.email)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Phone</dt>
                  <dd className="text-slate-900 font-mono mt-0.5">{displayOrDash(selectedCandidate.mobile)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Applied Position</dt>
                  <dd className="text-slate-900 font-medium mt-0.5">{displayOrDash(selectedReq?.jobTitle || selectedCandidate.requirementId)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Interview Summary</dt>
                  <dd className="text-slate-900 mt-0.5">
                    {candidateInterviews.length > 0
                      ? `${candidateInterviews[0].interviewRound}: ${candidateInterviews[0].interviewResult} (${candidateInterviews[0].overallSelectionStatus})`
                      : `Profile: ${selectedCandidate.selectionStatus}`}
                  </dd>
                </div>
              </dl>
            )}
          </div>

          {/* Offer Details Form */}
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void saveWithMode(false);
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Designation *
                </label>
                <input
                  type="text"
                  value={designation}
                  disabled={isLockedAccepted}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                  placeholder="e.g. Senior Software Engineer"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Department *
                </label>
                <input
                  type="text"
                  value={department}
                  disabled={isLockedAccepted}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                  placeholder="e.g. Engineering"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Employment Type *
                </label>
                <select
                  value={employmentType}
                  disabled={isLockedAccepted}
                  onChange={(e) => setEmploymentType(e.target.value as OfferEmploymentType)}
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                >
                  {EMPLOYMENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Offered CTC *
                </label>
                <input
                  type="text"
                  value={offeredCtc}
                  disabled={isLockedAccepted}
                  onChange={(e) => setOfferedCtc(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                  placeholder="e.g. ₹14 LPA"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Joining Date *
                </label>
                <input
                  type="date"
                  value={joiningDate}
                  disabled={isLockedAccepted}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Salary Structure / Breakup
              </label>
              <textarea
                rows={3}
                value={salaryStructure}
                disabled={isLockedAccepted}
                onChange={(e) => setSalaryStructure(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100 focus:border-blue-600 focus:outline-none"
                placeholder={'Basic: ₹7,00,000\nHRA: ₹3,50,000\nSpecial Allowance: ₹2,50,000\nVariable / Bonus: ₹1,00,000'}
              />
            </div>

            {!isLockedAccepted && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-sm font-medium text-slate-800 inline-flex items-center gap-2"
                >
                  {busyAction === 'draft' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>Save as Draft</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void saveWithMode(true)}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2"
                >
                  {busyAction === 'submit' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>Save &amp; Submit for Approval</span>
                </button>
              </div>
            )}
          </form>

          {/* Workflow Controls (Admin Only) */}
          {activeOffer && (
            <div className="rounded-xl border border-slate-200 p-4 space-y-4">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Approval, PDF Offer Letter &amp; Candidate Response
              </h3>

              {(canDecide || canMarkSent || canRecordResponse) && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Action / Approval Notes (required when rejecting)
                  </label>
                  <input
                    type="text"
                    value={actionNotes}
                    onChange={(e) => setActionNotes(e.target.value)}
                    placeholder="Optional note for approval, sending, or rejection reason..."
                    className="w-full h-9 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {canSubmitApproval && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runOfferAction(
                        'resubmit',
                        () => onSubmitForApproval(activeOffer.offerId, actionNotes.trim()),
                        'Offer submitted for Admin approval.'
                      )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {busyAction === 'resubmit' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    <span>Submit for Approval</span>
                  </button>
                )}

                {canDecide && (
                  <>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runOfferAction(
                          'approve',
                          () => onApprove(activeOffer.offerId, actionNotes.trim()),
                          'Offer approved. You can now generate the branded PDF offer letter.'
                        )
                      }
                      className="min-h-[36px] px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {busyAction === 'approve' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Approve Offer</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        if (!actionNotes.trim()) {
                          setFeedback({ type: 'error', text: 'Enter a rejection reason in the notes field first.' });
                          return;
                        }
                        void runOfferAction(
                          'reject',
                          () => onReject(activeOffer.offerId, actionNotes.trim()),
                          'Offer marked as Rejected.'
                        );
                      }}
                      className="min-h-[36px] px-3.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 disabled:opacity-60 text-red-800 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {busyAction === 'reject' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Reject Offer</span>
                    </button>
                  </>
                )}

                {canGeneratePdf && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runOfferAction(
                        'pdf',
                        () => onGeneratePdf(activeOffer.offerId),
                        'Branded PDF Offer Letter generated and saved to Google Drive.'
                      )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {busyAction === 'pdf' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{activeOffer.pdfFileId ? 'Regenerate PDF' : 'Generate Offer PDF'}</span>
                  </button>
                )}

                {canMarkSent && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runOfferAction(
                        'sent',
                        () => onMarkSent(activeOffer.offerId, actionNotes.trim()),
                        'Offer marked as Sent to candidate.'
                      )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {busyAction === 'sent' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Mark as Sent</span>
                  </button>
                )}

                {activeOffer.pdfUrl && isValidSafeUrl(activeOffer.pdfUrl) && (
                  <a
                    href={activeOffer.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View PDF</span>
                  </a>
                )}

                {downloadPdfUrl && (
                  <a
                    href={downloadPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download PDF</span>
                  </a>
                )}
              </div>

              {!canGeneratePdf && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  Admin approval is required before generating or sending the Offer Letter PDF.
                </p>
              )}

              {canRecordResponse && (
                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Candidate Offer Response
                    </label>
                    <select
                      value={candidateResponse}
                      onChange={(e) => setCandidateResponse(e.target.value as CandidateOfferResponse)}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      {CANDIDATE_RESPONSE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runOfferAction(
                        'response',
                        () => onRecordResponse(activeOffer.offerId, candidateResponse, actionNotes.trim()),
                        `Candidate response recorded as "${candidateResponse}".`
                      )
                    }
                    className="min-h-[36px] px-4 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {busyAction === 'response' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    <span>Update Response</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Offer Audit History */}
          {activeOffer && offerHistory.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 uppercase tracking-wide">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Offer Audit History</span>
              </div>
              <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                {offerHistory.map((h) => (
                  <li
                    key={h.historyId}
                    className="text-xs rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-slate-800">
                      <strong className="font-medium">{h.field}</strong>:{' '}
                      {h.previousValue ? `${h.previousValue} → ` : ''}
                      <span className="font-semibold">{h.newValue}</span>
                      {h.notes ? ` — ${h.notes}` : ''}
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      {h.changedBy} · {formatSubmissionDateTime(h.changedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
