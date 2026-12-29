import type { TrackerRole } from './tracker';

export type UserRole = TrackerRole;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  displayRole?: string;
  companyId?: string;
  companyName?: string;
  managerId?: string;
  phase2Complete?: boolean;
}

export interface OtpChallengeInfo {
  email: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
}

export interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  expiresAt: number | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  phase2Complete: boolean;
  requestOtp: (email: string) => Promise<OtpChallengeInfo>;
  verifyOtp: (email: string, otp: string, rememberMe?: boolean) => Promise<AuthUser>;
  signOut: () => void;
  handleAuthFailure: (err: unknown) => boolean;
  hasRole: (allowedRoles?: readonly UserRole[]) => boolean;
  getDefaultPortalPath: (role?: UserRole) => string;
}
