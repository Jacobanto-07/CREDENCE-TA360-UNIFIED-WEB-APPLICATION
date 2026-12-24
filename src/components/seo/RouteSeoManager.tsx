import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { applyNoindexSeo } from '../../utils/seoUtils';
import { isPublicJobPath } from '../../utils/sitemapUtils';

/**
 * Enforces `noindex, nofollow` across every non-job route in the SPA
 * (login, unauthorized, candidate registration, admin, recruiter, and fallback routes).
 * Public `/jobs/:slug` pages manage their own indexability once job status/expiry is verified.
 */
export function RouteSeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!isPublicJobPath(pathname)) {
      applyNoindexSeo();
    }
  }, [pathname]);

  return null;
}
