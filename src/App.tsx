import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { RouteSeoManager } from './components/seo/RouteSeoManager';
import { AuthProvider } from './context/AuthContext';
import { TrackerProvider } from './context/TrackerContext';
import { AdminLayout } from './layouts/AdminLayout';
import { PublicRegistrationLayout } from './layouts/PublicRegistrationLayout';
import { RecruiterLayout } from './layouts/RecruiterLayout';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminMonthlyTargetsPage } from './pages/admin/AdminMonthlyTargetsPage';
import { AdminTargetsPage } from './pages/admin/AdminTargetsPage';
import { JobDistributionPage } from './pages/admin/JobDistributionPage';
import { RecruitersPage } from './pages/admin/RecruitersPage';
import { RequirementFormPage } from './pages/admin/RequirementFormPage';
import { RequirementsPage } from './pages/admin/RequirementsPage';
import { LoginPage } from './pages/LoginPage';
import { PublicJobPage } from './pages/PublicJobPage';
import { PublicRegistrationPage } from './pages/PublicRegistrationPage';
import { RecruiterDashboardPage } from './pages/recruiter/RecruiterDashboardPage';
import { RecruiterRequirementsPage } from './pages/recruiter/RecruiterRequirementsPage';
import { RecruiterTargetsPage } from './pages/recruiter/RecruiterTargetsPage';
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

            {/* Public SEO Job Distribution Page */}
            <Route path="/jobs/:slug" element={<PublicJobPage />} />

            {/* Staff Sign-In & Role Access Feedback */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/unauthorized" element={<UnauthorizedPage />} />

            {/* Admin Portal */}
            <Route element={<ProtectedRoute allowedRoles={['Admin']} />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="requirements" element={<RequirementsPage />} />
                <Route path="requirements/new" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId/edit" element={<RequirementFormPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage />} />
                <Route path="job-distribution" element={<JobDistributionPage />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="admin" />} />
                <Route path="recruiters" element={<RecruitersPage />} />
                <Route path="targets" element={<AdminTargetsPage />} />
                <Route path="monthly-targets" element={<AdminMonthlyTargetsPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="offers-onboarding" element={<OffersOnboardingPage mode="admin" />} />
              </Route>
            </Route>

            {/* Recruiter Portal */}
            <Route element={<ProtectedRoute allowedRoles={['Recruiter']} />}>
              <Route path="/recruiter" element={<RecruiterLayout />}>
                <Route index element={<RecruiterDashboardPage />} />
                <Route path="requirements" element={<RecruiterRequirementsPage />} />
                <Route path="requirements/:requirementId" element={<RequirementDetailsPage scopedToSelf />} />
                <Route path="profiles" element={<ProfileSubmissionsPage mode="recruiter" />} />
                <Route path="targets" element={<RecruiterTargetsPage />} />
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
