import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  FileText,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { RequirementMatchModal } from '../../components/profiles/RequirementMatchModal';
import { DeleteConfirmModal } from '../../components/tracker/DeleteConfirmModal';
import { EditRequirementModal } from '../../components/tracker/EditRequirementModal';
import { JobDescriptionModal } from '../../components/tracker/JobDescriptionModal';
import { getPortalLabelFromPath, getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { updateProfileStage } from '../../services/profileSubmissionApi';
import { TrackerApiError } from '../../services/trackerApi';
import type { UpdateProfileStageInput } from '../../types/profileSubmission';
import type { HiringRequirement, RequirementStatus } from '../../types/tracker';

type FilterStatus = 'All' | RequirementStatus;

interface RequirementsLocationState {
  feedback?: {
    type: 'success' | 'error';
    text: string;
  };
}

export function RequirementsPage() {
  const { token, hasRole } = useAuth();
  const isAdmin = hasRole(['SUPER_ADMIN', 'ADMIN_MANAGER']);
  const { state, selectedCompanyId, isCompanyReadOnly, removeRequirement, refresh } = useTracker();
  const location = useLocation();
  const navigate = useNavigate();
  const basePath = getWorkspaceBasePath(location.pathname);
  const portalLabel = getPortalLabelFromPath(basePath);

  const userNameMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u.name])),
    [state.users]
  );

  const requirementTitleMap = useMemo(
    () => new Map(state.requirements.map((r) => [r.requirementId, r.jobTitle])),
    [state.requirements]
  );

  const [viewingJdReq, setViewingJdReq] = useState<HiringRequirement | null>(null);
  const [editingReq, setEditingReq] = useState<HiringRequirement | null>(null);
  const [matchingReq, setMatchingReq] = useState<HiringRequirement | null>(null);
  const [deletingReq, setDeletingReq] = useState<HiringRequirement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    document.title = `Requirements — ${portalLabel} | Credence TA360`;
  }, [portalLabel]);

  useEffect(() => {
    setViewingJdReq(null);
    setEditingReq(null);
    setMatchingReq(null);
    setDeletingReq(null);
    setDeleteError(null);
  }, [selectedCompanyId]);

  useEffect(() => {
    const navState = location.state as RequirementsLocationState | null;
    if (navState?.feedback?.text) {
      setFeedback(navState.feedback);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  const filteredRequirements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.requirements.filter((req) => {
      if (filterStatus !== 'All' && req.status !== filterStatus) return false;
      if (!q) return true;
      return (
        req.requirementId.toLowerCase().includes(q) ||
        req.jobTitle.toLowerCase().includes(q) ||
        (req.companyName ?? '').toLowerCase().includes(q) ||
        req.department.toLowerCase().includes(q) ||
        req.location.toLowerCase().includes(q)
      );
    });
  }, [state.requirements, filterStatus, searchQuery]);

  async function handleConfirmDelete() {
    if (!deletingReq || deleting || isCompanyReadOnly) return;
    if (!isAdmin || !token) {
      const msg = 'Only authenticated Admin users can delete job posts.';
      setDeleteError(msg);
      setFeedback({ type: 'error', text: msg });
      return;
    }

    const target = deletingReq;
    setDeleting(true);
    setDeleteError(null);
    setFeedback(null);
    try {
      await removeRequirement(target.requirementId);
      if (viewingJdReq?.requirementId === target.requirementId) {
        setViewingJdReq(null);
      }
      if (editingReq?.requirementId === target.requirementId) {
        setEditingReq(null);
      }
      if (matchingReq?.requirementId === target.requirementId) {
        setMatchingReq(null);
      }
      setDeletingReq(null);
      setDeleteError(null);
      try {
        await refresh();
      } catch {
        // State was already updated from the delete response
      }
      setFeedback({
        type: 'success',
        text: `Permanently deleted "${target.jobTitle}" (${target.requirementId}).`,
      });
    } catch (err) {
      const message =
        err instanceof TrackerApiError && err.code === 'UNKNOWN_ACTION'
          ? 'Delete API (tracker.deleteRequirement) is not yet deployed on your Google Apps Script Web App. Redeploy docs/Code.tracker.gs as a new version and try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to delete requirement.';
      setDeleteError(message);
      setFeedback({ type: 'error', text: message });
      if (err instanceof TrackerApiError && err.code === 'NOT_FOUND') {
        try {
          await refresh();
        } catch {
          // Keep original NOT_FOUND error visible
        }
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Hiring Requisitions</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Requirements Management
          </h1>
        </div>

        {!isCompanyReadOnly && (
          <Link
            to={`${basePath}/requirements/new`}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Create Requirement</span>
          </Link>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2.5 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Requirements List */}
      <section
        aria-label="Requirements directory"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            {(['All', 'Open', 'On Hold', 'Closed'] as FilterStatus[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterStatus(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterStatus === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID, job, company, location"
              aria-label="Search requirements"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        </div>

        {filteredRequirements.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No matching requirements found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Requirement</th>
                  <th className="py-3 px-4 text-right">Openings</th>
                  <th className="py-3 px-4">Priority / Status</th>
                  <th className="py-3 px-4">Assigned Recruiters</th>
                  <th className="py-3 px-4">Job Description</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredRequirements.map((req) => {
                  const recruiterNames = req.assignedRecruiterIds
                    .map((id) => userNameMap.get(id) ?? id)
                    .filter(Boolean);
                  const hasJd = Boolean((req.jobDescription || '').trim());

                  return (
                    <tr key={req.requirementId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <Link
                          to={`${basePath}/requirements/${encodeURIComponent(req.requirementId)}`}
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
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {req.openings}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            req.priority === 'High'
                              ? 'text-red-700'
                              : req.priority === 'Medium'
                                ? 'text-slate-900'
                                : 'text-slate-500'
                          }`}
                        >
                          {req.priority}
                        </span>
                        <span className="text-slate-300 mx-1.5" aria-hidden="true">
                          /
                        </span>
                        <span
                          className={`font-medium ${
                            req.status === 'Open'
                              ? 'text-emerald-700'
                              : req.status === 'On Hold'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {recruiterNames.length > 0
                          ? recruiterNames.join(', ')
                          : 'Unassigned'}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        {hasJd ? (
                          <button
                            type="button"
                            onClick={() => setViewingJdReq(req)}
                            className="min-h-[32px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-800 font-medium inline-flex items-center gap-1"
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              View ({req.jdSource === 'AI' ? 'AI' : 'Manual'})
                            </span>
                          </button>
                        ) : (
                          <span className="text-slate-400">Not added</span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap sm:flex-nowrap items-center justify-end gap-2">
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => setMatchingReq(req)}
                              title="Find matching candidates using approved JD"
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1"
                            >
                              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Find Matches</span>
                            </button>
                          )}
                          {!isCompanyReadOnly && (
                            <button
                              type="button"
                              onClick={() => setEditingReq(req)}
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          )}
                          {isAdmin && !isCompanyReadOnly && (
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => {
                                setDeleteError(null);
                                setDeletingReq(req);
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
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

      <JobDescriptionModal
        requirement={viewingJdReq}
        onClose={() => setViewingJdReq(null)}
      />

      <EditRequirementModal
        requirement={editingReq}
        onClose={() => setEditingReq(null)}
        onSaved={(saved) =>
          setFeedback({
            type: 'success',
            text: `Requirement ${saved.requirementId} updated successfully.`,
          })
        }
      />

      <RequirementMatchModal
        requirement={isAdmin ? matchingReq : null}
        readOnly={isCompanyReadOnly}
        recruiterNameMap={userNameMap}
        requirementTitleMap={requirementTitleMap}
        onClose={() => setMatchingReq(null)}
        onUpdateStage={async (input: UpdateProfileStageInput) => {
          if (!token) throw new Error('Authentication required.');
          const res = await updateProfileStage(token, input);
          return { profile: res.profile, history: res.history };
        }}
      />

      <DeleteConfirmModal
        isOpen={Boolean(deletingReq && isAdmin && !isCompanyReadOnly)}
        title="Delete Requirement"
        itemLabel={deletingReq?.jobTitle ?? ''}
        itemMeta={deletingReq ? `Requirement ID: ${deletingReq.requirementId}` : undefined}
        warningText="Only this requirement row will be permanently removed from Google Sheets. Existing candidate submissions, stage history, and uploaded resumes remain preserved."
        confirmLabel="Delete Permanently"
        deleting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
        onClose={() => {
          if (!deleting) {
            setDeletingReq(null);
            setDeleteError(null);
          }
        }}
      />
    </div>
  );
}
