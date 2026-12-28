import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, Loader2, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { fetchCompanies, upsertCompany } from '../../services/trackerApi';
import type { CompanyRecord, CompanyStatus } from '../../types/tracker';

export function CompaniesPage() {
  const { token, handleAuthFailure } = useAuth();
  const { selectedCompanyId, setSelectedCompanyId, refresh } = useTracker();
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [editingId, setEditingId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [status, setStatus] = useState<CompanyStatus>('Active');

  const loadCompanies = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const items = await fetchCompanies(token);
      setCompanies(items);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to load companies.');
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthFailure]);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  function resetForm() {
    setEditingId('');
    setCompanyId('');
    setCompanyName('');
    setStatus('Active');
  }

  function startEdit(company: CompanyRecord) {
    setEditingId(company.companyId);
    setCompanyId(company.companyId);
    setCompanyName(company.companyName);
    setStatus(company.status);
    setSuccess(null);
    setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    const trimmedName = companyName.trim();
    if (!trimmedName) {
      setError('Company name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await upsertCompany(token, {
        companyId: companyId.trim() || undefined,
        companyName: trimmedName,
        status,
      });
      setSuccess(editingId ? 'Company updated.' : 'Company created.');
      resetForm();
      await Promise.all([loadCompanies(), refresh()]);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to save company.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Companies</h1>
          <p className="text-sm text-slate-600 mt-1">
            Create, activate, or manage client organizations across TA360.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadCompanies()}
          disabled={loading}
          className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {success}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Plus className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <span>{editingId ? `Edit ${editingId}` : 'Add Client Company'}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="company-id" className="block text-xs font-medium text-slate-700 mb-1">
              Company ID (optional)
            </label>
            <input
              id="company-id"
              type="text"
              value={companyId}
              disabled={Boolean(editingId)}
              onChange={(e) => setCompanyId(e.target.value)}
              placeholder="e.g. COMP-ACME"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100"
            />
          </div>

          <div>
            <label htmlFor="company-name" className="block text-xs font-medium text-slate-700 mb-1">
              Company Name
            </label>
            <input
              id="company-name"
              type="text"
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Acme Staffing Pvt Ltd"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="company-status" className="block text-xs font-medium text-slate-700 mb-1">
              Status
            </label>
            <select
              id="company-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as CompanyStatus)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
            >
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>{editingId ? 'Save Changes' : 'Create Company'}</span>
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    Loading companies...
                  </td>
                </tr>
              ) : companies.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No companies found.
                  </td>
                </tr>
              ) : (
                companies.map((company) => (
                  <tr key={company.companyId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                        {company.companyName}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {company.companyId}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-medium ${
                          company.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {company.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedCompanyId(company.companyId)}
                        className={`min-h-[32px] px-2.5 rounded-md border text-xs font-medium ${
                          selectedCompanyId === company.companyId
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {selectedCompanyId === company.companyId ? 'Selected' : 'View Scope'}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(company)}
                        className="min-h-[32px] px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
