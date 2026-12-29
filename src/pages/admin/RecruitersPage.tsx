import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Edit3, Plus, Trash2, X } from 'lucide-react';
import { DeleteConfirmModal } from '../../components/tracker/DeleteConfirmModal';
import { getPortalLabelFromPath, getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { TrackerRole, TrackerUser, UserStatus } from '../../types/tracker';
import {
  getRoleDisplayLabel,
  isAdminManagerRole,
  isRecruiterRole,
  normalizeAuthRole,
} from '../../utils/authAccess';

export function RecruitersPage() {
  const { user, hasRole } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const isAdmin = hasRole(['SUPER_ADMIN', 'ADMIN_MANAGER']);
  const { state, companies, selectedCompanyId, saveUser } = useTracker();
  const location = useLocation();
  const portalLabel = getPortalLabelFromPath(getWorkspaceBasePath(location.pathname));

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TrackerRole>('RECRUITER');
  const [status, setStatus] = useState<UserStatus>('Active');
  const [companyId, setCompanyId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [deletingUser, setDeletingUser] = useState<TrackerUser | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const companyNameMap = useMemo(
    () => new Map(companies.map((c) => [c.companyId, c.companyName])),
    [companies]
  );

  useEffect(() => {
    document.title = `Recruiters — ${portalLabel} | Credence TA360`;
  }, [portalLabel]);

  useEffect(() => {
    if (!isSuperAdmin || editingId) return;
    if (selectedCompanyId && selectedCompanyId !== 'ALL') {
      setCompanyId(selectedCompanyId);
    } else if (!companyId && companies.length > 0) {
      setCompanyId(companies[0].companyId);
    }
  }, [isSuperAdmin, editingId, selectedCompanyId, companies, companyId]);

  const assignedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const req of state.requirements) {
      if (req.status !== 'Open') continue;
      for (const recruiterId of req.assignedRecruiterIds) {
        map.set(recruiterId, (map.get(recruiterId) ?? 0) + 1);
      }
    }
    return map;
  }, [state.requirements]);

  function resetForm() {
    setEditingId(null);
    setName('');
    setEmail('');
    setRole('RECRUITER');
    setStatus('Active');
    if (isSuperAdmin) {
      setCompanyId(
        selectedCompanyId && selectedCompanyId !== 'ALL'
          ? selectedCompanyId
          : companies[0]?.companyId ?? ''
      );
    }
  }

  function startEdit(u: TrackerUser) {
    setEditingId(u.userId);
    setName(u.name);
    setEmail(u.email);
    setRole(normalizeAuthRole(u.role));
    setStatus(u.status);
    if (isSuperAdmin) {
      setCompanyId(u.companyId ?? companies[0]?.companyId ?? '');
    }
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    if (!name.trim() || !email.trim()) {
      setFeedback({ type: 'error', text: 'Enter both full name and work email.' });
      return;
    }

    setSaving(true);
    try {
      await saveUser({
        userId: editingId ?? undefined,
        name,
        email,
        role,
        status,
        ...(isSuperAdmin && role !== 'SUPER_ADMIN' && companyId
          ? { companyId }
          : {}),
      });
      setFeedback({
        type: 'success',
        text: editingId ? 'Team member updated.' : 'Team member added successfully.',
      });
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save team member.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(u: TrackerUser) {
    const nextStatus: UserStatus = u.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await saveUser({
        userId: u.userId,
        name: u.name,
        email: u.email,
        role: u.role,
        status: nextStatus,
        ...(isSuperAdmin && u.companyId ? { companyId: u.companyId } : {}),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update user status.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Team Directory</p>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
          Recruiters & Team Access
        </h1>
      </div>

      <section
        aria-label={editingId ? 'Edit team member' : 'Add recruiter'}
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            {editingId
              ? 'Edit Team Member'
              : isSuperAdmin
                ? 'Add Recruiter / Admin / Manager'
                : 'Add Recruiter'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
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

        <form
          onSubmit={handleSubmit}
          className={`mt-5 grid grid-cols-1 sm:grid-cols-2 ${
            isSuperAdmin ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
          } gap-4 items-end`}
        >
          <div>
            <label htmlFor="user-name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="user-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ananya Verma"
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="user-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Email <span className="text-red-600">*</span>
            </label>
            <input
              id="user-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ananya@company.com"
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="user-role" className="block text-xs font-medium text-slate-700 mb-1.5">
              Role
            </label>
            <select
              id="user-role"
              value={role}
              onChange={(e) => setRole(e.target.value as TrackerRole)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="RECRUITER">Recruiter</option>
              {isSuperAdmin && companyId !== 'COMP-DEFAULT' && (
                <option value="ADMIN_MANAGER">Admin / Manager</option>
              )}
            </select>
            {isSuperAdmin && companyId === 'COMP-DEFAULT' && (
              <p className="text-[11px] text-slate-500 mt-1">
                Credence Bright Labs uses Super Admin (platform) + separate Recruiter accounts.
              </p>
            )}
          </div>

          {isSuperAdmin && (
            <div>
              <label
                htmlFor="user-company"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Company
              </label>
              <select
                id="user-company"
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                disabled={role === 'SUPER_ADMIN'}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {companies.map((c) => (
                  <option key={c.companyId} value={c.companyId}>
                    {c.companyName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="user-status" className="block text-xs font-medium text-slate-700 mb-1.5">
              Status
            </label>
            <select
              id="user-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as UserStatus)}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{editingId ? 'Update' : 'Add Member'}</span>
          </button>
        </form>
      </section>

      <section
        aria-label="Team members table"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-6">Name</th>
                <th className="py-3 px-4">Role</th>
                {isSuperAdmin && <th className="py-3 px-4">Company</th>}
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Active Reqs</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {state.users.map((u) => (
                <tr key={u.userId} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-6">
                    <p className="font-medium text-slate-900">{u.name}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-medium text-slate-700">
                    {getRoleDisplayLabel(u.role)}
                  </td>
                  {isSuperAdmin && (
                    <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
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
                        u.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                      }
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                    {isRecruiterRole(u.role) ? (assignedCounts.get(u.userId) ?? 0) : '—'}
                  </td>
                  <td className="py-3.5 px-6 text-right whitespace-nowrap">
                    {(() => {
                      const canManageRow =
                        isSuperAdmin || (isAdminManagerRole(user?.role) && isRecruiterRole(u.role));
                      if (!canManageRow) {
                        return <span className="text-xs text-slate-400">Protected</span>;
                      }
                      return (
                        <div className="inline-flex flex-wrap sm:flex-nowrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => startEdit(u)}
                            className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(u)}
                            className="min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                          >
                            {u.status === 'Active' ? 'Deactivate' : 'Activate'}
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => setDeletingUser(u)}
                              className="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 bg-white hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1"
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
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <DeleteConfirmModal
        isOpen={Boolean(deletingUser && isAdmin)}
        title="Delete Recruiter"
        itemLabel={deletingUser?.name ?? ''}
        itemMeta={deletingUser?.email}
        onClose={() => setDeletingUser(null)}
      />
    </div>
  );
}
