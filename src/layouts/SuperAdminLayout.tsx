import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  Eye,
  FileSignature,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { isClientsSuperAdminUser } from '../components/auth/ProtectedRoute';
import { SUPER_ADMIN_NAV_ITEMS } from '../config/portalModules';
import { useAuth } from '../context/AuthContext';
import { useTracker } from '../context/TrackerContext';

const SUPER_ADMIN_ICONS: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  requirements: Briefcase,
  profiles: UserCheck,
  interviews: Calendar,
  'offers-onboarding': FileSignature,
  clients: Building2,
  recruiters: Users,
  reports: BarChart3,
  settings: Settings,
};

export function SuperAdminLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => {
    if (typeof window !== 'undefined') {
      return (
        localStorage.getItem('ta360_theme') === 'dark' ||
        (!localStorage.getItem('ta360_theme') &&
          window.matchMedia('(prefers-color-scheme: dark)').matches)
      );
    }
    return false;
  });
  const { user, signOut } = useAuth();
  const {
    companies,
    selectedCompanyId,
    selectedCompany,
    isInspectingCompany,
    setSelectedCompanyId,
  } = useTracker();
  const location = useLocation();
  const navigate = useNavigate();

  const canManageClients = isClientsSuperAdminUser(user);
  const navItems = SUPER_ADMIN_NAV_ITEMS.filter(
    (item) => item.id !== 'clients' || canManageClients
  );

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('ta360_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('ta360_theme', 'light');
    }
  }, [isDark]);

  const currentNav =
    navItems.find((item) => item.path === location.pathname) ??
    navItems.filter(
      (item) => item.path !== '/super-admin' && location.pathname.startsWith(`${item.path}/`)
    ).sort((a, b) => b.path.length - a.path.length)[0] ??
    navItems[0];

  function handleSignOut() {
    signOut();
    navigate('/login', { replace: true });
  }

  const sidebarNav = (
    <nav
      aria-label="Super Admin Navigation"
      className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
    >
      {navItems.map((item) => {
        const Icon = SUPER_ADMIN_ICONS[item.id] ?? LayoutDashboard;
        return (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === '/super-admin'}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/60'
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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex transition-colors duration-200">
      <aside className="hidden lg:flex lg:w-[252px] lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center">
          <Link
            to="/super-admin"
            className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <div className="h-6 w-6 rounded-md bg-blue-600 flex items-center justify-center text-white text-xs font-bold shadow-sm">
              T
            </div>
            <span>Credence TA360</span>
          </Link>
        </div>

        <div className="px-5 pt-4 pb-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">Super Admin Portal</p>
        </div>

        {sidebarNav}

        <div className="p-4 border-t border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-200 truncate">
              {user?.name ?? 'Super Admin'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Super Admin · {user?.email}
            </p>
          </div>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-50">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-display text-base font-bold text-slate-900 dark:text-white whitespace-nowrap">
                Credence TA360
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 pt-4 pb-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">Super Admin Portal</p>
            </div>
            {sidebarNav}
          </aside>
        </div>
      )}

      <div className="flex-1 lg:pl-[252px] flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-1 inline-flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
                Super Admin
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentNav.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark(!isDark)}
              aria-label="Toggle theme"
              title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-h-[38px] min-w-[38px] p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center transition-colors"
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            {!location.pathname.endsWith('/clients') && (
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-slate-500 dark:text-slate-400 hidden sm:block shrink-0" aria-hidden="true" />
                <label htmlFor="super-admin-company-selector" className="sr-only">
                  Active company scope
                </label>
                <select
                  id="super-admin-company-selector"
                  value={selectedCompanyId}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className="min-h-[38px] max-w-[180px] sm:max-w-[230px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="ALL">All Companies</option>
                  {companies.map((company) => (
                    <option key={company.companyId} value={company.companyId}>
                      {company.companyName}
                      {company.status === 'Inactive' ? ' (Inactive)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign Out"
              title="Sign Out"
              className="min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {isInspectingCompany && (
            <div
              role="status"
              aria-label="Active company inspection scope"
              className="mb-5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Eye
                  className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-950 dark:text-amber-100 truncate">
                    Viewing: {selectedCompany?.companyName || selectedCompanyId}
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Read-only company inspection mode — client data and settings cannot be modified here.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCompanyId('ALL')}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:bg-amber-100/70 dark:hover:bg-slate-800 text-xs font-semibold text-amber-900 dark:text-amber-200 whitespace-nowrap shrink-0 transition-colors"
              >
                All Companies
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
