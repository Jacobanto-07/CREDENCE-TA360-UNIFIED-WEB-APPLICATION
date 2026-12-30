import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { DeleteConfirmModal } from '../tracker/DeleteConfirmModal';
import { useAuth } from '../../context/AuthContext';
import {
  deleteTrackerUser,
  fetchTrackerState,
  upsertTrackerUser,
} from '../../services/trackerApi';
import type {
  CompanyRecord,
  TrackerUser,
  UpsertUserRole,
  UserStatus,
} from '../../types/tracker';
import {
  getMemberRoleDisplayLabel,
  isSuperAdminRole,
  toBackendUserRole,
} from '../../utils/authAccess';

interface ClientTeamModalProps {
  company: CompanyRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onTeamChanged?: () => Promise<void> | void;
}

type ClientMemberRole = Exclude<UpsertUserRole, 'SUPER_ADMIN'>;

export function ClientTeamModal({
  company,
  isOpen,
  onClose,
  onTeamChanged,
}: ClientTeamModalProps) {
  const { token, user, handleAuthFailure } = useAuth();

  const [members, setMembers] = useState<TrackerUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ClientMemberRole>('Recruiter');
  const [status, setStatus] = useState<UserStatus>('Active');
  const [deletingUser, setDeletingUser] = useState<TrackerUser | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const companyId = company?.companyId ?? '';

  const filterMembers = useCallback(
    (users: TrackerUser[]) =>
      users.filter(
        (u) => u.companyId === companyId && !isSuperAdminRole(u.role)
      ),
    [companyId]
  );

  const loadTeam = useCallback(async () => {
    if (!token || !companyId || !isOpen) return;
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetchTrackerState(token, companyId);
      setMembers(filterMembers(res.state.users));
    } catch (err) {
      handleAuthFailure(err);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load client team members.',
      });
    } finally {
      setLoading(false);
    }
  }, [token, companyId, isOpen, filterMembers, handleAuthFailure]);

  useEffect(() => {
    if (!isOpen || !companyId) {
      setEditingId(null);
      setName('');
      setEmail('');
      setRole('Recruiter');
      setStatus('Active');
      setDeletingUser(null);
      setDeleteError(null);
      setFeedback(null);
      return;
    }
    void loadTeam();
  }, [isOpen, companyId, loadTeam]);

  const roleCounts = useMemo(() => {
    const active = members.filter((m) => m.status === 'Active').length;
    return { total: members.length, active };
  }, [members]);

  if (!isOpen || !company) {
    return null;
  }

  function resetForm() {
    setEditingId(null);
    setName('');
    setEmail('');
    setRole('Recruiter');
    setStatus('Active');
  }

  function startEdit(member: TrackerUser) {
    const mapped = toBackendUserRole(member.storedRole ?? member.role);
    const clientRole: ClientMemberRole = mapped === 'SUPER_ADMIN' ? 'Admin' : mapped;
    setEditingId(member.userId);
    setName(member.name);
    setEmail(member.email);
    setRole(clientRole);
    setStatus(member.status);
    setFeedback(null);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token || !company) return;
    setFeedback(null);

    if (!name.trim() || !email.trim()) {
      setFeedback({ type: 'error', text: 'Enter both full name and work email.' });
      return;
    }

    setSaving(true);
    try {
      const res = await upsertTrackerUser(token, {
        userId: editingId ?? undefined,
        name: name.trim(),
        email: email.trim(),
        role,
        status,
        companyId: company.companyId,
      });
      setMembers(filterMembers(res.state.users));
      setFeedback({
        type: 'success',
        text: editingId
          ? `Updated team member for ${company.companyName}.`
          : `Added ${role} to ${company.companyName}.`,
      });
      resetForm();
      void onTeamChanged?.();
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

  async function handleToggleStatus(member: TrackerUser) {
    if (!token || !company || isSuperAdminRole(member.role)) return;
    const nextStatus: UserStatus = member.status === 'Active' ? 'Inactive' : 'Active';
    const mapped = toBackendUserRole(member.storedRole ?? member.role);
    const clientRole: ClientMemberRole = mapped === 'SUPER_ADMIN' ? 'Admin' : mapped;

    setBusyUserId(member.userId);
    setFeedback(null);
    try {
      const res = await upsertTrackerUser(token, {
        userId: member.userId,
        name: member.name,
        email: member.email,
        role: clientRole,
        status: nextStatus,
        companyId: company.companyId,
      });
      setMembers(filterMembers(res.state.users));
      setFeedback({
        type: 'success',
        text: `${nextStatus === 'Active' ? 'Activated' : 'Deactivated'} ${member.name}.`,
      });
      void onTeamChanged?.();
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
    if (!token || !company || !deletingUser) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteTrackerUser(token, deletingUser.userId, company.companyId);
      if (res.state) {
        setMembers(filterMembers(res.state.users));
      } else {
        await loadTeam();
      }
      setFeedback({
        type: 'success',
        text: `Deleted team member "${deletingUser.name}".`,
      });
      setDeletingUser(null);
      void onTeamChanged?.();
    } catch (err) {
      handleAuthFailure(err);
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete team member.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="client-team-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                <Building2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                {company.companyId}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {roleCounts.active} active / {roleCounts.total} total members
              </span>
            </div>
            <h2
              id="client-team-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1.5 truncate"
            >
              Manage Team — {company.companyName}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Every team member added or edited here is automatically assigned to {company.companyName} ({company.companyId}).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close team management modal"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {feedback && (
            <div
              role="status"
              className={`rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <section
            aria-label={editingId ? 'Edit client team member' : 'Add client team member'}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <Users className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>{editingId ? 'Edit Client Team Member' : 'Add Client Team Member'}</span>
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[30px] px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <form
              onSubmit={handleSubmit}
              className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label
                  htmlFor="client-team-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="client-team-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rohan Mehta"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label
                  htmlFor="client-team-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Work Email <span className="text-red-600">*</span>
                </label>
                <input
                  id="client-team-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="rohan@client.com"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label
                  htmlFor="client-team-role"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Role
                </label>
                <select
                  id="client-team-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as ClientMemberRole)}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  <option value="Recruiter">Recruiter</option>
                  <option value="Manager">Manager</option>
                  <option value="Admin">Admin</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="client-team-status"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Status
                </label>
                <select
                  id="client-team-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as UserStatus)}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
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
            aria-label="Client team members list"
            className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Team Member</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {loading ? (
                    <tr>
                      <td colSpan={4} className="py-10 px-4 text-center text-sm text-slate-500">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Loading team members...
                        </span>
                      </td>
                    </tr>
                  ) : members.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 px-4 text-center text-sm text-slate-500">
                        No team members assigned to {company.companyName} yet. Add an Admin, Manager, or Recruiter above.
                      </td>
                    </tr>
                  ) : (
                    members.map((member) => {
                      const isSelf = user?.id === member.userId;
                      const isBusy = busyUserId === member.userId;
                      return (
                        <tr
                          key={member.userId}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {member.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {member.email}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                            {getMemberRoleDisplayLabel(member.role, member.storedRole)}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium">
                            <span
                              className={
                                member.status === 'Active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {member.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => startEdit(member)}
                                className="min-h-[30px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 disabled:opacity-60"
                              >
                                <Edit3 className="h-3 w-3" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(member)}
                                className="min-h-[30px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60"
                              >
                                {member.status === 'Active' ? 'Deactivate' : 'Activate'}
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setDeleteError(null);
                                    setDeletingUser(member);
                                  }}
                                  className="min-h-[30px] px-2.5 rounded-md border border-red-200 dark:border-red-900/40 bg-white dark:bg-slate-800 hover:bg-red-50 text-xs font-medium text-red-700 dark:text-red-400 inline-flex items-center gap-1 disabled:opacity-60"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      <DeleteConfirmModal
        isOpen={Boolean(deletingUser)}
        title="Delete Client Team Member"
        itemLabel={deletingUser?.name ?? ''}
        itemMeta={
          deletingUser
            ? `${deletingUser.email} · ${getMemberRoleDisplayLabel(deletingUser.role, deletingUser.storedRole)} · ${company.companyName}`
            : undefined
        }
        warningText="Deleting this team member permanently removes their account from this client company. Historical candidates and interview records are preserved."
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
