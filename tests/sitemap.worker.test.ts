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

test('Worker proxies all /api/calendar/* routes to configured EXPRESS_BACKEND_URL with headers and query params', async () => {
  const origFetch = globalThis.fetch;
  const captured: Array<{ url: string; method: string; headers: Headers; body: string }> = [];

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const reqUrl = String(input);
    const headers = new Headers(init?.headers);
    const bodyText = init?.body ? Buffer.from(init.body as ArrayBuffer).toString('utf8') : '';
    captured.push({
      url: reqUrl,
      method: init?.method || 'GET',
      headers,
      body: bodyText,
    });

    if (reqUrl.endsWith('/api/calendar/oauth/config')) {
      return new Response(
        JSON.stringify({ success: true, data: { googleConfigured: true, microsoftConfigured: false } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.endsWith('/api/calendar/connection-status')) {
      return new Response(
        JSON.stringify({ success: true, data: { connection: { provider: 'google', status: 'connected' } } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.endsWith('/api/calendar/oauth/authorize-url')) {
      return new Response(
        JSON.stringify({ success: true, data: { authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=s' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (reqUrl.includes('/api/calendar/oauth/callback')) {
      return new Response('<html>Calendar Connected</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return new Response(JSON.stringify({ success: true, routed: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const env: WorkerEnv = {
      ...createMockEnv(),
      EXPRESS_BACKEND_URL: 'https://express-backend.example.com',
    };

    const configRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/oauth/config`, { method: 'GET' }),
      env
    );
    assert.equal(configRes.status, 200);
    assert.equal(configRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    const configJson = (await configRes.json()) as { success: boolean; data: { googleConfigured: boolean } };
    assert.equal(configJson.success, true);
    assert.equal(configJson.data.googleConfigured, true);

    const statusRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/connection-status`, {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-123' },
      }),
      env
    );
    assert.equal(statusRes.status, 200);

    const authRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/oauth/authorize-url`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ provider: 'google', returnOrigin: SITE_ORIGIN }),
      }),
      env
    );
    assert.equal(authRes.status, 200);
    const authJson = (await authRes.json()) as { success: boolean; data: { authorizeUrl: string } };
    assert.ok(authJson.data.authorizeUrl.startsWith('https://accounts.google.com/'));

    const callbackRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/oauth/callback?code=auth-code&state=n.sig`),
      env
    );
    assert.equal(callbackRes.status, 200);
    assert.match(await callbackRes.text(), /Calendar Connected/);

    const extraCalendarRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/extra-check`),
      env
    );
    assert.equal(extraCalendarRes.status, 200);

    assert.equal(captured.length, 5);
    assert.equal(captured[0].url, 'https://express-backend.example.com/api/calendar/oauth/config');
    assert.equal(captured[1].headers.get('authorization'), 'Bearer tok-123');
    assert.equal(captured[1].headers.get('x-forwarded-host'), 'ta360.credencebrightlabs.in');
    assert.equal(captured[1].headers.get('x-forwarded-proto'), 'https');
    assert.equal(captured[2].method, 'POST');
    assert.match(captured[2].body, /"provider":"google"/);
    assert.equal(
      captured[3].url,
      'https://express-backend.example.com/api/calendar/oauth/callback?code=auth-code&state=n.sig'
    );
    assert.equal(captured[4].url, 'https://express-backend.example.com/api/calendar/extra-check');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker returns 503 BACKEND_UNCONFIGURED (never 404) for /api/calendar/* when EXPRESS_BACKEND_URL is missing, and blocks proxy loops', async () => {
  const unconfiguredRes = await worker.fetch(
    new Request(`${SITE_ORIGIN}/api/calendar/oauth/config`, { method: 'GET' }),
    createMockEnv()
  );
  assert.equal(unconfiguredRes.status, 503);
  assert.equal(unconfiguredRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const unconfiguredJson = (await unconfiguredRes.json()) as { success: boolean; code: string };
  assert.equal(unconfiguredJson.success, false);
  assert.equal(unconfiguredJson.code, 'BACKEND_UNCONFIGURED');

  const loopRes = await worker.fetch(
    new Request(`${SITE_ORIGIN}/api/calendar/connection-status`, { method: 'GET' }),
    { ...createMockEnv(), EXPRESS_BACKEND_URL: SITE_ORIGIN }
  );
  assert.equal(loopRes.status, 502);
  const loopJson = (await loopRes.json()) as { success: boolean; code: string };
  assert.equal(loopJson.code, 'PROXY_LOOP_PREVENTED');

  const insecureUrlRes = await worker.fetch(
    new Request(`${SITE_ORIGIN}/api/calendar/oauth/authorize-url`, { method: 'POST' }),
    { ...createMockEnv(), EXPRESS_BACKEND_URL: 'http://insecure.example.com' }
  );
  assert.equal(insecureUrlRes.status, 503);
  const insecureJson = (await insecureUrlRes.json()) as { success: boolean; code: string };
  assert.equal(insecureJson.code, 'BACKEND_URL_INVALID');
});

test('Worker supports quoted/case-insensitive bindings, ignores placeholders, falls back to ASSETS __ta360_worker_env.json, and blocks external access to it', async () => {
  const wranglerConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8')
  ) as { name: string; keep_vars: boolean; main: string; assets?: { binding?: string } };
  assert.equal(wranglerConfig.name, 'credence-ta360-unified-web-application');
  assert.equal(wranglerConfig.keep_vars, true);
  assert.equal(wranglerConfig.main, './src/worker.ts');
  assert.equal(wranglerConfig.assets?.binding, 'ASSETS');

  // External browser requests to /__ta360_worker_env.json must be blocked with 404
  const blockedRes = await worker.fetch(
    new Request(`${SITE_ORIGIN}/__ta360_worker_env.json`),
    createMockEnv()
  );
  assert.equal(blockedRes.status, 404);
  assert.equal(blockedRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');

  // Placeholder values like MY_EXPRESS_BACKEND_URL are ignored -> 503 BACKEND_UNCONFIGURED
  const placeholderRes = await worker.fetch(
    new Request(`${SITE_ORIGIN}/api/calendar/oauth/config`),
    { ...createMockEnv(), EXPRESS_BACKEND_URL: '"MY_EXPRESS_BACKEND_URL"' }
  );
  assert.equal(placeholderRes.status, 503);
  const placeholderJson = (await placeholderRes.json()) as { code: string };
  assert.equal(placeholderJson.code, 'BACKEND_UNCONFIGURED');

  const origFetch = globalThis.fetch;
  const proxiedUrls: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    proxiedUrls.push(String(input));
    return new Response(
      JSON.stringify({ success: true, data: { googleConfigured: true } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    // Quoted & lowercase key in runtime env
    const quotedRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/oauth/config`),
      { ...createMockEnv(), express_backend_url: ' "https://express-quoted.example.com/" ' }
    );
    assert.equal(quotedRes.status, 200);
    assert.equal(proxiedUrls[0], 'https://express-quoted.example.com/api/calendar/oauth/config');

    // Build-time fallback via __ta360_worker_env.json in ASSETS
    const assetsFallbackEnv: WorkerEnv = {
      ASSETS: {
        fetch: async (input) => {
          const reqUrl = typeof input === 'string' ? input : input.url;
          if (reqUrl.endsWith('/__ta360_worker_env.json')) {
            return new Response(
              JSON.stringify({ EXPRESS_BACKEND_URL: 'https://express-buildvar.example.com' }),
              { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
            );
          }
          return new Response('<html>SPA</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        },
      },
    };
    const buildFallbackRes = await worker.fetch(
      new Request(`${SITE_ORIGIN}/api/calendar/connection-status`),
      assetsFallbackEnv
    );
    assert.equal(buildFallbackRes.status, 200);
    assert.equal(
      proxiedUrls[1],
      'https://express-buildvar.example.com/api/calendar/connection-status'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Render deployment configuration pins Node 22+, start script, healthCheckPath, and OAuth env keys', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  ) as { scripts?: Record<string, string>; engines?: Record<string, string> };
  assert.equal(pkg.scripts?.start, 'node server.ts');
  assert.match(String(pkg.engines?.node || ''), /22/);

  const nodeVersion = fs
    .readFileSync(path.resolve(process.cwd(), '.node-version'), 'utf8')
    .trim();
  assert.match(nodeVersion, /^22\./);

  const renderYaml = fs.readFileSync(path.resolve(process.cwd(), 'render.yaml'), 'utf8');
  assert.match(renderYaml, /runtime:\s*node/);
  assert.match(renderYaml, /plan:\s*free/);
  assert.match(renderYaml, /healthCheckPath:\s*\/api\/health/);
  assert.match(renderYaml, /startCommand:\s*npm start/);
  assert.match(renderYaml, /key:\s*GOOGLE_CALENDAR_CLIENT_ID/);
  assert.match(renderYaml, /key:\s*GOOGLE_CALENDAR_CLIENT_SECRET/);
  assert.match(renderYaml, /key:\s*APP_URL/);
  assert.match(renderYaml, /key:\s*OAUTH_STATE_SECRET/);
});
