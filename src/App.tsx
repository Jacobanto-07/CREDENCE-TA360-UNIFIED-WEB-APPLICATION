import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import {
  CLIENTS_SUPER_ADMIN_EMAIL,
  ProtectedRoute,
} from './components/auth/ProtectedRoute';
import { RouteSeoManager } from './components/seo/RouteSeoManager';
import { AuthProvider } from './context/AuthContext';
import { TrackerProvider } from './context/TrackerContext';
import { AdminLayout } from './layouts/AdminLayout';
import { ManagerLayout } from './layouts/ManagerLayout';
import { PublicRegistrationLayout } from './layouts/PublicRegistrationLayout';
import { RecruiterLayout } from './layouts/RecruiterLayout';
import { SuperAdminLayout } from './layouts/SuperAdminLayout';
import { LoginPage } from './pages/LoginPage';

const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const RecruitersPage = lazy(() =>
  import('./pages/admin/RecruitersPage').then((m) => ({ default: m.RecruitersPage }))
);
const RequirementFormPage = lazy(() =>
  import('./pages/admin/RequirementFormPage').then((m) => ({ default: m.RequirementFormPage }))
);
const RequirementsPage = lazy(() =>
  import('./pages/admin/RequirementsPage').then((m) => ({ default: m.RequirementsPage }))
);
const ClientsPage = lazy(() =>
  import('./pages/superAdmin/ClientsPage').then((m) => ({ default: m.ClientsPage }))
);
const OAuthCalendarCallbackPage = lazy(() =>
  import('./pages/OAuthCalendarCallbackPage').then((m) => ({
    default: m.OAuthCalendarCallbackPage,
  }))
);
const PublicRegistrationPage = lazy(() =>
  import('./pages/PublicRegistrationPage').then((m) => ({ default: m.PublicRegistrationPage }))
);
const RecruiterDashboardPage = lazy(() =>
  import('./pages/recruiter/RecruiterDashboardPage').then((m) => ({
    default: m.RecruiterDashboardPage,
  }))
);
const RecruiterRequirementsPage = lazy(() =>
  import('./pages/recruiter/RecruiterRequirementsPage').then((m) => ({
    default: m.RecruiterRequirementsPage,
  }))
);
const InterviewsAutomationPage = lazy(() =>
  import('./pages/shared/InterviewsAutomationPage').then((m) => ({
    default: m.InterviewsAutomationPage,
  }))
);
const OffersOnboardingPage = lazy(() =>
  import('./pages/shared/OffersOnboardingPage').then((m) => ({
    default: m.OffersOnboardingPage,
  }))
);
const ProfileSubmissionsPage = lazy(() =>
  import('./pages/shared/ProfileSubmissionsPage').then((m) => ({
    default: m.ProfileSubmissionsPage,
  }))
);
const ReportsPage = lazy(() =>
  import('./pages/shared/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const RequirementDetailsPage = lazy(() =>
  import('./pages/shared/RequirementDetailsPage').then((m) => ({
    default: m.RequirementDetailsPage,
  }))
);
const UnauthorizedPage = lazy(() =>
  import('./pages/UnauthorizedPage').then((m) => ({ default: m.UnauthorizedPage }))
);

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[40vh] items-center justify-center p-6 text-sm text-slate-500"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2.5">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
        <span>Loading view...</span>
      </div>
    </div>
  );
}

