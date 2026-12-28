import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_NAV_ITEMS,
  MANAGER_NAV_ITEMS,
  RECRUITER_NAV_ITEMS,
  SUPER_ADMIN_NAV_ITEMS,
  getPortalLabelFromPath,
  getWorkspaceBasePath,
} from '../src/config/portalModules.ts';
import { getPortalPathForRole } from '../src/context/AuthContext.tsx';
import { getActiveRecruiters } from '../src/utils/trackerCalculations.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Portal routing maps SUPER_ADMIN, MANAGER/Manager, Admin, and Recruiter/RECRUITER cleanly', () => {
  assert.equal(getPortalPathForRole('SUPER_ADMIN'), '/super-admin');
  assert.equal(getPortalPathForRole('MANAGER'), '/manager');
  assert.equal(getPortalPathForRole('Manager'), '/manager');
  assert.equal(getPortalPathForRole('Admin'), '/admin');
  assert.equal(getPortalPathForRole('Recruiter'), '/recruiter');
  assert.equal(getPortalPathForRole('RECRUITER'), '/recruiter');

  assert.equal(getWorkspaceBasePath('/super-admin/requirements'), '/super-admin');
  assert.equal(getWorkspaceBasePath('/manager/profiles'), '/manager');
  assert.equal(getWorkspaceBasePath('/admin/reports'), '/admin');
  assert.equal(getWorkspaceBasePath('/recruiter/offers-onboarding'), '/recruiter');

  assert.equal(getPortalLabelFromPath('/super-admin'), 'Super Admin Portal');
  assert.equal(getPortalLabelFromPath('/manager'), 'Manager Portal');
  assert.equal(getPortalLabelFromPath('/admin'), 'Admin Portal');
  assert.equal(getPortalLabelFromPath('/recruiter'), 'Recruiter Portal');
});

test('Role navigation menus expose SUPER_ADMIN, MANAGER, Admin, and Recruiter Offers & Onboarding without targets or Job Distribution', () => {
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/companies'));
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/settings'));
  assert.ok(SUPER_ADMIN_NAV_ITEMS.some((i) => i.path === '/super-admin/offers-onboarding'));
  assert.ok(MANAGER_NAV_ITEMS.some((i) => i.path === '/manager/offers-onboarding'));
  assert.ok(ADMIN_NAV_ITEMS.some((i) => i.path === '/admin/offers-onboarding'));
  assert.ok(RECRUITER_NAV_ITEMS.some((i) => i.path === '/recruiter/offers-onboarding'));

  for (const list of [
    SUPER_ADMIN_NAV_ITEMS,
    MANAGER_NAV_ITEMS,
    ADMIN_NAV_ITEMS,
    RECRUITER_NAV_ITEMS,
  ]) {
    assert.ok(!list.some((i) => /target/i.test(i.id) || /target/i.test(i.label)));
    assert.ok(!list.some((i) => /job-distribution|Job Distribution/i.test(`${i.id} ${i.label}`)));
  }
});

test('App.tsx mounts /super-admin, /manager, /admin, and /recruiter portals with expected role guards', () => {
  const app = read('src/App.tsx');
  assert.match(app, /allowedRoles=\{\['SUPER_ADMIN'\]\}/);
  assert.match(app, /path="\/super-admin" element=\{<SuperAdminLayout \/>\}/);
  assert.match(app, /path="\/manager" element=\{<ManagerLayout \/>\}/);
  assert.match(app, /path="\/admin" element=\{<AdminLayout \/>\}/);
  assert.match(app, /allowedRoles=\{\['Recruiter', 'RECRUITER'\]\}/);
  assert.match(app, /path="offers-onboarding" element=\{<OffersOnboardingPage mode="recruiter" \/>\}/);
});

test('Shared pages and widgets avoid hardcoded /admin links so SUPER_ADMIN and MANAGER stay in their own portals', () => {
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

test('Company selector scope flows to dashboard widgets, recruiter management, and requirement creation', () => {
  assert.match(read('src/layouts/SuperAdminLayout.tsx'), /super-admin-company-selector/);
  assert.match(read('src/components/interviews/UpcomingInterviewsWidget.tsx'), /companyScopeFilter/);
  assert.match(read('src/components/profiles/ProfilePipelineSummaryCard.tsx'), /companyId: companyScopeFilter/);
  assert.match(read('src/pages/admin/RecruitersPage.tsx'), /id="user-company"/);
  assert.match(read('src/pages/admin/RequirementFormPage.tsx'), /id="req-company-id"/);
});

test('getActiveRecruiters includes both Recruiter and RECRUITER role aliases', () => {
  const active = getActiveRecruiters([
    {
      userId: 'U1',
      name: 'Legacy Recruiter',
      email: 'u1@test.com',
      role: 'Recruiter',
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
      name: 'Company Manager',
      email: 'u4@test.com',
      role: 'MANAGER',
      status: 'Active',
      createdAt: '',
    },
  ]);

  assert.deepEqual(
    active.map((u) => u.userId),
    ['U1', 'U2']
  );
});
