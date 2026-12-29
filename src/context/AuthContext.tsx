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
  fetchTrackerSession,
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

interface ActiveSession {
  user: AuthUser;
  token: string;
  expiresAt: number;
  phase2Complete: boolean;
}

/**
 * Persisted minimal session payload: opaque server-signed token and expiry only.
 * Passwords, OTP codes, secrets, and role claims are never stored in browser storage;
 * user identity and role are always re-verified from the server via `tracker.authMe`.
 */
interface PersistedSessionRecord {
  token: string;
  expiresAt: number;
}

const SESSION_STORAGE_KEY = 'credence_ta360_session';
const MAX_TIMEOUT_MS = 2147483647;

function safeGetStorage(kind: 'local' | 'session'): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function readStoredSessionFrom(storage: Storage | null): PersistedSessionRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSessionRecord>;
    if (
      typeof parsed?.token !== 'string' ||
      parsed.token.trim().length === 0 ||
      typeof parsed?.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt)
    ) {
      storage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    if (parsed.expiresAt <= Date.now()) {
      storage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return {
      token: parsed.token.trim(),
      expiresAt: parsed.expiresAt,
    };
  } catch {
    try {
      storage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup failures in restricted browsing contexts
    }
    return null;
  }
}

function readPersistedSession(): {
  record: PersistedSessionRecord;
  source: 'local' | 'session';
} | null {
  const fromSession = readStoredSessionFrom(safeGetStorage('session'));
  if (fromSession) {
    return { record: fromSession, source: 'session' };
  }
  const fromLocal = readStoredSessionFrom(safeGetStorage('local'));
  if (fromLocal) {
    return { record: fromLocal, source: 'local' };
  }
  return null;
}

function clearPersistedSession(): void {
  for (const kind of ['session', 'local'] as const) {
    const storage = safeGetStorage(kind);
    if (!storage) continue;
    try {
      storage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  }
}

function writePersistedSession(
  record: PersistedSessionRecord,
  rememberMe: boolean
): void {
  clearPersistedSession();
  const target = safeGetStorage(rememberMe ? 'local' : 'session');
  if (!target) return;
  try {
    target.setItem(SESSION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // App continues operating with the in-memory session if storage is blocked
  }
}

export function getPortalPathForRole(role?: UserRole): string {
  if (role === 'SUPER_ADMIN') return '/super-admin';
  if (role === 'Manager' || role === 'MANAGER') return '/manager';
  if (role === 'Admin') return '/admin';
  if (role === 'Recruiter' || role === 'RECRUITER') return '/recruiter';
  return '/login';
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    return readPersistedSession() !== null;
  });
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = session?.token ?? null;
  const authEpochRef = useRef(0);

  const clearSession = useCallback(() => {
    authEpochRef.current += 1;
    clearPersistedSession();
    setSession(null);
    setIsLoading(false);
  }, []);

  // Restore and server-verify an existing valid session on mount.
  useEffect(() => {
    const persisted = readPersistedSession();
    if (!persisted) {
      setIsLoading(false);
      return;
    }

    const epoch = ++authEpochRef.current;
    let cancelled = false;
    setIsLoading(true);

    fetchTrackerSession(persisted.record.token)
      .then((verified) => {
        if (cancelled || authEpochRef.current !== epoch) return;
        if (!verified?.user || !verified.expiresAt || verified.expiresAt <= Date.now()) {
          clearPersistedSession();
          setSession(null);
          return;
        }
        writePersistedSession(
          {
            token: persisted.record.token,
            expiresAt: verified.expiresAt,
          },
          persisted.source === 'local'
        );
        setSession({
          user: verified.user,
          token: persisted.record.token,
          expiresAt: verified.expiresAt,
          phase2Complete: Boolean(verified.phase2Complete),
        });
      })
      .catch((err) => {
        if (cancelled || authEpochRef.current !== epoch) return;
        if (isSessionInvalidError(err)) {
          clearPersistedSession();
        }
        // Fail closed: never grant access until the server confirms the session token.
        setSession(null);
      })
      .finally(() => {
        if (!cancelled && authEpochRef.current === epoch) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep sign-out synchronized across browser tabs when Remember Me uses localStorage.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    function handleStorageChange(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return;
      if (event.key !== SESSION_STORAGE_KEY && event.key !== null) return;
      if (event.newValue === null) {
        authEpochRef.current += 1;
        setSession(null);
        setIsLoading(false);
      }
    }
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // Automatically end the session when its server-issued expiry timestamp is reached.
  useEffect(() => {
    if (!session?.expiresAt) return;
    const msRemaining = session.expiresAt - Date.now();
    if (msRemaining <= 0) {
      clearSession();
      return;
    }
    const timer = window.setTimeout(
      () => {
        clearSession();
      },
      Math.min(msRemaining, MAX_TIMEOUT_MS)
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [session?.expiresAt, clearSession]);

  const requestOtp = useCallback(async (email: string): Promise<OtpChallengeInfo> => {
    return requestTrackerOtp(email);
  }, []);

  const verifyOtp = useCallback(
    async (
      email: string,
      otp: string,
      rememberMe: boolean = true
    ): Promise<AuthUser> => {
      const result = await verifyTrackerOtp(email, otp);
      authEpochRef.current += 1;
      writePersistedSession(
        {
          token: result.token,
          expiresAt: result.expiresAt,
        },
        rememberMe
      );
      setSession({
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
        phase2Complete: Boolean(result.phase2Complete),
      });
      setIsLoading(false);
      return result.user;
    },
    []
  );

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
      const userRole = session.user.role;
      if (allowedRoles.includes(userRole)) return true;
      // Treat Manager/MANAGER as company-admin alias when Admin routes are allowed
      if (
        (userRole === 'Manager' || userRole === 'MANAGER') &&
        allowedRoles.includes('Admin')
      ) {
        return true;
      }
      if (userRole === 'RECRUITER' && allowedRoles.includes('Recruiter')) {
        return true;
      }
      return false;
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
      phase2Complete: Boolean(session?.phase2Complete),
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
