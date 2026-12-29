export type TrackerRole = 'SUPER_ADMIN' | 'Admin' | 'Manager' | 'Recruiter';

export const ALL_TRACKER_ROLES: TrackerRole[] = [
  'SUPER_ADMIN',
  'Admin',
  'Manager',
  'Recruiter',
];

export const PLATFORM_COMPANY_ID = 'PLATFORM';
export const DEFAULT_COMPANY_ID = 'COMP-DEFAULT';

export interface TrackerAuthMePayload {
  success?: boolean;
  code?: string;
  message?: string;
  data?: {
    phase2Complete?: boolean;
    user?: {
      id?: string;
      name?: string;
      email?: string;
      role?: string;
      displayRole?: string;
      companyId?: string;
      companyName?: string;
      managerId?: string;
    };
  };
}

export interface TrackerSessionResult {
  ok: boolean;
  status: number;
  code: string;
  message: string;
  role?: TrackerRole;
  displayRole?: string;
  userId?: string;
  name?: string;
  email?: string;
  companyId?: string;
  companyName?: string;
  managerId?: string;
  phase2Complete?: boolean;
}

export interface Phase1TenantGateResult {
  ok: boolean;
  status: number;
  code: string;
  message: string;
}

export function isTrackerRole(value: unknown): value is TrackerRole {
  return (
    value === 'SUPER_ADMIN' ||
    value === 'Admin' ||
    value === 'Manager' ||
    value === 'Recruiter'
  );
}

export function getDisplayRoleLabel(role: TrackerRole): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Super Admin';
    case 'Admin':
      return 'Company Admin';
    case 'Manager':
      return 'Manager';
    default:
      return 'Recruiter';
  }
}

export async function verifyTrackerSessionWithEndpoint(
  appsScriptEndpoint: string,
  token: string,
  allowedRoles: TrackerRole[],
  fetchImpl: typeof fetch = fetch
): Promise<TrackerSessionResult> {
  let response: globalThis.Response;
  try {
    response = await fetchImpl(appsScriptEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'tracker.authMe',
        token,
      }),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      message: 'Unable to verify session with the authentication backend.',
    };
  }

  let parsed: TrackerAuthMePayload;
  try {
    parsed = (await response.json()) as TrackerAuthMePayload;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'AUTH_SERVICE_INVALID',
      message: 'Authentication backend returned an invalid response.',
    };
  }

  if (!response.ok || parsed.success !== true || !parsed.data?.user) {
    const errCode = parsed.code || 'UNAUTHORIZED';
    const isForbiddenCode =
      errCode === 'FORBIDDEN' ||
      errCode === 'NOT_AUTHORIZED' ||
      errCode === 'USER_DISABLED' ||
      errCode === 'COMPANY_DISABLED';
    return {
      ok: false,
      status: isForbiddenCode ? 403 : 401,
      code: errCode,
      message: parsed.message || 'Authentication required. Sign in again.',
    };
  }

  const user = parsed.data.user;
  const userRole = user.role;
  if (!isTrackerRole(userRole) || !allowedRoles.includes(userRole)) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You do not have permission to access this feature.',
    };
  }

  const rawCompanyId = String(user.companyId || '').trim();
  if (userRole !== 'SUPER_ADMIN' && !rawCompanyId) {
    return {
      ok: false,
      status: 403,
      code: 'AUTH_COMPANY_MISSING',
      message: 'Session response is missing organization context. Ensure the Apps Script backend is upgraded.',
    };
  }
  const companyId = userRole === 'SUPER_ADMIN' ? rawCompanyId || PLATFORM_COMPANY_ID : rawCompanyId;

  return {
    ok: true,
    status: 200,
    code: 'OK',
    message: '',
    role: userRole,
    displayRole: String(user.displayRole || '').trim() || getDisplayRoleLabel(userRole),
    userId: user.id,
    name: user.name || user.email || 'User',
    email: user.email || '',
    companyId,
    companyName:
      String(user.companyName || '').trim() ||
      (companyId === PLATFORM_COMPANY_ID ? 'Platform Owner' : 'Default Organization'),
    managerId: String(user.managerId || '').trim(),
    phase2Complete: Boolean(parsed.data?.phase2Complete),
  };
}

export function checkPhase1ExpressTenantGate(
  auth: { role?: TrackerRole; companyId?: string; phase2Complete?: boolean },
  moduleLabel = 'This module'
): Phase1TenantGateResult {
  if (auth.phase2Complete === true) {
    return {
      ok: true,
      status: 200,
      code: 'OK',
      message: '',
    };
  }
  const companyId = String(auth.companyId || '').trim();
  const isLegacyRole = auth.role === 'Admin' || auth.role === 'Recruiter';
  if (!companyId || companyId !== DEFAULT_COMPANY_ID || !isLegacyRole) {
    return {
      ok: false,
      status: 403,
      code: 'PHASE2_MIGRATION_PENDING',
      message: `${moduleLabel} is restricted during Phase 1 for multi-tenant organizations until Phase 2 tenant isolation is completed.`,
    };
  }
  return {
    ok: true,
    status: 200,
    code: 'OK',
    message: '',
  };
}
