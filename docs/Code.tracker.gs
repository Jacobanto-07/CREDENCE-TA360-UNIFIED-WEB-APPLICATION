/**
 * Credence TA360 — Recruiter Daily Performance Tracker (Additive Apps Script Module)
 *
 * Security & Authentication Model:
 * - Passwordless Email OTP authentication for registered Tracker_Users only (no public self-registration).
 * - Cryptographically random 6-digit OTP via Java SecureRandom (`Utilities.getUuid()`) + HMAC-SHA256 whitening
 *   and unbiased rejection sampling.
 * - Delivered exclusively via Google Apps Script `MailApp.sendEmail`.
 * - OTP HMAC digests, 5-minute TTL, single-use state, request rate limits, verification attempt lockouts,
 *   and revoked session `jti` entries are stored exclusively in `CacheService.getScriptCache()` (never in Sheets or logs).
 * - HMAC-SHA256 signed session tokens verified on every `tracker.*` request alongside a live `Tracker_Users`
 *   lookup enforcing `status === 'Active'` and server-authoritative `Admin` / `Recruiter` RBAC.
 *
 * Integration Instructions:
 * 1. Paste this entire file into your existing Google Apps Script project as `Tracker.gs`.
 * 2. Open Project Settings > Script Properties and configure:
 *    - `GEMINI_API_KEY` (required for `tracker.generateJd` AI Job Description generation)
 *    - `GEMINI_MODEL` (optional; defaults to `gemini-2.5-flash`)
 *    - `TRACKER_SHEET_ID` (required only if script is not container-bound to the tracker spreadsheet)
 *    - `INITIAL_ADMIN_EMAIL` (your real work email so the initial Admin receives Email OTPs)
 *    - `AUTH_HMAC_SECRET` (optional; auto-generated on first run if omitted)
 * 3. Run `setupTrackerSheets()` once from the Apps Script editor and authorize Spreadsheet, MailApp, and UrlFetchApp permissions.
 * 4. Inside your existing `doPost(e)` in `Code.gs`, right after `var payload = JSON.parse(e.postData.contents);`, verify these two lines exist:
 *      var trackerResponse = dispatchTrackerAction_(payload);
 *      if (trackerResponse) return trackerResponse;
 * 5. Deploy > Manage deployments > Edit > New version > Deploy (using the same /exec URL).
 *
 * Existing doGet (companyDetails / Android) and default doPost (candidate registration A–N) remain untouched.
 */

var TRACKER_SHEET_NAMES = {
  USERS: 'Tracker_Users',
  REQUIREMENTS: 'Requirements',
  TARGETS: 'Daily_Targets',
  MONTHLY_TARGETS: 'Monthly_Targets',
  SUBMISSIONS: 'Daily_Submissions',
};

var TRACKER_HEADERS = {
  USERS: ['userId', 'name', 'email', 'role', 'status', 'createdAt'],
  REQUIREMENTS: [
    'requirementId',
    'jobTitle',
    'department',
    'location',
    'openings',
    'assignedRecruiterIds',
    'priority',
    'status',
    'createdAt',
    'updatedAt',
    'companyName',
    'experience',
    'skills',
    'jobDescription',
    'jdSource',
  ],
  TARGETS: [
    'targetId',
    'targetDate',
    'recruiterId',
    'requirementId',
    'dailyTarget',
    'updatedBy',
    'updatedAt',
  ],
  MONTHLY_TARGETS: [
    'targetId',
    'recruiterId',
    'targetMonth',
    'targetYear',
    'monthlyTarget',
    'createdAt',
    'updatedAt',
    'updatedBy',
  ],
  SUBMISSIONS: [
    'submissionId',
    'submissionDate',
    'recruiterId',
    'requirementId',
    'profilesSubmitted',
    'notes',
    'updatedAt',
  ],
};

var TRACKER_AUTH_CONFIG = {
  OTP_TTL_SECONDS: 300, // 5 minutes
  OTP_COOLDOWN_SECONDS: 60, // 1 minute between resend requests
  OTP_WINDOW_SECONDS: 900, // 15-minute sliding window for rate limiting & lockout
  OTP_MAX_REQUESTS_PER_WINDOW: 3,
  OTP_MAX_VERIFY_ATTEMPTS: 5,
  SESSION_TTL_MS: 8 * 60 * 60 * 1000, // 8 hours (durable revocation beyond CacheService 21600s cap)
};

/**
 * Dispatcher called from existing doPost(e).
 * Returns ContentService TextOutput when `body.action` is a `tracker.*` action,
 * or null so existing candidate registration & Android doPost handlers execute untouched.
 */
function dispatchTrackerAction_(body) {
  var action = body && body.action ? String(body.action).trim() : '';
  if (action.indexOf('tracker.') !== 0) {
    return null;
  }

  if (typeof dispatchProfileSubmissionAction_ === 'function') {
    var profileResponse = dispatchProfileSubmissionAction_(action, body);
    if (profileResponse !== null) {
      return profileResponse;
    }
  }

  if (typeof dispatchOffersOnboardingAction_ === 'function') {
    var offersOnboardingResponse = dispatchOffersOnboardingAction_(action, body);
    if (offersOnboardingResponse !== null) {
      return offersOnboardingResponse;
    }
  }

  if (typeof dispatchInterviewAutomationAction_ === 'function') {
    var interviewAutoResponse = dispatchInterviewAutomationAction_(action, body);
    if (interviewAutoResponse !== null) {
      return interviewAutoResponse;
    }
  }

  try {
    if (action === 'tracker.authRequestOtp') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerAuthRequestOtp_(body),
      });
    }
    if (action === 'tracker.authVerifyOtp') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerAuthVerifyOtp_(body),
      });
    }
    if (action === 'tracker.authMe') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerAuthMe_(body),
      });
    }
    if (action === 'tracker.authLogout') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerAuthLogout_(body),
      });
    }
    if (action === 'tracker.getState') {
      var getStateAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetState_(getStateAuth),
      });
    }
    if (action === 'tracker.upsertUser') {
      authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertUser_(body.user),
      });
    }
    if (action === 'tracker.upsertRequirement') {
      authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertRequirement_(body.requirement),
      });
    }
    if (action === 'tracker.deleteRequirement') {
      authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerDeleteRequirement_(body),
      });
    }
    if (action === 'tracker.generateJd') {
      authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGenerateJd_(body.input || body),
      });
    }
    if (action === 'tracker.setDailyTarget') {
      var targetAuth = authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetDailyTarget_(body.target, targetAuth),
      });
    }
    if (action === 'tracker.setMonthlyTarget') {
      var monthlyTargetAuth = authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetMonthlyTarget_(body.target || body, monthlyTargetAuth),
      });
    }
    if (action === 'tracker.updateMonthlyTarget') {
      var monthlyUpdateAuth = authorizeTracker_(body, ['Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpdateMonthlyTarget_(body.target || body, monthlyUpdateAuth),
      });
    }
    if (action === 'tracker.getMonthlyTargets') {
      var getMonthlyAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetMonthlyTargets_(body.filters || body, getMonthlyAuth),
      });
    }
    if (action === 'tracker.getRecruiterMonthlyPerformance') {
      var perfAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetRecruiterMonthlyPerformance_(body.input || body, perfAuth),
      });
    }
    if (action === 'tracker.upsertSubmission') {
      var subAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertSubmission_(body.submission, subAuth),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported tracker action: ' + action,
    });
  } catch (err) {
    return trackerJsonResponse_({
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'TRACKER_ERROR',
      message: err && err.message ? err.message : 'Unexpected tracker error.',
    });
  }
}

/**
 * One-time manual helper to create the 4 tracker tabs, seed the initial Admin user,
 * and initialize AUTH_HMAC_SECRET in Script Properties.
 */
