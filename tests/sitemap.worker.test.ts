import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import worker, { type AssetsFetcher, type WorkerEnv } from '../src/worker.ts';
import { ROBOTS_TXT_CONTENT, WORKER_BUILD_CONFIG_PATH } from '../src/utils/sitemapUtils.ts';

const SITE_ORIGIN = 'https://ta360.credencebrightlabs.in';
const SPA_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta name="robots" content="noindex, nofollow" />
    <title>Candidate Registration | Credence TA360</title>
  </head>
  <body><div id="root">TA360 Login Page</div></body>
</html>`;

const SAMPLE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/test-job-dist/exec';

function createMockAssets(options?: {
  buildConfigJson?: string | null;
  buildConfigContentType?: string;
  onFetch?: (pathname: string) => void;
}): AssetsFetcher {
  return {
    async fetch(input: Request | string): Promise<Response> {
      const reqUrl = typeof input === 'string' ? input : input.url;
      const pathname = new URL(reqUrl).pathname;
      options?.onFetch?.(pathname);

      if (pathname === WORKER_BUILD_CONFIG_PATH && options?.buildConfigJson !== undefined) {
        if (options.buildConfigJson === null) {
          return new Response(SPA_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response(options.buildConfigJson, {
          status: 200,
          headers: {
            'Content-Type': options.buildConfigContentType ?? 'application/json; charset=utf-8',
          },
        });
      }

      if (pathname.startsWith('/assets/')) {
        return new Response('console.log("asset");', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript' },
        });
      }

      return new Response(SPA_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };
}

function assertValidSitemapXmlResponse(res: Response, body: string) {
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/xml; charset=utf-8');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(body.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(body.includes('</urlset>'));
  assert.ok(!body.toLowerCase().includes('<!doctype html'));
  assert.ok(!body.includes('TA360 Login Page'));
}

test('wrangler.jsonc intercepts /sitemap.xml and /robots.txt before SPA fallback', () => {
  const wrangler = JSON.parse(fs.readFileSync('wrangler.jsonc', 'utf8'));
  assert.equal(wrangler.main, './src/worker.ts');
  assert.equal(wrangler.assets.directory, './dist');
  assert.equal(wrangler.assets.binding, 'ASSETS');
  assert.equal(wrangler.assets.not_found_handling, 'single-page-application');
  assert.ok(
    wrangler.compatibility_date >= '2025-06-17',
    'compatibility_date must be on or after array run_worker_first support'
  );

  const runFirst = wrangler.assets.run_worker_first;
  assert.ok(
    runFirst === true || (Array.isArray(runFirst) && (runFirst.includes('/*') || runFirst.includes('/sitemap.xml'))),
    'run_worker_first must invoke the Worker before SPA fallback for /sitemap.xml'
  );
  if (Array.isArray(runFirst)) {
    assert.ok(!runFirst.includes('!/sitemap.xml'));
    assert.ok(!runFirst.includes('!/robots.txt'));
    assert.ok(runFirst.includes('!/assets/*'));
  }
});

test('GET /sitemap.xml returns active Published jobs XML and never calls ASSETS for HTML', async () => {
  const assetHits: string[] = [];
  const originalFetch = globalThis.fetch;
  let requestedBackendUrl = '';

  globalThis.fetch = async (input) => {
    requestedBackendUrl = String(input);
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          jobs: [
            {
              slug: 'senior-react-developer-abc123',
              status: 'Published',
              publishedAt: '2026-12-20T08:00:00Z',
              updatedAt: '2026-12-22T10:30:00Z',
              validThrough: '2027-02-01',
              email: 'private@example.com',
              resumeUrl: 'https://drive.google.com/secret',
              companyId: 'secret-company-id',
            },
            {
              slug: 'senior-react-developer-abc123',
              status: 'Published',
              updatedAt: '2026-12-21T00:00:00Z',
            },
            { slug: 'draft-role', status: 'Draft', updatedAt: '2026-12-22T10:00:00Z' },
            { slug: 'unpublished-role', status: 'Unpublished', updatedAt: '2026-12-22T10:00:00Z' },
            { slug: 'closed-role', status: 'Closed', updatedAt: '2026-12-22T10:00:00Z' },
            {
              slug: 'expired-role',
              status: 'Published',
              validThrough: '2025-01-01',
              updatedAt: '2025-01-01T00:00:00Z',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
    );
  };

  try {
    const env: WorkerEnv = {
      ASSETS: createMockAssets({ onFetch: (p) => assetHits.push(p) }),
      VITE_JOB_DISTRIBUTION_API_URL: SAMPLE_APPS_SCRIPT_URL,
    };
    const res = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`), env);
    const body = await res.text();

    assertValidSitemapXmlResponse(res, body);
    assert.equal(requestedBackendUrl, `${SAMPLE_APPS_SCRIPT_URL}?action=job.listPublic`);
    assert.equal(assetHits.length, 0, 'Worker should not touch SPA assets when runtime env is set');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300, s-maxage=300');
    assert.ok(body.includes(`<loc>${SITE_ORIGIN}/jobs/senior-react-developer-abc123</loc>`));
    assert.ok(body.includes('<lastmod>2026-12-22T10:30:00.000Z</lastmod>'));
    assert.equal((body.match(/senior-react-developer-abc123/g) || []).length, 1);

    for (const excluded of [
      'draft-role',
      'unpublished-role',
      'closed-role',
      'expired-role',
      'private@example.com',
      'drive.google.com/secret',
      'secret-company-id',
    ]) {
      assert.ok(!body.includes(excluded), `Expected "${excluded}" to be excluded from sitemap`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GET /sitemap.xml/, /SITEMAP.XML, HEAD /sitemap.xml, and POST /sitemap.xml never return SPA HTML', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: true, data: { jobs: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  try {
    const env: WorkerEnv = {
      ASSETS: createMockAssets(),
      VITE_JOB_DISTRIBUTION_API_URL: SAMPLE_APPS_SCRIPT_URL,
    };

    for (const path of ['/sitemap.xml', '/sitemap.xml/', '/SITEMAP.XML']) {
      const res = await worker.fetch(new Request(`${SITE_ORIGIN}${path}`), env);
      const body = await res.text();
      assertValidSitemapXmlResponse(res, body);
    }

    const headRes = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`, { method: 'HEAD' }), env);
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-type'), 'application/xml; charset=utf-8');
    assert.equal(await headRes.text(), '');

    const postRes = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`, { method: 'POST' }), env);
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get('allow'), 'GET, HEAD');
    assert.ok(!(await postRes.text()).includes('TA360 Login Page'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GET /sitemap.xml falls back to valid empty XML when backend fails, returns HTML, or config is missing', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // Missing config and ASSETS returning SPA HTML for build config
    const noConfigEnv: WorkerEnv = {
      ASSETS: createMockAssets({ buildConfigJson: null }),
    };
    const noConfigRes = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`), noConfigEnv);
    const noConfigXml = await noConfigRes.text();
    assertValidSitemapXmlResponse(noConfigRes, noConfigXml);
    assert.equal(noConfigRes.headers.get('cache-control'), 'no-store');
    assert.ok(!noConfigXml.includes('<url>'));

    // Network/timeout failure
    globalThis.fetch = async () => {
      throw new Error('Internal Apps Script timeout secret');
    };
    const env: WorkerEnv = {
      ASSETS: createMockAssets(),
      VITE_JOB_DISTRIBUTION_API_URL: SAMPLE_APPS_SCRIPT_URL,
    };
    const failRes = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`), env);
    const failXml = await failRes.text();
    assertValidSitemapXmlResponse(failRes, failXml);
    assert.equal(failRes.headers.get('cache-control'), 'no-store');
    assert.ok(!failXml.includes('Internal Apps Script timeout secret'));
    assert.ok(!failXml.includes('<url>'));

    // HTML error page from backend
    globalThis.fetch = async () =>
      new Response('<html><body>Sign in with Google</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    const htmlErrRes = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`), env);
    const htmlErrXml = await htmlErrRes.text();
    assertValidSitemapXmlResponse(htmlErrRes, htmlErrXml);
    assert.ok(!htmlErrXml.includes('Sign in with Google'));
    assert.ok(!htmlErrXml.includes('<url>'));

    // HTTP 500 from backend
    globalThis.fetch = async () => new Response('Server Error', { status: 500 });
    const http500Res = await worker.fetch(new Request(`${SITE_ORIGIN}/sitemap.xml`), env);
    const http500Xml = await http500Res.text();
    assertValidSitemapXmlResponse(http500Res, http500Xml);
    assert.ok(!http500Xml.includes('<url>'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GET /robots.txt, private routes, /jobs/:slug, /api/*, and build config stay intact', async () => {
  const env: WorkerEnv = {
    ASSETS: createMockAssets({
      buildConfigJson: JSON.stringify({ jobDistributionApiUrl: SAMPLE_APPS_SCRIPT_URL }),
    }),
  };

  for (const path of ['/robots.txt', '/robots.txt/', '/ROBOTS.TXT']) {
    const robotsRes = await worker.fetch(new Request(`${SITE_ORIGIN}${path}`), env);
    assert.equal(robotsRes.status, 200);
    assert.equal(robotsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await robotsRes.text(), ROBOTS_TXT_CONTENT);
  }

  const robotsPost = await worker.fetch(new Request(`${SITE_ORIGIN}/robots.txt`, { method: 'POST' }), env);
  assert.equal(robotsPost.status, 405);

  const blockedConfig = await worker.fetch(new Request(`${SITE_ORIGIN}${WORKER_BUILD_CONFIG_PATH}`), env);
  assert.equal(blockedConfig.status, 404);
  assert.equal(blockedConfig.headers.get('x-robots-tag'), 'noindex, nofollow');

  for (const route of ['/', '/login', '/register', '/admin', '/admin/requirements', '/recruiter']) {
    const res = await worker.fetch(new Request(`${SITE_ORIGIN}${route}`), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', `Missing noindex on ${route}`);
  }

  const jobRes = await worker.fetch(new Request(`${SITE_ORIGIN}/jobs/senior-dev-123`), env);
  assert.equal(jobRes.status, 200);
  assert.equal(jobRes.headers.get('x-robots-tag'), null);
  const jobHtml = await jobRes.text();
  assert.ok(jobHtml.includes('<meta name="robots" content="index, follow" />'));
  assert.ok(jobHtml.includes(`<link rel="canonical" href="${SITE_ORIGIN}/jobs/senior-dev-123" />`));

  const apiRes = await worker.fetch(new Request(`${SITE_ORIGIN}/api/tracker/generate-jd`, { method: 'POST' }), env);
  assert.equal(apiRes.status, 404);
  assert.equal(apiRes.headers.get('x-robots-tag'), 'noindex, nofollow');
});
