import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Search,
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
    setSelectedCompanyId,
    refresh,
    applyState,
  } = useTracker();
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

  const activeTeamCompanyId = useMemo(() => {
    if (!isSuperAdmin) {
      return user?.companyId || '';
    }
    if (selectedCompanyId && selectedCompanyId !== 'ALL') {
      if (
        companyOptions.all.length === 0 ||
        companyOptions.all.some((c) => c.companyId === selectedCompanyId)
      ) {
        return selectedCompanyId;
      }
    }
    return credenceCompanyId;
  }, [isSuperAdmin, user?.companyId, selectedCompanyId, companyOptions.all, credenceCompanyId]);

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
  const [superAdminSelfRow, setSuperAdminSelfRow] = useState<TrackerUser | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | UserStatus>('ALL');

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

  const companiesRef = useRef(companies);
  companiesRef.current = companies;
  const isSelectedCredenceRef = useRef(isSelectedCredence);
  isSelectedCredenceRef.current = isSelectedCredence;
  const loadRequestIdRef = useRef(0);

  const filterUsersForCompany = useCallback(
    (users: TrackerUser[], targetCompanyId: string = activeTeamCompanyId) => {
      if (!isSuperAdmin) {
        return users.filter(
          (u) => (!targetCompanyId || u.companyId === targetCompanyId) && !isSuperAdminRole(u.role)
        );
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

  const contextMatchesTeamCompany = Boolean(
    isSuperAdmin &&
      activeTeamCompanyId &&
      state.activeCompanyId === activeTeamCompanyId &&
      (state.users.length > 0 || state.requirements.length > 0)
  );

  useEffect(() => {
    if (!isSuperAdmin || !activeTeamCompanyId) return;
    if (state.activeCompanyId === activeTeamCompanyId) {
      setTeamUsers(filterUsersForCompany(state.users, activeTeamCompanyId));
      setTeamRequirements(state.requirements);
    }
  }, [isSuperAdmin, activeTeamCompanyId, state.activeCompanyId, state.users, state.requirements, filterUsersForCompany]);

  useEffect(() => {
    setEditingId(null);
    setEditingOriginalRole(null);
    setName('');
    setEmail('');
    setRole('Recruiter');
    setStatus('Active');
    setSearchQuery('');
    setRoleFilter('ALL');
    setStatusFilter('ALL');
    setDeletingUser(null);
    setDeleteError(null);
    setFeedback(null);
    if (isSuperAdmin && token && activeTeamCompanyId) {
      if (state.activeCompanyId === activeTeamCompanyId && contextMatchesTeamCompany) {
        setTeamUsers(filterUsersForCompany(state.users, activeTeamCompanyId));
        setTeamRequirements(state.requirements);
        setTeamLoading(false);
      } else {
        void loadSelectedCompanyTeam(activeTeamCompanyId);
      }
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

  const scopedCompanyUsers = useMemo(() => {
    const base = filterUsersForCompany(effectiveUsers, activeTeamCompanyId);
    if (isSuperAdmin && isSelectedCredence && user) {
      const hasSuperAdmin = base.some(
        (u) => isSuperAdminRole(u.role) || u.userId === user.id
      );
      if (!hasSuperAdmin) {
        const selfRecord: TrackerUser = superAdminSelfRow ?? {
          userId: user.id,
          name: user.name,
          email: user.email,
          role: 'SUPER_ADMIN',
          storedRole: 'SUPER_ADMIN',
          status: 'Active',
          companyId: 'PLATFORM',
          createdAt: '',
        };
        return [selfRecord, ...base];
      }
    }
    return base;
  }, [filterUsersForCompany, effectiveUsers, activeTeamCompanyId, isSuperAdmin, isSelectedCredence, user, superAdminSelfRow]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedCompanyUsers.filter((u) => {
      if (statusFilter !== 'ALL' && u.status !== statusFilter) {
        return false;
      }
      if (roleFilter !== 'ALL') {
        const userBackendRole = toBackendUserRole(u.storedRole ?? u.role);
        if (userBackendRole !== roleFilter) {
          return false;
        }
      }
      if (q) {
        const roleLabel = getMemberRoleDisplayLabel(u.role, u.storedRole).toLowerCase();
        if (
          !u.name.toLowerCase().includes(q) &&
          !u.email.toLowerCase().includes(q) &&
          !roleLabel.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [scopedCompanyUsers, searchQuery, roleFilter, statusFilter]);

  const teamStats = useMemo(() => {
    const active = scopedCompanyUsers.filter((u) => u.status === 'Active').length;
    return { active, total: scopedCompanyUsers.length };
  }, [scopedCompanyUsers]);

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

  function handleCompanySwitch(nextCompanyId: string) {
    if (!isSuperAdmin || !nextCompanyId) return;
    setSelectedCompanyId(nextCompanyId);
  }

  function resetForm() {
    setEditingId(null);
    setEditingOriginalRole(null);
    setName('');
    setEmail('');
    setRole('Recruiter');
    setStatus('Active');
  }

  function startEdit(u: TrackerUser) {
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
    if (!token) return;
    setFeedback(null);

    if (!name.trim() || !email.trim()) {
      setFeedback({ type: 'error', text: 'Enter both full name and work email.' });
      return;
    }

    const isEditingSuperAdmin = Boolean(
      isSuperAdmin && isSelectedCredence && editingId && editingOriginalRole === 'SUPER_ADMIN'
    );
    const editingExistingClientAdmin = Boolean(
      isSuperAdmin && !isSelectedCredence && editingId && editingOriginalRole === 'Admin'
    );

    const submittedRole: UpsertUserRole = !isSuperAdmin
      ? 'Recruiter'
      : isEditingSuperAdmin
        ? 'SUPER_ADMIN'
        : role === 'SUPER_ADMIN'
          ? editingExistingClientAdmin
            ? 'Admin'
            : 'Manager'
          : role;

    if (!isSelectedCredence && submittedRole === 'SUPER_ADMIN') {
      setFeedback({
        type: 'error',
        text: 'Client accounts can only use Manager or Recruiter roles here. Manage Client Admins in Client Workspace.',
      });
      return;
    }

    if (isSuperAdmin && !isSelectedCredence && !editingExistingClientAdmin && submittedRole === 'Admin') {
      setFeedback({
        type: 'error',
        text: 'Create and assign Client Admin accounts through Client Workspace. Team Management in Client View supports Manager and Recruiter roles only.',
      });
      return;
    }

    const targetCompanyId =
      submittedRole !== 'SUPER_ADMIN' ? activeTeamCompanyId : undefined;

    if (submittedRole !== 'SUPER_ADMIN' && (!targetCompanyId || targetCompanyId === 'PLATFORM')) {
      setFeedback({
        type: 'error',
        text: 'Select a valid organization before saving a team member.',
      });
      return;
    }

    setSaving(true);
    try {
      const res = await upsertTrackerUser(token, {
        userId: editingId ?? undefined,
        name: name.trim(),
        email: email.trim(),
        role: submittedRole,
        status: isEditingSuperAdmin ? 'Active' : status,
        ...(targetCompanyId ? { companyId: targetCompanyId } : {}),
      });
      if (submittedRole === 'SUPER_ADMIN') {
        setSuperAdminSelfRow(res.user);
      }
      if (isSuperAdmin) {
        if (submittedRole === 'SUPER_ADMIN') {
          await loadSelectedCompanyTeam(activeTeamCompanyId);
          await refresh();
        } else {
          setTeamUsers(filterUsersForCompany(res.state.users, activeTeamCompanyId));
          setTeamRequirements(res.state.requirements);
          applyState(res.state, res.meta.backendSynced);
        }
      } else if (res.state) {
        applyState(res.state, res.meta.backendSynced);
      } else {
        await refresh();
      }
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
    if (!token) return;
    if (isSuperAdminRole(u.role)) return;

    const nextStatus: UserStatus = u.status === 'Active' ? 'Inactive' : 'Active';
    const mapped = toBackendUserRole(u.storedRole ?? u.role);
    const memberRole: UpsertUserRole = mapped === 'SUPER_ADMIN' ? 'Admin' : mapped;
    const targetCompanyId = activeTeamCompanyId || u.companyId;

    if (!targetCompanyId || targetCompanyId === 'PLATFORM') {
      setFeedback({
        type: 'error',
        text: 'Select a valid organization before updating member status.',
      });
      return;
    }

    setBusyUserId(u.userId);
    setFeedback(null);
    try {
      const res = await upsertTrackerUser(token, {
        userId: u.userId,
        name: u.name,
        email: u.email,
        role: !isSuperAdmin ? 'Recruiter' : memberRole,
        status: nextStatus,
        companyId: targetCompanyId,
      });
      if (isSuperAdmin) {
        setTeamUsers(filterUsersForCompany(res.state.users, activeTeamCompanyId));
        setTeamRequirements(res.state.requirements);
      }
      applyState(res.state, res.meta.backendSynced);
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
    if (!token || !deletingUser) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const targetCompanyId = activeTeamCompanyId || deletingUser.companyId;
      const res = await deleteTrackerUser(token, deletingUser.userId, targetCompanyId);
      if (isSuperAdmin) {
        if (res.state) {
          setTeamUsers(filterUsersForCompany(res.state.users, activeTeamCompanyId));
          setTeamRequirements(res.state.requirements);
          applyState(res.state, res.meta.backendSynced);
        } else {
          await loadSelectedCompanyTeam(activeTeamCompanyId);
          await refresh();
        }
      } else if (res.state) {
        applyState(res.state, res.meta.backendSynced);
      } else {
        await refresh();
      }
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

  const editingSuperAdminAccount = Boolean(editingId && editingOriginalRole === 'SUPER_ADMIN');
  const editingExistingClientAdmin = Boolean(
    isSuperAdmin && !isSelectedCredence && editingId && editingOriginalRole === 'Admin'
  );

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
                : `Managing ${displayedCompanyName} (${activeTeamCompanyId}) · ${teamStats.active} active / ${teamStats.total} total. Actions apply strictly to this client company.`
              : `Manage active recruiters for your organization · ${teamStats.active} active / ${teamStats.total} total.`}
          </p>
        </div>

        {isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 shadow-xs max-w-full">
            <Building2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <label
              htmlFor="team-company-selector"
              className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
            >
              Scope
            </label>
            <select
              id="team-company-selector"
              value={activeTeamCompanyId}
              title="Switch between Credence Internal Company and Client View"
              onChange={(e) => handleCompanySwitch(e.target.value)}
              className="min-h-[34px] max-w-[220px] sm:max-w-[260px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            >
              <optgroup label="Internal Company">
                {companyOptions.internal.map((company) => (
                  <option key={company.companyId} value={company.companyId}>
                    {company.companyName} (Internal)
                  </option>
                ))}
              </optgroup>
              {companyOptions.clients.length > 0 && (
                <optgroup label="Client View">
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

      <section
        aria-label={editingId ? 'Edit team member' : 'Add team member'}
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingId
                ? `Edit Team Member — ${displayedCompanyName}`
                : isSuperAdmin
                  ? `Add Member to ${displayedCompanyName}`
                  : 'Add Recruiter'}
            </h2>
            {isSuperAdmin && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isSelectedCredence
                  ? 'Internal Credence directory — supports Admin, Manager, and Recruiter roles (Super Admin cannot be assigned to external clients).'
                  : `Client team for ${displayedCompanyName} — add Manager or Recruiter accounts here. Manage Client Admins in Client Workspace.`}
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
              disabled={editingSuperAdminAccount}
              onChange={(e) => setRole(e.target.value as UpsertUserRole)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="Recruiter">Recruiter</option>
              {isSuperAdmin && <option value="Manager">Manager</option>}
              {isSuperAdmin && (isSelectedCredence || editingExistingClientAdmin) && (
                <option value="Admin" disabled={editingExistingClientAdmin}>
                  Admin
                </option>
              )}
              {isSuperAdmin && isSelectedCredence && (
                <option
                  value="SUPER_ADMIN"
                  disabled={!editingSuperAdminAccount}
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
              disabled={editingSuperAdminAccount}
              onChange={(e) => setStatus(e.target.value as UserStatus)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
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
            <span>{editingId ? 'Update Member' : 'Add Member'}</span>
          </button>
        </form>
      </section>

      <section
        aria-label="Team members table"
        className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isSuperAdmin
                ? isSelectedCredence
                  ? 'Credence Bright Labs Directory'
                  : `${displayedCompanyName} Team Directory`
                : 'Organization Team'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
              Showing {filteredUsers.length} of {scopedCompanyUsers.length} · {teamStats.active} active
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <label htmlFor="team-search" className="sr-only">
                Search team members
              </label>
              <input
                id="team-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or email..."
                className="w-44 sm:w-52 min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-2.5 py-1 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <label htmlFor="team-role-filter" className="sr-only">
              Filter by role
            </label>
            <select
              id="team-role-filter"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Roles</option>
              {isSuperAdmin && isSelectedCredence && (
                <option value="SUPER_ADMIN">Super Admin</option>
              )}
              <option value="Admin">Admin</option>
              <option value="Manager">Manager</option>
              <option value="Recruiter">Recruiter</option>
            </select>

            <label htmlFor="team-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="team-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | UserStatus)}
              className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">All Status</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>
        </div>

        {teamLoading ? (
          <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading team members...</span>
            </span>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
            {scopedCompanyUsers.length === 0
              ? isSuperAdmin
                ? isSelectedCredence
                  ? 'No Credence internal team members found.'
                  : `No team members assigned to ${displayedCompanyName} yet. Add a Manager or Recruiter above, or assign a Client Admin in Client Workspace.`
                : 'No team members found for this organization.'
              : 'No team members match the current search or filters.'}
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <table className="w-full table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="w-[34%] py-3 px-4">Member</th>
                    <th className="w-[14%] py-3 px-3">Role</th>
                    <th className="w-[11%] py-3 px-3">Status</th>
                    <th className="w-[11%] py-3 px-3 text-right">Active Reqs</th>
                    <th className="w-[30%] py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredUsers.map((u) => {
                    const targetCanonicalRole = normalizeAuthRole(u.role);
                    const isTargetSuperAdmin = targetCanonicalRole === 'SUPER_ADMIN';
                    const isSelf = user?.id === u.userId;
                    const isBusy = busyUserId === u.userId;
                    const canManageRow =
                      isSuperAdmin ||
                      (isAdminManagerRole(user?.role) && isRecruiterRole(u.role));

                    return (
                      <tr key={u.userId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                        <td className="py-3 px-4 min-w-0">
                          <p
                            className="font-medium text-slate-900 dark:text-slate-100 truncate"
                            title={u.name}
                          >
                            {u.name}
                          </p>
                          <p
                            className="text-xs text-slate-500 dark:text-slate-400 truncate"
                            title={u.email}
                          >
                            {u.email}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span className="truncate block">
                            {getMemberRoleDisplayLabel(u.role, u.storedRole)}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-xs font-medium">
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
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {isRecruiterRole(u.role) ? (assignedCounts.get(u.userId) ?? 0) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {!canManageRow ? (
                            <span className="text-xs text-slate-400 dark:text-slate-500">
                              Protected
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => startEdit(u)}
                                className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                              >
                                <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              {!isTargetSuperAdmin && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleStatus(u)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap disabled:opacity-60"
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
                                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/40 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium text-red-700 dark:text-red-400 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                                >
                                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {filteredUsers.map((u) => {
                const targetCanonicalRole = normalizeAuthRole(u.role);
                const isTargetSuperAdmin = targetCanonicalRole === 'SUPER_ADMIN';
                const isSelf = user?.id === u.userId;
                const isBusy = busyUserId === u.userId;
                const canManageRow =
                  isSuperAdmin ||
                  (isAdminManagerRole(user?.role) && isRecruiterRole(u.role));

                return (
                  <div key={u.userId} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {u.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {u.email}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          u.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {u.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {getMemberRoleDisplayLabel(u.role, u.storedRole)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Active Reqs:{' '}
                        {isRecruiterRole(u.role) ? (assignedCounts.get(u.userId) ?? 0) : '—'}
                      </span>
                    </div>

                    {!canManageRow ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">Protected</p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startEdit(u)}
                          className="min-h-[36px] px-3 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 disabled:opacity-60"
                        >
                          <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        {!isTargetSuperAdmin && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleStatus(u)}
                            className="min-h-[36px] px-3 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60"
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
                            className="min-h-[36px] px-3 py-1 rounded-md border border-red-200 dark:border-red-900/40 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium text-red-700 dark:text-red-400 inline-flex items-center gap-1 disabled:opacity-60"
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <DeleteConfirmModal
        isOpen={Boolean(deletingUser && isAdmin)}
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
