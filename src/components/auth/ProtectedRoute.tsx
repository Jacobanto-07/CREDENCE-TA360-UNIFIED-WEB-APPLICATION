import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import type { AuthUser, UserRole } from '../../types/auth';

export const CLIENTS_SUPER_ADMIN_EMAIL = 'jacoban335@gmail.com';

export function isClientsSuperAdminUser(
  user: Pick<AuthUser, 'role' | 'email'> | null | undefined
): boolean {
  if (!user) return false;
  return (
    user.role === 'SUPER_ADMIN' &&
    String(user.email || '').trim().toLowerCase() === CLIENTS_SUPER_ADMIN_EMAIL
  );
}

interface ProtectedRouteProps {
  allowedRoles?: readonly UserRole[];
  allowedEmails?: readonly string[];
}

export function ProtectedRoute({ allowedRoles, allowedEmails }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, hasRole, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Verifying session...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  if (allowedRoles && allowedRoles.length > 0 && !hasRole(allowedRoles)) {
    return (
      <Navigate
        to="/unauthorized"
        replace
        state={{
          attemptedPath: location.pathname,
          requiredRoles: allowedRoles,
        }}
      />
    );
  }

  if (allowedEmails && allowedEmails.length > 0) {
    const normalizedEmail = String(user?.email || '').trim().toLowerCase();
    const emailAllowed = allowedEmails.some(
      (email) => email.trim().toLowerCase() === normalizedEmail
    );
    if (!emailAllowed) {
      return (
        <Navigate
          to="/unauthorized"
          replace
          state={{
            attemptedPath: location.pathname,
            requiredRoles: allowedRoles,
          }}
        />
      );
    }
  }

  return <Outlet />;
}
