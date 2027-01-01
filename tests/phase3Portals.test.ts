import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_MANAGER_NAV_ITEMS,
  MANAGER_NAV_ITEMS,
  RECRUITER_NAV_ITEMS,
  SUPER_ADMIN_NAV_ITEMS,
  getPortalLabelFromPath,
  getWorkspaceBasePath,
} from '../src/config/portalModules.ts';
import { getPortalPathForRole } from '../src/context/AuthContext.tsx';
import {
  getRoleDisplayLabel,
  isAdminManagerRole,
  isRecruiterRole,
  isSuperAdminRole,
  normalizeAuthRole,
} from '../src/utils/authAccess.ts';
import { getActiveRecruiters } from '../src/utils/trackerCalculations.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Portal routing maps canonical SUPER_ADMIN, ADMIN_MANAGER, and RECRUITER cleanly (and normalizes legacy strings safely)', () => {
  assert.equal(getPortalPathForRole('SUPER_ADMIN'), '/super-admin');
  assert.equal(getPortalPathForRole('ADMIN_MANAGER'), '/manager');
  assert.equal(getPortalPathForRole('RECRUITER'), '/recruiter');
  // Legacy read-time strings never elevate to SUPER_ADMIN
  assert.equal(getPortalPathForRole('Admin' as any), '/manager');
  assert.equal(getPortalPathForRole('Manager' as any), '/manager');
  assert.equal(getPortalPathForRole('MANAGER' as any), '/manager');
  assert.equal(getPortalPathForRole('Recruiter' as any), '/recruiter');

  assert.equal(normalizeAuthRole('Admin'), 'ADMIN_MANAGER');
  assert.equal(normalizeAuthRole('Manager'), 'ADMIN_MANAGER');
  assert.equal(normalizeAuthRole('MANAGER'), 'ADMIN_MANAGER');
  assert.equal(normalizeAuthRole('ADMIN_MANAGER'), 'ADMIN_MANAGER');
  assert.equal(normalizeAuthRole('Recruiter'), 'RECRUITER');
  assert.equal(isSuperAdminRole('ADMIN_MANAGER'), false);
  assert.equal(isAdminManagerRole('Admin'), true);
  assert.equal(isRecruiterRole('RECRUITER'), true);

  assert.equal(getRoleDisplayLabel('SUPER_ADMIN'), 'Super Admin');
  assert.equal(getRoleDisplayLabel('ADMIN_MANAGER'), 'Admin / Manager');
  assert.equal(getRoleDisplayLabel('RECRUITER'), 'Recruiter');

  assert.equal(getWorkspaceBasePath('/super-admin/requirements'), '/super-admin');
  assert.equal(getWorkspaceBasePath('/manager/profiles'), '/manager');
  assert.equal(getWorkspaceBasePath('/admin/reports'), '/manager');
  assert.equal(getWorkspaceBasePath('/recruiter/offers-onboarding'), '/recruiter');

  assert.equal(getPortalLabelFromPath('/super-admin'), 'Super Admin Portal');
  assert.equal(getPortalLabelFromPath('/manager'), 'Admin / Manager Portal');
  assert.equal(getPortalLabelFromPath('/recruiter'), 'Recruiter Portal');
});