function setupTrackerSheets() {
  var ss = getTrackerSpreadsheet_();
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
  ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.SUBMISSIONS, TRACKER_HEADERS.SUBMISSIONS);
  if (typeof setupProfileSubmissionSheets_ === 'function') {
    setupProfileSubmissionSheets_(ss);
  }
  if (typeof setupOffersOnboardingSheets_ === 'function') {
    setupOffersOnboardingSheets_(ss);
  }
  if (typeof setupInterviewAutomationSheets_ === 'function') {
    setupInterviewAutomationSheets_(ss);
  }
  ensureDefaultAdminSeed_(ss);
  getAuthHmacSecret_();
}

/* -------------------------------------------------------------------------- */
/*                       Email OTP & Session Auth Handlers                    */
/* -------------------------------------------------------------------------- */

function handleTrackerAuthRequestOtp_(body) {
  var normalizedEmail = normalizeEmail_(body && body.email);
  if (!isValidEmail_(normalizedEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter a valid registered work email address.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var cache = CacheService.getScriptCache();
    var emailHash = emailCacheKeyPart_(normalizedEmail);
    var lockKey = 'otp_lock_' + emailHash;
    var cooldownKey = 'otp_cd_' + emailHash;
    var windowKey = 'otp_req_' + emailHash;
    var otpKey = 'otp_val_' + emailHash;

    if (cache.get(lockKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many verification attempts. Please wait 15 minutes before requesting a new code.'
      );
    }

    if (cache.get(cooldownKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'A verification code was sent recently. Please wait 60 seconds before requesting another.'
      );
    }

    var nowMs = Date.now();
    var windowStart = nowMs - TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS * 1000;
    var recentRequests = parseTimestampList_(cache.get(windowKey)).filter(function (ts) {
      return ts >= windowStart;
    });

    if (recentRequests.length >= TRACKER_AUTH_CONFIG.OTP_MAX_REQUESTS_PER_WINDOW) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many verification code requests for this email. Please wait 15 minutes and try again.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    ensureDefaultAdminSeed_(ss);

    var users = readUsersRows_(usersSheet);
    var matchedUser = findUserByEmail_(users, normalizedEmail);
    if (!matchedUser) {
      throw trackerError_(
        'NOT_AUTHORIZED',
        'This email address is not registered. Contact an Admin to create your account.'
      );
    }
    if (matchedUser.status !== 'Active') {
      throw trackerError_(
        'USER_DISABLED',
        'Your account is currently Inactive. Contact an Admin.'
      );
    }

    var secret = getAuthHmacSecret_();
    var otp = generateSecureOtp6_(secret);
    var digest = hmacSha256Base64Url_(normalizedEmail + ':' + otp, secret);
    var otpRecord = {
      digest: digest,
      attempts: 0,
      issuedAt: nowMs,
      expiresAt: nowMs + TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS * 1000,
    };

    cache.put(otpKey, JSON.stringify(otpRecord), TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS);

    try {
      MailApp.sendEmail({
        to: normalizedEmail,
        subject: 'Credence TA360 — Your Verification Code',
        body: [
          'Hello ' + matchedUser.name + ',',
          '',
          'Your Credence TA360 Recruiter Daily Performance Tracker verification code is:',
          '',
          '    ' + otp,
          '',
          'This one-time code expires in 5 minutes and can only be used once.',
          'If you did not request this sign-in code, you can safely ignore this email.',
        ].join('\n'),
      });
    } catch (mailErr) {
      cache.remove(otpKey);
      throw trackerError_(
        'EMAIL_DELIVERY_FAILED',
        'Unable to deliver verification email. Check Apps Script MailApp authorization and try again.'
      );
    }

    recentRequests.push(nowMs);
    cache.put(
      cooldownKey,
      '1',
      TRACKER_AUTH_CONFIG.OTP_COOLDOWN_SECONDS
    );
    cache.put(
      windowKey,
      JSON.stringify(recentRequests),
      TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS
    );

    return {
      email: normalizedEmail,
      expiresInSeconds: TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS,
      cooldownSeconds: TRACKER_AUTH_CONFIG.OTP_COOLDOWN_SECONDS,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerAuthVerifyOtp_(body) {
  var normalizedEmail = normalizeEmail_(body && body.email);
  var otp = body && body.otp != null ? String(body.otp).trim() : '';

  if (!isValidEmail_(normalizedEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter a valid work email address.');
  }
  if (!/^\d{6}$/.test(otp)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter the 6-digit numeric verification code.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var cache = CacheService.getScriptCache();
    var emailHash = emailCacheKeyPart_(normalizedEmail);
    var lockKey = 'otp_lock_' + emailHash;
    var otpKey = 'otp_val_' + emailHash;

    if (cache.get(lockKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many incorrect verification attempts. Please wait 15 minutes before trying again.'
      );
    }

    var rawOtpRecord = cache.get(otpKey);
    if (!rawOtpRecord) {
      throw trackerError_(
        'OTP_EXPIRED',
        'Verification code has expired or was not requested. Request a new code.'
      );
    }

    var otpRecord;
    try {
      otpRecord = JSON.parse(rawOtpRecord);
    } catch (parseErr) {
      cache.remove(otpKey);
      throw trackerError_('OTP_EXPIRED', 'Verification code is no longer valid. Request a new code.');
    }

    var nowMs = Date.now();
    if (!otpRecord || !otpRecord.digest || nowMs > Number(otpRecord.expiresAt || 0)) {
      cache.remove(otpKey);
      throw trackerError_(
        'OTP_EXPIRED',
        'Verification code has expired after 5 minutes. Request a new code.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedUser = findUserByEmail_(users, normalizedEmail);

    if (!matchedUser) {
      cache.remove(otpKey);
      throw trackerError_(
        'NOT_AUTHORIZED',
        'This email address is not registered. Contact an Admin.'
      );
    }
    if (matchedUser.status !== 'Active') {
      cache.remove(otpKey);
      throw trackerError_(
        'USER_DISABLED',
        'Your account is currently Inactive. Contact an Admin.'
      );
    }

    var secret = getAuthHmacSecret_();
    var candidateDigest = hmacSha256Base64Url_(normalizedEmail + ':' + otp, secret);
    if (!constantTimeEquals_(candidateDigest, String(otpRecord.digest))) {
      var nextAttempts = (parseInt(otpRecord.attempts, 10) || 0) + 1;
      if (nextAttempts >= TRACKER_AUTH_CONFIG.OTP_MAX_VERIFY_ATTEMPTS) {
        cache.remove(otpKey);
        cache.put(lockKey, '1', TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS);
        throw trackerError_(
          'RATE_LIMITED',
          'Maximum verification attempts exceeded. Code invalidated; wait 15 minutes to try again.'
        );
      }

      otpRecord.attempts = nextAttempts;
      var remainingTtl = Math.max(
        1,
        Math.ceil((Number(otpRecord.expiresAt) - nowMs) / 1000)
      );
      cache.put(otpKey, JSON.stringify(otpRecord), remainingTtl);

      var attemptsLeft = TRACKER_AUTH_CONFIG.OTP_MAX_VERIFY_ATTEMPTS - nextAttempts;
      throw trackerError_(
        'OTP_INVALID',
        'Invalid verification code. ' + attemptsLeft + ' attempt(s) remaining.'
      );
    }

    // Single-use enforcement: delete OTP immediately before issuing session token
    cache.remove(otpKey);

    var issued = mintSessionToken_(matchedUser, secret);
    return {
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        id: matchedUser.userId,
        name: matchedUser.name,
        email: matchedUser.email,
        role: matchedUser.role,
      },
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerAuthMe_(body) {
  var auth = authorizeTracker_(body, ['Admin', 'Recruiter']);
  return {
    expiresAt: auth.expiresAt,
    user: {
      id: auth.userId,
      name: auth.name,
      email: auth.email,
      role: auth.role,
    },
  };
}

function handleTrackerAuthLogout_(body) {
  var token = body && body.token ? String(body.token).trim() : '';
  if (!token) {
    return { loggedOut: true };
  }

  try {
    var payload = verifySignedTokenSignature_(token, getAuthHmacSecret_());
    if (payload && payload.jti) {
      var jti = String(payload.jti);
      var expMs = Number(payload.exp || 0);
      var remainingSeconds = Math.ceil((expMs - Date.now()) / 1000);
      if (remainingSeconds > 0) {
        var ttlSeconds = Math.min(21600, Math.max(60, remainingSeconds));
        CacheService.getScriptCache().put('revoked_jti_' + jti, '1', ttlSeconds);
        // CacheService caps TTL at 6h; persist JTIs with >6h remaining so logout holds for the full 8h window.
        if (remainingSeconds > 21600) {
          recordDurableRevokedJti_(jti, expMs);
        }
      }
    }
  } catch (err) {
    // Token already invalid or expired; sign-out still succeeds cleanly
  }

  return { loggedOut: true };
}

function recordDurableRevokedJti_(jti, expiresAtMs) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var nowMs = Date.now();
    var map = {};
    var raw = props.getProperty('REVOKED_JTI_MAP');
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          var keys = Object.keys(parsed);
          for (var i = 0; i < keys.length; i++) {
            if (Number(parsed[keys[i]]) > nowMs) {
              map[keys[i]] = Number(parsed[keys[i]]);
            }
          }
        }
      } catch (e) {
        map = {};
      }
    }
    map[String(jti)] = Number(expiresAtMs);
    props.setProperty('REVOKED_JTI_MAP', JSON.stringify(map));
  } finally {
    lock.releaseLock();
  }
}

function isTokenRevoked_(jti) {
  var cleanJti = String(jti || '');
  if (!cleanJti) return true;
  if (CacheService.getScriptCache().get('revoked_jti_' + cleanJti)) {
    return true;
  }
  var raw = PropertiesService.getScriptProperties().getProperty('REVOKED_JTI_MAP');
  if (!raw) return false;
  try {
    var parsed = JSON.parse(raw);
    return Boolean(parsed && Number(parsed[cleanJti]) > Date.now());
  } catch (e) {
    return false;
  }
}

function authorizeTracker_(body, allowedRoles) {
  var token = body && body.token ? String(body.token).trim() : '';
  if (!token) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required. Sign in with your work email.');
  }

  var secret = getAuthHmacSecret_();
  var payload = verifySignedTokenSignature_(token, secret);

  var nowMs = Date.now();
  if (!payload || !payload.exp || nowMs >= Number(payload.exp)) {
    throw trackerError_('SESSION_EXPIRED', 'Your session has expired. Sign in again.');
  }

  if (!payload.jti || isTokenRevoked_(payload.jti)) {
    throw trackerError_('SESSION_REVOKED', 'Your session is no longer active. Sign in again.');
  }

  var ss = getTrackerSpreadsheet_();
  var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  var users = readUsersRows_(usersSheet);

  var matchedUser = null;
  for (var i = 0; i < users.length; i++) {
    if (
      users[i].userId === payload.uid &&
      users[i].email.toLowerCase() === String(payload.email || '').toLowerCase()
    ) {
      matchedUser = users[i];
      break;
    }
  }

  if (!matchedUser) {
    throw trackerError_('UNAUTHORIZED', 'Account no longer exists. Sign in again.');
  }
  if (matchedUser.status !== 'Active') {
    throw trackerError_('USER_DISABLED', 'Your account is Inactive. Contact an Admin.');
  }

  if (allowedRoles && allowedRoles.length > 0 && allowedRoles.indexOf(matchedUser.role) === -1) {
    throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
  }

  return {
    userId: matchedUser.userId,
    name: matchedUser.name,
    email: matchedUser.email,
    role: matchedUser.role,
    jti: String(payload.jti),
    expiresAt: Number(payload.exp),
  };
}

/* -------------------------------------------------------------------------- */
/*                                Action Handlers                             */
/* -------------------------------------------------------------------------- */

function handleTrackerGetState_(auth) {
  var fullState = readAllTrackerState_();
  if (auth && auth.role === 'Recruiter') {
    return scopeStateForRecruiter_(fullState, auth.userId);
  }
  return fullState;
}

function handleTrackerUpsertUser_(input) {
  if (!input || !input.name || !input.email) {
    throw trackerError_('VALIDATION_ERROR', 'User name and email are required.');
  }

  var normalizedEmail = normalizeEmail_(input.email);
  if (!isValidEmail_(normalizedEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter a valid work email address.');
  }

  var role = String(input.role || 'Recruiter').trim();
  if (role !== 'Admin' && role !== 'Recruiter') {
    throw trackerError_('VALIDATION_ERROR', 'Role must be Admin or Recruiter.');
  }

  var status = String(input.status || 'Active').trim();
  if (status !== 'Active' && status !== 'Inactive') {
    throw trackerError_('VALIDATION_ERROR', 'Status must be Active or Inactive.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    ensureDefaultAdminSeed_(ss);

    var now = new Date().toISOString();
    var cleanName = String(input.name).trim();
    var requestedId = input.userId ? String(input.userId).trim() : '';

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingUserId = '';
    var existingCreatedAt = now;
    var activeAdminsExcludingTarget = 0;

    for (var r = 1; r < values.length; r++) {
      var rowUserId = String(values[r][0] || '').trim();
      var rowEmail = unescapeCell_(values[r][2]).toLowerCase();
      var rowRole = String(values[r][3] || '').trim();
      var rowStatus = String(values[r][4] || '').trim();
      var isMatch = (requestedId && rowUserId === requestedId) || rowEmail === normalizedEmail;

      if (isMatch && targetRowIndex === -1) {
        targetRowIndex = r + 1;
        existingUserId = rowUserId;
        existingCreatedAt = normalizeTimestamp_(values[r][5]) || now;
      } else if (rowUserId && rowRole === 'Admin' && rowStatus === 'Active') {
        activeAdminsExcludingTarget += 1;
      }
    }

    if (
      targetRowIndex > 0 &&
      activeAdminsExcludingTarget === 0 &&
      (role !== 'Admin' || status !== 'Active')
    ) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'At least one Active Admin account must remain in the system.'
      );
    }

    var finalUserId = existingUserId || requestedId || generateTrackerId_('USR');
    var rowData = [
      finalUserId,
      sanitizeCell_(cleanName),
      sanitizeCell_(normalizedEmail),
      role,
      status,
      existingCreatedAt,
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    var savedUser = {
      userId: finalUserId,
      name: cleanName,
      email: normalizedEmail,
      role: role,
      status: status,
      createdAt: existingCreatedAt,
    };

    return {
      user: savedUser,
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerUpsertRequirement_(input) {
  if (!input || !input.jobTitle || !input.department || !input.location) {
    throw trackerError_('VALIDATION_ERROR', 'Job title, department, and location are required.');
  }

  var priority = String(input.priority || 'Medium').trim();
  if (priority !== 'High' && priority !== 'Medium' && priority !== 'Low') {
    priority = 'Medium';
  }

  var status = String(input.status || 'Open').trim();
  if (status !== 'Open' && status !== 'On Hold' && status !== 'Closed') {
    status = 'Open';
  }

  var recruiterIds = Array.isArray(input.assignedRecruiterIds)
    ? input.assignedRecruiterIds
        .map(function (id) {
          return String(id).trim();
        })
        .filter(Boolean)
    : [];

  var openings = Math.max(1, parseInt(input.openings, 10) || 1);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );

    var now = new Date().toISOString();
    var requestedId = input.requirementId ? String(input.requirementId).trim() : '';

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingCreatedAt = now;
    var existingCompanyName = '';
    var existingExperience = '';
    var existingSkills = '';
    var existingJobDescription = '';
    var existingJdSource = '';

    if (requestedId) {
      for (var r = 1; r < values.length; r++) {
        if (String(values[r][0] || '').trim() === requestedId) {
          targetRowIndex = r + 1;
          existingCreatedAt = normalizeTimestamp_(values[r][8]) || now;
          existingCompanyName = unescapeCell_(values[r][10]);
          existingExperience = unescapeCell_(values[r][11]);
          existingSkills = unescapeCell_(values[r][12]);
          existingJobDescription = unescapeCell_(values[r][13]);
          existingJdSource = normalizeJdSource_(values[r][14]);
          break;
        }
      }
    }

    var finalReqId = requestedId || generateTrackerId_('REQ');
    var cleanTitle = String(input.jobTitle).trim();
    var cleanDept = String(input.department).trim();
    var cleanLocation = String(input.location).trim();

    var cleanCompanyName =
      input.companyName !== undefined
        ? String(input.companyName == null ? '' : input.companyName).trim()
        : existingCompanyName;
    var cleanExperience =
      input.experience !== undefined
        ? String(input.experience == null ? '' : input.experience).trim()
        : existingExperience;
    var cleanSkills =
      input.skills !== undefined
        ? String(input.skills == null ? '' : input.skills).trim()
        : existingSkills;
    var cleanJobDescription =
      input.jobDescription !== undefined
        ? String(input.jobDescription == null ? '' : input.jobDescription).trim()
        : existingJobDescription;

    if (cleanJobDescription.length > 45000) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Job Description exceeds the 45,000-character limit for Google Sheets storage.'
      );
    }

    var cleanJdSource =
      input.jdSource !== undefined
        ? normalizeJdSource_(input.jdSource)
        : existingJdSource;
    if (!cleanJobDescription) {
      cleanJdSource = '';
    } else if (!cleanJdSource) {
      cleanJdSource = 'Manual';
    }

    var rowData = [
      finalReqId,
      sanitizeCell_(cleanTitle),
      sanitizeCell_(cleanDept),
      sanitizeCell_(cleanLocation),
      openings,
      recruiterIds.join(','),
      priority,
      status,
      existingCreatedAt,
      now,
      sanitizeCell_(cleanCompanyName),
      sanitizeCell_(cleanExperience),
      sanitizeCell_(cleanSkills),
      sanitizeCell_(cleanJobDescription),
      cleanJdSource,
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    var savedRequirement = {
      requirementId: finalReqId,
      jobTitle: cleanTitle,
      department: cleanDept,
      location: cleanLocation,
      openings: openings,
      assignedRecruiterIds: recruiterIds,
      priority: priority,
      status: status,
      createdAt: existingCreatedAt,
      updatedAt: now,
      companyName: cleanCompanyName,
      experience: cleanExperience,
      skills: cleanSkills,
      jobDescription: cleanJobDescription,
      jdSource: cleanJdSource,
    };

    return {
      requirement: savedRequirement,
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerDeleteRequirement_(input) {
  var reqId = '';
  if (typeof input === 'string') {
    reqId = input.trim();
  } else if (input && typeof input === 'object') {
    reqId = String(
      input.requirementId != null
        ? input.requirementId
        : input.requirement && input.requirement.requirementId != null
          ? input.requirement.requirementId
          : ''
    ).trim();
  }

  if (!reqId) {
    throw trackerError_('VALIDATION_ERROR', 'requirementId is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '').trim() === reqId) {
        targetRowIndex = r + 1;
        break;
      }
    }

    if (targetRowIndex < 2) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + reqId);
    }

    // Delete only the targeted row in Requirements; preserve Profile_Submissions,
    // Profile_Stage_History, Daily_Submissions, Targets, and Drive resumes intact.
    sheet.deleteRow(targetRowIndex);
    if (
      typeof SpreadsheetApp !== 'undefined' &&
      SpreadsheetApp &&
      typeof SpreadsheetApp.flush === 'function'
    ) {
      SpreadsheetApp.flush();
    }

    return {
      deleted: true,
      requirementId: reqId,
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerGenerateJd_(input) {
  var jobTitle = String((input && input.jobTitle) || '').trim().slice(0, 160);
  var companyName = String((input && input.companyName) || '').trim().slice(0, 160);
  var location = String((input && input.location) || '').trim().slice(0, 160);
  var experience = String((input && input.experience) || '').trim().slice(0, 120);
  var skills = String((input && input.skills) || '').trim().slice(0, 600);
  var department = String((input && input.department) || '').trim().slice(0, 120);
  var previousJd = String((input && input.previousJd) || '').trim().slice(0, 4000);

  if (!jobTitle || !companyName || !location || !experience || !skills) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Job Title, Company Name, Location, Experience, and Skills are required to generate a Job Description.'
    );
  }

  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey || !String(apiKey).trim()) {
    throw trackerError_(
      'GEMINI_NOT_CONFIGURED',
      'AI JD generation is not configured on Apps Script. Run via the server API or add GEMINI_API_KEY to Apps Script Script Properties.'
    );
  }

  var model = String(props.getProperty('GEMINI_MODEL') || 'gemini-2.5-flash').trim();
  var promptLines = [
    'Write a clear, structured, ready-to-publish Job Description in plain text with clean section headings and bullet points (no Markdown asterisks or code fences).',
    'Role Details:',
    '- Job Title: ' + jobTitle,
    '- Company Name: ' + companyName,
    '- Location: ' + location,
    '- Experience Required: ' + experience,
    '- Key Skills: ' + skills,
  ];
  if (department) {
    promptLines.push('- Department: ' + department);
  }
  if (previousJd) {
    promptLines.push(
      'Provide a fresh, improved alternative version distinct from the previous draft.'
    );
  }
  promptLines.push(
    'Include sections: Role Summary, Key Responsibilities, Required Skills & Experience, and About the Role / Work Location.'
  );

  var response = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': String(apiKey).trim(),
      },
      payload: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: promptLines.join('\n') }],
          },
        ],
      }),
      muteHttpExceptions: true,
    }
  );

  var statusCode = response.getResponseCode();
  var rawText = response.getContentText();
  var parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw trackerError_('AI_GENERATION_FAILED', 'Unexpected response from Gemini API.');
  }

  if (statusCode < 200 || statusCode >= 300) {
    var apiErrMsg =
      parsed && parsed.error && parsed.error.message
        ? parsed.error.message
        : 'Gemini API request failed (' + statusCode + ').';
    throw trackerError_('AI_GENERATION_FAILED', apiErrMsg);
  }

  var candidateText = '';
  if (
    parsed &&
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    Array.isArray(parsed.candidates[0].content.parts)
  ) {
    candidateText = parsed.candidates[0].content.parts
      .map(function (part) {
        return part && part.text ? String(part.text) : '';
      })
      .join('\n')
      .trim();
  }

  if (!candidateText) {
    throw trackerError_('AI_GENERATION_FAILED', 'Gemini returned an empty Job Description.');
  }

  return {
    jobDescription: candidateText,
  };
}

