import { normalizeEndpointUrl } from '../utils/endpointUrl';

/**
 * Independent Google Apps Script Web App endpoint (/exec) for Job Distribution.
 * Intentionally does NOT fall back to VITE_APPS_SCRIPT_URL so Job Distribution
 * never routes traffic to the existing TA360 Apps Script project.
 */
export const JOB_DISTRIBUTION_API_URL = normalizeEndpointUrl(
  import.meta.env?.VITE_JOB_DISTRIBUTION_API_URL
);