test('Role navigation menus expose SUPER_ADMIN, ADMIN_MANAGER, and RECRUITER without separate client Admin menu, targets, or Job Distribution', () => {
  assert.equal(MANAGER_NAV_ITEMS, ADMIN_MANAGER_NAV_ITEMS);
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/clients'));
  assert.ok(!SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/companies'));
  assert.ok(!SUPER_ADMIN_NAV_ITEMS.some((i) => i.id === 'settings' || i.path === '/super-admin/settings' || /Platform Settings/i.test(i.label)));
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/offers-onboarding'));
  assert.ok(ADMIN_MANAGER_NAV_ITEMS.some((i) => i.path === '/manager/offers-onboarding'));
  assert.ok(!ADMIN_MANAGER_NAV_ITEMS.some((i) => i.id === 'clients'));
  assert.ok(RECRUITER_NAV_ITEMS.some((i) => i.path === '/recruiter/offers-onboarding'));

  for (const list of [
    SUPER_ADMIN_NAV_ITEMS,
    ADMIN_MANAGER_NAV_ITEMS,
    RECRUITER_NAV_ITEMS,
  ]) {
    assert.ok(!list.some((i) => /target/i.test(i.id) || /target/i.test(i.label)));
    assert.ok(!list.some((i) => /job-distribution|Job Distribution/i.test(`${i.id} ${i.label}`)));
  }
});

test('App.tsx mounts /super-admin, /manager, and /recruiter portals with canonical 3-role guards and redirects legacy /admin', () => {
  const app = read('src/App.tsx');
  assert.match(app, /allowedRoles=\{\['SUPER_ADMIN'\]\}/);
  assert.match(app, /path="\/super-admin" element=\{<SuperAdminLayout \/>\}/);
  assert.match(app, /allowedRoles=\{\['ADMIN_MANAGER'\]\}/);
  assert.match(app, /path="\/manager" element=\{<ManagerLayout \/>\}/);
  assert.match(app, /path="\/admin" element=\{<Navigate to="\/manager" replace \/>\}/);
  assert.match(app, /allowedRoles=\{\['RECRUITER'\]\}/);
  assert.match(app, /path="offers-onboarding" element=\{<OffersOnboardingPage mode="recruiter" \/>\}/);
  assert.match(app, /path="companies" element=\{<Navigate to="\/super-admin\/clients" replace \/>\}/);
  assert.ok(!app.includes('CompaniesPage'));
  assert.ok(!app.includes('PlatformSettingsPage'));
  assert.ok(!app.includes('path="settings"'));
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/pages/superAdmin/PlatformSettingsPage.tsx')), false);

  // Clients management routes & navigation are disabled while Client View is active
  assert.match(app, /disallowClientView/);
  const protectedRouteSrc = read('src/components/auth/ProtectedRoute.tsx');
  assert.match(protectedRouteSrc, /disallowClientView/);
  assert.match(protectedRouteSrc, /clientViewBlocked:\s*true/);
  const saLayout = read('src/layouts/SuperAdminLayout.tsx');
  assert.match(saLayout, /isClientsSuperAdminUser\(user\)\s*&&\s*!isInspectingCompany/);
  const adminLayout = read('src/layouts/AdminLayout.tsx');
  assert.match(adminLayout, /isClientsSuperAdminUser\(user\)\s*&&\s*!isInspectingCompany/);
  const trackerApi = read('src/services/trackerApi.ts');
  assert.match(trackerApi, /'tracker\.scope\.set'/);
  assert.match(trackerApi, /assertNotInClientViewOnApi/);
  assert.match(trackerApi, /waitForPendingScopeSync/);
  assert.match(trackerApi, /const previousSync = pendingScopeSyncPromise/);
  const trackerCtx = read('src/context/TrackerContext.tsx');
  assert.match(trackerCtx, /syncBackendScope\(cleanId, nextClientView\)/);
});

test('Shared pages and widgets avoid hardcoded /admin links so SUPER_ADMIN and ADMIN_MANAGER stay in their own portals', () => {
  const files = [
    'src/pages/admin/AdminDashboardPage.tsx',
    'src/pages/admin/RequirementsPage.tsx',
    'src/pages/admin/RequirementFormPage.tsx',
    'src/pages/shared/RequirementDetailsPage.tsx',
    'src/components/interviews/UpcomingInterviewsWidget.tsx',
    'src/components/profiles/DashboardResumeSearchCard.tsx',
    'src/components/profiles/ProfilePipelineSummaryCard.tsx',
    'src/components/profiles/ProfileDetailModal.tsx',
  ];

  for (const file of files) {
    const src = read(file);
    assert.ok(
      !src.includes('to="/admin/') &&
        !src.includes("navigate('/admin/") &&
        !src.includes("'/admin/requirements'") &&
        !src.includes("'/admin/interviews'") &&
        !src.includes("'/admin/profiles'"),
      `Expected no hardcoded /admin route links in ${file}`
    );
  }
});

test('Company selector scope flows to dashboard widgets, requirement creation, and consolidated Team management', () => {
  const saLayoutSrc = read('src/layouts/SuperAdminLayout.tsx');
  assert.match(saLayoutSrc, /super-admin-company-scope-control/);
  assert.match(saLayoutSrc, /super-admin-internal-company-btn/);
  assert.match(saLayoutSrc, /super-admin-client-view-btn/);
  assert.ok(!saLayoutSrc.includes('super-admin-company-selector'));
  assert.match(read('src/components/interviews/UpcomingInterviewsWidget.tsx'), /companyScopeFilter/);
  assert.match(read('src/components/profiles/ProfilePipelineSummaryCard.tsx'), /companyId: companyScopeFilter/);
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.id === 'recruiters' && i.label === 'Team management' && i.path === '/super-admin/recruiters'));
  assert.ok(!SUPER_ADMIN_NAV_ITEMS.some((i) => /Users & Recruiters/i.test(i.label)));
  assert.ok(ADMIN_MANAGER_NAV_ITEMS.some((i) => i.id === 'recruiters' && i.label === 'Team management' && i.path === '/manager/recruiters'));
  const recruitersPage = read('src/pages/admin/RecruitersPage.tsx');
  assert.match(recruitersPage, /Team management/);
  assert.match(recruitersPage, /id="team-company-selector"/);
  assert.match(recruitersPage, /setSelectedCompanyId\(nextCompanyId\)/);
  assert.ok(!recruitersPage.includes('isReadOnlyClientTeamView'));
  assert.ok(!recruitersPage.includes('overflow-x-auto'));
  assert.match(recruitersPage, /table-fixed/);
  assert.match(recruitersPage, /isCredenceInternalUser/);
  assert.match(recruitersPage, /u\.companyId === targetCompanyId && !isSuperAdminRole\(u\.role\)/);
  assert.match(recruitersPage, /fetchTrackerState\(token, targetCompanyId\)/);
  assert.match(recruitersPage, /upsertTrackerUser\(token,/);
  assert.match(recruitersPage, /deleteTrackerUser\(token, deletingUser\.userId, targetCompanyId\)/);
  assert.match(recruitersPage, /value="Recruiter"/);
  assert.match(recruitersPage, /value="Manager"/);
  assert.match(recruitersPage, /value="Admin"/);
  assert.match(recruitersPage, /isSuperAdmin && isSelectedCredence/);
  assert.match(recruitersPage, /value="SUPER_ADMIN"/);
  assert.ok(!recruitersPage.includes('Users & Recruiters'));
  assert.ok(!recruitersPage.includes('Admin (Legacy)'));
  const clientsPage = read('src/pages/superAdmin/ClientsPage.tsx');
  assert.ok(!clientsPage.includes('Manage Team'));
  assert.ok(!clientsPage.includes('ClientTeamModal'));
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/components/clients/ClientTeamModal.tsx')), false);
  assert.match(read('src/pages/admin/RequirementFormPage.tsx'), /id="req-company-id"/);
});

