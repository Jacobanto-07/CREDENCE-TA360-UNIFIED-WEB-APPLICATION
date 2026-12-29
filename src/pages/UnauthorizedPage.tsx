import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/auth';
import { getRoleDisplayLabel } from '../utils/authAccess';

interface UnauthorizedState {
  attemptedPath?: string;
  requiredRoles?: readonly UserRole[];
}

export function UnauthorizedPage() {
  const { user, isAuthenticated, getDefaultPortalPath, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state as UnauthorizedState | null) ?? null;

  useEffect(() => {
    document.title = 'Access Restricted | Credence TA360';
  }, []);

  function handleSignOut() {
    signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          Credence TA360
        </span>
        <Link
          to="/login"
          className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
        >
          Portal Sign In
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <section className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
          <div className="h-11 w-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>

          <p className="text-xs font-medium text-slate-500 mt-5">
            Role Access Control
          </p>
          <h1 className="font-display text-2xl font-semibold text-slate-900 mt-1">
            Access Restricted
          </h1>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Your signed-in role does not have permission to open{' '}
            <span className="font-mono text-slate-900">
              {state?.attemptedPath || 'this workspace'}
            </span>
            .
          </p>

          {isAuthenticated && user && (
            <dl className="mt-5 border-t border-b border-slate-200 divide-y divide-slate-200 text-xs">
              {user.email && (
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-slate-500">Current Account</dt>
                  <dd className="font-mono font-medium text-slate-900 truncate">{user.email}</dd>
                </div>
              )}
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500">Current Role</dt>
                <dd className="font-mono font-medium text-slate-900">
                  {getRoleDisplayLabel(user.role)}
                </dd>
              </div>
              {state?.requiredRoles && state.requiredRoles.length > 0 && (
                <div className="py-3 flex justify-between gap-4">
                  <dt className="text-slate-500">Allowed Roles</dt>
                  <dd className="font-mono font-medium text-slate-900">
                    {state.requiredRoles.join(', ')}
                  </dd>
                </div>
              )}
            </dl>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {isAuthenticated ? (
              <>
                <Link
                  to={getDefaultPortalPath()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Go to My Portal</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <Link
                to="/login"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
              >
                <span>Sign In</span>
              </Link>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
