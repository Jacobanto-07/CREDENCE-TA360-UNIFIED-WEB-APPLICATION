import type { AuthUser, UserRole } from '../types/auth';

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
