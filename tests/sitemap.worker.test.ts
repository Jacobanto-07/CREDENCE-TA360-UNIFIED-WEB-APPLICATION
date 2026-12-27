import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import worker, { type WorkerEnv } from '../src/worker.ts';

const SITE_ORIGIN = 'https://ta360.credencebrightlabs.in';

function createMockEnv(): WorkerEnv {
  return {
    ASSETS: {
      fetch: async () =>
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    },
  };
}

test('GET /robots.txt disallows private routes and contains no /jobs/ allow or sitemap reference', async () => {
  const res = await worker.fetch(new Request(`${SITE_ORIGIN}/robots.txt`), createMockEnv());
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /Disallow: \/admin/);
  assert.match(body, /Disallow: \/recruiter/);
  assert.match(body, /Disallow: \/api\//);
  assert.ok(!body.includes('/jobs/'));
  assert.ok(!body.includes('/sitemap.xml'));
});

test('/api/* returns structured JSON 404 with noindex on static worker', async () => {
  const res = await worker.fetch(
    new Request(`${SITE_ORIGIN}/api/registration/parse-resume`, { method: 'POST' }),
    createMockEnv()
  );
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const json = (await res.json()) as { success: boolean; code: string };
  assert.equal(json.success, false);
  assert.equal(json.code, 'NOT_FOUND');
});

test('SPA routes receive X-Robots-Tag: noindex, nofollow', async () => {
  const res = await worker.fetch(
    new Request(`${SITE_ORIGIN}/admin/requirements`),
    createMockEnv()
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
});

test('Distribution frontend files, routes, and menu entries are completely removed', () => {
  const portalModules = fs.readFileSync(
    path.resolve(process.cwd(), 'src/config/portalModules.ts'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const adminLayout = fs.readFileSync(
    path.resolve(process.cwd(), 'src/layouts/AdminLayout.tsx'),
    'utf8'
  );

  assert.ok(!portalModules.includes('job-distribution'));
  assert.ok(!portalModules.includes('Job Distribution'));
  assert.ok(!appSrc.includes('JobDistributionPage'));
  assert.ok(!appSrc.includes('PublicJobPage'));
  assert.ok(!appSrc.includes('/jobs/:slug'));
  assert.ok(!appSrc.includes('job-distribution'));
  assert.ok(!adminLayout.includes('job-distribution'));

  for (const deletedPath of [
    'src/pages/admin/JobDistributionPage.tsx',
    'src/pages/PublicJobPage.tsx',
    'src/components/jobs/JobListingDeleteModal.tsx',
    'src/components/jobs/JobApplicationsView.tsx',
    'src/components/jobs/JobDistributionShareModal.tsx',
    'src/components/jobs/JobApplicationModal.tsx',
    'src/services/jobDistributionApi.ts',
    'src/types/jobDistribution.ts',
    'src/utils/jobDistributionUtils.ts',
    'src/utils/sitemapUtils.ts',
    'src/config/jobDistributionConfig.ts',
  ]) {
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), deletedPath)),
      false,
      `Expected ${deletedPath} to be removed`
    );
  }
});
