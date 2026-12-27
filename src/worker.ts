export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  EXPRESS_BACKEND_URL?: string;
  API_BACKEND_URL?: string;
  BACKEND_API_URL?: string;
  BACKEND_URL?: string;
  CALENDAR_BACKEND_URL?: string;
  APP_URL?: string;
}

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

function resolveExpressBackendOrigin(env: WorkerEnv, requestUrl: URL): {
  origin: string | null;
  errorCode?: string;
  errorMessage?: string;
} {
  const candidates = [
    env.EXPRESS_BACKEND_URL,
    env.API_BACKEND_URL,
    env.BACKEND_API_URL,
    env.BACKEND_URL,
    env.CALENDAR_BACKEND_URL,
    env.APP_URL,
  ];

  const raw = candidates.find((v) => typeof v === 'string' && v.trim() !== '')?.trim();
  if (!raw) {
    return {
      origin: null,
      errorCode: 'BACKEND_UNCONFIGURED',
      errorMessage:
        'Calendar OAuth backend is not configured on Cloudflare Worker. Set EXPRESS_BACKEND_URL (or APP_URL) to your Express server URL.',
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
      const resolvedBackend = resolveExpressBackendOrigin(env, url);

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
