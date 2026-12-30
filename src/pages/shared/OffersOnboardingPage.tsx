import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  FileSignature,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { DocumentsModal } from '../../components/offers/DocumentsModal';
import { InterviewModal } from '../../components/offers/InterviewModal';
import { OfferFormModal } from '../../components/offers/OfferFormModal';
import { OnboardingModal } from '../../components/offers/OnboardingModal';
import { WorkflowStepper } from '../../components/offers/WorkflowStepper';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  approveOffer,
  fetchOffersOnboardingWorkspace,
  generateOfferLetterPdf,
  isOffersModuleNotDeployedError,
  markOfferAsSent,
  recordCandidateOfferResponse,
  rejectOffer,
  saveOfferRecord,
  submitOfferForApproval,
  upsertEmployeeOnboarding,
  upsertInterviewRecord,
  upsertOnboardingDocument,
} from '../../services/offersOnboardingApi';
import { TrackerApiError } from '../../services/trackerApi';
import type {
  CandidateOfferResponse,
  EmployeeOnboardingStatus,
  HiringPipelineStageKey,
  InterviewRecord,
  OfferAuditEntry,
  OfferRecord,
  OfferWorkflowStatus,
  OffersOnboardingRow,
  OffersOnboardingWorkspace,
  SaveOfferInput,
  UpsertDocumentInput,
  UpsertInterviewInput,
  UpsertOnboardingInput,
} from '../../types/offersOnboarding';
import {
  OFFER_STATUS_OPTIONS,
  ONBOARDING_STATUS_OPTIONS,
  REQUIRED_DOCUMENT_TYPES,
  WORKFLOW_STAGES,
  buildOffersOnboardingRows,
  computeOffersOnboardingSummary,
  getOfferStatusBadgeClass,
} from '../../utils/offersOnboardingUtils';
import { displayOrDash } from '../../utils/profileSubmissionUtils';

interface OffersOnboardingPageProps {
  mode: 'admin' | 'recruiter';
}

type KpiFilterKey =
  | 'all'
  | 'pending_approvals'
  | 'offers_sent'
  | 'offers_accepted'
  | 'offers_rejected'
  | 'docs_pending'
  | 'expected_joiners'
  | 'joined';

const EMPTY_WORKSPACE: OffersOnboardingWorkspace = {
  candidates: [],
  requirements: [],
  users: [],
  interviews: [],
  offers: [],
  documents: [],
  onboarding: [],
  auditHistory: [],
  companyBranding: {
    companyName: 'Credence Bright Labs',
    companyAddress: '',
    companyEmail: '',
    signatoryName: 'Talent Acquisition & HR',
    signatoryTitle: 'Human Resources',
  },
};

