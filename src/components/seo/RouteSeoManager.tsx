import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { applyNoindexSeo } from '../../utils/seoUtils';

/**
 * Enforces `noindex, nofollow` across every route in the Credence TA360 SPA.
 */
export function RouteSeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    applyNoindexSeo();
  }, [pathname]);

  return null;
}
