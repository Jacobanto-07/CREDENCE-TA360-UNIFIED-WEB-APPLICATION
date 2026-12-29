import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';

/**
 * Handles the OAuth redirect callback at `/oauth/calendar/callback`.
 *
 * Security model:
 * - Never touches or stores OAuth tokens in browser storage or URLs.
 * - Forwards only the short-lived authorization `code` and HMAC-signed `state`
 *   to the same-origin opener window (`window.location.origin`), which performs
 *   the authenticated server-side exchange via `tracker.calendar.exchangeCode`.
 */
export function OAuthCalendarCallbackPage() {
  const [status, setStatus] = useState<'processing' | 'done' | 'error'>('processing');
  const [message, setMessage] = useState('Completing calendar connection...');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('error');
    const oauthErrorDesc = params.get('error_description');
    const code = params.get('code');
    const state = params.get('state');

    const opener = window.opener as Window | null;
    const targetOrigin = window.location.origin;

    if (oauthError) {
      const errText = oauthErrorDesc || oauthError || 'Calendar authorization was denied.';
      setStatus('error');
      setMessage(errText);
      if (opener && !opener.closed) {
        opener.postMessage(
          {
            type: 'TA360_CALENDAR_OAUTH_RESULT',
            success: false,
            message: errText,
          },
          targetOrigin
        );
      }
      return;
    }

    if (!code || !state) {
      const errText = 'Missing authorization code or state from calendar provider.';
      setStatus('error');
      setMessage(errText);
      if (opener && !opener.closed) {
        opener.postMessage(
          {
            type: 'TA360_CALENDAR_OAUTH_RESULT',
            success: false,
            message: errText,
          },
          targetOrigin
        );
      }
      return;
    }

    if (!opener || opener.closed) {
      setStatus('error');
      setMessage(
        'Parent TA360 window was closed before authorization completed. Please return to the app and try connecting again.'
      );
      return;
    }

    opener.postMessage(
      {
        type: 'TA360_CALENDAR_OAUTH_CODE',
        code,
        state,
        returnOrigin: targetOrigin,
      },
      targetOrigin
    );

    setStatus('done');
    setMessage('Authorization received. Finalizing connection in Credence TA360...');
    const timer = window.setTimeout(() => {
      window.close();
    }, 600);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <section className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3 shadow-sm">
        {status === 'processing' && (
          <Loader2 className="h-8 w-8 text-blue-700 animate-spin mx-auto" aria-hidden="true" />
        )}
        {status === 'done' && (
          <CheckCircle2 className="h-8 w-8 text-emerald-600 mx-auto" aria-hidden="true" />
        )}
        {status === 'error' && (
          <XCircle className="h-8 w-8 text-red-600 mx-auto" aria-hidden="true" />
        )}
        <h1 className="font-display text-lg font-semibold text-slate-900">
          Calendar Connection
        </h1>
        <p className="text-sm text-slate-600">{message}</p>
        {status === 'error' && (
          <button
            type="button"
            onClick={() => window.close()}
            className="mt-2 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close Window
          </button>
        )}
      </section>
    </main>
  );
}