export function OffersOnboardingPage({ mode }: OffersOnboardingPageProps) {
  const isAdmin = mode === 'admin';
  const { token, user, handleAuthFailure } = useAuth();
  const { selectedCompanyId, isCompanyReadOnly } = useTracker();
  const canMutate = !isCompanyReadOnly;
  const companyScopeFilter = user?.role === 'SUPER_ADMIN' ? selectedCompanyId : undefined;
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedSubmissionId = searchParams.get('submissionId')?.trim() || '';

  const [workspace, setWorkspace] = useState<OffersOnboardingWorkspace>(EMPTY_WORKSPACE);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moduleMissing, setModuleMissing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<HiringPipelineStageKey | 'all'>('all');
  const [offerStatusFilter, setOfferStatusFilter] = useState<OfferWorkflowStatus | 'all'>('all');
  const [onboardingFilter, setOnboardingFilter] = useState<EmployeeOnboardingStatus | 'all'>('all');
  const [kpiFilter, setKpiFilter] = useState<KpiFilterKey>('all');

  // Modal state
  const [interviewRow, setInterviewRow] = useState<OffersOnboardingRow | null>(null);
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [offerInitialSubmissionId, setOfferInitialSubmissionId] = useState('');
  const [editingOffer, setEditingOffer] = useState<OfferRecord | null>(null);
  const [documentsRow, setDocumentsRow] = useState<OffersOnboardingRow | null>(null);
  const [onboardingRow, setOnboardingRow] = useState<OffersOnboardingRow | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    setModuleMissing(false);
    try {
      const data = await fetchOffersOnboardingWorkspace(token, companyScopeFilter);
      setWorkspace(data);
    } catch (err) {
      if (
        err instanceof TrackerApiError &&
        (err.code === 'UNAUTHORIZED' || err.code === 'SESSION_EXPIRED')
      ) {
        handleAuthFailure(err.message);
        return;
      }
      if (isOffersModuleNotDeployedError(err)) {
        setModuleMissing(true);
        setLoadError(
          'The Offers & Onboarding Apps Script backend is not deployed on this Web App yet.'
        );
      } else {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load Offers & Onboarding data.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token, companyScopeFilter, handleAuthFailure]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    setInterviewRow(null);
    setOfferModalOpen(false);
    setEditingOffer(null);
    setDocumentsRow(null);
    setOnboardingRow(null);
  }, [companyScopeFilter]);

  useEffect(() => {
    if (linkedSubmissionId) {
      setSearch(linkedSubmissionId);
    }
  }, [linkedSubmissionId]);

  const rows = useMemo(() => buildOffersOnboardingRows(workspace), [workspace]);
  const summary = useMemo(() => computeOffersOnboardingSummary(rows), [rows]);

  const interviewsBySubmission = useMemo(() => {
    const map = new Map<string, InterviewRecord[]>();
    for (const item of workspace.interviews) {
      const list = map.get(item.submissionId) ?? [];
      list.push(item);
      map.set(item.submissionId, list);
    }
    for (const [key, list] of map.entries()) {
      map.set(
        key,
        [...list].sort((a, b) =>
          String(b.interviewDate || b.updatedAt).localeCompare(String(a.interviewDate || a.updatedAt))
        )
      );
    }
    return map;
  }, [workspace.interviews]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (stageFilter !== 'all' && row.stageKey !== stageFilter) return false;
      if (offerStatusFilter !== 'all' && row.latestOffer?.offerStatus !== offerStatusFilter) {
        return false;
      }
      if (
        onboardingFilter !== 'all' &&
        row.onboarding?.onboardingStatus !== onboardingFilter
      ) {
        return false;
      }

      if (kpiFilter !== 'all') {
        const offer = row.latestOffer;
        switch (kpiFilter) {
          case 'pending_approvals':
            if (offer?.offerStatus !== 'Pending Approval') return false;
            break;
          case 'offers_sent':
            if (offer?.offerStatus !== 'Sent') return false;
            break;
          case 'offers_accepted':
            if (!row.isAccepted) return false;
            break;
          case 'offers_rejected':
            if (
              offer?.offerStatus !== 'Rejected' &&
              offer?.candidateResponse !== 'Rejected'
            ) {
              return false;
            }
            break;
          case 'docs_pending':
            if (
              !row.isAccepted ||
              row.pendingDocsCount === 0 ||
              row.onboarding?.onboardingStatus === 'Joined'
            ) {
              return false;
            }
            break;
          case 'expected_joiners':
            if (
              !row.isAccepted ||
              row.onboarding?.onboardingStatus === 'Joined' ||
              row.onboarding?.onboardingStatus === 'Not Joined'
            ) {
              return false;
            }
            break;
          case 'joined':
            if (row.onboarding?.onboardingStatus !== 'Joined') return false;
            break;
        }
      }

      if (!q) return true;
      const haystack = [
        row.candidate.candidateName,
        row.candidate.email,
        row.candidate.mobile,
        row.candidate.submissionId,
        row.requirementTitle,
        row.recruiterName,
        row.latestOffer?.offerNumber ?? '',
        row.latestOffer?.designation ?? '',
        row.latestOffer?.department ?? '',
        row.onboarding?.employeeId ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [rows, search, stageFilter, offerStatusFilter, onboardingFilter, kpiFilter]);

  // Keep open documents/interview/onboarding modals synced with latest workspace data
  const activeInterviewRow = interviewRow
    ? rows.find((r) => r.candidate.submissionId === interviewRow.candidate.submissionId) ?? interviewRow
    : null;
  const activeDocumentsRow = documentsRow
    ? rows.find((r) => r.candidate.submissionId === documentsRow.candidate.submissionId) ?? documentsRow
    : null;
  const activeOnboardingRow = onboardingRow
    ? rows.find((r) => r.candidate.submissionId === onboardingRow.candidate.submissionId) ?? onboardingRow
    : null;

  const mergeOfferMutation = useCallback(
    (offer: OfferRecord, auditHistory: OfferAuditEntry[]) => {
      setWorkspace((prev) => {
        const nextOffers = prev.offers.some((o) => o.offerId === offer.offerId)
          ? prev.offers.map((o) => (o.offerId === offer.offerId ? offer : o))
          : [offer, ...prev.offers];

        const nextCandidates = prev.candidates.map((c) => {
          if (c.submissionId !== offer.submissionId) return c;
          let nextOfferStatus = c.offerStatus;
          if (
            offer.offerStatus === 'Sent' ||
            offer.offerStatus === 'Accepted' ||
            offer.candidateResponse === 'Accepted'
          ) {
            nextOfferStatus = 'Offered';
          } else if (offer.candidateResponse === 'Rejected') {
            nextOfferStatus = 'Not Offered';
          }
          return nextOfferStatus === c.offerStatus ? c : { ...c, offerStatus: nextOfferStatus };
        });

        const existingIds = new Set(auditHistory.map((h) => h.historyId));
        const nextHistory = [
          ...auditHistory,
          ...prev.auditHistory.filter((h) => !existingIds.has(h.historyId)),
        ];

        return {
          ...prev,
          offers: nextOffers,
          candidates: nextCandidates,
          auditHistory: nextHistory,
        };
      });
    },
    []
  );

  async function handleSaveInterview(input: UpsertInterviewInput) {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const saved = await upsertInterviewRecord(token, input);
    setWorkspace((prev) => {
      const nextInterviews = prev.interviews.some((i) => i.interviewId === saved.interviewId)
        ? prev.interviews.map((i) => (i.interviewId === saved.interviewId ? saved : i))
        : [saved, ...prev.interviews];

      const nextCandidates = prev.candidates.map((c) => {
        if (c.submissionId !== saved.submissionId) return c;
        return {
          ...c,
          interviewStatus: 'Interviewed' as const,
          selectionStatus:
            saved.overallSelectionStatus === 'Selected' ||
            saved.overallSelectionStatus === 'Not Selected'
              ? saved.overallSelectionStatus
              : c.selectionStatus,
        };
      });

      return { ...prev, interviews: nextInterviews, candidates: nextCandidates };
    });
    setBanner({
      type: 'success',
      text: `Interview round "${saved.interviewRound}" saved.`,
    });
  }

  async function handleSaveOffer(input: SaveOfferInput): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await saveOfferRecord(token, input);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleSubmitOfferForApproval(offerId: string, notes?: string): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await submitOfferForApproval(token, offerId, notes);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleApproveOffer(offerId: string, notes?: string): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await approveOffer(token, offerId, notes);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleRejectOffer(offerId: string, notes: string): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await rejectOffer(token, offerId, notes);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleGeneratePdf(offerId: string): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await generateOfferLetterPdf(token, offerId);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleMarkSent(offerId: string, notes?: string): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await markOfferAsSent(token, offerId, notes);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleRecordResponse(
    offerId: string,
    response: CandidateOfferResponse,
    notes?: string
  ): Promise<OfferRecord> {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const res = await recordCandidateOfferResponse(token, offerId, response, notes);
    mergeOfferMutation(res.offer, res.auditHistory);
    return res.offer;
  }

  async function handleSaveDocument(input: UpsertDocumentInput) {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const saved = await upsertOnboardingDocument(token, input);
    setWorkspace((prev) => {
      const nextDocs = prev.documents.some((d) => d.documentId === saved.documentId)
        ? prev.documents.map((d) => (d.documentId === saved.documentId ? saved : d))
        : [saved, ...prev.documents];
      return { ...prev, documents: nextDocs };
    });
  }

  async function handleSaveOnboarding(input: UpsertOnboardingInput) {
    if (!canMutate) throw new Error('Company inspection view is read-only.');
    if (!token) throw new Error('Authentication required.');
    const saved = await upsertEmployeeOnboarding(token, input);
    setWorkspace((prev) => {
      const nextOnboarding = prev.onboarding.some((o) => o.onboardingId === saved.onboardingId)
        ? prev.onboarding.map((o) => (o.onboardingId === saved.onboardingId ? saved : o))
        : [saved, ...prev.onboarding];
      const nextCandidates = prev.candidates.map((c) => {
        if (c.submissionId !== saved.submissionId) return c;
        if (saved.onboardingStatus === 'Joined') {
          return {
            ...c,
            offerStatus: 'Offered' as const,
            doj: saved.actualJoiningDate || saved.joiningDate || c.doj,
          };
        }
        return c;
      });
      return { ...prev, onboarding: nextOnboarding, candidates: nextCandidates };
    });
    setBanner({
      type: 'success',
      text: `Onboarding updated for ${saved.employeeName} (${saved.onboardingStatus}).`,
    });
  }

  function clearFilters() {
    setSearch('');
    setStageFilter('all');
    setOfferStatusFilter('all');
    setOnboardingFilter('all');
    setKpiFilter('all');
    if (linkedSubmissionId) {
      setSearchParams({});
    }
  }

  function toggleKpi(key: KpiFilterKey) {
    setKpiFilter((prev) => (prev === key ? 'all' : key));
  }

  const hasActiveFilters =
    Boolean(search.trim()) ||
    stageFilter !== 'all' ||
    offerStatusFilter !== 'all' ||
    onboardingFilter !== 'all' ||
    kpiFilter !== 'all';

  const kpiCards: Array<{
    key: KpiFilterKey;
    label: string;
    value: number;
    icon: typeof ClipboardCheck;
    accent: string;
  }> = [
    {
      key: 'pending_approvals',
      label: 'Pending Offer Approvals',
      value: summary.pendingOfferApprovals,
      icon: ClipboardCheck,
      accent: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      key: 'offers_sent',
      label: 'Offers Sent',
      value: summary.offersSent,
      icon: Send,
      accent: 'text-blue-700 bg-blue-50 border-blue-200',
    },
    {
      key: 'offers_accepted',
      label: 'Offers Accepted',
      value: summary.offersAccepted,
      icon: CheckCircle2,
      accent: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      key: 'offers_rejected',
      label: 'Offers Rejected',
      value: summary.offersRejected,
      icon: XCircle,
      accent: 'text-red-700 bg-red-50 border-red-200',
    },
    {
      key: 'docs_pending',
      label: 'Documents Pending',
      value: summary.documentsPending,
      icon: FolderOpen,
      accent: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      key: 'expected_joiners',
      label: 'Expected Joiners',
      value: summary.expectedJoiners,
      icon: CalendarCheck,
      accent: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    },
    {
      key: 'joined',
      label: 'Joined Employees',
      value: summary.joinedEmployees,
      icon: UserCheck,
      accent: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Offers &amp; Onboarding
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {isAdmin
              ? 'Manage interviews, offer approvals, branded offer letters, document verification, and employee onboarding.'
              : 'Record interview feedback and upload onboarding documents for your accepted candidates.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            disabled={loading}
            className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 inline-flex items-center gap-2 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          {isAdmin && canMutate && (
            <button
              type="button"
              disabled={moduleMissing || workspace.candidates.length === 0}
              onClick={() => {
                setEditingOffer(null);
                setOfferInitialSubmissionId(linkedSubmissionId || workspace.candidates[0]?.submissionId || '');
                setOfferModalOpen(true);
              }}
              className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Offer</span>
            </button>
          )}
        </div>
      </div>

      {isCompanyReadOnly && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          Read-only inspection mode: Offers, interviews, documents, and onboarding records for this client company cannot be modified.
        </div>
      )}

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss notification"
            className="p-0.5 rounded hover:bg-black/5"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Backend Setup Notice */}
      {moduleMissing && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Apps Script Backend Update Required</span>
          </div>
          <p className="text-amber-800">
            To activate Offers &amp; Onboarding on your existing Google Apps Script Web App: add{' '}
            <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">
              docs/Code.offersOnboarding.gs
            </code>{' '}
            as <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">OffersOnboarding.gs</code>,
            update <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">Tracker.gs</code>{' '}
            with the updated <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">docs/Code.tracker.gs</code>,
            run <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">setupTrackerSheets()</code>,
            and deploy a new version of the existing Web App.
          </p>
        </div>
      )}

      {/* General Load Error */}
      {loadError && !moduleMissing && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Workflow Stage Overview */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
          Hiring to Joining Workflow
        </p>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-[11px] text-slate-700">
          {WORKFLOW_STAGES.map((stage, idx) => (
            <div key={stage.key} className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setStageFilter((prev) => (prev === stage.key ? 'all' : stage.key))}
                className={`px-2 py-1 rounded-md border font-medium leading-tight whitespace-nowrap transition-colors ${
                  stageFilter === stage.key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {idx + 1}. {stage.label}
              </button>
              {idx < WORKFLOW_STAGES.length - 1 && (
                <span className="text-slate-300 select-none text-[10px] leading-none" aria-hidden="true">
                  →
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 7 KPI Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const active = kpiFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => toggleKpi(card.key)}
              className={`text-left rounded-xl border p-3.5 transition-all bg-white hover:border-slate-300 ${
                active ? 'ring-2 ring-slate-900 border-slate-900' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center ${card.accent}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="font-display text-2xl font-bold text-slate-900 leading-none">
                {card.value}
              </p>
              <p className="text-xs text-slate-600 mt-1.5 leading-snug">{card.label}</p>
            </button>
          );
        })}
      </div>

      {/* Search & Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search candidate, email, phone, offer #, designation, employee ID..."
              className="w-full h-10 rounded-lg border border-slate-300 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by workflow stage"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as HiringPipelineStageKey | 'all')}
              className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Stages</option>
              {WORKFLOW_STAGES.map((stage) => (
                <option key={stage.key} value={stage.key}>
                  {stage.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by offer status"
              value={offerStatusFilter}
              onChange={(e) => setOfferStatusFilter(e.target.value as OfferWorkflowStatus | 'all')}
              className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Offer Status</option>
              {OFFER_STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <select
              aria-label="Filter by onboarding status"
              value={onboardingFilter}
              onChange={(e) =>
                setOnboardingFilter(e.target.value as EmployeeOnboardingStatus | 'all')
              }
              className="flex-1 h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Onboarding</option>
              {ONBOARDING_STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="h-10 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Candidate Pipeline Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {loading && rows.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            <span>Loading Offers &amp; Onboarding pipeline...</span>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FileSignature className="h-8 w-8 text-slate-300 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">No matching candidate records</p>
            <p className="text-xs text-slate-500">
              {hasActiveFilters
                ? 'Try clearing your search or status filters.'
                : 'Candidates from Profile Submissions appear here automatically.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[980px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Candidate &amp; Role</th>
                  <th className="py-3 px-4">Workflow Stage</th>
                  <th className="py-3 px-4">Interview</th>
                  <th className="py-3 px-4">{isAdmin ? 'Offer & CTC' : 'Offer Status'}</th>
                  <th className="py-3 px-4">Documents</th>
                  <th className="py-3 px-4">Onboarding / DOJ</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredRows.map((row) => {
                  const verifiedCount = REQUIRED_DOCUMENT_TYPES.filter((type) =>
                    row.documents.some((d) => d.documentType === type && d.status === 'Verified')
                  ).length;

                  return (
                    <tr key={row.candidate.submissionId} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900">
                          {row.candidate.candidateName}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">{row.requirementTitle}</p>
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                          {row.candidate.submissionId}
                          {isAdmin && row.recruiterName ? ` · ${row.recruiterName}` : ''}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 space-y-1.5">
                        <span className="inline-block text-xs font-semibold text-slate-800">
                          {row.stageLabel}
                        </span>
                        <WorkflowStepper currentStage={row.stageKey} compact />
                      </td>

                      <td className="py-3.5 px-4">
                        {row.latestInterview ? (
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-slate-800">
                              {row.latestInterview.interviewRound}
                            </p>
                            <div className="flex flex-wrap gap-1">
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(
                                  row.latestInterview.interviewResult
                                )}`}
                              >
                                {row.latestInterview.interviewResult}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(
                                  row.latestInterview.overallSelectionStatus
                                )}`}
                              >
                                {row.latestInterview.overallSelectionStatus}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(
                              row.candidate.selectionStatus
                            )}`}
                          >
                            {row.candidate.selectionStatus}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        {row.latestOffer ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(
                                  row.latestOffer.offerStatus
                                )}`}
                              >
                                {row.latestOffer.offerStatus}
                              </span>
                              {isAdmin && row.latestOffer.pdfFileId && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700">
                                  <FileText className="h-3 w-3" aria-hidden="true" />
                                  PDF
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 font-mono">
                              {row.latestOffer.offerNumber} (v{row.latestOffer.offerVersion})
                            </p>
                            {isAdmin && row.latestOffer.offeredCtc && (
                              <p className="text-xs font-medium text-slate-800">
                                {row.latestOffer.offeredCtc}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">No offer yet</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        {row.isAccepted ? (
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-slate-800">
                              {verifiedCount} / {REQUIRED_DOCUMENT_TYPES.length} verified
                            </p>
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${
                                row.isDocsComplete
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {row.isDocsComplete
                                ? 'Complete'
                                : `${row.pendingDocsCount} pending`}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Awaiting acceptance</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        {row.onboarding ? (
                          <div className="space-y-1">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${getOfferStatusBadgeClass(
                                row.onboarding.onboardingStatus
                              )}`}
                            >
                              {row.onboarding.onboardingStatus}
                            </span>
                            <p className="text-[11px] text-slate-600 font-mono">
                              {displayOrDash(row.onboarding.actualJoiningDate || row.onboarding.joiningDate)}
                            </p>
                            {row.onboarding.employeeId && (
                              <p className="text-[11px] text-slate-500 font-mono">
                                {row.onboarding.employeeId}
                              </p>
                            )}
                          </div>
                        ) : row.latestOffer?.joiningDate ? (
                          <p className="text-xs text-slate-600 font-mono">
                            {row.latestOffer.joiningDate}
                          </p>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        {canMutate ? (
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInterviewRow(row)}
                              className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                            >
                              Interview
                            </button>

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingOffer(row.latestOffer);
                                  setOfferInitialSubmissionId(row.candidate.submissionId);
                                  setOfferModalOpen(true);
                                }}
                                className="h-8 px-2.5 rounded-lg border border-slate-900 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white"
                              >
                                {row.latestOffer ? 'Offer' : 'Create Offer'}
                              </button>
                            )}

                            {row.isAccepted && row.latestOffer && (
                              <button
                                type="button"
                                onClick={() => setDocumentsRow(row)}
                                className="h-8 px-2.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-900"
                              >
                                Documents
                              </button>
                            )}

                            {isAdmin && row.isAccepted && row.latestOffer && (
                              <button
                                type="button"
                                onClick={() => setOnboardingRow(row)}
                                className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-medium text-emerald-900"
                              >
                                Onboarding
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modals */}
      {canMutate && (
        <InterviewModal
          open={Boolean(activeInterviewRow)}
          candidate={activeInterviewRow?.candidate ?? null}
          requirementTitle={activeInterviewRow?.requirementTitle ?? ''}
          interviews={activeInterviewRow?.interviews ?? []}
          editingInterview={activeInterviewRow?.latestInterview ?? null}
          onClose={() => setInterviewRow(null)}
          onSave={handleSaveInterview}
        />
      )}

      {isAdmin && canMutate && (
        <OfferFormModal
          open={offerModalOpen}
          candidates={workspace.candidates}
          requirements={workspace.requirements}
          interviewsBySubmission={interviewsBySubmission}
          existingOffers={workspace.offers}
          initialSubmissionId={offerInitialSubmissionId}
          editingOffer={editingOffer}
          auditHistory={workspace.auditHistory}
          onClose={() => setOfferModalOpen(false)}
          onSaveOffer={handleSaveOffer}
          onSubmitForApproval={handleSubmitOfferForApproval}
          onApprove={handleApproveOffer}
          onReject={handleRejectOffer}
          onGeneratePdf={handleGeneratePdf}
          onMarkSent={handleMarkSent}
          onRecordResponse={handleRecordResponse}
        />
      )}

      {canMutate && (
        <DocumentsModal
          open={Boolean(activeDocumentsRow)}
          isAdmin={isAdmin}
          candidate={activeDocumentsRow?.candidate ?? null}
          offer={activeDocumentsRow?.latestOffer ?? null}
          documents={activeDocumentsRow?.documents ?? []}
          onClose={() => setDocumentsRow(null)}
          onSaveDocument={handleSaveDocument}
        />
      )}

      {isAdmin && canMutate && (
        <OnboardingModal
          open={Boolean(activeOnboardingRow)}
          candidate={activeOnboardingRow?.candidate ?? null}
          offer={activeOnboardingRow?.latestOffer ?? null}
          existingOnboarding={activeOnboardingRow?.onboarding ?? null}
          onClose={() => setOnboardingRow(null)}
          onSave={handleSaveOnboarding}
        />
      )}
    </div>
  );
}
