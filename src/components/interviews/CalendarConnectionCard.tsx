import { useState } from 'react';
import { Calendar, CheckCircle2, Link2, Loader2, Mail, ShieldCheck, Unlink } from 'lucide-react';
import type {
  BackendAutomationCapabilities,
  CalendarConnectionMeta,
  CalendarProvider,
} from '../../types/interviewAutomation';

interface CalendarConnectionCardProps {
  loginEmail: string;
  connection: CalendarConnectionMeta | null;
  capabilities: BackendAutomationCapabilities;
  masterCalendarAvailable?: boolean;
  effectiveCalendarLabel?: string;
  busy?: boolean;
  readOnly?: boolean;
  onConnect: (provider: CalendarProvider) => Promise<void>;
  onDisconnect: (provider?: CalendarProvider) => Promise<void>;
}

export function CalendarConnectionCard({
  loginEmail,
  connection,
  capabilities,
  masterCalendarAvailable = false,
  effectiveCalendarLabel = '',
  busy = false,
  readOnly = false,
  onConnect,
  onDisconnect,
}: CalendarConnectionCardProps) {
  const [connectingProvider, setConnectingProvider] = useState<CalendarProvider | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  async function handleConnect(provider: CalendarProvider) {
    if (readOnly) return;
    setConnectingProvider(provider);
    try {
      await onConnect(provider);
    } finally {
      setConnectingProvider(null);
    }
  }

  async function handleDisconnect() {
    if (readOnly) return;
    setDisconnecting(true);
    try {
      await onDisconnect(connection?.provider);
      setConfirmDisconnect(false);
    } finally {
      setDisconnecting(false);
    }
  }

  const isGoogleConnected =
    connection?.status === 'Connected' && connection.provider === 'google';
  const isMicrosoftConnected =
    connection?.status === 'Connected' && connection.provider === 'microsoft';

  return (
    <section
      aria-label="Personal Calendar Synchronization"
      className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              My Calendar Synchronization
            </h2>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl">
            Signed in as <span className="font-mono font-medium text-slate-800">{loginEmail}</span>.
            Email login and interview invitations work with any email provider (GoDaddy, Outlook, Yahoo, Gmail, or custom domain). Connect your own Google Calendar or Microsoft Outlook account to check availability and auto-generate Meet or Teams links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {connection?.status === 'Connected' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>
                  <strong>
                    {connection.provider === 'google' ? 'Google Calendar' : 'Microsoft Outlook'}
                  </strong>{' '}
                  · <span className="font-mono">{connection.accountEmail}</span>
                </span>
              </div>
              {!readOnly && (
                confirmDisconnect ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disconnecting || busy}
                      onClick={() => void handleDisconnect()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>Confirm Disconnect</span>
                    </button>
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => setConfirmDisconnect(false)}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDisconnect(true)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                  >
                    <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disconnect</span>
                  </button>
                )
              )}
            </div>
          ) : null}

          {!readOnly && !isGoogleConnected && (
            <button
              type="button"
              disabled={busy || connectingProvider !== null}
              onClick={() => void handleConnect('google')}
              className="min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {connectingProvider === 'google' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Link2 className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
              )}
              <span>{connection?.status === 'Connected' ? 'Switch to Google Calendar' : 'Connect Google Calendar'}</span>
            </button>
          )}

          {!readOnly && !isMicrosoftConnected && (
            <button
              type="button"
              disabled={busy || connectingProvider !== null}
              onClick={() => void handleConnect('microsoft')}
              className="min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {connectingProvider === 'microsoft' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Link2 className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
              )}
              <span>{connection?.status === 'Connected' ? 'Switch to Microsoft Outlook' : 'Connect Microsoft Outlook'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-slate-100 text-xs">
        <div className="flex items-start gap-2 text-slate-600">
          <Mail className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-medium text-slate-800">Universal .ics Invitations Ready</p>
            <p className="text-[11px] text-slate-500">
              Candidates &amp; interviewers receive native calendar invites on any email provider without needing a Google or Microsoft account.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2 text-slate-600">
          <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-medium text-slate-800">
              Google Meet Sync:{' '}
              {isGoogleConnected
                ? 'Personal Connected'
                : masterCalendarAvailable
                  ? 'Master Calendar Ready'
                  : capabilities.googleConfigured
                    ? 'OAuth Ready'
                    : 'Configure OAuth Secrets'}
            </p>
            <p className="text-[11px] text-slate-500">
              {isGoogleConnected
                ? 'Creates Google Calendar events with unique Google Meet links automatically.'
                : masterCalendarAvailable
                  ? `Automatic Google Meet links are enabled via ${effectiveCalendarLabel || 'the connected master Google Calendar'}.`
                  : 'Connect Google Calendar to generate Google Meet links automatically.'}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2 text-slate-600">
          <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-medium text-slate-800">
              Microsoft Teams Sync: {capabilities.microsoftConfigured ? 'OAuth Ready' : 'Configure OAuth Secrets'}
            </p>
            <p className="text-[11px] text-slate-500">
              {isMicrosoftConnected
                ? 'Creates Outlook events with unique Microsoft Teams links automatically.'
                : 'Available when connected per user with Microsoft Outlook / 365.'}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
