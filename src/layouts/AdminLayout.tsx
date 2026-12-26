import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Briefcase,
  CalendarRange,
  Check,
  Copy,
  ExternalLink,
  FileSignature,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Target,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { ADMIN_NAV_ITEMS } from '../config/portalModules';
import { useAuth } from '../context/AuthContext';
import {
  getCandidateRegistrationPath,
  getCandidateRegistrationUrl,
} from '../utils/url';

const ADMIN_ICONS: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  requirements: Briefcase,
  'job-distribution': Globe,
  profiles: UserCheck,
  recruiters: Users,
  targets: Target,
  'monthly-targets': CalendarRange,
  reports: BarChart3,
  'offers-onboarding': FileSignature,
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

export function AdminLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimerRef = useRef<number | null>(null);
  const { user, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const registrationPath = getCandidateRegistrationPath();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const currentNav =
    ADMIN_NAV_ITEMS.find((item) => item.path === location.pathname) ??
    ADMIN_NAV_ITEMS.filter(
      (item) => item.path !== '/admin' && location.pathname.startsWith(`${item.path}/`)
    ).sort((a, b) => b.path.length - a.path.length)[0] ??
    ADMIN_NAV_ITEMS[0];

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
      aria-label="Admin Navigation"
      className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
    >
      {ADMIN_NAV_ITEMS.map((item) => {
        const Icon = ADMIN_ICONS[item.id] ?? LayoutDashboard;
        return (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === '/admin'}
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
            to="/admin"
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Credence TA360
          </Link>
        </div>

        <div className="px-5 pt-4 pb-1">
          <p className="text-xs font-medium text-slate-500">Admin Portal</p>
        </div>

        {sidebarNav}

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 truncate">
              {user?.name ?? 'Admin'}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {user?.role ?? 'Admin'} · {user?.email}
            </p>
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
              <p className="text-xs font-medium text-slate-500">Admin Portal</p>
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
                Admin Portal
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
              className="flex items-center gap-2"
            >
              <button
                type="button"
                onClick={() => void handleCopyRegistrationLink()}
                title="Copy public candidate registration link"
                className={`min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  copyStatus === 'copied'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : copyStatus === 'error'
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                {copyStatus === 'copied' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {copyStatus === 'copied'
                    ? 'Copied Link'
                    : copyStatus === 'error'
                      ? 'Copy Failed'
                      : 'Copy Link'}
                </span>
                <span className="sm:hidden">
                  {copyStatus === 'copied'
                    ? 'Copied'
                    : copyStatus === 'error'
                      ? 'Failed'
                      : 'Copy'}
                </span>
              </button>

              <Link
                to={registrationPath}
                target="_blank"
                rel="noopener noreferrer"
                title="Open existing public candidate registration form in a new tab"
                className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-xs font-medium text-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <span className="hidden md:inline">Open Registration Form</span>
                <span className="md:hidden">Registration</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </Link>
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
