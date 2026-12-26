import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  EmployeeOnboardingRecord,
  EmployeeOnboardingStatus,
  OfferRecord,
  UpsertOnboardingInput,
} from '../../types/offersOnboarding';
import { ONBOARDING_STATUS_OPTIONS } from '../../utils/offersOnboardingUtils';

interface OnboardingModalProps {
  open: boolean;
  candidate: ProfileSubmission | null;
  offer: OfferRecord | null;
  existingOnboarding: EmployeeOnboardingRecord | null;
  onClose: () => void;
  onSave: (input: UpsertOnboardingInput) => Promise<void>;
}

export function OnboardingModal({
  open,
  candidate,
  offer,
  existingOnboarding,
  onClose,
  onSave,
}: OnboardingModalProps) {
  const [employeeName, setEmployeeName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [reportingManager, setReportingManager] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [actualJoiningDate, setActualJoiningDate] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState<EmployeeOnboardingStatus>('Pending');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !candidate || !offer) return;
    setError(null);
    if (existingOnboarding) {
      setEmployeeName(existingOnboarding.employeeName);
      setEmployeeId(existingOnboarding.employeeId);
      setDesignation(existingOnboarding.designation);
      setDepartment(existingOnboarding.department);
      setReportingManager(existingOnboarding.reportingManager);
      setJoiningDate(existingOnboarding.joiningDate);
      setActualJoiningDate(existingOnboarding.actualJoiningDate);
      setOnboardingStatus(existingOnboarding.onboardingStatus);
      setNotes(existingOnboarding.notes);
    } else {
      setEmployeeName(candidate.candidateName);
      setEmployeeId('');
      setDesignation(offer.designation);
      setDepartment(offer.department);
      setReportingManager('');
      setJoiningDate(offer.joiningDate);
      setActualJoiningDate('');
      setOnboardingStatus('Pending');
      setNotes('');
    }
  }, [open, candidate, offer, existingOnboarding]);

  if (!open || !candidate || !offer) return null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!candidate || !offer) return;
    setError(null);
    if (!employeeName.trim() || !designation.trim() || !department.trim() || !joiningDate) {
      setError('Employee name, designation, department, and joining date are required.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        offerId: offer.offerId,
        submissionId: candidate.submissionId,
        employeeName: employeeName.trim(),
        employeeId: employeeId.trim(),
        designation: designation.trim(),
        department: department.trim(),
        reportingManager: reportingManager.trim(),
        joiningDate,
        actualJoiningDate: actualJoiningDate || undefined,
        onboardingStatus,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save onboarding record.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Employee Onboarding
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {candidate.candidateName} · Offer {offer.offerNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close onboarding modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee Name *
              </label>
              <input
                type="text"
                value={employeeName}
                onChange={(e) => setEmployeeName(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee ID
              </label>
              <input
                type="text"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                placeholder="e.g. EMP-2026-001"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Designation *
              </label>
              <input
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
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
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reporting Manager
              </label>
              <input
                type="text"
                value={reportingManager}
                onChange={(e) => setReportingManager(e.target.value)}
                placeholder="Manager full name"
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Onboarding Status
              </label>
              <select
                value={onboardingStatus}
                onChange={(e) => setOnboardingStatus(e.target.value as EmployeeOnboardingStatus)}
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
              >
                {ONBOARDING_STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Joining Date *
              </label>
              <input
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Actual Joining Date
              </label>
              <input
                type="date"
                value={actualJoiningDate}
                onChange={(e) => setActualJoiningDate(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Orientation schedule, joining remarks, or follow-up notes..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>Save Onboarding</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
