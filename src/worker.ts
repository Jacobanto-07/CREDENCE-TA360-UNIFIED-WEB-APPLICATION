export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  [key: string]: unknown;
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

    if (
      assetResponse.ok &&
      pathname.startsWith('/assets/') &&
      !assetResponse.headers.has('Cache-Control')
    ) {
      const headers = new Headers(assetResponse.headers);
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return assetResponse;
  },
};