function handleTrackerSetDailyTarget_(input, auth) {
  if (!input || !input.targetDate || !input.recruiterId || !input.requirementId) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'targetDate, recruiterId, and requirementId are required.'
    );
  }

  var targetDate = normalizeIsoDate_(input.targetDate);
  var recruiterId = String(input.recruiterId).trim();
  var requirementId = String(input.requirementId).trim();
  var dailyTarget = Math.max(0, parseInt(input.dailyTarget, 10) || 0);
  var updatedBy = auth && auth.name ? auth.name : String(input.updatedBy || 'Admin').trim();

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedRecruiter = null;
    for (var uIdx = 0; uIdx < users.length; uIdx++) {
      if (users[uIdx].userId === recruiterId) {
        matchedRecruiter = users[uIdx];
        break;
      }
    }
    if (!matchedRecruiter) {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter does not exist.');
    }
    if (matchedRecruiter.role !== 'Recruiter') {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Daily targets can only be assigned to Recruiter accounts.'
      );
    }
    if (matchedRecruiter.status !== 'Active') {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter account is Inactive.');
    }

    var reqSheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );
    var requirements = readRequirementsRows_(reqSheet);
    var matchedRequirement = null;
    for (var qIdx = 0; qIdx < requirements.length; qIdx++) {
      if (requirements[qIdx].requirementId === requirementId) {
        matchedRequirement = requirements[qIdx];
        break;
      }
    }
    if (!matchedRequirement) {
      throw trackerError_('VALIDATION_ERROR', 'Selected requirement does not exist.');
    }
    if (matchedRequirement.status !== 'Open') {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Daily targets can only be set for Open requirements.'
      );
    }
    if (matchedRequirement.assignedRecruiterIds.indexOf(recruiterId) === -1) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Selected recruiter is not assigned to this requirement.'
      );
    }

    var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
    var now = new Date().toISOString();

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingTargetId = '';

    for (var r = 1; r < values.length; r++) {
      var rowDate = normalizeIsoDate_(values[r][1]);
      var rowRecruiter = String(values[r][2] || '').trim();
      var rowReq = String(values[r][3] || '').trim();

      if (rowDate === targetDate && rowRecruiter === recruiterId && rowReq === requirementId) {
        targetRowIndex = r + 1;
        existingTargetId = String(values[r][0] || '').trim();
        break;
      }
    }

    var finalTargetId =
      existingTargetId ||
      (input.targetId ? String(input.targetId).trim() : '') ||
      generateTrackerId_('TGT');

    var rowData = [
      finalTargetId,
      targetDate,
      recruiterId,
      requirementId,
      dailyTarget,
      sanitizeCell_(updatedBy),
      now,
    ];

    if (targetRowIndex > 0) {
      var editRange = sheet.getRange(targetRowIndex, 1, 1, rowData.length);
      sheet.getRange(targetRowIndex, 2).setNumberFormat('@');
      editRange.setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
      sheet.getRange(sheet.getLastRow(), 2).setNumberFormat('@');
    }

    return {
      target: {
        targetId: finalTargetId,
        targetDate: targetDate,
        recruiterId: recruiterId,
        requirementId: requirementId,
        dailyTarget: dailyTarget,
        updatedBy: updatedBy,
        updatedAt: now,
      },
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                       Monthly Recruiter Target Handlers                    */
/* -------------------------------------------------------------------------- */

function parsePositiveWholeNumber_(val, fieldLabel) {
  if (val === null || val === undefined || String(val).trim() === '') {
    throw trackerError_('VALIDATION_ERROR', fieldLabel + ' is required.');
  }
  var num = Number(val);
  if (!isFinite(num) || Math.floor(num) !== num || num < 1) {
    throw trackerError_(
      'VALIDATION_ERROR',
      fieldLabel + ' must be a positive whole number.'
    );
  }
  return num;
}

function parseMonthInt_(val) {
  var num = Number(val);
  if (!isFinite(num) || Math.floor(num) !== num || num < 1 || num > 12) {
    throw trackerError_('VALIDATION_ERROR', 'targetMonth must be an integer between 1 and 12.');
  }
  return num;
}

function parseYearInt_(val) {
  var num = Number(val);
  if (!isFinite(num) || Math.floor(num) !== num || num < 2020 || num > 2100) {
    throw trackerError_('VALIDATION_ERROR', 'targetYear must be a valid year between 2020 and 2100.');
  }
  return num;
}

function handleTrackerSetMonthlyTarget_(input, auth) {
  if (!input || !input.recruiterId) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'recruiterId, targetMonth, targetYear, and monthlyTarget are required.'
    );
  }

  var recruiterId = String(input.recruiterId).trim();
  var targetMonth = parseMonthInt_(input.targetMonth);
  var targetYear = parseYearInt_(input.targetYear);
  var monthlyTarget = parsePositiveWholeNumber_(input.monthlyTarget, 'Monthly target');
  var createOnly = input.createOnly === true;
  var updatedBy = auth && auth.name ? auth.name : String(input.updatedBy || 'Admin').trim();

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedRecruiter = null;
    for (var uIdx = 0; uIdx < users.length; uIdx++) {
      if (users[uIdx].userId === recruiterId) {
        matchedRecruiter = users[uIdx];
        break;
      }
    }
    if (!matchedRecruiter) {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter does not exist.');
    }
    if (matchedRecruiter.role !== 'Recruiter') {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Monthly targets can only be assigned to Recruiter accounts.'
      );
    }
    if (matchedRecruiter.status !== 'Active') {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter account is Inactive.');
    }

    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
      TRACKER_HEADERS.MONTHLY_TARGETS
    );
    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingTargetId = '';
    var existingCreatedAt = '';

    for (var r = 1; r < values.length; r++) {
      var rowRecruiter = String(values[r][1] || '').trim();
      var rowMonth = parseInt(values[r][2], 10);
      var rowYear = parseInt(values[r][3], 10);
      if (
        rowRecruiter === recruiterId &&
        rowMonth === targetMonth &&
        rowYear === targetYear
      ) {
        targetRowIndex = r + 1;
        existingTargetId = String(values[r][0] || '').trim();
        existingCreatedAt = normalizeTimestamp_(values[r][5]);
        break;
      }
    }

    if (targetRowIndex > 0 && createOnly) {
      throw trackerError_(
        'DUPLICATE_TARGET',
        'A monthly target already exists for this recruiter and month/year. Edit the existing target instead.'
      );
    }

    var now = new Date().toISOString();
    var finalTargetId = existingTargetId || generateTrackerId_('MTG');
    var finalCreatedAt = existingCreatedAt || now;

    var rowData = [
      finalTargetId,
      recruiterId,
      targetMonth,
      targetYear,
      monthlyTarget,
      finalCreatedAt,
      now,
      sanitizeCell_(updatedBy),
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    return {
      monthlyTarget: {
        targetId: finalTargetId,
        recruiterId: recruiterId,
        targetMonth: targetMonth,
        targetYear: targetYear,
        monthlyTarget: monthlyTarget,
        createdAt: finalCreatedAt,
        updatedAt: now,
        updatedBy: updatedBy,
      },
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerUpdateMonthlyTarget_(input, auth) {
  if (!input || !input.targetId) {
    throw trackerError_('VALIDATION_ERROR', 'targetId is required to update a monthly target.');
  }

  var requestedTargetId = String(input.targetId).trim();
  var monthlyTarget = parsePositiveWholeNumber_(input.monthlyTarget, 'Monthly target');
  var updatedBy = auth && auth.name ? auth.name : String(input.updatedBy || 'Admin').trim();

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
      TRACKER_HEADERS.MONTHLY_TARGETS
    );
    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingRecruiterId = '';
    var existingMonth = 0;
    var existingYear = 0;
    var existingCreatedAt = '';

    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '').trim() === requestedTargetId) {
        targetRowIndex = r + 1;
        existingRecruiterId = String(values[r][1] || '').trim();
        existingMonth = parseInt(values[r][2], 10);
        existingYear = parseInt(values[r][3], 10);
        existingCreatedAt = normalizeTimestamp_(values[r][5]);
        break;
      }
    }

    if (targetRowIndex === -1) {
      throw trackerError_('NOT_FOUND', 'Monthly target record not found.');
    }

    var finalRecruiterId = input.recruiterId
      ? String(input.recruiterId).trim()
      : existingRecruiterId;
    var finalMonth = input.targetMonth !== undefined
      ? parseMonthInt_(input.targetMonth)
      : existingMonth;
    var finalYear = input.targetYear !== undefined
      ? parseYearInt_(input.targetYear)
      : existingYear;

    if (finalRecruiterId !== existingRecruiterId) {
      var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
      var users = readUsersRows_(usersSheet);
      var matchedRecruiter = null;
      for (var uIdx = 0; uIdx < users.length; uIdx++) {
        if (users[uIdx].userId === finalRecruiterId) {
          matchedRecruiter = users[uIdx];
          break;
        }
      }
      if (!matchedRecruiter || matchedRecruiter.role !== 'Recruiter' || matchedRecruiter.status !== 'Active') {
        throw trackerError_(
          'VALIDATION_ERROR',
          'Selected recruiter must be an Active Recruiter account.'
        );
      }
    }

    // Prevent duplicate record for (recruiterId, targetMonth, targetYear)
    for (var c = 1; c < values.length; c++) {
      var rowId = String(values[c][0] || '').trim();
      if (!rowId || rowId === requestedTargetId) continue;
      if (
        String(values[c][1] || '').trim() === finalRecruiterId &&
        parseInt(values[c][2], 10) === finalMonth &&
        parseInt(values[c][3], 10) === finalYear
      ) {
        throw trackerError_(
          'DUPLICATE_TARGET',
          'Another monthly target already exists for this recruiter and month/year.'
        );
      }
    }

    var now = new Date().toISOString();
    var finalCreatedAt = existingCreatedAt || now;
    var rowData = [
      requestedTargetId,
      finalRecruiterId,
      finalMonth,
      finalYear,
      monthlyTarget,
      finalCreatedAt,
      now,
      sanitizeCell_(updatedBy),
    ];

    sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);

    return {
      monthlyTarget: {
        targetId: requestedTargetId,
        recruiterId: finalRecruiterId,
        targetMonth: finalMonth,
        targetYear: finalYear,
        monthlyTarget: monthlyTarget,
        createdAt: finalCreatedAt,
        updatedAt: now,
        updatedBy: updatedBy,
      },
      state: readAllTrackerState_(),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerGetMonthlyTargets_(filters, auth) {
  var requestedRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';
  if (auth && auth.role === 'Recruiter') {
    if (requestedRecruiterId && requestedRecruiterId !== auth.userId) {
      throw trackerError_(
        'FORBIDDEN',
        'Recruiters can only view their own monthly targets.'
      );
    }
    requestedRecruiterId = auth.userId;
  }

  var filterMonth =
    filters && filters.targetMonth !== undefined && filters.targetMonth !== null && String(filters.targetMonth).trim() !== ''
      ? parseMonthInt_(filters.targetMonth)
      : null;
  var filterYear =
    filters && filters.targetYear !== undefined && filters.targetYear !== null && String(filters.targetYear).trim() !== ''
      ? parseYearInt_(filters.targetYear)
      : null;

  var ss = getTrackerSpreadsheet_();
  var sheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  var rows = readMonthlyTargetsRows_(sheet);

  var filtered = rows.filter(function (row) {
    if (requestedRecruiterId && row.recruiterId !== requestedRecruiterId) return false;
    if (filterMonth !== null && row.targetMonth !== filterMonth) return false;
    if (filterYear !== null && row.targetYear !== filterYear) return false;
    return true;
  });

  return {
    monthlyTargets: filtered,
  };
}

function handleTrackerGetRecruiterMonthlyPerformance_(input, auth) {
  var requestedRecruiterId = input && input.recruiterId ? String(input.recruiterId).trim() : '';
  if (auth && auth.role === 'Recruiter') {
    if (requestedRecruiterId && requestedRecruiterId !== auth.userId) {
      throw trackerError_(
        'FORBIDDEN',
        'Recruiters can only view their own monthly performance.'
      );
    }
    requestedRecruiterId = auth.userId;
  }

  if (!requestedRecruiterId) {
    throw trackerError_('VALIDATION_ERROR', 'recruiterId is required.');
  }

  var targetMonth = parseMonthInt_(input.targetMonth);
  var targetYear = parseYearInt_(input.targetYear);
  var monthPrefix =
    String(targetYear) + '-' + ('00' + String(targetMonth)).slice(-2);

  var ss = getTrackerSpreadsheet_();
  var mtSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  var subSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.SUBMISSIONS,
    TRACKER_HEADERS.SUBMISSIONS
  );

  var monthlyTargets = readMonthlyTargetsRows_(mtSheet);
  var matchedTarget = null;
  for (var i = 0; i < monthlyTargets.length; i++) {
    var row = monthlyTargets[i];
    if (
      row.recruiterId === requestedRecruiterId &&
      row.targetMonth === targetMonth &&
      row.targetYear === targetYear
    ) {
      if (!matchedTarget || row.updatedAt >= matchedTarget.updatedAt) {
        matchedTarget = row;
      }
    }
  }

  var dedupedSubmissions = dedupeSubmissionsServer_(readSubmissionsRows_(subSheet));
  var actualSubmitted = 0;
  for (var s = 0; s < dedupedSubmissions.length; s++) {
    var sub = dedupedSubmissions[s];
    if (
      sub.recruiterId === requestedRecruiterId &&
      sub.submissionDate.indexOf(monthPrefix) === 0
    ) {
      actualSubmitted += Math.max(0, sub.profilesSubmitted);
    }
  }

  var hasTarget = Boolean(matchedTarget);
  var monthlyTargetValue = hasTarget ? matchedTarget.monthlyTarget : null;
  var remainingTarget = hasTarget ? Math.max(0, monthlyTargetValue - actualSubmitted) : 0;
  var achievementPct =
    hasTarget && monthlyTargetValue > 0
      ? Math.round((Math.max(0, actualSubmitted) / monthlyTargetValue) * 1000) / 10
      : 0;

  return {
    recruiterId: requestedRecruiterId,
    targetMonth: targetMonth,
    targetYear: targetYear,
    targetId: hasTarget ? matchedTarget.targetId : null,
    monthlyTarget: monthlyTargetValue,
    hasTarget: hasTarget,
    actualSubmitted: actualSubmitted,
    remainingTarget: remainingTarget,
    achievementPct: achievementPct,
    updatedAt: hasTarget ? matchedTarget.updatedAt : null,
    updatedBy: hasTarget ? matchedTarget.updatedBy : null,
  };
}

