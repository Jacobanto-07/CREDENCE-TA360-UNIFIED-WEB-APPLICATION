import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchPlatformSettings, upsertPlatformSetting } from '../../services/trackerApi';
import type { PlatformSettingRecord } from '../../types/tracker';

export function PlatformSettingsPage() {
  const { token, handleAuthFailure } = useAuth();
  const [settings, setSettings] = useState<PlatformSettingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [settingKey, setSettingKey] = useState('');
  const [settingValue, setSettingValue] = useState('');
  const [description, setDescription] = useState('');

  const loadSettings = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const items = await fetchPlatformSettings(token);
      setSettings(items);
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to load platform settings.');
    } finally {
      setLoading(false);
    }
  }, [token, handleAuthFailure]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    const key = settingKey.trim();
    if (!key) {
      setError('Setting key is required.');
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await upsertPlatformSetting(token, {
        settingKey: key,
        settingValue: settingValue.trim(),
        description: description.trim() || undefined,
      });
      setSuccess(`Saved setting "${key}".`);
      setSettingKey('');
      setSettingValue('');
      setDescription('');
      await loadSettings();
    } catch (err) {
      handleAuthFailure(err);
      setError(err instanceof Error ? err.message : 'Unable to save platform setting.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Platform Settings</h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure global settings shared across the TA360 platform.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSettings()}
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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="setting-key" className="block text-xs font-medium text-slate-700 mb-1">
              Setting Key
            </label>
            <input
              id="setting-key"
              type="text"
              required
              value={settingKey}
              onChange={(e) => setSettingKey(e.target.value)}
              placeholder="e.g. PLATFORM_NAME"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="setting-value" className="block text-xs font-medium text-slate-700 mb-1">
              Value
            </label>
            <input
              id="setting-value"
              type="text"
              value={settingValue}
              onChange={(e) => setSettingValue(e.target.value)}
              placeholder="Credence TA360"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="setting-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Description (optional)
            </label>
            <input
              id="setting-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Display name across portals"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 disabled:opacity-60"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Save Setting</span>
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Key</th>
                <th className="px-4 py-3">Value</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    Loading settings...
                  </td>
                </tr>
              ) : settings.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No platform settings saved yet.
                  </td>
                </tr>
              ) : (
                settings.map((item) => (
                  <tr key={item.settingKey} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">
                      {item.settingKey}
                    </td>
                    <td className="px-4 py-3 text-slate-800">{item.settingValue}</td>
                    <td className="px-4 py-3 text-slate-500">{item.description || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSettingKey(item.settingKey);
                          setSettingValue(item.settingValue);
                          setDescription(item.description || '');
                        }}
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