test('getActiveRecruiters includes canonical RECRUITER and safely handles legacy Recruiter strings', () => {
  const active = getActiveRecruiters([
    {
      userId: 'U1',
      name: 'Legacy Recruiter',
      email: 'u1@test.com',
      role: 'Recruiter' as any,
      status: 'Active',
      createdAt: '',
    },
    {
      userId: 'U2',
      name: 'Canonical Recruiter',
      email: 'u2@test.com',
      role: 'RECRUITER',
      status: 'Active',
      createdAt: '',
    },
    {
      userId: 'U3',
      name: 'Inactive Recruiter',
      email: 'u3@test.com',
      role: 'RECRUITER',
      status: 'Inactive',
      createdAt: '',
    },
    {
      userId: 'U4',
      name: 'Company Admin Manager',
      email: 'u4@test.com',
      role: 'ADMIN_MANAGER',
      status: 'Active',
      createdAt: '',
    },
  ]);

  assert.deepEqual(
    active.map((u) => u.userId),
    ['U1', 'U2']
  );
});

test('Super Admin company inspection enforces read-only guards across shared portal pages and widgets', () => {
  for (const relPath of [
    'src/pages/admin/AdminDashboardPage.tsx',
    'src/pages/admin/RequirementsPage.tsx',
    'src/pages/admin/RequirementFormPage.tsx',
    'src/pages/shared/RequirementDetailsPage.tsx',
    'src/pages/shared/ProfileSubmissionsPage.tsx',
    'src/pages/shared/InterviewsAutomationPage.tsx',
    'src/pages/shared/OffersOnboardingPage.tsx',
  ]) {
    assert.match(read(relPath), /isCompanyReadOnly/, `Expected isCompanyReadOnly check in ${relPath}`);
  }

  for (const relPath of [
    'src/components/profiles/ProfileDetailModal.tsx',
    'src/components/profiles/RequirementMatchModal.tsx',
    'src/components/interviews/CalendarConnectionCard.tsx',
    'src/components/interviews/InterviewCalendarView.tsx',
    'src/components/interviews/FollowupAutomationPanel.tsx',
  ]) {
    assert.match(read(relPath), /readOnly\?: boolean|readOnly = false/, `Expected readOnly prop in ${relPath}`);
  }

  const trackerCtxSrc = read('src/context/TrackerContext.tsx');
  assert.match(trackerCtxSrc, /useState<string>\(CREDENCE_COMPANY_ID\)/);
  assert.match(trackerCtxSrc, /isDefaultCompanySelected/);
  assert.match(trackerCtxSrc, /CREDENCE_COMPANY_ID/);
  assert.match(trackerCtxSrc, /isCredenceCompanyRecord\(selectedCompany\)/);
  assert.match(trackerCtxSrc, /isInspectingCompany = Boolean\(isCompanyScoped && !isDefaultCompanySelected\)/);
  assert.match(trackerCtxSrc, /const isCompanyReadOnly = isInspectingCompany/);
  assert.match(trackerCtxSrc, /if \(!isCompanyScoped\)\s*\{\s*return state;/);
});