function handleTrackerUpsertSubmission_(input, auth) {
  if (!input || !input.submissionDate || !input.requirementId) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'submissionDate and requirementId are required.'
    );
  }

  var submissionDate = normalizeIsoDate_(input.submissionDate);
  var requestedRecruiterId = input.recruiterId ? String(input.recruiterId).trim() : '';
  var recruiterId = auth && auth.role === 'Recruiter' ? auth.userId : requestedRecruiterId;

  if (!recruiterId) {
    throw trackerError_('VALIDATION_ERROR', 'recruiterId is required.');
  }
  if (auth && auth.role === 'Recruiter' && requestedRecruiterId && requestedRecruiterId !== auth.userId) {
    throw trackerError_(
      'FORBIDDEN',
      'Recruiters can only update their own submission records.'
    );
  }

  var requirementId = String(input.requirementId).trim();
  var profilesSubmitted = Math.max(0, parseInt(input.profilesSubmitted, 10) || 0);
  var notes = input.notes ? String(input.notes).trim() : '';

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var reqSheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );

    if (auth && auth.role === 'Recruiter') {
      var requirements = readRequirementsRows_(reqSheet);
      var targetReq = null;
      for (var i = 0; i < requirements.length; i++) {
        if (requirements[i].requirementId === requirementId) {
          targetReq = requirements[i];
          break;
        }
      }

      if (!targetReq || targetReq.assignedRecruiterIds.indexOf(auth.userId) === -1) {
        throw trackerError_(
          'FORBIDDEN',
          'You can only submit profiles for requirements assigned to you.'
        );
      }
      if (targetReq.status !== 'Open') {
        throw trackerError_(
          'FORBIDDEN',
          'Submissions can only be updated while the requirement is Open.'
        );
      }
    }

    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.SUBMISSIONS,
      TRACKER_HEADERS.SUBMISSIONS
    );
    var now = new Date().toISOString();

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingSubmissionId = '';

    // Key uniqueness strictly by (submissionDate, recruiterId, requirementId)
    for (var r = 1; r < values.length; r++) {
      var rowDate = normalizeIsoDate_(values[r][1]);
      var rowRecruiter = String(values[r][2] || '').trim();
      var rowReq = String(values[r][3] || '').trim();

      if (
        rowDate === submissionDate &&
        rowRecruiter === recruiterId &&
        rowReq === requirementId
      ) {
        targetRowIndex = r + 1;
        existingSubmissionId = String(values[r][0] || '').trim();
        break;
      }
    }

    var finalSubmissionId =
      existingSubmissionId ||
      (input.submissionId ? String(input.submissionId).trim() : '') ||
      generateTrackerId_('SUB');

    var rowData = [
      finalSubmissionId,
      submissionDate,
      recruiterId,
      requirementId,
      profilesSubmitted,
      sanitizeCell_(notes),
      now,
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 2).setNumberFormat('@');
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
      sheet.getRange(sheet.getLastRow(), 2).setNumberFormat('@');
    }

    var nextState = readAllTrackerState_();
    if (auth && auth.role === 'Recruiter') {
      nextState = scopeStateForRecruiter_(nextState, auth.userId);
    }

    return {
      submission: {
        submissionId: finalSubmissionId,
        submissionDate: submissionDate,
        recruiterId: recruiterId,
        requirementId: requirementId,
        profilesSubmitted: profilesSubmitted,
        notes: notes,
        updatedAt: now,
      },
      state: nextState,
    };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                               Sheet Readers                                */
