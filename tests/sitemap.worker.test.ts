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

test('Worker returns 404 JSON with noindex for all /api/* paths and does not proxy to any Express backend', async () => {
  for (const apiPath of [
    '/api/calendar/oauth/config',
    '/api/calendar/connection-status',
    '/api/interview-automation/dispatch',
    '/api/tracker/generate-jd',
    '/api/tracker/match-candidates',
    '/api/chatbot/reply',
  ]) {
    const res = await worker.fetch(new Request(`${SITE_ORIGIN}${apiPath}`), createMockEnv());
    assert.equal(res.status, 404, `Expected 404 for ${apiPath}`);
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    const json = (await res.json()) as { success: boolean; code: string };
    assert.equal(json.success, false);
    assert.equal(json.code, 'NOT_FOUND');
  }
});

test('Obsolete Express/Render, Netlify, and Job Distribution files are completely removed', () => {
  const wranglerConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8')
  ) as { name: string; keep_vars: boolean; main: string; assets?: { binding?: string } };
  assert.equal(wranglerConfig.name, 'credence-ta360-unified-web-application');
  assert.equal(wranglerConfig.keep_vars, true);
  assert.equal(wranglerConfig.main, './src/worker.ts');
  assert.equal(wranglerConfig.assets?.binding, 'ASSETS');

  const viteConfig = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.ok(!viteConfig.includes('__ta360_worker_env.json'));
  assert.ok(!viteConfig.includes('EXPRESS_BACKEND_URL'));

  const workerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/worker.ts'), 'utf8');
  assert.ok(!workerSrc.includes('EXPRESS_BACKEND_URL'));
  assert.ok(!workerSrc.includes('proxyRequestToExpress'));

  for (const obsoletePath of [
    'src/server',
    'src/server/interviewAutomationFallback.ts',
    'src/server/trackerSession.ts',
    'netlify.toml',
    'docs/job-distribution-apps-script',
  ]) {
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), obsoletePath)),
      false,
      `Expected obsolete path ${obsoletePath} to be deleted`
    );
  }
});

test('Deployment configuration pins Node 22+ and preview start script', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  ) as { scripts?: Record<string, string>; engines?: Record<string, string> };
  assert.equal(pkg.scripts?.start, 'vite preview');
  assert.match(String(pkg.engines?.node || ''), /22/);

  const nodeVersion = fs
    .readFileSync(path.resolve(process.cwd(), '.node-version'), 'utf8')
    .trim();
  assert.match(nodeVersion, /^22\./);
});

