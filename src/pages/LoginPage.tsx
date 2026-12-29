import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import { DEFAULT_COMPANY_ID } from '../config/registrationSchema';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/auth';
import {
  getRoleDisplayLabel,
  isAdminManagerRole,
  isClientsSuperAdminUser,
  isRecruiterRole,
  isSuperAdminRole,
} from '../utils/authAccess';

interface LoginLocationState {
  from?: string;
}

type OtpStep = 'email' | 'otp';

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LoginPage() {
  const {
    isAuthenticated,
    isLoading,
    user,
    requestOtp,
    verifyOtp,
    getDefaultPortalPath,
    signOut,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as LoginLocationState | null) ?? null;

  const [step, setStep] = useState<OtpStep>('email');
  const [email, setEmail] = useState('');
  const [challengeEmail, setChallengeEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [expiresIn, setExpiresIn] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Portal Sign In | Credence TA360';
  }, []);

  useEffect(() => {
    if (step !== 'otp') return;
    if (expiresIn <= 0 && resendCooldown <= 0) return;

    const timer = window.setInterval(() => {
      setExpiresIn((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [step, expiresIn, resendCooldown]);

  function navigateToPortal(userRole: UserRole, userEmail?: string) {
    const fallback = getDefaultPortalPath(userRole);
    const from = locationState?.from;
    if (from && from !== '/login' && from !== '/unauthorized') {
      if (from.startsWith('/super-admin') && isSuperAdminRole(userRole)) {
        navigate(from, { replace: true });
        return;
      }
      if (
        (from === '/admin/clients' || from.startsWith('/admin/clients?')) &&
        isClientsSuperAdminUser({ role: userRole, email: userEmail ?? '' })
      ) {
        navigate(from, { replace: true });
        return;
      }
      if (
        (from.startsWith('/admin') || from.startsWith('/manager')) &&
        isAdminManagerRole(userRole)
      ) {
        navigate(from.startsWith('/admin') ? '/manager' : from, { replace: true });
        return;
      }
      if (from.startsWith('/recruiter') && isRecruiterRole(userRole)) {
        navigate(from, { replace: true });
        return;
      }
    }
    navigate(fallback, { replace: true });
  }

  useEffect(() => {
    if (isLoading || !isAuthenticated || !user) return;
    navigateToPortal(user.role, user.email);
  }, [isLoading, isAuthenticated, user]);

  async function handleRequestOtp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Enter a valid registered work email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestOtp(normalizedEmail);
      setChallengeEmail(res.email || normalizedEmail);
      setOtp('');
      setExpiresIn(res.expiresInSeconds || 300);
      setResendCooldown(res.cooldownSeconds || 60);
      setStatusMessage(
        `A 6-digit verification code has been sent to ${res.email || normalizedEmail}.`
      );
      setStep('otp');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to send verification code.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    if (!challengeEmail || resendCooldown > 0 || submitting) return;
    setError(null);
    setStatusMessage(null);
    setSubmitting(true);
    try {
      const res = await requestOtp(challengeEmail);
      setOtp('');
      setExpiresIn(res.expiresInSeconds || 300);
      setResendCooldown(res.cooldownSeconds || 60);
      setStatusMessage(`A new verification code has been sent to ${challengeEmail}.`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to resend verification code.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    const cleanOtp = otp.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Enter the 6-digit numeric verification code from your email.');
      return;
    }

    setSubmitting(true);
    try {
      const verifiedUser = await verifyOtp(challengeEmail, cleanOtp, rememberMe);
      navigateToPortal(verifiedUser.role, verifiedUser.email);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to verify your code. Request a new verification code if needed.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleChangeEmail() {
    setStep('email');
    setOtp('');
    setError(null);
    setStatusMessage(null);
    setExpiresIn(0);
    setResendCooldown(0);
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Restoring your session...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          Credence TA360
        </span>
        <Link
          to={`/?companyId=${encodeURIComponent(DEFAULT_COMPANY_ID)}`}
          className="text-xs sm:text-sm font-medium text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <span>Candidate Registration</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-4 sm:px-6 py-8 sm:py-12 flex items-center">
        <section
          aria-label="Email OTP workspace sign in"
          className="w-full bg-white rounded-2xl border border-slate-200 p-6 sm:p-8"
        >
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Lock className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">
                Recruiter Daily Performance Tracker
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900">
                Portal Sign In
              </h1>
            </div>
          </div>

          {isAuthenticated && user && (
            <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-700 min-w-0">
                <p className="font-semibold text-slate-900 truncate">
                  Signed in as {user.name} · {getRoleDisplayLabel(user.role)}
                </p>
                <p className="mt-0.5 text-slate-600 truncate">{user.email}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={getDefaultPortalPath()}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>Open Portal</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5"
            >
              <CheckCircle2
                className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900 flex items-start gap-2.5"
            >
              <AlertCircle
                className="h-4 w-4 text-red-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{error}</span>
            </div>
          )}

          {step === 'email' ? (
            <form onSubmit={handleRequestOtp} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Registered Work Email
                </label>
                <div className="relative">
                  <Mail
                    className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <label
                htmlFor="login-remember-me"
                className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none"
              >
                <input
                  id="login-remember-me"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span>
                  <span className="font-medium text-slate-800">Keep me signed in</span>
                  <span className="block text-slate-500 mt-0.5">
                    Restores your session across refreshes and restarts while valid (up to 8 hours).
                  </span>
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <span>
                  {submitting ? 'Sending Code...' : 'Send Verification Code'}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <p className="pt-2 border-t border-slate-200 text-xs text-slate-500 leading-relaxed">
                Access is restricted to pre-registered Active team emails. Contact
                your Recruitment Admin if your email needs to be added.
              </p>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="text-slate-500">Verifying email</p>
                  <p className="font-medium text-slate-900 truncate mt-0.5">
                    {challengeEmail}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-slate-500">Expires in</p>
                  <p
                    className={`font-mono tabular-nums font-semibold mt-0.5 ${
                      expiresIn > 0 ? 'text-slate-900' : 'text-red-700'
                    }`}
                  >
                    {expiresIn > 0 ? formatCountdown(expiresIn) : 'Expired'}
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-otp"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  6-Digit Verification Code
                </label>
                <div className="relative">
                  <KeyRound
                    className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="login-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) =>
                      setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="000000"
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-base font-mono tabular-nums tracking-[0.25em] text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || otp.length !== 6}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <span>{submitting ? 'Verifying...' : 'Verify & Sign In'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleChangeEmail}
                  disabled={submitting}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Change Email</span>
                </button>

                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={submitting || resendCooldown > 0}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 disabled:text-slate-400 disabled:cursor-not-allowed font-mono tabular-nums"
                >
                  {resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : 'Resend Code'}
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