/* -------------------------------------------------------------------------- */

function readAllTrackerState_() {
  var ss = getTrackerSpreadsheet_();
  var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  ensureDefaultAdminSeed_(ss);

  var reqSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.REQUIREMENTS,
    TRACKER_HEADERS.REQUIREMENTS
  );
  var tgtSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
  var mtSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  var subSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.SUBMISSIONS,
    TRACKER_HEADERS.SUBMISSIONS
  );

  return {
    users: readUsersRows_(usersSheet),
    requirements: readRequirementsRows_(reqSheet),
    targets: readTargetsRows_(tgtSheet),
    monthlyTargets: readMonthlyTargetsRows_(mtSheet),
    submissions: readSubmissionsRows_(subSheet),
  };
}

function scopeStateForRecruiter_(fullState, recruiterId) {
  var assignedReqIds = {};
  var scopedRequirements = fullState.requirements.filter(function (req) {
    var assigned = req.assignedRecruiterIds.indexOf(recruiterId) !== -1;
    if (assigned) {
      assignedReqIds[req.requirementId] = true;
    }
    return assigned;
  });

  return {
    users: fullState.users.filter(function (u) {
      return u.userId === recruiterId;
    }),
    requirements: scopedRequirements,
    targets: fullState.targets.filter(function (t) {
      return t.recruiterId === recruiterId && assignedReqIds[t.requirementId];
    }),
    monthlyTargets: (fullState.monthlyTargets || []).filter(function (t) {
      return t.recruiterId === recruiterId;
    }),
    submissions: fullState.submissions.filter(function (s) {
      return s.recruiterId === recruiterId && assignedReqIds[s.requirementId];
    }),
  };
}

function readUsersRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var userId = String(values[r][0] || '').trim();
    if (!userId) continue;
    out.push({
      userId: userId,
      name: unescapeCell_(values[r][1]),
      email: unescapeCell_(values[r][2]).toLowerCase(),
      role: String(values[r][3] || 'Recruiter').trim(),
      status: String(values[r][4] || 'Active').trim(),
      createdAt: normalizeTimestamp_(values[r][5]),
    });
  }
  return out;
}

function readRequirementsRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var requirementId = String(values[r][0] || '').trim();
    if (!requirementId) continue;
    var rawIds = String(values[r][5] || '').trim();
    var assignedRecruiterIds = rawIds
      ? rawIds
          .split(',')
          .map(function (s) {
            return s.trim();
          })
          .filter(Boolean)
      : [];

    out.push({
      requirementId: requirementId,
      jobTitle: unescapeCell_(values[r][1]),
      department: unescapeCell_(values[r][2]),
      location: unescapeCell_(values[r][3]),
      openings: Math.max(1, parseInt(values[r][4], 10) || 1),
      assignedRecruiterIds: assignedRecruiterIds,
      priority: String(values[r][6] || 'Medium').trim(),
      status: String(values[r][7] || 'Open').trim(),
      createdAt: normalizeTimestamp_(values[r][8]),
      updatedAt: normalizeTimestamp_(values[r][9]),
      companyName: unescapeCell_(values[r][10]),
      experience: unescapeCell_(values[r][11]),
      skills: unescapeCell_(values[r][12]),
      jobDescription: unescapeCell_(values[r][13]),
      jdSource: normalizeJdSource_(values[r][14]),
    });
  }
  return out;
}

function readTargetsRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var targetId = String(values[r][0] || '').trim();
    if (!targetId) continue;
    out.push({
      targetId: targetId,
      targetDate: normalizeIsoDate_(values[r][1]),
      recruiterId: String(values[r][2] || '').trim(),
      requirementId: String(values[r][3] || '').trim(),
      dailyTarget: Math.max(0, parseInt(values[r][4], 10) || 0),
      updatedBy: unescapeCell_(values[r][5]),
      updatedAt: normalizeTimestamp_(values[r][6]),
    });
  }
  return out;
}

function readMonthlyTargetsRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var targetId = String(values[r][0] || '').trim();
    if (!targetId) continue;
    var targetMonth = parseInt(values[r][2], 10);
    var targetYear = parseInt(values[r][3], 10);
    var monthlyTarget = parseInt(values[r][4], 10);
    if (!isFinite(targetMonth) || targetMonth < 1 || targetMonth > 12) continue;
    if (!isFinite(targetYear) || targetYear < 2020 || targetYear > 2100) continue;
    if (!isFinite(monthlyTarget) || monthlyTarget < 1) continue;
    out.push({
      targetId: targetId,
      recruiterId: String(values[r][1] || '').trim(),
      targetMonth: targetMonth,
      targetYear: targetYear,
      monthlyTarget: monthlyTarget,
      createdAt: normalizeTimestamp_(values[r][5]),
      updatedAt: normalizeTimestamp_(values[r][6]),
      updatedBy: unescapeCell_(values[r][7]),
    });
  }
  return out;
}

function dedupeSubmissionsServer_(submissions) {
  var map = {};
  for (var i = 0; i < submissions.length; i++) {
    var s = submissions[i];
    var key = s.submissionDate + '::' + s.recruiterId + '::' + s.requirementId;
    if (!map[key] || s.updatedAt >= map[key].updatedAt) {
      map[key] = s;
    }
  }
  var out = [];
  for (var k in map) {
    if (Object.prototype.hasOwnProperty.call(map, k)) {
      out.push(map[k]);
    }
  }
  return out;
}

function readSubmissionsRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var submissionId = String(values[r][0] || '').trim();
    if (!submissionId) continue;
    out.push({
      submissionId: submissionId,
      submissionDate: normalizeIsoDate_(values[r][1]),
      recruiterId: String(values[r][2] || '').trim(),
      requirementId: String(values[r][3] || '').trim(),
      profilesSubmitted: Math.max(0, parseInt(values[r][4], 10) || 0),
      notes: unescapeCell_(values[r][5]),
      updatedAt: normalizeTimestamp_(values[r][6]),
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*                            Crypto & Token Helpers                          */
/* -------------------------------------------------------------------------- */

function getAuthHmacSecret_() {
  var props = PropertiesService.getScriptProperties();
  var existing = props.getProperty('AUTH_HMAC_SECRET');
  if (existing && String(existing).trim().length >= 32) {
    return String(existing).trim();
  }

  // Derive 256-bit secret from multiple Java SecureRandom UUIDs via SHA-256
  var entropy = [
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    new Date().toISOString(),
  ].join('|');
  var digestBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, entropy);
  var generated = Utilities.base64EncodeWebSafe(digestBytes).replace(/=+$/, '');
  props.setProperty('AUTH_HMAC_SECRET', generated);
  return generated;
}

function generateSecureOtp6_(secret) {
  // Rejection sampling eliminates modulo bias over 32-bit unsigned integers:
  // 4294000000 is the largest multiple of 1,000,000 <= 2^32.
  var MAX_UNBIASED = 4294000000;
  for (var attempt = 0; attempt < 32; attempt++) {
    var randomSeed = Utilities.getUuid() + ':' + Utilities.getUuid() + ':' + String(attempt);
    var bytes = Utilities.computeHmacSha256Signature(randomSeed, secret);
    for (var offset = 0; offset + 3 < bytes.length; offset += 4) {
      var uint32 =
        (((bytes[offset] & 0xff) << 24) |
          ((bytes[offset + 1] & 0xff) << 16) |
          ((bytes[offset + 2] & 0xff) << 8) |
          (bytes[offset + 3] & 0xff)) >>>
        0;
      if (uint32 < MAX_UNBIASED) {
        var codeNum = uint32 % 1000000;
        return ('000000' + String(codeNum)).slice(-6);
      }
    }
  }
  throw trackerError_('TRACKER_ERROR', 'Unable to generate verification code. Try again.');
}

function mintSessionToken_(user, secret) {
  var nowMs = Date.now();
  var expiresAt = nowMs + TRACKER_AUTH_CONFIG.SESSION_TTL_MS;
  var payload = {
    jti: Utilities.getUuid(),
    uid: user.userId,
    email: user.email,
    role: user.role,
    iat: nowMs,
    exp: expiresAt,
  };
  var payloadB64 = encodeBase64UrlString_(JSON.stringify(payload));
  var sigB64 = hmacSha256Base64Url_(payloadB64, secret);
  return {
    token: payloadB64 + '.' + sigB64,
    expiresAt: expiresAt,
  };
}

function verifySignedTokenSignature_(token, secret) {
  var parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw trackerError_('UNAUTHORIZED', 'Invalid session token.');
  }

  var expectedSig = hmacSha256Base64Url_(parts[0], secret);
  if (!constantTimeEquals_(parts[1], expectedSig)) {
    throw trackerError_('UNAUTHORIZED', 'Invalid session token signature.');
  }

  try {
    var jsonStr = decodeBase64UrlString_(parts[0]);
    return JSON.parse(jsonStr);
  } catch (err) {
    throw trackerError_('UNAUTHORIZED', 'Malformed session token.');
  }
}

function hmacSha256Base64Url_(message, secret) {
  var sigBytes = Utilities.computeHmacSha256Signature(String(message), String(secret));
  return Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, '');
}

function emailCacheKeyPart_(normalizedEmail) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, normalizedEmail);
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '').slice(0, 24);
}

function encodeBase64UrlString_(str) {
  var bytes = Utilities.newBlob(String(str)).getBytes();
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function decodeBase64UrlString_(b64url) {
  var bytes = Utilities.base64DecodeWebSafe(String(b64url));
  return Utilities.newBlob(bytes).getDataAsString();
}

function constantTimeEquals_(a, b) {
  var strA = String(a || '');
  var strB = String(b || '');
  var maxLen = Math.max(strA.length, strB.length);
  var diff = strA.length ^ strB.length;
  for (var i = 0; i < maxLen; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0 && maxLen > 0;
}

/* -------------------------------------------------------------------------- */
/*                                  Helpers                                   */
/* -------------------------------------------------------------------------- */

function getTrackerSpreadsheet_() {
  var propId = PropertiesService.getScriptProperties().getProperty('TRACKER_SHEET_ID');
  if (propId && String(propId).trim()) {
    return SpreadsheetApp.openById(String(propId).trim());
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    return active;
  }
  throw new Error(
    'TRACKER_SHEET_ID Script Property is not set and script is not container-bound to a spreadsheet.'
  );
}

function ensureTrackerSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  var existingCols = sheet.getLastColumn();
  if (existingCols < headers.length) {
    var missingHeaders = headers.slice(existingCols);
    sheet.getRange(1, existingCols + 1, 1, missingHeaders.length).setValues([missingHeaders]);
  }
  return sheet;
}

function ensureDefaultAdminSeed_(ss) {
  var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  if (sheet.getLastRow() <= 1) {
    var configuredEmail = PropertiesService.getScriptProperties().getProperty('INITIAL_ADMIN_EMAIL');
    var effectiveEmail = '';
    try {
      effectiveEmail = Session.getEffectiveUser().getEmail();
    } catch (err) {
      effectiveEmail = '';
    }
    var adminEmail = normalizeEmail_(configuredEmail || effectiveEmail || 'admin@credenceta360.local');
    if (!isValidEmail_(adminEmail)) {
      adminEmail = 'admin@credenceta360.local';
    }

    sheet.appendRow([
      'USR-ADMIN-01',
      'Recruitment Manager',
      sanitizeCell_(adminEmail),
      'Admin',
      'Active',
      new Date().toISOString(),
    ]);
  }
}

function findUserByEmail_(users, normalizedEmail) {
  for (var i = 0; i < users.length; i++) {
    if (users[i].email.toLowerCase() === normalizedEmail) {
      return users[i];
    }
  }
  return null;
}

function parseTimestampList_(raw) {
  if (!raw) return [];
  try {
    var arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter(function (v) {
          return typeof v === 'number' && isFinite(v);
        })
      : [];
  } catch (err) {
    return [];
  }
}

function normalizeEmail_(val) {
  return String(val == null ? '' : val).trim().toLowerCase();
}

function isValidEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function generateTrackerId_(prefix) {
  return prefix + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

function normalizeIsoDate_(val) {
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var str = String(val || '').trim();
  var match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : str;
}

function normalizeTimestamp_(val) {
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val || '').trim();
}

function normalizeJdSource_(val) {
  var str = String(val == null ? '' : val).trim();
  if (str === 'AI' || str === 'Manual') {
    return str;
  }
  return '';
}

function sanitizeCell_(val) {
  var str = String(val == null ? '' : val).trim();
  if (/^[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function unescapeCell_(val) {
  var str = String(val == null ? '' : val).trim();
  if (str.length > 1 && str.charAt(0) === "'" && /^[=+\-@]/.test(str.charAt(1))) {
    return str.slice(1);
  }
  return str;
}

function trackerError_(code, message) {
  var err = new Error(message);
  err.trackerCode = code;
  return err;
}

function trackerJsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}
