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
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { RecruitersPage } from './pages/admin/RecruitersPage';
import { RequirementFormPage } from './pages/admin/RequirementFormPage';
import { RequirementsPage } from './pages/admin/RequirementsPage';
import { ClientsPage } from './pages/superAdmin/ClientsPage';
import { CompaniesPage } from './pages/superAdmin/CompaniesPage';
import { PlatformSettingsPage } from './pages/superAdmin/PlatformSettingsPage';
import { LoginPage } from './pages/LoginPage';
import { OAuthCalendarCallbackPage } from './pages/OAuthCalendarCallbackPage';
import { PublicRegistrationPage } from './pages/PublicRegistrationPage';
import { RecruiterDashboardPage } from './pages/recruiter/RecruiterDashboardPage';
import { RecruiterRequirementsPage } from './pages/recruiter/RecruiterRequirementsPage';
import { InterviewsAutomationPage } from './pages/shared/InterviewsAutomationPage';
import { OffersOnboardingPage } from './pages/shared/OffersOnboardingPage';
import { ProfileSubmissionsPage } from './pages/shared/ProfileSubmissionsPage';
import { ReportsPage } from './pages/shared/ReportsPage';
import { RequirementDetailsPage } from './pages/shared/RequirementDetailsPage';
import { UnauthorizedPage } from './pages/UnauthorizedPage';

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
                <Route path="companies" element={<CompaniesPage />} />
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
                    />
                  }
                >
                  <Route path="clients" element={<ClientsPage />} />
                </Route>
                <Route path="recruiters" element={<RecruitersPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="settings" element={<PlatformSettingsPage />} />
                <Route path="*" element={<Navigate to="/super-admin" replace />} />
              </Route>
            </Route>

            {/* Manager Portal — single company administrator */}
            <Route element={<ProtectedRoute allowedRoles={['Admin', 'Manager', 'MANAGER']} />}>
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

            {/* Admin / Manager Portal (legacy /admin routes preserved) */}
            <Route element={<ProtectedRoute allowedRoles={['Admin', 'Manager', 'MANAGER']} />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="requirements" element={<RequirementsPage />} />
                <Route path="requirements/new" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId/edit" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="admin" />} />
                <Route path="interviews" element={<InterviewsAutomationPage mode="admin" />} />
                <Route path="recruiters" element={<RecruitersPage />} />
                <Route path="targets" element={<Navigate to="/admin" replace />} />
                <Route path="monthly-targets" element={<Navigate to="/admin" replace />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="offers-onboarding" element={<OffersOnboardingPage mode="admin" />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Route>
            </Route>

            {/* Admin Portal Clients entry — strictly limited to Credence Super Admin jacoban335@gmail.com */}
            <Route
              element={
                <ProtectedRoute
                  allowedRoles={['SUPER_ADMIN']}
                  allowedEmails={[CLIENTS_SUPER_ADMIN_EMAIL]}
                />
              }
            >
              <Route path="/admin/clients" element={<AdminLayout />}>
                <Route index element={<ClientsPage />} />
              </Route>
            </Route>

            {/* Recruiter Portal */}
            <Route element={<ProtectedRoute allowedRoles={['Recruiter', 'RECRUITER']} />}>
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
        </TrackerProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
