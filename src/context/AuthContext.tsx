import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  isSessionInvalidError,
  logoutTrackerSession,
  requestTrackerOtp,
  verifyTrackerOtp,
} from '../services/trackerApi';
import type {
  AuthContextValue,
  AuthUser,
  OtpChallengeInfo,
  UserRole,
} from '../types/auth';

interface InMemorySession {
  user: AuthUser;
  token: string;
  expiresAt: number;
}

export function getPortalPathForRole(role?: UserRole): string {
  if (role === 'Admin') return '/admin';
  if (role === 'Recruiter') return '/recruiter';
  return '/login';
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Session token is intentionally held in React memory only (never localStorage/sessionStorage).
  const [session, setSession] = useState<InMemorySession | null>(null);
  const [isLoading] = useState(false);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = session?.token ?? null;

  const clearSession = useCallback(() => {
    setSession(null);
  }, []);

  useEffect(() => {
    if (!session?.expiresAt) return;
    const msRemaining = session.expiresAt - Date.now();
    if (msRemaining <= 0) {
      clearSession();
      return;
    }
    const timer = window.setTimeout(() => {
      clearSession();
    }, msRemaining);
    return () => {
      window.clearTimeout(timer);
    };
  }, [session?.expiresAt, clearSession]);

  const requestOtp = useCallback(async (email: string): Promise<OtpChallengeInfo> => {
    return requestTrackerOtp(email);
  }, []);

  const verifyOtp = useCallback(async (email: string, otp: string): Promise<AuthUser> => {
    const result = await verifyTrackerOtp(email, otp);
    setSession({
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
    });
    return result.user;
  }, []);

  const signOut = useCallback(() => {
    const activeToken = tokenRef.current;
    clearSession();
    if (activeToken) {
      void logoutTrackerSession(activeToken).catch(() => {
        // Session already cleared locally; ignore network failure on sign-out
      });
    }
  }, [clearSession]);

  const handleAuthFailure = useCallback(
    (err: unknown): boolean => {
      if (isSessionInvalidError(err)) {
        clearSession();
        return true;
      }
      return false;
    },
    [clearSession]
  );

  const hasRole = useCallback(
    (allowedRoles?: readonly UserRole[]) => {
      if (!session?.user) return false;
      if (!allowedRoles || allowedRoles.length === 0) return true;
      return allowedRoles.includes(session.user.role);
    },
    [session]
  );

  const getDefaultPortalPath = useCallback(
    (roleOverride?: UserRole) =>
      getPortalPathForRole(roleOverride ?? session?.user.role),
    [session?.user.role]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      expiresAt: session?.expiresAt ?? null,
      isAuthenticated: Boolean(session?.user && session?.token),
      isLoading,
      requestOtp,
      verifyOtp,
      signOut,
      handleAuthFailure,
      hasRole,
      getDefaultPortalPath,
    }),
    [
      session,
      isLoading,
      requestOtp,
      verifyOtp,
      signOut,
      handleAuthFailure,
      hasRole,
      getDefaultPortalPath,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
