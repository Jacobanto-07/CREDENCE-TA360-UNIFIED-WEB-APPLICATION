import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Copy, FileText } from 'lucide-react';
import { JobDescriptionModal } from '../../components/tracker/JobDescriptionModal';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { HiringRequirement } from '../../types/tracker';
import { copyTextToClipboard } from '../../utils/clipboard';
import {
  calculateAchievementPct,
  calculatePending,
  dedupeSubmissions,
  dedupeTargets,
  getTodayIsoDate,
} from '../../utils/trackerCalculations';

export function RecruiterRequirementsPage() {
  const { user } = useAuth();
  const { state } = useTracker();
  const today = getTodayIsoDate();
  const [viewingJdReq, setViewingJdReq] = useState<HiringRequirement | null>(null);
  const [copiedReqId, setCopiedReqId] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Assigned Requirements — Recruiter Portal | Credence TA360';
  }, []);

  const assignedRequirements = useMemo(() => {
    if (!user?.id) return [];
    return state.requirements.filter((r) =>
      r.assignedRecruiterIds.includes(user.id)
    );
  }, [state.requirements, user?.id]);

  const todayTargets = useMemo(() => {
    if (!user?.id) return [];
    return dedupeTargets(state.targets).filter(
      (t) => t.targetDate === today && t.recruiterId === user.id
    );
  }, [state.targets, today, user?.id]);

  const todaySubmissions = useMemo(() => {
    if (!user?.id) return [];
    return dedupeSubmissions(state.submissions).filter(
      (s) => s.submissionDate === today && s.recruiterId === user.id
    );
  }, [state.submissions, today, user?.id]);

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
          <p className="text-xs font-medium text-slate-500">Assigned Portfolio</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            My Assigned Requirements
          </h1>
        </div>
        <Link
          to="/recruiter/targets"
          className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <span>Update Daily Submissions</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      <section
        aria-label="Assigned requirements table"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        {assignedRequirements.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No hiring requirements are currently assigned to your account.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Job Title</th>
                  <th className="py-3 px-4">Openings</th>
                  <th className="py-3 px-4">Priority / Status</th>
                  <th className="py-3 px-4 text-right">Today&apos;s Target</th>
                  <th className="py-3 px-4 text-right">Submitted</th>
                  <th className="py-3 px-4 text-right">Pending</th>
                  <th className="py-3 px-4 text-right">Achievement</th>
                  <th className="py-3 px-6 text-right">Job Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {assignedRequirements.map((req) => {
                  const target =
                    todayTargets.find((t) => t.requirementId === req.requirementId)
                      ?.dailyTarget ?? 0;
                  const submitted =
                    todaySubmissions.find((s) => s.requirementId === req.requirementId)
                      ?.profilesSubmitted ?? 0;
                  const pending = calculatePending(submitted, target);
                  const pct = calculateAchievementPct(submitted, target);
                  const hasJd = Boolean((req.jobDescription || '').trim());
                  const isCopied = copiedReqId === req.requirementId;

                  return (
                    <tr key={req.requirementId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <Link
                          to={`/recruiter/requirements/${encodeURIComponent(req.requirementId)}`}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                        >
                          {req.jobTitle}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {[req.companyName, req.department, req.location, req.experience]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {req.requirementId}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-900">
                        {req.openings}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">
                        {req.priority} / {req.status}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {target}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {submitted}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-amber-700">
                        {pending}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {pct.toFixed(1)}%
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        {hasJd ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingJdReq(req)}
                              className="min-h-[32px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>View JD</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyJd(req)}
                              aria-label={`Copy JD for ${req.jobTitle}`}
                              className={`min-h-[32px] px-2.5 py-1 rounded-md border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                                isCopied
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              {isCopied ? (
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>{isCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">No JD</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <JobDescriptionModal
        requirement={viewingJdReq}
        onClose={() => setViewingJdReq(null)}
      />
    </div>
  );
}
