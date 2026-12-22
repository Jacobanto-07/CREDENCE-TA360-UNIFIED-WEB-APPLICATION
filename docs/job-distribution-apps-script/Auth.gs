/**
 * Credence TA360 — Independent Job Distribution Backend
 * File: Auth.gs
 *
 * Verifies Admin identity and active status via a read-only server-to-server
 * POST request to the existing TA360 Web App's `tracker.authMe` action.
 *
 * Does NOT require any modifications to the existing TA360 Apps Script project.
 *
 * Required Script Property:
 * - `TA360_AUTH_ENDPOINT`: Full HTTPS URL of the existing TA360 Apps Script Web App
 *   ending in `/exec` (e.g. https://script.google.com/macros/s/<ID>/exec).
 *
 * Optional Script Property:
 * - `ALLOWED_ADMIN_EMAILS`: Comma-separated list of Admin emails allowed to manage
 *   Job Distribution listings. When omitted, any active TA360 `Admin` is allowed.
 */

var JOB_DIST_AUTH_ENDPOINT_PROP = 'TA360_AUTH_ENDPOINT';
var JOB_DIST_ALLOWED_ADMINS_PROP = 'ALLOWED_ADMIN_EMAILS';

/**
 * Verifies the caller's session token directly against TA360's `tracker.authMe`
 * endpoint and enforces `role === 'Admin'` (plus optional email allowlist).
 * Never caches failed or write-request authorizations; never logs tokens.
 */
function verifyJobDistAdmin_(body) {
  var token = body && typeof body.token === 'string' ? body.token.trim() : '';
  if (!token) {
    throw jobDistError_(
      'UNAUTHORIZED',
      'Authentication required. Sign in as an Admin to manage Job Distribution.'
    );
  }

  var authEndpoint = getValidatedAuthEndpoint_();
  var response;
  try {
    response = UrlFetchApp.fetch(authEndpoint, {
      method: 'post',
      contentType: 'text/plain;charset=utf-8',
      payload: JSON.stringify({
        action: 'tracker.authMe',
        token: token,
      }),
      followRedirects: true,
      muteHttpExceptions: true,
    });
  } catch (err) {
    throw jobDistError_(
      'AUTH_SERVICE_UNAVAILABLE',
      'Unable to reach the TA360 authentication service to verify Admin access.'
    );
  }

  var statusCode = response.getResponseCode();
  var rawText = response.getContentText();
  var parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw jobDistError_(
      'AUTH_SERVICE_INVALID',
      'Authentication service returned an invalid response.'
    );
  }

  if (statusCode < 200 || statusCode >= 300 || !parsed || parsed.success !== true) {
    var code = parsed && parsed.code ? String(parsed.code) : 'UNAUTHORIZED';
    var message =
      parsed && parsed.message
        ? String(parsed.message)
        : 'Session is invalid or expired. Please sign in again.';
    throw jobDistError_(code, message);
  }

  var user = parsed.data && parsed.data.user ? parsed.data.user : null;
  if (!user || !user.email) {
    throw jobDistError_('UNAUTHORIZED', 'Invalid authentication user payload.');
  }

  if (String(user.role || '') !== 'Admin') {
    throw jobDistError_(
      'FORBIDDEN',
      'Only active Admin users are authorized to manage Job Distribution listings.'
    );
  }

  var normalizedEmail = String(user.email).trim().toLowerCase();
  assertEmailInOptionalAllowlist_(normalizedEmail);

  return {
    user: {
      userId: String(user.userId || user.id || ''),
      name: String(user.name || ''),
      email: normalizedEmail,
      role: 'Admin',
    },
  };
}

/**
 * Ensures `TA360_AUTH_ENDPOINT` points strictly to an HTTPS Google Apps Script
 * `/exec` endpoint so server-to-server requests cannot be redirected to arbitrary hosts.
 */
function getValidatedAuthEndpoint_() {
  var props = PropertiesService.getScriptProperties();
  var raw = String(props.getProperty(JOB_DIST_AUTH_ENDPOINT_PROP) || '').trim();
  if (!raw) {
    throw jobDistError_(
      'CONFIG_ERROR',
      'TA360_AUTH_ENDPOINT Script Property is not configured on the Job Distribution backend.'
    );
  }

  var isValidAppsScriptExec =
    /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(raw);
  if (!isValidAppsScriptExec) {
    throw jobDistError_(
      'CONFIG_ERROR',
      'TA360_AUTH_ENDPOINT must be a valid https://script.google.com/macros/s/.../exec URL.'
    );
  }

  return raw;
}

function assertEmailInOptionalAllowlist_(normalizedEmail) {
  var props = PropertiesService.getScriptProperties();
  var rawList = String(props.getProperty(JOB_DIST_ALLOWED_ADMINS_PROP) || '').trim();
  if (!rawList) return;

  var allowed = rawList
    .split(',')
    .map(function (entry) {
      return entry.trim().toLowerCase();
    })
    .filter(Boolean);

  if (allowed.length === 0) return;

  if (allowed.indexOf(normalizedEmail) === -1) {
    throw jobDistError_(
      'FORBIDDEN',
      'Your Admin account is not listed in ALLOWED_ADMIN_EMAILS for Job Distribution.'
    );
  }
}
