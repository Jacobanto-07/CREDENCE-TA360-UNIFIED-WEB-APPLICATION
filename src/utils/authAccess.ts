import type { AuthUser, UserRole } from '../types/auth';
import type { UpsertUserRole } from '../types/tracker';

export const CLIENTS_SUPER_ADMIN_EMAIL = 'jacoban335@gmail.com';

export function normalizeAuthEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

function normalizeRoleToken(role?: string | null): string {
  return String(role || '')
    .trim()
    .toUpperCase()
    .replace(/\s*\/\s*/g, '_')
    .replace(/[\s-]+/g, '_');
}

/**
 * Strictly checks whether a role string represents the platform SUPER_ADMIN role.
 * Tolerates surrounding whitespace and exact casing/spacing variants of SUPER_ADMIN
 * (e.g. "super_admin", "Super Admin") without ever elevating ADMIN_MANAGER, Admin, Manager, or RECRUITER.
 */
export function isSuperAdminRole(role?: string | null): boolean {
  return normalizeRoleToken(role) === 'SUPER_ADMIN';
}

/**
 * Checks whether a role represents a client-company ADMIN_MANAGER role.
 * Maps legacy stored strings ("Admin", "Manager", "MANAGER", "COMPANY_ADMIN") safely on read.
 */
export function isAdminManagerRole(role?: string | null): boolean {
  const token = normalizeRoleToken(role);
  return (
    token === 'ADMIN_MANAGER' ||
    token === 'COMPANY_ADMIN' ||
    token === 'ADMIN' ||
    token === 'MANAGER'
  );
}

export function isRecruiterRole(role?: string | null): boolean {
  return normalizeRoleToken(role) === 'RECRUITER';
}

export function normalizeAuthRole(role?: string | null): UserRole {
  if (isSuperAdminRole(role)) return 'SUPER_ADMIN';
  if (isAdminManagerRole(role)) return 'ADMIN_MANAGER';
  if (isRecruiterRole(role)) return 'RECRUITER';
  return String(role || '').trim() as UserRole;
}

/**
 * Maps any internal/legacy role representation to the exact backend role values
 * accepted by Apps Script user management: SUPER_ADMIN, Admin, Manager, or Recruiter.
 */
export function toBackendUserRole(role?: string | null): UpsertUserRole {
  const token = normalizeRoleToken(role);
  if (token === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (token === 'MANAGER') return 'Manager';
  if (token === 'ADMIN' || token === 'ADMIN_MANAGER' || token === 'COMPANY_ADMIN') {
    return 'Admin';
  }
  return 'Recruiter';
}

export function getMemberRoleDisplayLabel(role?: string | null, storedRole?: string | null): string {
  const candidate = String(storedRole || role || '').trim();
  const token = normalizeRoleToken(candidate);
  if (token === 'SUPER_ADMIN') return 'Super Admin';
  if (token === 'ADMIN') return 'Admin';
  if (token === 'MANAGER') return 'Manager';
  if (token === 'ADMIN_MANAGER' || token === 'COMPANY_ADMIN') return 'Admin / Manager';
  if (token === 'RECRUITER') return 'Recruiter';
  return candidate || 'User';
}

export function getRoleDisplayLabel(role?: string | null): string {
  if (isSuperAdminRole(role)) return 'Super Admin';
  if (isAdminManagerRole(role)) return 'Admin / Manager';
  if (isRecruiterRole(role)) return 'Recruiter';
  return String(role || '').trim() || 'User';
}

export function normalizeAuthUser(user: AuthUser): AuthUser {
  const role = normalizeAuthRole(user.role);
  return {
    ...user,
    email: normalizeAuthEmail(user.email),
    role,
    displayRole: getRoleDisplayLabel(role),
  };
}

export function isAuthorizedClientsEmail(email?: string | null): boolean {
  return normalizeAuthEmail(email) === CLIENTS_SUPER_ADMIN_EMAIL;
}

export function isClientsSuperAdminUser(
  user: Pick<AuthUser, 'role' | 'email'> | null | undefined
): boolean {
  if (!user) return false;
  return isSuperAdminRole(user.role) && isAuthorizedClientsEmail(user.email);
}

export const CREDENCE_COMPANY_ID = 'COMP-DEFAULT';
export const LEGACY_DEFAULT_COMPANY_UUID = '6ceb9f13-e0a2-441c-928a-4adb21ad7b60';

export function isCredenceCompanyRecord(
  company:
    | { companyId?: string; companyName?: string; legacyCompanyId?: string }
    | null
    | undefined
): boolean {
  if (!company) return false;
  const id = String(company.companyId || '').trim().toUpperCase();
  const legacyId = String(company.legacyCompanyId || '').trim().toLowerCase();
  const name = String(company.companyName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return (
    id === CREDENCE_COMPANY_ID ||
    id === 'PLATFORM' ||
    id.toLowerCase() === LEGACY_DEFAULT_COMPANY_UUID ||
    legacyId === LEGACY_DEFAULT_COMPANY_UUID ||
    name === 'credence bright labs' ||
    name.includes('credence bright labs') ||
    name === 'default organization'
  );
}

export function resolveCredenceCompanyId(
  companies: Array<{ companyId?: string; companyName?: string; legacyCompanyId?: string }>
): string {
  const match = companies.find((c) => isCredenceCompanyRecord(c));
  return match?.companyId || CREDENCE_COMPANY_ID;
}

export function isCredenceInternalUser(
  user: { companyId?: string; role?: string },
  companies: Array<{ companyId?: string; companyName?: string; legacyCompanyId?: string }>
): boolean {
  const cid = String(user.companyId || '').trim();
  if (cid === 'PLATFORM' || isSuperAdminRole(user.role)) return true;
  if (!cid) return true;
  const credenceId = resolveCredenceCompanyId(companies);
  return (
    cid === credenceId ||
    cid.toUpperCase() === CREDENCE_COMPANY_ID ||
    cid.toLowerCase() === LEGACY_DEFAULT_COMPANY_UUID
  );
}
