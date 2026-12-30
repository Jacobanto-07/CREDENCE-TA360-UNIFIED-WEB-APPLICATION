import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
} from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  CandidateConsent,
  FollowupOverviewResponse,
  FollowupRule,
} from '../../types/interviewAutomation';
import {
  runScheduledFollowupsNow,
  sendManualFollowupMessage,
  updateCandidateConsent,
  updateFollowupRule,
} from '../../services/interviewAutomationApi';

interface FollowupAutomationPanelProps {
  token: string;
  isAdmin: boolean;
  readOnly?: boolean;
  companyId?: string;
  candidates: ProfileSubmission[];
  overview: FollowupOverviewResponse;
  onRefreshOverview: () => Promise<void>;
}

export function FollowupAutomationPanel({
  token,
  isAdmin,
  readOnly = false,
  companyId,
  candidates,
  overview,
  onRefreshOverview,
}: FollowupAutomationPanelProps) {
  const canManageRules = isAdmin && !readOnly;
  const canEditCommunications = !readOnly;
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string>(
    candidates[0]?.submissionId || ''
  );
  const [searchTerm, setSearchTerm] = useState('');

  const [manualChannel, setManualChannel] = useState<'email' | 'whatsapp'>('email');
  const [manualSubject, setManualSubject] = useState('Recruitment Follow-up — Credence TA360');
  const [manualBody, setManualBody] = useState('');
  const [sendingManual, setSendingManual] = useState(false);

  const [ruleDrafts, setRuleDrafts] = useState<Record<string, FollowupRule>>({});
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [runningScheduler, setRunningScheduler] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const next: Record<string, FollowupRule> = {};
    for (const r of overview.rules) {
      next[r.ruleId] = { ...r };
    }
    setRuleDrafts(next);
  }, [overview.rules]);

  useEffect(() => {
    if (!selectedSubmissionId && candidates.length > 0) {
      setSelectedSubmissionId(candidates[0].submissionId);
    }
  }, [candidates, selectedSubmissionId]);

  const consentBySubId = useMemo(() => {
    const map = new Map<string, CandidateConsent>();
    for (const c of overview.consents) {
      map.set(c.submissionId, c);
    }
    return map;
  }, [overview.consents]);

  const filteredCandidates = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.candidateName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.submissionId.toLowerCase().includes(q)
    );
  }, [candidates, searchTerm]);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.submissionId === selectedSubmissionId) || null,
    [candidates, selectedSubmissionId]
  );

  const selectedConsent = useMemo(() => {
    if (!selectedCandidate) return null;
    const existing = consentBySubId.get(selectedCandidate.submissionId);
    if (existing) return existing;
    return {
      submissionId: selectedCandidate.submissionId,
      candidateEmail: selectedCandidate.email,
      candidatePhone: selectedCandidate.mobile || '',
      emailConsent: true,
      whatsappConsent: false,
      optedOutAt: '',
      optOutReason: '',
      source: 'Default',
      updatedAt: '',
    } satisfies CandidateConsent;
  }, [consentBySubId, selectedCandidate]);

  async function handleConsentToggle(field: 'emailConsent' | 'whatsappConsent', value: boolean) {
    if (!selectedSubmissionId || readOnly) return;
    setBanner(null);
    try {
      await updateCandidateConsent(token, {
        submissionId: selectedSubmissionId,
        [field]: value,
      });
      await onRefreshOverview();
      setBanner({
        type: 'success',
        text: `${field === 'emailConsent' ? 'Email' : 'WhatsApp'} consent ${value ? 'enabled' : 'disabled'} for candidate.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update candidate consent.',
      });
    }
  }

  async function handleSendManual(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (readOnly || !selectedSubmissionId || !manualBody.trim()) return;
    setBanner(null);
    setSendingManual(true);
    try {
      const res = await sendManualFollowupMessage(token, {
        submissionId: selectedSubmissionId,
        channel: manualChannel,
        subject: manualChannel === 'email' ? manualSubject.trim() : undefined,
        message: manualBody.trim(),
        stage: 'General',
      });
      setManualBody('');
      await onRefreshOverview();
      if (res.log.deliveryStatus === 'failed') {
        setBanner({
          type: 'error',
          text: `Message logged but delivery failed: ${res.log.errorMessage || 'Check channel configuration.'}`,
        });
      } else {
        setBanner({
          type: 'success',
          text: `${manualChannel === 'whatsapp' ? 'WhatsApp' : 'Email'} follow-up sent and logged.`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to send follow-up message.',
      });
    } finally {
      setSendingManual(false);
    }
  }

  async function handleSaveRule(ruleId: string) {
    if (!canManageRules) return;
    const draft = ruleDrafts[ruleId];
    if (!draft) return;
    setBanner(null);
    setSavingRuleId(ruleId);
    try {
      await updateFollowupRule(token, {
        ruleId: draft.ruleId,
        delayMinutes: draft.delayMinutes,
        channel: draft.channel,
        enabled: draft.enabled,
        subjectTemplate: draft.subjectTemplate,
        templateText: draft.templateText,
      });
      await onRefreshOverview();
      setBanner({ type: 'success', text: `Saved follow-up schedule for ${draft.stage}.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save follow-up rule.',
      });
    } finally {
      setSavingRuleId(null);
    }
  }

  async function handleRunSchedulerNow() {
    if (!canManageRules) return;
    setBanner(null);
    setRunningScheduler(true);
    try {
      const res = await runScheduledFollowupsNow(token, companyId);
      await onRefreshOverview();
      setBanner({
        type: 'success',
        text: `Scheduler evaluated ${res.evaluated} candidate stage checkpoints and dispatched ${res.dispatched} new follow-up(s).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to execute follow-up scheduler.',
      });
    } finally {
      setRunningScheduler(false);
    }
  }

  return (
    <div className="space-y-5">
      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2 ${
            banner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {banner.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Stage Follow-up Rules */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Stage Follow-up Schedules
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automate follow-ups at Profile Submission, Interview Scheduling, Interview Completion, Offer, and Joining with strict duplicate prevention.
            </p>
          </div>
          {canManageRules && (
            <button
              type="button"
              disabled={runningScheduler}
              onClick={() => void handleRunSchedulerNow()}
              className="min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-60"
            >
              {runningScheduler ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Run Scheduled Follow-ups Now</span>
            </button>
          )}
        </div>

        <div className="space-y-3">
          {overview.rules.map((rule) => {
            const draft = ruleDrafts[rule.ruleId] || rule;
            return (
              <div
                key={rule.ruleId}
                className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canManageRules}
                        checked={draft.enabled}
                        onChange={(e) =>
                          setRuleDrafts((prev) => ({
                            ...prev,
                            [rule.ruleId]: { ...draft, enabled: e.target.checked },
                          }))
                        }
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span className="font-display text-sm font-semibold text-slate-900">
                        {rule.stage}
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs text-slate-600 flex items-center gap-1.5">
                      <span>Delay (mins):</span>
                      <input
                        type="number"
                        min={0}
                        max={43200}
                        disabled={!canManageRules}
                        value={draft.delayMinutes}
                        onChange={(e) =>
                          setRuleDrafts((prev) => ({
                            ...prev,
                            [rule.ruleId]: {
                              ...draft,
                              delayMinutes: Math.max(0, Number(e.target.value) || 0),
                            },
                          }))
                        }
                        className="w-20 h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono"
                      />
                    </label>

                    <select
                      aria-label={`Channel for ${rule.stage}`}
                      disabled={!canManageRules}
                      value={draft.channel}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleId]: {
                            ...draft,
                            channel: e.target.value as 'email' | 'whatsapp' | 'both',
                          },
                        }))
                      }
                      className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                    >
                      <option value="email">Email Only</option>
                      <option value="whatsapp">WhatsApp Only</option>
                      <option value="both">Email + WhatsApp</option>
                    </select>

                    {canManageRules && (
                      <button
                        type="button"
                        disabled={savingRuleId === rule.ruleId}
                        onClick={() => void handleSaveRule(rule.ruleId)}
                        className="h-8 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        {savingRuleId === rule.ruleId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : null}
                        <span>Save Rule</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input
                    type="text"
                    disabled={!canManageRules}
                    value={draft.subjectTemplate}
                    onChange={(e) =>
                      setRuleDrafts((prev) => ({
                        ...prev,
                        [rule.ruleId]: { ...draft, subjectTemplate: e.target.value },
                      }))
                    }
                    placeholder="Email subject template"
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                  <textarea
                    rows={2}
                    disabled={!canManageRules}
                    value={draft.templateText}
                    onChange={(e) =>
                      setRuleDrafts((prev) => ({
                        ...prev,
                        [rule.ruleId]: { ...draft, templateText: e.target.value },
                      }))
                    }
                    placeholder="Follow-up message template"
                    className="rounded-lg border border-slate-300 bg-white p-2 text-xs"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Candidate Consent & Direct Recruiter Follow-up */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Candidate Consent &amp; Selection
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              {filteredCandidates.length}
            </span>
          </div>
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter candidates..."
            className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
          />
          <select
            aria-label="Select candidate for follow-up"
            value={selectedSubmissionId}
            onChange={(e) => setSelectedSubmissionId(e.target.value)}
            className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            {filteredCandidates.length === 0 ? (
              <option value="">No candidates match</option>
            ) : (
              filteredCandidates.map((cand) => (
                <option key={cand.submissionId} value={cand.submissionId}>
                  {cand.candidateName} ({cand.email})
                </option>
              ))
            )}
          </select>

          {selectedConsent && (
            <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
              <p className="font-semibold text-slate-700">Notification Consent</p>
              <label className={`flex items-center gap-2 ${canEditCommunications ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'}`}>
                <input
                  type="checkbox"
                  disabled={!canEditCommunications}
                  checked={selectedConsent.emailConsent}
                  onChange={(e) => void handleConsentToggle('emailConsent', e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                <span>Email Follow-ups</span>
              </label>
              <label className={`flex items-center gap-2 ${canEditCommunications ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'}`}>
                <input
                  type="checkbox"
                  disabled={!canEditCommunications}
                  checked={selectedConsent.whatsappConsent}
                  onChange={(e) => void handleConsentToggle('whatsappConsent', e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700"
                />
                <span>
                  WhatsApp Business Updates{' '}
                  {!overview.capabilities.whatsappConfigured && (
                    <span className="text-[11px] text-amber-700">(API credentials pending)</span>
                  )}
                </span>
              </label>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => void handleSendManual(e)}
          className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-emerald-700 shrink-0" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Direct Recruiter Follow-up Message
              </h3>
            </div>
            {readOnly && (
              <span className="text-[11px] text-slate-500">Disabled in read-only inspection</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canEditCommunications}
              onClick={() => setManualChannel('email')}
              className={`flex-1 h-8 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 disabled:opacity-60 ${
                manualChannel === 'email'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Email</span>
            </button>
            <button
              type="button"
              disabled={!canEditCommunications}
              onClick={() => setManualChannel('whatsapp')}
              className={`flex-1 h-8 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 disabled:opacity-60 ${
                manualChannel === 'whatsapp'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </button>
          </div>
          {manualChannel === 'email' && (
            <input
              type="text"
              disabled={!canEditCommunications}
              value={manualSubject}
              onChange={(e) => setManualSubject(e.target.value)}
              placeholder="Email subject"
              className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-700 focus:outline-none disabled:bg-slate-50"
            />
          )}
          <textarea
            rows={3}
            disabled={!canEditCommunications}
            value={manualBody}
            onChange={(e) => setManualBody(e.target.value)}
            placeholder={
              readOnly
                ? 'Sending direct follow-ups is disabled while inspecting a client company.'
                : 'Write a personal update for the selected candidate...'
            }
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-blue-700 focus:outline-none disabled:bg-slate-50"
            required
          />
          {canEditCommunications && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sendingManual || !selectedSubmissionId}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {sendingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>Send {manualChannel === 'whatsapp' ? 'WhatsApp' : 'Email'}</span>
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Communication History */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Recent Communication History
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Candidate ID</th>
                <th className="py-2.5 px-4">Stage</th>
                <th className="py-2.5 px-4">Channel</th>
                <th className="py-2.5 px-4">Sender</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.logs.slice(0, 50).map((log) => (
                <tr key={log.messageId} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono">{log.submissionId}</td>
                  <td className="py-2.5 px-4">{log.stage}</td>
                  <td className="py-2.5 px-4 uppercase">{log.channel}</td>
                  <td className="py-2.5 px-4">{log.senderLabel}</td>
                  <td className="py-2.5 px-4 font-mono">{log.deliveryStatus}</td>
                  <td className="py-2.5 px-4 max-w-xs truncate" title={log.body}>
                    {log.body}
                  </td>
                </tr>
              ))}
              {overview.logs.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No communication logs recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
