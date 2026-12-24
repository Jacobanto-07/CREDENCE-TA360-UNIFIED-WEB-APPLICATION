import { normalizeEndpointUrl } from './utils/endpointUrl';
import {
  buildJobSitemapXml,
  CANONICAL_SITE_ORIGIN,
  extractPublicJobSlug,
  isStaticAssetPath,
  type PublicJobSitemapEntry,
  rewriteHtmlForPublicJob,
  ROBOTS_TXT_CONTENT,
  WORKER_BUILD_CONFIG_PATH,
} from './utils/sitemapUtils';

export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
  VITE_JOB_DISTRIBUTION_API_URL?: string;
  JOB_DISTRIBUTION_API_URL?: string;
}

interface PublicJobsFeedPayload {
  success?: boolean;
  data?: {
    jobs?: PublicJobSitemapEntry[];
  };
}

interface BuildConfigPayload {
  jobDistributionApiUrl?: string;
}

async function resolveJobDistributionEndpoint(
  env: WorkerEnv,
  requestUrl: string
): Promise<string> {
  const runtimeUrl = normalizeEndpointUrl(
    env.JOB_DISTRIBUTION_API_URL || env.VITE_JOB_DISTRIBUTION_API_URL
  );
  if (runtimeUrl) {
    return runtimeUrl;
  }

  try {
    const configUrl = new URL(WORKER_BUILD_CONFIG_PATH, requestUrl).toString();
    const assetResponse = await env.ASSETS.fetch(new Request(configUrl, { method: 'GET' }));
    const contentType = (assetResponse.headers.get('content-type') || '').toLowerCase();
    if (assetResponse.ok && contentType.includes('application/json')) {
      const parsed = (await assetResponse.json()) as BuildConfigPayload;
      const buildTimeUrl = normalizeEndpointUrl(parsed?.jobDistributionApiUrl);
      if (buildTimeUrl) {
        return buildTimeUrl;
      }
    }
  } catch {
    // Ignore missing or unreadable build config asset
  }

  return '';
}

async function fetchPublicJobsForSitemap(
  endpoint: string
): Promise<{ ok: boolean; jobs: PublicJobSitemapEntry[] }> {
  if (!endpoint) {
    return { ok: false, jobs: [] };
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
    if (endpointUrl.protocol !== 'https:' && endpointUrl.protocol !== 'http:') {
      return { ok: false, jobs: [] };
    }
    endpointUrl.searchParams.set('action', 'job.listPublic');
  } catch {
    return { ok: false, jobs: [] };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(endpointUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, jobs: [] };
    }
    const rawBody = await response.text();
    const parsed = JSON.parse(rawBody) as PublicJobsFeedPayload;
    if (parsed?.success !== true || !Array.isArray(parsed?.data?.jobs)) {
      return { ok: false, jobs: [] };
    }
    return { ok: true, jobs: parsed.data.jobs };
  } catch {
    return { ok: false, jobs: [] };
  } finally {
    clearTimeout(timeoutId);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';

    if (normalizedPath === WORKER_BUILD_CONFIG_PATH.toLowerCase()) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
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

    if (normalizedPath === '/sitemap.xml') {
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
      try {
        const endpoint = await resolveJobDistributionEndpoint(env, request.url);
        const result = await fetchPublicJobsForSitemap(endpoint);
        const xml = buildJobSitemapXml(result.jobs, CANONICAL_SITE_ORIGIN);
        return new Response(request.method === 'HEAD' ? null : xml, {
          status: 200,
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': result.ok
              ? 'public, max-age=300, s-maxage=300'
              : 'no-store',
          },
        });
      } catch {
        const fallbackXml = buildJobSitemapXml([], CANONICAL_SITE_ORIGIN);
        return new Response(request.method === 'HEAD' ? null : fallbackXml, {
          status: 200,
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
      }
    }

    if (pathname.startsWith('/api/')) {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'NOT_FOUND',
          message: 'API route not found.',
        }),
        {
          status: 404,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        }
      );
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const slug = extractPublicJobSlug(pathname);

    if (slug && !isStaticAssetPath(pathname)) {
      const headers = new Headers(assetResponse.headers);
      headers.delete('X-Robots-Tag');

      const contentType = headers.get('content-type') || '';
      if (request.method === 'GET' && contentType.toLowerCase().includes('text/html')) {
        const html = await assetResponse.text();
        const rewritten = rewriteHtmlForPublicJob(html, slug, CANONICAL_SITE_ORIGIN);
        return new Response(rewritten, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }

      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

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
