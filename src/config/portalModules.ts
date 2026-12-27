export interface PortalNavItem {
  id: string;
  label: string;
  path: string;
}

export const ADMIN_NAV_ITEMS: PortalNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: '/admin' },
  { id: 'requirements', label: 'Requirements', path: '/admin/requirements' },
  { id: 'profiles', label: 'Profile Submissions', path: '/admin/profiles' },
  { id: 'interviews', label: 'Interviews & Follow-ups', path: '/admin/interviews' },
  { id: 'recruiters', label: 'Recruiters', path: '/admin/recruiters' },
  { id: 'reports', label: 'Performance Reports', path: '/admin/reports' },
  { id: 'offers-onboarding', label: 'Offers & Onboarding', path: '/admin/offers-onboarding' },
];

export const RECRUITER_NAV_ITEMS: PortalNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: '/recruiter' },
  { id: 'requirements', label: 'Assigned Requirements', path: '/recruiter/requirements' },
  { id: 'profiles', label: 'Profile Submissions', path: '/recruiter/profiles' },
  { id: 'interviews', label: 'Interviews & Follow-ups', path: '/recruiter/interviews' },
  { id: 'reports', label: 'Performance Reports', path: '/recruiter/reports' },
];
