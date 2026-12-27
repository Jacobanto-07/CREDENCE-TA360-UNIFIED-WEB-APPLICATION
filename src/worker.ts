export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  EXPRESS_BACKEND_URL?: string;
  VITE_EXPRESS_BACKEND_URL?: string;
  API_BACKEND_URL?: string;
  BACKEND_API_URL?: string;
  BACKEND_URL?: string;
  CALENDAR_BACKEND_URL?: string;
  EXPRESS_API_URL?: string;
  SERVER_URL?: string;
  APP_URL?: string;
  [key: string]: unknown;
}

const BACKEND_URL_KEYS = [
  'EXPRESS_BACKEND_URL',
  'VITE_EXPRESS_BACKEND_URL',
  'API_BACKEND_URL',
  'BACKEND_API_URL',
  'BACKEND_URL',
  'CALENDAR_BACKEND_URL',
  'EXPRESS_API_URL',
  'SERVER_URL',
  'APP_URL',
] as const;

const BUILD_ENV_ASSET_PATH = '/__ta360_worker_env.json';

const ROBOTS_TXT_CONTENT = [
  'User-agent: *',
  'Disallow: /admin',
  'Disallow: /admin/',
  'Disallow: /recruiter',
  'Disallow: /recruiter/',
  'Disallow: /login',
  'Disallow: /unauthorized',
  'Disallow: /register',
  'Disallow: /register/',
  'Disallow: /api/',
  '',
].join('\n');

const STATIC_ASSET_EXT_REGEX =
  /\.(?:js|mjs|cjs|css|map|json|xml|txt|ico|png|jpe?g|gif|svg|webp|avif|woff2?|ttf|eot|otf|pdf|zip|webmanifest)$/i;

function isStaticAssetPath(pathname: string): boolean {
  return STATIC_ASSET_EXT_REGEX.test(pathname);
}

function isCalendarOrAutomationApiPath(pathname: string): boolean {
  return (
    pathname.startsWith('/api/calendar/') ||
    pathname === '/api/calendar' ||
    pathname.startsWith('/api/interview-automation/') ||
    pathname.startsWith('/api/chatbot/')
  );
}

function sanitizeEnvValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!cleaned || /^MY_[A-Z0-9_]+$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function pickBackendUrlFromRecord(record: Record<string, unknown> | null | undefined): string {
  if (!record || typeof record !== 'object') return '';

  for (const key of BACKEND_URL_KEYS) {
    const direct = sanitizeEnvValue(record[key]);
    if (direct) return direct;
  }

  // Case-insensitive & trimmed key lookup in case Cloudflare variable name differs in casing/spacing
  const normalizedMap = new Map<string, string>();
  for (const [rawKey, rawVal] of Object.entries(record)) {
    const cleanedVal = sanitizeEnvValue(rawVal);
    if (cleanedVal) {
      normalizedMap.set(rawKey.trim().toUpperCase(), cleanedVal);
    }
  }
  for (const key of BACKEND_URL_KEYS) {
    const matched = normalizedMap.get(key);
    if (matched) return matched;
  }

  return '';
}

