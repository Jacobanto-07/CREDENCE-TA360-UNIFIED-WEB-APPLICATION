import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type { ProfileSubmission } from '../../types/profileSubmission';
import type {
  BackendAutomationCapabilities,
  CandidateConsent,
  ChatbotContextResponse,
  CommunicationLogEntry,
  FollowupConversation,
  FollowupOverviewResponse,
  FollowupRule,
  MessageChannel,
} from '../../types/interviewAutomation';
import {
  askChatbotGroundedReply,
  controlChatbotConversation,
  fetchChatbotContext,
  runScheduledFollowupsNow,
  sendManualFollowupMessage,
  updateCandidateConsent,
  updateFollowupRule,
} from '../../services/interviewAutomationApi';

interface FollowupAutomationPanelProps {
  token: string;
  isAdmin: boolean;
  candidates: ProfileSubmission[];
  overview: FollowupOverviewResponse;
  initialView?: 'inbox' | 'rules';
  onRefreshOverview: () => Promise<void>;
}

export function FollowupAutomationPanel({
  token,
  isAdmin,
  candidates,
  overview,
  initialView = 'inbox',
  onRefreshOverview,
}: FollowupAutomationPanelProps) {
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string>(
    candidates[0]?.submissionId || ''
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [ctxData, setCtxData] = useState<ChatbotContextResponse | null>(null);
  const [loadingCtx, setLoadingCtx] = useState(false);

  const [questionText, setQuestionText] = useState('');
  const [questionChannel, setQuestionChannel] = useState<MessageChannel>('chatbot');
  const [sendAiToCandidate, setSendAiToCandidate] = useState(false);
  const [askingBot, setAskingBot] = useState(false);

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

  useEffect(() => {
    if (!selectedSubmissionId || !token) {
      setCtxData(null);
      return;
    }
    let cancelled = false;
    setLoadingCtx(true);
    fetchChatbotContext(token, selectedSubmissionId)
      .then((res) => {
        if (!cancelled) setCtxData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setBanner({
            type: 'error',
            text: err instanceof Error ? err.message : 'Unable to load candidate conversation.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCtx(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSubmissionId, token]);

  const conversationBySubId = useMemo(() => {
    const map = new Map<string, FollowupConversation>();
    for (const c of overview.conversations) {
      map.set(c.submissionId, c);
    }
    return map;
  }, [overview.conversations]);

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

  async function refreshSelectedContext() {
    if (!selectedSubmissionId) return;
    const res = await fetchChatbotContext(token, selectedSubmissionId);
    setCtxData(res);
    await onRefreshOverview();
  }

  async function handleConsentToggle(field: 'emailConsent' | 'whatsappConsent', value: boolean) {
    if (!selectedSubmissionId) return;
    setBanner(null);
    try {
      const updated = await updateCandidateConsent(token, {
        submissionId: selectedSubmissionId,
        [field]: value,
      });
      setCtxData((prev) => (prev ? { ...prev, consent: updated } : prev));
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

  async function handleControl(
    action: 'pause' | 'resume' | 'takeover' | 'escalate' | 'resolve_escalation'
  ) {
    if (!selectedSubmissionId) return;
    setBanner(null);
    try {
      const conv = await controlChatbotConversation(
        token,
        selectedSubmissionId,
        action,
        action === 'escalate' ? 'Escalated by staff for manual attention' : undefined
      );
      setCtxData((prev) => (prev ? { ...prev, conversation: conv } : prev));
      await onRefreshOverview();
      setBanner({
        type: 'success',
        text:
          action === 'takeover'
            ? 'Recruiter takeover activated. AI auto-replies are paused.'
            : action === 'pause'
              ? 'AI follow-up paused for this candidate.'
              : action === 'resume'
                ? 'AI follow-up resumed.'
                : action === 'escalate'
                  ? 'Conversation flagged as escalated.'
                  : 'Escalation resolved.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update conversation state.',
      });
    }
  }

  async function handleAskChatbot(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedSubmissionId || !questionText.trim()) return;
    setBanner(null);
    setAskingBot(true);
    try {
      const res = await askChatbotGroundedReply(token, {
        submissionId: selectedSubmissionId,
        question: questionText.trim(),
        channel: questionChannel,
        sendToCandidate: sendAiToCandidate,
      });
      setQuestionText('');
      await refreshSelectedContext();
      if (res.blockedByPause) {
        setBanner({
          type: 'error',
          text:
            res.message ||
            'AI automation is paused or taken over. Candidate message logged for manual recruiter reply.',
        });
      } else {
        setBanner({
          type: 'success',
          text: res.escalated
            ? 'Grounded reply generated and conversation flagged for recruiter escalation.'
            : 'Grounded AI reply generated from verified TA360 records.',
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate chatbot response.',
      });
    } finally {
      setAskingBot(false);
    }
  }

  async function handleSendManual(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedSubmissionId || !manualBody.trim()) return;
    setBanner(null);
    setSendingManual(true);
    try {
      const res = await sendManualFollowupMessage(token, {
        submissionId: selectedSubmissionId,
        channel: manualChannel,
        subject: manualChannel === 'email' ? manualSubject.trim() : undefined,
        message: manualBody.trim(),
        stage: ctxData?.context.currentStage || 'General',
      });
      setManualBody('');
      await refreshSelectedContext();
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
    setBanner(null);
    setRunningScheduler(true);
    try {
      const res = await runScheduledFollowupsNow(token);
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

      {initialView === 'inbox' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Candidate List */}
          <aside className="lg:col-span-4 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col max-h-[760px]">
            <div className="p-3.5 border-b border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Candidate Conversations
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  {filteredCandidates.length}
                </span>
              </div>
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search candidate, email, ID..."
                className="w-full h-9 rounded-lg border border-slate-300 px-3 text-xs focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {filteredCandidates.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No candidate profiles match your filter.
                </div>
              ) : (
                filteredCandidates.map((cand) => {
                  const conv = conversationBySubId.get(cand.submissionId);
                  const cons = consentBySubId.get(cand.submissionId);
                  const isActive = cand.submissionId === selectedSubmissionId;
                  return (
                    <button
                      key={cand.submissionId}
                      type="button"
                      onClick={() => setSelectedSubmissionId(cand.submissionId)}
                      className={`w-full text-left px-3.5 py-3 transition-colors ${
                        isActive ? 'bg-blue-50/80 border-l-4 border-l-blue-700' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {cand.candidateName}
                        </p>
                        {conv?.escalated && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                            Escalated
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{cand.email}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {conv?.currentStage || 'Profile Submission'}
                        </span>
                        {conv?.aiPaused && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                            {conv.takenOverBy ? 'Recruiter Takeover' : 'AI Paused'}
                          </span>
                        )}
                        {cons?.whatsappConsent && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                            WA Opt-In
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Column: Grounded AI & Manual Follow-up Thread */}
          <div className="lg:col-span-8 space-y-4">
            {!selectedSubmissionId ? (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                Select a candidate to inspect conversation history, manage AI controls, or send Email/WhatsApp follow-ups.
              </div>
            ) : loadingCtx && !ctxData ? (
              <div className="bg-white rounded-xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading verified candidate context...</span>
              </div>
            ) : ctxData ? (
              <>
                {/* Candidate Header & Controls */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-slate-900">
                          {ctxData.context.candidateName}
                        </h3>
                        <span className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-[11px] font-medium text-blue-800">
                          {ctxData.context.currentStage}
                        </span>
                        {ctxData.conversation.escalated && (
                          <span className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-[11px] font-medium text-red-800 inline-flex items-center gap-1">
                            <ShieldAlert className="h-3 w-3" />
                            Escalated
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {ctxData.context.jobTitle} · <span className="font-mono">{ctxData.context.candidateEmail}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Verified Records — Shortlist: <strong>{ctxData.context.shortlistStatus}</strong> · Interview:{' '}
                        <strong>{ctxData.context.interviewStatus}</strong> · Selection:{' '}
                        <strong>{ctxData.context.selectionStatus}</strong> · Offer:{' '}
                        <strong>{ctxData.context.publicOfferStatus}</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {ctxData.conversation.aiPaused ? (
                        <button
                          type="button"
                          onClick={() => void handleControl('resume')}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>Resume AI</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleControl('pause')}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <Pause className="h-3.5 w-3.5" />
                            <span>Pause AI</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleControl('takeover')}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-900 inline-flex items-center gap-1"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>Take Over</span>
                          </button>
                        </>
                      )}

                      {ctxData.conversation.escalated ? (
                        <button
                          type="button"
                          onClick={() => void handleControl('resolve_escalation')}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                        >
                          Resolve Escalation
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleControl('escalate')}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-medium text-red-800 inline-flex items-center gap-1"
                        >
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Escalate</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Consent Toggles */}
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs">
                    <span className="font-semibold text-slate-700">Candidate Consent:</span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ctxData.consent.emailConsent}
                        onChange={(e) => void handleConsentToggle('emailConsent', e.target.checked)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>Email Follow-ups</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ctxData.consent.whatsappConsent}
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
                </div>

                {/* Conversation History */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <h4 className="font-display text-sm font-semibold text-slate-900">
                    Conversation &amp; Communication Log
                  </h4>
                  <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                    {ctxData.messages.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">
                        No automated or manual messages recorded yet for this candidate.
                      </p>
                    ) : (
                      ctxData.messages.map((msg: CommunicationLogEntry) => (
                        <div
                          key={msg.messageId}
                          className={`rounded-lg border p-3 text-xs space-y-1 ${
                            msg.direction === 'inbound'
                              ? 'bg-slate-50 border-slate-200 mr-8'
                              : msg.senderType === 'ai'
                                ? 'bg-blue-50/70 border-blue-200 ml-8'
                                : 'bg-emerald-50/70 border-emerald-200 ml-8'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-slate-800">
                              {msg.senderLabel} · {msg.channel.toUpperCase()}
                            </span>
                            <span className="font-mono text-slate-500">
                              {msg.deliveryStatus} · {new Date(msg.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {msg.subject && (
                            <p className="font-medium text-slate-800">Subject: {msg.subject}</p>
                          )}
                          <p className="text-slate-700 whitespace-pre-wrap">{msg.body}</p>
                          {msg.errorMessage && (
                            <p className="text-[11px] text-red-700">Error: {msg.errorMessage}</p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Two Composers: AI Grounded Reply Simulator / Candidate Q&A & Manual Recruiter Reply */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <form
                    onSubmit={(e) => void handleAskChatbot(e)}
                    className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
                  >
                    <div className="flex items-center gap-2">
                      <Bot className="h-4 w-4 text-blue-700 shrink-0" />
                      <h4 className="font-display text-sm font-semibold text-slate-900">
                        AI Candidate Q&amp;A (Grounded)
                      </h4>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Generates replies strictly from verified TA360 records. Never fabricates results or offers.
                    </p>
                    <textarea
                      rows={3}
                      value={questionText}
                      onChange={(e) => setQuestionText(e.target.value)}
                      placeholder="Enter candidate question (e.g. When is my next interview round?)"
                      className="w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-blue-700 focus:outline-none"
                      required
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={questionChannel}
                        onChange={(e) => setQuestionChannel(e.target.value as MessageChannel)}
                        aria-label="Reply channel"
                        className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      >
                        <option value="chatbot">In-App Thread</option>
                        <option value="email">Reply via Email</option>
                        <option value="whatsapp">Reply via WhatsApp</option>
                      </select>

                      {questionChannel !== 'chatbot' && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={sendAiToCandidate}
                            onChange={(e) => setSendAiToCandidate(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span>Dispatch immediately</span>
                        </label>
                      )}

                      <button
                        type="submit"
                        disabled={askingBot}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {askingBot ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />}
                        <span>Generate AI Reply</span>
                      </button>
                    </div>
                  </form>

                  <form
                    onSubmit={(e) => void handleSendManual(e)}
                    className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
                  >
                    <div className="flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-emerald-700 shrink-0" />
                      <h4 className="font-display text-sm font-semibold text-slate-900">
                        Direct Recruiter Message
                      </h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setManualChannel('email')}
                        className={`flex-1 h-8 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 ${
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
                        onClick={() => setManualChannel('whatsapp')}
                        className={`flex-1 h-8 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 ${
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
                        value={manualSubject}
                        onChange={(e) => setManualSubject(e.target.value)}
                        placeholder="Email subject"
                        className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs focus:border-blue-700 focus:outline-none"
                      />
                    )}
                    <textarea
                      rows={manualChannel === 'email' ? 2 : 3}
                      value={manualBody}
                      onChange={(e) => setManualBody(e.target.value)}
                      placeholder="Write a personal update for the candidate..."
                      className="w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-blue-700 focus:outline-none"
                      required
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={sendingManual}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {sendingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        <span>Send {manualChannel === 'whatsapp' ? 'WhatsApp' : 'Email'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        /* Follow-up Stage Rules & Audit Logs View */
        <div className="space-y-5">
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
              {isAdmin && (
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
                            disabled={!isAdmin}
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
                            disabled={!isAdmin}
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
                          disabled={!isAdmin}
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

                        {isAdmin && (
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
                        disabled={!isAdmin}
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
                        disabled={!isAdmin}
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
      )}
    </div>
  );
}
