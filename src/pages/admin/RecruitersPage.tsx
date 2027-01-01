import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { DeleteConfirmModal } from '../../components/tracker/DeleteConfirmModal';
import { getPortalLabelFromPath, getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import {
  deleteTrackerUser,
  fetchTrackerState,
  upsertTrackerUser,
} from '../../services/trackerApi';
import type {
  CompanyRecord,
  HiringRequirement,
  TrackerUser,
  UpsertUserRole,
  UserStatus,
} from '../../types/tracker';
import {
  getMemberRoleDisplayLabel,
  isAdminManagerRole,
  isCredenceCompanyRecord,
  isCredenceInternalUser,
  isRecruiterRole,
  isSuperAdminRole,
  normalizeAuthRole,
  resolveCredenceCompanyId,
  toBackendUserRole,
} from '../../utils/authAccess';

export function RecruitersPage() {
  const { token, user, hasRole, handleAuthFailure } = useAuth();
  const isSuperAdmin = isSuperAdminRole(user?.role);
  const isAdmin = hasRole(['SUPER_ADMIN', 'ADMIN_MANAGER']);
  const {
    state,
    companies,
    selectedCompanyId,
    isCompanyReadOnly,
    refresh,
  } = useTracker();
  const isReadOnlyClientTeamView = isSuperAdmin && isCompanyReadOnly;
  const location = useLocation();
  const portalLabel = getPortalLabelFromPath(getWorkspaceBasePath(location.pathname));

  const credenceCompanyId = useMemo(
    () => resolveCredenceCompanyId(companies),
    [companies]
  );

  const companyOptions = useMemo(() => {
    const seen = new Set<string>();
    const internal: CompanyRecord[] = [];
    const clients: CompanyRecord[] = [];

    for (const company of companies) {
      if (!company.companyId || seen.has(company.companyId)) continue;
      seen.add(company.companyId);
      if (isCredenceCompanyRecord(company) || company.companyId === credenceCompanyId) {
        internal.push(company);
      } else {
        clients.push(company);
      }
    }

    if (internal.length === 0) {
      internal.push({
        companyId: credenceCompanyId,
        companyName: 'Credence Bright Labs',
        status: 'Active',
        createdAt: '',
        updatedAt: '',
      });
    }

    clients.sort((a, b) => a.companyName.localeCompare(b.companyName));
    return { internal, clients, all: [...internal, ...clients] };
  }, [companies, credenceCompanyId]);

  const companyNameMap = useMemo(
    () => new Map(companyOptions.all.map((c) => [c.companyId, c.companyName])),
    [companyOptions.all]
  );

  const [teamCompanyId, setTeamCompanyId] = useState<string>(() =>
    selectedCompanyId && selectedCompanyId !== 'ALL'
      ? selectedCompanyId
      : credenceCompanyId
  );

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (selectedCompanyId && selectedCompanyId !== 'ALL') {
      setTeamCompanyId(selectedCompanyId);
    } else {
      setTeamCompanyId(credenceCompanyId);
    }
  }, [isSuperAdmin, selectedCompanyId, credenceCompanyId]);

  const activeTeamCompanyId = isSuperAdmin
    ? teamCompanyId || credenceCompanyId
    : user?.companyId || '';

  const activeTeamCompany = useMemo(
    () => companyOptions.all.find((c) => c.companyId === activeTeamCompanyId) ?? null,
    [companyOptions.all, activeTeamCompanyId]
  );

  const isSelectedCredence = useMemo(() => {
    if (!isSuperAdmin) return false;
    return (
      isCredenceCompanyRecord(activeTeamCompany) ||
      activeTeamCompanyId === credenceCompanyId
    );
  }, [isSuperAdmin, activeTeamCompany, activeTeamCompanyId, credenceCompanyId]);

  const displayedCompanyName =
    activeTeamCompany?.companyName ||
    companyNameMap.get(activeTeamCompanyId) ||
    (isSelectedCredence ? 'Credence Bright Labs' : activeTeamCompanyId);

  const [teamUsers, setTeamUsers] = useState<TrackerUser[]>([]);
  const [teamRequirements, setTeamRequirements] = useState<HiringRequirement[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginalRole, setEditingOriginalRole] = useState<UpsertUserRole | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UpsertUserRole>('Recruiter');
  const [status, setStatus] = useState<UserStatus>('Active');
  const [saving, setSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [deletingUser, setDeletingUser] = useState<TrackerUser | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (
      teamCompanyId &&
      companyOptions.all.length > 0 &&
      !companyOptions.all.some((c) => c.companyId === teamCompanyId)
    ) {
      setTeamCompanyId(credenceCompanyId);
    }
  }, [isSuperAdmin, teamCompanyId, companyOptions.all, credenceCompanyId]);

  const companiesRef = useRef(companies);
  companiesRef.current = companies;
  const isSelectedCredenceRef = useRef(isSelectedCredence);
  isSelectedCredenceRef.current = isSelectedCredence;
  const loadRequestIdRef = useRef(0);

  const filterUsersForCompany = useCallback(
    (users: TrackerUser[], targetCompanyId: string = activeTeamCompanyId) => {
      if (!isSuperAdmin) {
        return users;
      }
      const isTargetCredence =
        targetCompanyId === activeTeamCompanyId
          ? isSelectedCredenceRef.current
          : targetCompanyId === credenceCompanyId ||
            isCredenceCompanyRecord(
              companiesRef.current.find((c) => c.companyId === targetCompanyId)
            );
      if (isTargetCredence) {
        return users.filter((u) => isCredenceInternalUser(u, companiesRef.current));
      }
      return users.filter(
        (u) => u.companyId === targetCompanyId && !isSuperAdminRole(u.role)
      );
    },
    [isSuperAdmin, activeTeamCompanyId, credenceCompanyId]
  );

  const loadSelectedCompanyTeam = useCallback(
    async (companyIdOverride?: string) => {
      const targetCompanyId = companyIdOverride ?? activeTeamCompanyId;
      if (!isSuperAdmin || !token || !targetCompanyId) return;
      const requestId = ++loadRequestIdRef.current;
      setTeamLoading(true);
      try {
        const res = await fetchTrackerState(token, targetCompanyId);
        if (requestId !== loadRequestIdRef.current) return;
        setTeamUsers(filterUsersForCompany(res.state.users, targetCompanyId));
        setTeamRequirements(res.state.requirements);
      } catch (err) {
        if (requestId !== loadRequestIdRef.current) return;
        handleAuthFailure(err);
        setTeamUsers([]);
        setTeamRequirements([]);
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to load team members for this company.',
        });
      } finally {
        if (requestId === loadRequestIdRef.current) {
          setTeamLoading(false);
        }
      }
    },
    [isSuperAdmin, token, activeTeamCompanyId, filterUsersForCompany, handleAuthFailure]
  );

  useEffect(() => {
    setEditingId(null);
    setEditingOriginalRole(null);
    setName('');
    setEmail('');
    setRole('Recruiter');
    setStatus('Active');
    setDeletingUser(null);
    setDeleteError(null);
    setFeedback(null);
    if (isSuperAdmin && token && activeTeamCompanyId) {
      void loadSelectedCompanyTeam(activeTeamCompanyId);
    }
    // Intentionally scoped to company/auth changes so background refresh() does not wipe feedback or form state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, token, activeTeamCompanyId]);

  useEffect(() => {
    document.title = `Team management — ${portalLabel} | Credence TA360`;
  }, [portalLabel]);

  const effectiveUsers = useMemo(
    () => (isSuperAdmin ? teamUsers : state.users),
    [isSuperAdmin, teamUsers, state.users]
  );

  const effectiveRequirements = useMemo(
    () => (isSuperAdmin ? teamRequirements : state.requirements),
    [isSuperAdmin, teamRequirements, state.requirements]
  );

  const filteredUsers = useMemo(
    () => filterUsersForCompany(effectiveUsers),
    [filterUsersForCompany, effectiveUsers]
  );

  const teamStats = useMemo(() => {
    const active = filteredUsers.filter((u) => u.status === 'Active').length;
    return { active, total: filteredUsers.length };
  }, [filteredUsers]);

  const assignedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const req of effectiveRequirements) {
      if (req.status !== 'Open') continue;
      for (const recruiterId of req.assignedRecruiterIds) {
        map.set(recruiterId, (map.get(recruiterId) ?? 0) + 1);
      }
    }
    return map;
  }, [effectiveRequirements]);

  function resetForm() {
    setEditingId(null);
    setEditingOriginalRole(null);
    setName('');
    setEmail('');
    setRole('Recruiter');
    setStatus('Active');
  }

  function startEdit(u: TrackerUser) {
    if (isReadOnlyClientTeamView) return;
    const mapped = toBackendUserRole(u.storedRole ?? u.role);
    const formRole: UpsertUserRole =
      !isSelectedCredence && mapped === 'SUPER_ADMIN' ? 'Admin' : mapped;
    setEditingId(u.userId);
    setEditingOriginalRole(formRole);
    setName(u.name);
    setEmail(u.email);
    setRole(formRole);
    setStatus(u.status);
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token || isReadOnlyClientTeamView) return;
    setFeedback(null);

    if (!name.trim() || !email.trim()) {
      setFeedback({ type: 'error', text: 'Enter both full name and work email.' });
      return;
    }

    const submittedRole: UpsertUserRole =
      !isSuperAdmin
        ? 'Recruiter'
        : !isSelectedCredence && role === 'SUPER_ADMIN'
          ? 'Admin'
          : role;

    const targetCompanyId =
      isSuperAdmin && submittedRole !== 'SUPER_ADMIN'
        ? activeTeamCompanyId
        : undefined;

    setSaving(true);
    try {
      const res = await upsertTrackerUser(token, {
        userId: editingId ?? undefined,
        name: name.trim(),
        email: email.trim(),
        role: submittedRole,
        status,
        ...(targetCompanyId ? { companyId: targetCompanyId } : {}),
      });
      if (isSuperAdmin) {
        setTeamUsers(filterUsersForCompany(res.state.users));
        setTeamRequirements(res.state.requirements);
      }
      await refresh();
      setFeedback({
        type: 'success',
        text: editingId
          ? `Updated team member for ${displayedCompanyName || 'your organization'}.`
          : `Added ${submittedRole} to ${displayedCompanyName || 'your organization'}.`,
      });
      resetForm();
    } catch (err) {
      handleAuthFailure(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save team member.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(u: TrackerUser) {
    if (!token || isReadOnlyClientTeamView) return;
    if (isSuperAdminRole(u.role)) return;

    const nextStatus: UserStatus = u.status === 'Active' ? 'Inactive' : 'Active';
    const mapped = toBackendUserRole(u.storedRole ?? u.role);
    const memberRole: UpsertUserRole = mapped === 'SUPER_ADMIN' ? 'Admin' : mapped;
    const targetCompanyId =
      isSuperAdmin && u.companyId !== 'PLATFORM' ? activeTeamCompanyId : undefined;

    setBusyUserId(u.userId);
    setFeedback(null);
    try {
      const res = await upsertTrackerUser(token, {
        userId: u.userId,
        name: u.name,
        email: u.email,
        role: memberRole,
        status: nextStatus,
        ...(targetCompanyId ? { companyId: targetCompanyId } : {}),
      });
      if (isSuperAdmin) {
        setTeamUsers(filterUsersForCompany(res.state.users));
        setTeamRequirements(res.state.requirements);
      }
      await refresh();
      setFeedback({
        type: 'success',
        text: `${nextStatus === 'Active' ? 'Activated' : 'Deactivated'} ${u.name}.`,
      });
    } catch (err) {
      handleAuthFailure(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update team member status.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDeleteConfirm() {
    if (!token || !deletingUser || isReadOnlyClientTeamView) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const targetCompanyId = isSuperAdmin
        ? activeTeamCompanyId
        : deletingUser.companyId;
      const res = await deleteTrackerUser(token, deletingUser.userId, targetCompanyId);
      if (isSuperAdmin) {
        if (res.state) {
          setTeamUsers(filterUsersForCompany(res.state.users));
          setTeamRequirements(res.state.requirements);
        } else {
          await loadSelectedCompanyTeam();
        }
      }
      await refresh();
      setFeedback({
        type: 'success',
        text: `Deleted team member "${deletingUser.name}".`,
      });
      setDeletingUser(null);
    } catch (err) {
      handleAuthFailure(err);
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete team member.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isSuperAdmin
              ? isSelectedCredence
                ? 'Credence Internal Employees'
                : 'Client Company Team'
              : 'Team Directory'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-slate-100 tracking-tight mt-1">
            Team management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isSuperAdmin
              ? isSelectedCredence
                ? `Managing Credence Bright Labs internal employees (${activeTeamCompanyId}) · ${teamStats.active} active / ${teamStats.total} total.`
                : isReadOnlyClientTeamView
                  ? `Viewing ${displayedCompanyName} (${activeTeamCompanyId}) team in read-only Client View · ${teamStats.active} active / ${teamStats.total} total.`
                  : `Managing ${displayedCompanyName} (${activeTeamCompanyId}) · ${teamStats.active} active / ${teamStats.total} total. Every member added or updated here is assigned to this company.`
              : `Manage active team members for your organization · ${teamStats.active} active / ${teamStats.total} total.`}
          </p>
        </div>

        {isSuperAdmin && (
          <div className="flex items-center gap-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 shadow-xs shrink-0">
            <Building2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <label
              htmlFor="team-company-selector"
              className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
            >
              Company
            </label>
            <select
              id="team-company-selector"
              value={activeTeamCompanyId}
              disabled={isReadOnlyClientTeamView}
              title={
                isReadOnlyClientTeamView
                  ? 'Company scope is locked to the active Client View in the top bar'
                  : 'Select company team directory'
              }
              onChange={(e) => setTeamCompanyId(e.target.value)}
              className="min-h-[34px] max-w-[220px] sm:max-w-[260px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            >
              <optgroup label="Credence Internal">
                {companyOptions.internal.map((company) => (
                  <option key={company.companyId} value={company.companyId}>
                    {company.companyName} (Internal)
                  </option>
                ))}
              </optgroup>
              {companyOptions.clients.length > 0 && (
                <optgroup label="Client Companies">
                  {companyOptions.clients.map((company) => (
                    <option key={company.companyId} value={company.companyId}>
                      {company.companyName}
                      {company.status === 'Inactive' ? ' (Inactive)' : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )}
      </div>

      {isReadOnlyClientTeamView ? (
        <div
          role="status"
          className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-950 dark:text-amber-100"
        >
          Read-only Client View is active for {displayedCompanyName}. Team members cannot be added, edited, or deleted during client inspection.
        </div>
      ) : (
      <section
        aria-label={editingId ? 'Edit team member' : 'Add team member'}
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingId
                ? 'Edit Team Member'
                : isSuperAdmin
                  ? `Add Member to ${displayedCompanyName}`
                  : 'Add Recruiter'}
            </h2>
            {isSuperAdmin && !isSelectedCredence && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Client accounts support Admin, Manager, and Recruiter roles only.
              </p>
            )}
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
              feedback.type === 'success'
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                : 'border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 dark:text-red-400 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end"
        >
          <div>
            <label htmlFor="user-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="user-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ananya Verma"
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="user-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Email <span className="text-red-600">*</span>
            </label>
            <input
              id="user-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={isSelectedCredence ? 'ananya@credence.com' : 'rohan@company.com'}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="user-role" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Role
            </label>
            <select
              id="user-role"
              value={role}
              disabled={Boolean(editingId && editingOriginalRole === 'SUPER_ADMIN')}
              onChange={(e) => setRole(e.target.value as UpsertUserRole)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="Recruiter">Recruiter</option>
              {isSuperAdmin && <option value="Manager">Manager</option>}
              {isSuperAdmin && <option value="Admin">Admin</option>}
              {isSuperAdmin && isSelectedCredence && (
                <option
                  value="SUPER_ADMIN"
                  disabled={!editingId || editingOriginalRole !== 'SUPER_ADMIN'}
                >
                  Super Admin (SUPER_ADMIN)
                </option>
              )}
            </select>
          </div>

          <div>
            <label htmlFor="user-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Status
            </label>
            <select
              id="user-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as UserStatus)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{editingId ? 'Update' : 'Add Member'}</span>
          </button>
        </form>
      </section>
      )}

      <section
        aria-label="Team members table"
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Name</th>
                <th className="py-3 px-4">Role</th>
                {isSuperAdmin && <th className="py-3 px-4">Company</th>}
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Active Reqs</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {teamLoading ? (
                <tr>
                  <td
                    colSpan={isSuperAdmin ? 6 : 5}
                    className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Loading team members...</span>
                    </span>
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={isSuperAdmin ? 6 : 5}
                    className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    {isSuperAdmin
                      ? isSelectedCredence
                        ? 'No Credence internal team members found.'
                        : isReadOnlyClientTeamView
                          ? `No team members assigned to ${displayedCompanyName} yet.`
                          : `No team members assigned to ${displayedCompanyName} yet. Add an Admin, Manager, or Recruiter above.`
                      : 'No team members found for this organization.'}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.userId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <td className="py-3.5 px-6">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{u.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                      {getMemberRoleDisplayLabel(u.role, u.storedRole)}
                    </td>
                    {isSuperAdmin && (
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {u.companyId === 'PLATFORM'
                          ? 'Platform'
                          : (u.companyId ? companyNameMap.get(u.companyId) : undefined) ??
                            u.companyId ??
                            '—'}
                      </td>
                    )}
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span
                        className={
                          u.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {isRecruiterRole(u.role) ? (assignedCounts.get(u.userId) ?? 0) : '—'}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      {(() => {
                        const targetCanonicalRole = normalizeAuthRole(u.role);
                        const isTargetSuperAdmin = targetCanonicalRole === 'SUPER_ADMIN';
                        const isSelf = user?.id === u.userId;
                        const isBusy = busyUserId === u.userId;
                        const canManageRow =
                          !isReadOnlyClientTeamView &&
                          (isSuperAdmin ||
                            (isAdminManagerRole(user?.role) && isRecruiterRole(u.role)));
                        if (!canManageRow) {
                          return (
                            <span className="text-xs text-slate-400">
                              {isReadOnlyClientTeamView ? 'Read-only' : 'Protected'}
                            </span>
                          );
                        }
                        return (
                          <div className="inline-flex flex-wrap sm:flex-nowrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEdit(u)}
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            {!isTargetSuperAdmin && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(u)}
                                className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60"
                              >
                                {u.status === 'Active' ? 'Deactivate' : 'Activate'}
                              </button>
                            )}
                            {isAdmin && !isTargetSuperAdmin && !isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeletingUser(u);
                                }}
                                className="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/40 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium text-red-700 dark:text-red-400 inline-flex items-center gap-1 disabled:opacity-60"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <DeleteConfirmModal
        isOpen={Boolean(deletingUser && isAdmin && !isReadOnlyClientTeamView)}
        title="Delete Team Member"
        itemLabel={deletingUser?.name ?? ''}
        itemMeta={
          deletingUser
            ? `${deletingUser.email} · ${getMemberRoleDisplayLabel(deletingUser.role, deletingUser.storedRole)}${
                deletingUser.companyId
                  ? ` · ${companyNameMap.get(deletingUser.companyId) || deletingUser.companyId}`
                  : ''
              }`
            : undefined
        }
        warningText="Deleting this team member permanently removes their account from the directory. Historical candidates and interview records are preserved."
        onConfirm={handleDeleteConfirm}
        deleting={deleting}
        error={deleteError}
        onClose={() => {
          setDeletingUser(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
