import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { UserRole } from '../../types/auth';
import {
  CLIENTS_SUPER_ADMIN_EMAIL,
  isClientsSuperAdminUser,
  normalizeAuthEmail,
} from '../../utils/authAccess';

export { CLIENTS_SUPER_ADMIN_EMAIL, isClientsSuperAdminUser };

interface ProtectedRouteProps {
  allowedRoles?: readonly UserRole[];
  allowedEmails?: readonly string[];
  disallowClientView?: boolean;
}

export function ProtectedRoute({
  allowedRoles,
  allowedEmails,
  disallowClientView = false,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, hasRole, user } = useAuth();
  const { isInspectingCompany, selectedCompany, selectedCompanyId } = useTracker();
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
    const normalizedEmail = normalizeAuthEmail(user?.email);
    const emailAllowed =
      Boolean(normalizedEmail) &&
      allowedEmails.some((email) => normalizeAuthEmail(email) === normalizedEmail);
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

  if (disallowClientView && isInspectingCompany) {
    const clientLabel = selectedCompany?.companyName || selectedCompanyId || 'client portal';
    return (
      <Navigate
        to="/unauthorized"
        replace
        state={{
          attemptedPath: location.pathname,
          requiredRoles: allowedRoles,
          clientViewBlocked: true,
          reason: `Clients management is hidden and blocked while viewing ${clientLabel}. Switch back to Internal Company mode to manage client companies.`,
        }}
      />
    );
  }

  return <Outlet />;
}