async function readBuildEnvFromAssets(
  env: WorkerEnv,
  requestUrl: URL
): Promise<Record<string, unknown> | null> {
  if (!env?.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    return null;
  }
  try {
    const assetRes = await env.ASSETS.fetch(
      new Request(`${requestUrl.origin}${BUILD_ENV_ASSET_PATH}`, { method: 'GET' })
    );
    const contentType = (assetRes.headers.get('content-type') || '').toLowerCase();
    if (!assetRes.ok || !contentType.includes('application/json')) {
      return null;
    }
    const parsed = (await assetRes.json()) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function resolveExpressBackendOrigin(
  env: WorkerEnv,
  requestUrl: URL
): Promise<{
  origin: string | null;
  errorCode?: string;
  errorMessage?: string;
}> {
  let raw = pickBackendUrlFromRecord(env as Record<string, unknown>);
  if (!raw) {
    const buildEnv = await readBuildEnvFromAssets(env, requestUrl);
    raw = pickBackendUrlFromRecord(buildEnv);
  }

  if (!raw) {
    return {
      origin: null,
      errorCode: 'BACKEND_UNCONFIGURED',
      errorMessage:
        'Calendar OAuth backend is not configured on Cloudflare Worker. Set EXPRESS_BACKEND_URL (or APP_URL) in Cloudflare Variables and Secrets or Build variables.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      origin: null,
      errorCode: 'BACKEND_URL_INVALID',
      errorMessage: 'Configured EXPRESS_BACKEND_URL is not a valid URL.',
    };
  }

  const isLocalDev =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDev)) {
    return {
      origin: null,
      errorCode: 'BACKEND_URL_INVALID',
      errorMessage: 'EXPRESS_BACKEND_URL must use https://.',
    };
  }

  if (parsed.origin === requestUrl.origin) {
    return {
      origin: null,
      errorCode: 'PROXY_LOOP_PREVENTED',
      errorMessage: 'EXPRESS_BACKEND_URL cannot point to the same Cloudflare Worker origin.',
    };
  }

  return { origin: parsed.origin };
}

function jsonApiError(status: number, code: string, message: string): Response {
  return new Response(
    JSON.stringify({
      success: false,
      code,
      message,
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    }
  );
}

async function proxyRequestToExpress(
  request: Request,
  requestUrl: URL,
  backendOrigin: string
): Promise<Response> {
  const upstreamUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, backendOrigin);
  const forwardHeaders = new Headers();

  for (const headerName of [
    'authorization',
    'content-type',
    'accept',
    'cookie',
    'user-agent',
  ]) {
    const val = request.headers.get(headerName);
    if (val) {
      forwardHeaders.set(headerName, val);
    }
  }
  forwardHeaders.set('x-forwarded-host', requestUrl.host);
  forwardHeaders.set('x-forwarded-proto', requestUrl.protocol.replace(':', ''));

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
  const requestBody = hasBody ? await request.arrayBuffer() : undefined;

  try {
    const upstreamResponse = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body: requestBody,
      redirect: 'manual',
    });

    const respHeaders = new Headers(upstreamResponse.headers);
    respHeaders.set('X-Robots-Tag', 'noindex, nofollow');

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: respHeaders,
    });
  } catch (err) {
    return jsonApiError(
      502,
      'BACKEND_UNREACHABLE',
      err instanceof Error
        ? `Unable to reach Express backend: ${err.message}`
        : 'Unable to reach Express backend.'
    );
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';

    if (normalizedPath === BUILD_ENV_ASSET_PATH) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    if (normalizedPath === '/robots.txt') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', {
          status: 405,
          headers: {
            Allow: 'GET, HEAD',
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });
      }
      return new Response(request.method === 'HEAD' ? null : ROBOTS_TXT_CONTENT, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (pathname.startsWith('/api/')) {
      const resolvedBackend = await resolveExpressBackendOrigin(env, url);

      if (resolvedBackend.origin) {
        return proxyRequestToExpress(request, url, resolvedBackend.origin);
      }

      if (isCalendarOrAutomationApiPath(pathname)) {
        return jsonApiError(
          resolvedBackend.errorCode === 'PROXY_LOOP_PREVENTED' ? 502 : 503,
          resolvedBackend.errorCode || 'BACKEND_UNCONFIGURED',
          resolvedBackend.errorMessage ||
            'Express backend URL is not configured on Cloudflare Worker.'
        );
      }

      return jsonApiError(404, 'NOT_FOUND', 'API route not found.');
    }

    const assetResponse = await env.ASSETS.fetch(request);

    if (!isStaticAssetPath(pathname)) {
      const headers = new Headers(assetResponse.headers);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return assetResponse;
  },
};