function RootEntryRoute() {
  const [searchParams] = useSearchParams();
  const hasCompanyParam =
    Boolean(searchParams.get('companyId')?.trim()) ||
    Boolean(searchParams.get('companyid')?.trim());

  if (hasCompanyParam) {
    return <PublicRegistrationLayout />;
  }

  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <RouteSeoManager />
      <AuthProvider>
        <TrackerProvider>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
            {/* Root redirects to /login unless legacy ?companyId=COMPANY_ID registration param is present */}
            <Route element={<RootEntryRoute />}>
              <Route path="/" element={<PublicRegistrationPage />} />
            </Route>
            <Route element={<PublicRegistrationLayout />}>
              <Route path="/register" element={<PublicRegistrationPage />} />
              <Route path="/register/:companyId" element={<PublicRegistrationPage />} />
            </Route>

            {/* Staff Sign-In, OAuth Callback & Role Access Feedback */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/oauth/calendar/callback" element={<OAuthCalendarCallbackPage />} />
            <Route path="/unauthorized" element={<UnauthorizedPage />} />

            {/* Super Admin Portal — unrestricted multi-company management */}
            <Route element={<ProtectedRoute allowedRoles={['SUPER_ADMIN']} />}>
              <Route path="/super-admin" element={<SuperAdminLayout />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="companies" element={<Navigate to="/super-admin/clients" replace />} />
                <Route path="requirements" element={<RequirementsPage />} />
                <Route path="requirements/new" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId/edit" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="admin" />} />
                <Route path="interviews" element={<InterviewsAutomationPage mode="admin" />} />
                <Route path="offers-onboarding" element={<OffersOnboardingPage mode="admin" />} />
                <Route
                  element={
                    <ProtectedRoute
                      allowedRoles={['SUPER_ADMIN']}
                      allowedEmails={[CLIENTS_SUPER_ADMIN_EMAIL]}
                      disallowClientView
                    />
                  }
                >
                  <Route path="clients" element={<ClientsPage />} />
                </Route>
                <Route path="recruiters" element={<RecruitersPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="*" element={<Navigate to="/super-admin" replace />} />
              </Route>
            </Route>

            {/* Admin / Manager Portal — single client company management */}
            <Route element={<ProtectedRoute allowedRoles={['ADMIN_MANAGER']} />}>
              <Route path="/manager" element={<ManagerLayout />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="requirements" element={<RequirementsPage />} />
                <Route path="requirements/new" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId/edit" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="admin" />} />
                <Route path="interviews" element={<InterviewsAutomationPage mode="admin" />} />
                <Route path="offers-onboarding" element={<OffersOnboardingPage mode="admin" />} />
                <Route path="recruiters" element={<RecruitersPage />} />
                <Route path="targets" element={<Navigate to="/manager" replace />} />
                <Route path="monthly-targets" element={<Navigate to="/manager" replace />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="*" element={<Navigate to="/manager" replace />} />
              </Route>
            </Route>

            {/* Separate client Admin portal removed — redirect legacy /admin bookmarks to /manager */}
            <Route path="/admin" element={<Navigate to="/manager" replace />} />

            {/* Admin Portal Clients entry — strictly limited to Credence Super Admin jacoban335@gmail.com */}
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['SUPER_ADMIN']}
                  allowedEmails={[CLIENTS_SUPER_ADMIN_EMAIL]}
                  disallowClientView
                />
              }
            >
              <Route path="/admin/clients" element={<AdminLayout />}>
                <Route index element={<ClientsPage />} />
              </Route>
            </Route>
            <Route path="/admin/companies" element={<Navigate to="/super-admin/clients" replace />} />
            <Route path="/admin/*" element={<Navigate to="/manager" replace />} />

            {/* Recruiter Portal — company-level assigned recruitment work */}
            <Route element={<ProtectedRoute allowedRoles={['RECRUITER']} />}>
              <Route path="/recruiter" element={<RecruiterLayout />}>
                <Route index element={<RecruiterDashboardPage />} />
                <Route path="requirements" element={<RecruiterRequirementsPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage scopedToSelf />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="recruiter" />} />
                <Route path="interviews" element={<InterviewsAutomationPage mode="recruiter" />} />
                <Route path="targets" element={<Navigate to="/recruiter" replace />} />
                <Route path="reports" element={<ReportsPage scopedToSelf />} />
                <Route path="offers-onboarding" element={<OffersOnboardingPage mode="recruiter" />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </TrackerProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
