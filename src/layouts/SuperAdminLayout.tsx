import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Eye,
  FileSignature,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { isClientsSuperAdminUser } from '../components/auth/ProtectedRoute';
import { SUPER_ADMIN_NAV_ITEMS } from '../config/portalModules';
import { useAuth } from '../context/AuthContext';
import { useTracker } from '../context/TrackerContext';
import {
  CREDENCE_COMPANY_ID,
  isCredenceCompanyRecord,
  resolveCredenceCompanyId,
} from '../utils/authAccess';

const SUPER_ADMIN_ICONS: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  requirements: Briefcase,
  profiles: UserCheck,
  interviews: Calendar,
  'offers-onboarding': FileSignature,
  clients: Building2,
  recruiters: Users,
  reports: BarChart3,
};

export function SuperAdminLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [clientSelectorOpen, setClientSelectorOpen] = useState(false);
  const [clientQuery, setClientQuery] = useState('');
  const clientSelectorRef = useRef<HTMLDivElement | null>(null);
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

  const canManageClients = isClientsSuperAdminUser(user) && !isInspectingCompany;
  const navItems = SUPER_ADMIN_NAV_ITEMS.filter(
    (item) => item.id !== 'clients' || canManageClients
  );

  const internalCompanyId = useMemo(
    () => resolveCredenceCompanyId(companies),
    [companies]
  );

  const clientCompanies = useMemo(
    () =>
      companies
        .filter(
          (company) =>
            company.companyId !== internalCompanyId &&
            company.companyId.trim().toUpperCase() !== CREDENCE_COMPANY_ID &&
            !isCredenceCompanyRecord(company)
        )
        .sort((a, b) => a.companyName.localeCompare(b.companyName)),
    [companies, internalCompanyId]
  );

  const filteredClientCompanies = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return clientCompanies;
    return clientCompanies.filter(
      (c) =>
        c.companyName.toLowerCase().includes(q) ||
        c.companyId.toLowerCase().includes(q)
    );
  }, [clientCompanies, clientQuery]);

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('ta360_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('ta360_theme', 'light');
    }
  }, [isDark]);

  useEffect(() => {
    setClientSelectorOpen(false);
    setClientQuery('');
  }, [location.pathname]);

  useEffect(() => {
    if (!clientSelectorOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (
        clientSelectorRef.current &&
        !clientSelectorRef.current.contains(event.target as Node)
      ) {
        setClientSelectorOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setClientSelectorOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [clientSelectorOpen]);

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

  function handleSwitchToInternal() {
    setSelectedCompanyId(internalCompanyId);
    setClientSelectorOpen(false);
    setClientQuery('');
  }

  function handleSelectClient(companyId: string) {
    setSelectedCompanyId(companyId);
    setClientSelectorOpen(false);
    setClientQuery('');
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
        <header className="sticky top-0 z-20 h-14 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-1 inline-flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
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

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark(!isDark)}
              aria-label="Toggle theme"
              title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-h-[38px] min-w-[38px] p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center transition-colors shrink-0"
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            {!location.pathname.endsWith('/clients') && (
              <div
                id="super-admin-company-scope-control"
                ref={clientSelectorRef}
                role="group"
                aria-label="Company scope mode"
                className="relative flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-0.5 shrink-0"
              >
                <button
                  id="super-admin-internal-company-btn"
                  type="button"
                  aria-pressed={!isInspectingCompany}
                  title={`Switch to Credence Bright Labs (${CREDENCE_COMPANY_ID})`}
                  onClick={handleSwitchToInternal}
                  className={`min-h-[32px] px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    !isInspectingCompany
                      ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700/70'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0 hidden sm:block" aria-hidden="true" />
                  <span>Internal Company</span>
                </button>

                <button
                  id="super-admin-client-view-btn"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={clientSelectorOpen}
                  aria-pressed={isInspectingCompany}
                  title={
                    isInspectingCompany
                      ? `Viewing Client: ${selectedCompany?.companyName || selectedCompanyId}`
                      : 'Inspect a registered client company portal (read-only)'
                  }
                  onClick={() => setClientSelectorOpen((prev) => !prev)}
                  className={`min-h-[32px] px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                    isInspectingCompany
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700/70'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5 shrink-0 hidden sm:block" aria-hidden="true" />
                  <span>Client View</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                      clientSelectorOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {clientSelectorOpen && (
                  <div
                    id="super-admin-client-selector-popover"
                    role="dialog"
                    aria-label="Select client company"
                    className="absolute right-0 top-full mt-2 w-72 sm:w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg z-40 overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Select Client Company
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Read-only client portal inspection
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {clientCompanies.length}
                      </span>
                    </div>

                    {clientCompanies.length > 0 && (
                      <div className="p-2 border-b border-slate-100 dark:border-slate-800">
                        <label htmlFor="super-admin-client-search" className="sr-only">
                          Filter clients
                        </label>
                        <div className="relative">
                          <Search
                            className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                            aria-hidden="true"
                          />
                          <input
                            id="super-admin-client-search"
                            type="search"
                            value={clientQuery}
                            onChange={(e) => setClientQuery(e.target.value)}
                            placeholder="Search client name or ID..."
                            className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-2.5 py-1 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                          />
                        </div>
                      </div>
                    )}

                    <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                      {clientCompanies.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                          <p>No registered client companies yet.</p>
                          {canManageClients && (
                            <Link
                              to="/super-admin/clients"
                              onClick={() => setClientSelectorOpen(false)}
                              className="inline-block mt-2 font-medium text-blue-600 hover:underline"
                            >
                              Go to Clients management
                            </Link>
                          )}
                        </div>
                      ) : filteredClientCompanies.length === 0 ? (
                        <p className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                          No clients match "{clientQuery.trim()}".
                        </p>
                      ) : (
                        filteredClientCompanies.map((company) => {
                          const isSelected = company.companyId === selectedCompanyId;
                          return (
                            <button
                              key={company.companyId}
                              type="button"
                              onClick={() => handleSelectClient(company.companyId)}
                              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2.5 transition-colors ${
                                isSelected
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-100 border border-amber-200 dark:border-amber-800'
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-transparent'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {company.logoDataUri ? (
                                  <img
                                    src={company.logoDataUri}
                                    alt=""
                                    className="h-7 w-7 rounded-md object-contain bg-white border border-slate-200 p-0.5 shrink-0"
                                  />
                                ) : (
                                  <div className="h-7 w-7 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                                    <Building2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold truncate">
                                    {company.companyName}
                                    {company.status === 'Inactive' ? ' (Inactive)' : ''}
                                  </p>
                                  <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                    {company.companyId}
                                  </p>
                                </div>
                              </div>
                              {isSelected && (
                                <Check className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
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
              aria-label="Active client view indicator"
              className="mb-5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Eye
                  className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-950 dark:text-amber-100 truncate">
                    Viewing Client: {selectedCompany?.companyName || selectedCompanyId}
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    {location.pathname.startsWith('/super-admin/recruiters')
                      ? `Managing ${selectedCompany?.companyName || selectedCompanyId} team — every team change applies strictly to this company while operational modules stay read-only.`
                      : "Read-only client inspection mode — displaying only this company's data across all modules."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSwitchToInternal}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:bg-amber-100/70 dark:hover:bg-slate-800 text-xs font-semibold text-amber-900 dark:text-amber-200 whitespace-nowrap shrink-0 transition-colors"
              >
                Return to Internal Company
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
