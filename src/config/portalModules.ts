export interface PortalNavItem {
  id: string;
  label: string;
  path: string;
}

export const SUPER_ADMIN_NAV_ITEMS: PortalNavItem[] = [
  { id: 'dashboard', label: 'Platform Overview', path: '/super-admin' },
  { id: 'companies', label: 'Companies', path: '/super-admin/companies' },
  { id: 'requirements', label: 'Requirements', path: '/super-admin/requirements' },
  { id: 'profiles', label: 'Profile Submissions', path: '/super-admin/profiles' },
  { id: 'interviews', label: 'Interviews & Follow-ups', path: '/super-admin/interviews' },
  { id: 'offers-onboarding', label: 'Offers & Onboarding', path: '/super-admin/offers-onboarding' },
  { id: 'clients', label: 'Clients', path: '/super-admin/clients' },
  { id: 'recruiters', label: 'Users & Recruiters', path: '/super-admin/recruiters' },
  { id: 'reports', label: 'Reports', path: '/super-admin/reports' },
  { id: 'settings', label: 'Platform Settings', path: '/super-admin/settings' },
];

export const ADMIN_MANAGER_NAV_ITEMS: PortalNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: '/manager' },
  { id: 'requirements', label: 'Requirements', path: '/manager/requirements' },
  { id: 'profiles', label: 'Profile Submissions', path: '/manager/profiles' },
  { id: 'interviews', label: 'Interviews & Follow-ups', path: '/manager/interviews' },
  { id: 'offers-onboarding', label: 'Offers & Onboarding', path: '/manager/offers-onboarding' },
  { id: 'recruiters', label: 'Recruiters', path: '/manager/recruiters' },
  { id: 'reports', label: 'Performance Reports', path: '/manager/reports' },
];

/** Alias kept for shared imports referencing manager navigation. */
export const MANAGER_NAV_ITEMS: PortalNavItem[] = ADMIN_MANAGER_NAV_ITEMS;

export const RECRUITER_NAV_ITEMS: PortalNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: '/recruiter' },
  { id: 'requirements', label: 'Assigned Requirements', path: '/recruiter/requirements' },
  { id: 'profiles', label: 'Profile Submissions', path: '/recruiter/profiles' },
  { id: 'interviews', label: 'Interviews & Follow-ups', path: '/recruiter/interviews' },
  { id: 'offers-onboarding', label: 'Offers & Onboarding', path: '/recruiter/offers-onboarding' },
  { id: 'reports', label: 'Performance Reports', path: '/recruiter/reports' },
];

export function getWorkspaceBasePath(
  pathname: string
): '/super-admin' | '/manager' | '/recruiter' {
  if (pathname.startsWith('/super-admin')) return '/super-admin';
  if (pathname.startsWith('/recruiter')) return '/recruiter';
  return '/manager';
}

export function getPortalLabelFromPath(basePath: string): string {
  if (basePath === '/super-admin') return 'Super Admin Portal';
  if (basePath === '/recruiter') return 'Recruiter Portal';
  return 'Admin / Manager Portal';
}
