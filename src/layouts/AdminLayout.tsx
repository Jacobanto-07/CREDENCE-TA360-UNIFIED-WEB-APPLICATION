import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileSignature,
  LayoutDashboard,
  LogOut,
  Menu,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { isClientsSuperAdminUser } from '../components/auth/ProtectedRoute';
import {
  ADMIN_MANAGER_NAV_ITEMS,
  SUPER_ADMIN_NAV_ITEMS,
} from '../config/portalModules';
import { useAuth } from '../context/AuthContext';
import { getRoleDisplayLabel } from '../utils/authAccess';
import {
  getCandidateRegistrationPath,
  getCandidateRegistrationUrl,
} from '../utils/url';

const ADMIN_ICONS: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  requirements: Briefcase,
  profiles: UserCheck,
  interviews: Calendar,
  recruiters: Users,
  reports: BarChart3,
  'offers-onboarding': FileSignature,
  clients: Building2,
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below when Clipboard API is blocked
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }

  return false;
}

interface AdminLayoutProps {
  variant?: 'admin' | 'manager';
}

export function AdminLayout({ variant = 'admin' }: AdminLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimerRef = useRef<number | null>(null);
  const { user, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const canManageClients = isClientsSuperAdminUser(user);
  const isSuperAdminClientsView = variant !== 'manager' && canManageClients;
  const navItems = isSuperAdminClientsView
    ? SUPER_ADMIN_NAV_ITEMS.filter((item) => item.id !== 'clients' || canManageClients)
    : ADMIN_MANAGER_NAV_ITEMS;
  const homePath = isSuperAdminClientsView ? '/super-admin' : '/manager';
  const portalLabel = isSuperAdminClientsView
    ? 'Super Admin Portal'
    : 'Admin / Manager Portal';

  const registrationPath = getCandidateRegistrationPath();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const currentNav =
    navItems.find((item) => item.path === location.pathname) ??
    navItems.filter(
      (item) => item.path !== homePath && location.pathname.startsWith(`${item.path}/`)
    ).sort((a, b) => b.path.length - a.path.length)[0] ??
    navItems[0];

  function handleSignOut() {
    signOut();
    navigate('/login', { replace: true });
  }

  async function handleCopyRegistrationLink() {
    const registrationUrl = getCandidateRegistrationUrl();
    const ok = await copyTextToClipboard(registrationUrl);
    setCopyStatus(ok ? 'copied' : 'error');

    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyStatus('idle');
    }, 2200);
  }

  const sidebarNav = (
    <nav
      aria-label={`${portalLabel} Navigation`}
      className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
    >
      {navItems.map((item) => {
        const Icon = ADMIN_ICONS[item.id] ?? LayoutDashboard;
        return (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === homePath}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <aside className="hidden lg:flex lg:w-[252px] lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-14 px-5 border-b border-slate-200 flex items-center">
          <Link
            to={homePath}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Credence TA360
          </Link>
        </div>

        <div className="px-5 pt-4 pb-1">
          <p className="text-xs font-medium text-slate-500">{portalLabel}</p>
        </div>

        {sidebarNav}

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 truncate">
              {user?.name ?? (isSuperAdminClientsView ? 'Super Admin' : 'Admin / Manager')}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {getRoleDisplayLabel(user?.role)} · {user?.email}
            </p>
            {user?.companyName && (
              <p className="text-xs text-slate-400 truncate mt-0.5">{user.companyName}</p>
            )}
          </div>
          <Link
            to={registrationPath}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors inline-flex items-center justify-between whitespace-nowrap"
          >
            <span>Public Registration</span>
            <ExternalLink className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-white border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <span className="font-display text-base font-bold text-slate-900 whitespace-nowrap">
                Credence TA360
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 pt-4 pb-1">
              <p className="text-xs font-medium text-slate-500">{portalLabel}</p>
            </div>
            {sidebarNav}
          </aside>
        </div>
      )}

      <div className="flex-1 lg:pl-[252px] flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-1 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                {portalLabel}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {currentNav.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Candidate registration actions"
              className="inline-flex items-stretch rounded-lg border border-blue-200 bg-blue-50/70 overflow-hidden shrink-0"
            >
              <Link
                to={registrationPath}
                target="_blank"
                rel="noopener noreferrer"
                title="Open public candidate registration form in a new tab"
                className="min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100/80 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700"
              >
                <span className="hidden sm:inline">Registration Form</span>
                <span className="sm:hidden">Registration</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </Link>

              <button
                type="button"
                onClick={() => void handleCopyRegistrationLink()}
                aria-label={
                  copyStatus === 'copied'
                    ? 'Registration link copied'
                    : copyStatus === 'error'
                      ? 'Failed to copy registration link'
                      : 'Copy public candidate registration link'
                }
                title={
                  copyStatus === 'copied'
                    ? 'Copied!'
                    : copyStatus === 'error'
                      ? 'Copy failed'
                      : 'Copy registration link'
                }
                className={`min-h-[38px] min-w-[38px] px-2.5 border-l border-blue-200 inline-flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 ${
                  copyStatus === 'copied'
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : copyStatus === 'error'
                      ? 'bg-red-50 text-red-700 hover:bg-red-100'
                      : 'text-blue-800 hover:bg-blue-100/80'
                }`}
              >
                {copyStatus === 'copied' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign Out"
              title="Sign Out"
              className="min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
