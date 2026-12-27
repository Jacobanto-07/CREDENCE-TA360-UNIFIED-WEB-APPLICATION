import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, CheckCircle2, Copy, FileText } from 'lucide-react';
import { UpcomingInterviewsWidget } from '../../components/interviews/UpcomingInterviewsWidget';
import { DashboardResumeSearchCard } from '../../components/profiles/DashboardResumeSearchCard';
import { ProfilePipelineSummaryCard } from '../../components/profiles/ProfilePipelineSummaryCard';
import { JobDescriptionModal } from '../../components/tracker/JobDescriptionModal';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { HiringRequirement } from '../../types/tracker';
import { copyTextToClipboard } from '../../utils/clipboard';
import { dedupeSubmissions, getTodayIsoDate } from '../../utils/trackerCalculations';

export function RecruiterDashboardPage() {
  const { user } = useAuth();
  const { state, saveDailySubmission } = useTracker();
  const today = getTodayIsoDate();

  const [draftCounts, setDraftCounts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [viewingJdReq, setViewingJdReq] = useState<HiringRequirement | null>(null);
  const [copiedReqId, setCopiedReqId] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Dashboard — Recruiter Portal | Credence TA360';
  }, []);

  const assignedRequirements = useMemo(() => {
    if (!user?.id) return [];
    return state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(user.id)
    );
  }, [state.requirements, user?.id]);

  const todaySubmissions = useMemo(() => {
    if (!user?.id) return [];
    return dedupeSubmissions(state.submissions).filter(
      (s) => s.submissionDate === today && s.recruiterId === user.id
    );
  }, [state.submissions, today, user?.id]);

  const rows = useMemo(() => {
    return assignedRequirements.map((req) => {
      const subObj = todaySubmissions.find((s) => s.requirementId === req.requirementId);
      return {
        requirement: req,
        submitted: subObj?.profilesSubmitted ?? 0,
        notes: subObj?.notes ?? '',
      };
    });
  }, [assignedRequirements, todaySubmissions]);

  const totalSubmittedToday = useMemo(
    () => rows.reduce((sum, r) => sum + r.submitted, 0),
    [rows]
  );

  async function handleQuickSave(requirementId: string, existingNotes: string) {
    if (!user?.id) return;
    const raw = draftCounts[requirementId];
    const currentVal =
      todaySubmissions.find((s) => s.requirementId === requirementId)
        ?.profilesSubmitted ?? 0;
    const parsed = raw !== undefined ? Math.max(0, Math.floor(Number(raw) || 0)) : currentVal;

    setSavingId(requirementId);
    setSavedBanner(null);
    setErrorBanner(null);
    try {
      await saveDailySubmission({
        submissionDate: today,
        recruiterId: user.id,
        requirementId,
        profilesSubmitted: parsed,
        notes: existingNotes,
      });
      setSavedBanner('Submission count updated.');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to save submission.'
      );
    } finally {
      setSavingId(null);
    }
  }

  async function handleCopyJd(req: HiringRequirement) {
    const jdText = (req.jobDescription || '').trim();
    if (!jdText) return;
    const ok = await copyTextToClipboard(jdText);
    if (ok) {
      setCopiedReqId(req.requirementId);
      window.setTimeout(() => {
        setCopiedReqId((prev) => (prev === req.requirementId ? null : prev));
      }, 2000);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 font-mono">
            Today · {today}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Recruiter Dashboard
          </h1>
        </div>

        <Link
          to="/recruiter/reports"
          className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto transition-colors"
        >
          <span>Performance Reports</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {/* AI Resume Search */}
      <DashboardResumeSearchCard mode="recruiter" />

      {/* Summary KPI Strip (Daily & Monthly Targets intentionally omitted from Recruiter Dashboard UI) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Assigned Reqs</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {assignedRequirements.length}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Profiles Submitted Today</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1.5">
            {totalSubmittedToday}
          </p>
        </div>
      </div>

      {/* Upcoming Interviews */}
      <UpcomingInterviewsWidget mode="recruiter" />

      {savedBanner && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>{savedBanner}</span>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center gap-2"
        >
          <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      )}

      <section
        aria-label="Today's assigned requirements"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Update Today&apos;s Submissions
          </h2>
          <Link
            to="/recruiter/reports"
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
          >
            View Performance Reports
          </Link>
        </div>

        {rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No open requirements are currently assigned to your account ({user?.email}).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-6 text-right">Quick Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {rows.map((row) => {
                  const reqId = row.requirement.requirementId;
                  const inputVal = draftCounts[reqId] ?? String(row.submitted);
                  return (
                    <tr key={reqId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900">
                          {row.requirement.jobTitle}
                        </p>
                        <p className="text-xs text-slate-500">
                          {[
                            row.requirement.companyName,
                            row.requirement.department,
                            row.requirement.location,
                            row.requirement.priority,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {Boolean((row.requirement.jobDescription || '').trim()) && (
                          <div className="mt-1.5 inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingJdReq(row.requirement)}
                              className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-[11px] font-medium text-blue-800 inline-flex items-center gap-1"
                            >
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              <span>View JD</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyJd(row.requirement)}
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 ${
                                copiedReqId === reqId
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              {copiedReqId === reqId ? (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{copiedReqId === reqId ? 'Copied' : 'Copy JD'}</span>
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {row.submitted}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Profiles submitted for ${row.requirement.jobTitle}`}
                            value={inputVal}
                            onChange={(e) =>
                              setDraftCounts((prev) => ({
                                ...prev,
                                [reqId]: e.target.value,
                              }))
                            }
                            className="w-20 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                          />
                          <button
                            type="button"
                            disabled={savingId === reqId}
                            onClick={() => void handleQuickSave(reqId, row.notes)}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-60"
                          >
                            {savingId === reqId ? 'Saving...' : 'Update'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProfilePipelineSummaryCard
        mode="recruiter"
        title="My Profile Submissions & Stage Progress"
        subtitle="Your candidate profiles grouped by recruitment stage and requirement"
        showRecruiterBreakdown={false}
        showRequirementBreakdown
      />

      <JobDescriptionModal
        requirement={viewingJdReq}
        onClose={() => setViewingJdReq(null)}
      />
    </div>
  );
}
