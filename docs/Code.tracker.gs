/**
 * Credence TA360 — Recruiter Daily Performance Tracker (Additive Apps Script Module)
 *
 * Security & Authentication Model:
 * - Passwordless Email OTP authentication for registered Tracker_Users only (no public self-registration).
 * - Cryptographically random 6-digit OTP via Java SecureRandom (`Utilities.getUuid()`) + HMAC-SHA256 whitening
 *   and unbiased rejection sampling.
 * - Delivered exclusively via Google Apps Script `MailApp.sendEmail`.
 * - OTP HMAC digests, 5-minute TTL, single-use state, request rate limits, and verification attempt lockouts
 *   are stored in `CacheService.getScriptCache()`. Durable per-JTI session revocation entries (`rev_jti_*`)
 *   are stored in `PropertiesService.getScriptProperties()` with fail-closed reads (never in Sheets or logs).
 * - HMAC-SHA256 signed session tokens verified on every `tracker.*` request alongside a live `Tracker_Users`
 *   lookup enforcing `status === 'Active'`, company status (`Active`), claim match (`cid`/`role`), and
 *   server-authoritative `SUPER_ADMIN` / `Admin` (Company Admin) / `Manager` / `Recruiter` RBAC.
 *
 * Integration Instructions:
 * 1. Paste this entire file into your existing Google Apps Script project as `Tracker.gs`.
 * 2. Open Project Settings > Script Properties and configure:
 *    - `GEMINI_API_KEY` (required for `tracker.generateJd` AI Job Description generation)
 *    - `GEMINI_MODEL` (optional; defaults to `gemini-2.5-flash`)
 *    - `TRACKER_SHEET_ID` (required only if script is not container-bound to the tracker spreadsheet)
 *    - `SUPER_ADMIN_EMAIL` (platform owner email used by one-time OTP bootstrap `prepareSuperAdminBootstrap_()`)
 *    - `INITIAL_ADMIN_EMAIL` (initial `COMP-DEFAULT` Company Admin seed email for fresh setups)
 *    - `AUTH_HMAC_SECRET` (optional; auto-generated on first run if omitted)
 * 3. Run `setupTrackerSheets()` once for fresh setups (for existing deployments follow `docs/PHASE1_MIGRATION_RUNBOOK.md`).
 * 4. Inside your existing `doPost(e)` in `Code.gs`, right after `var payload = JSON.parse(e.postData.contents);`, verify these two lines exist:
 *      var trackerResponse = dispatchTrackerAction_(payload);
 *      if (trackerResponse) return trackerResponse;
 * 5. Deploy > Manage deployments > Edit > New version > Deploy (using the same /exec URL).
 *
 * Existing doGet (companyDetails / Android) and default doPost (candidate registration A–N) remain untouched.
 */

var TRACKER_SHEET_NAMES = {
  COMPANIES: 'Tracker_Companies',
  PLATFORM_SETTINGS: 'Platform_Settings',
  USERS: 'Tracker_Users',
  REQUIREMENTS: 'Requirements',
  TARGETS: 'Daily_Targets',
  MONTHLY_TARGETS: 'Monthly_Targets',
  SUBMISSIONS: 'Daily_Submissions',
};

var TRACKER_HEADERS = {
  COMPANIES: [
    'companyId',
    'companyName',
    'status',
    'primaryAdminEmail',
    'domain',
    'notes',
    'createdAt',
    'updatedAt',
    'createdBy',
  ],
  PLATFORM_SETTINGS: [
    'settingKey',
    'settingValue',
    'description',
    'updatedAt',
    'updatedBy',
  ],
  USERS: [
    'userId',
    'name',
    'email',
    'role',
    'status',
    'createdAt',
    'companyId',
    'managerId',
    'updatedAt',
    'createdBy',
  ],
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
    'companyId',
  ],
  TARGETS: [
    'targetId',
    'targetDate',
    'recruiterId',
    'requirementId',
    'dailyTarget',
    'updatedBy',
    'updatedAt',
    'companyId',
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
    'companyId',
  ],
  SUBMISSIONS: [
    'submissionId',
    'submissionDate',
    'recruiterId',
    'requirementId',
    'profilesSubmitted',
    'notes',
    'updatedAt',
    'companyId',
  ],
};

var TRACKER_ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  RECRUITER: 'Recruiter',
};

var ALL_TRACKER_ROLES = ['SUPER_ADMIN', 'Admin', 'Manager', 'Recruiter'];
var PLATFORM_COMPANY_ID = 'PLATFORM';
var DEFAULT_COMPANY_ID = 'COMP-DEFAULT';
var DEFAULT_COMPANY_NAME = 'Default Organization';
var DEFAULT_SUPER_ADMIN_EMAIL = 'jacoban335@gmail.com';
var BOOTSTRAP_TTL_MS = 30 * 60 * 1000; // 30-minute one-time claim window

var TRACKER_AUTH_CONFIG = {
  OTP_TTL_SECONDS: 300, // 5 minutes
  OTP_COOLDOWN_SECONDS: 60, // 1 minute between resend requests
  OTP_WINDOW_SECONDS: 900, // 15-minute sliding window for rate limiting & lockout
  OTP_MAX_REQUESTS_PER_WINDOW: 3,
  OTP_MAX_VERIFY_ATTEMPTS: 5,
  SESSION_TTL_MS: 8 * 60 * 60 * 1000, // 8 hours (durable revocation beyond CacheService 21600s cap)
};

function getDisplayRoleLabel_(role) {
  if (role === TRACKER_ROLES.SUPER_ADMIN) return 'Super Admin';
  if (role === TRACKER_ROLES.ADMIN) return 'Company Admin';
  if (role === TRACKER_ROLES.MANAGER) return 'Manager';
  if (role === TRACKER_ROLES.RECRUITER) return 'Recruiter';
  return String(role || '');
}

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
    if (action === 'tracker.bootstrapSuperAdminRequestOtp') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerBootstrapSuperAdminRequestOtp_(body),
      });
    }
    if (action === 'tracker.bootstrapSuperAdminVerify') {
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerBootstrapSuperAdminVerify_(body),
      });
    }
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
      var getStateAuth = authorizeTracker_(body, ALL_TRACKER_ROLES);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetState_(getStateAuth, body),
      });
    }
    if (action === 'tracker.upsertUser') {
      var upsertUserAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertUser_(body.user || body, upsertUserAuth),
      });
    }
    if (action === 'tracker.upsertRequirement') {
      var upsertReqAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertRequirement_(body.requirement || body, upsertReqAuth),
      });
    }
    if (action === 'tracker.deleteRequirement') {
      var delReqAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerDeleteRequirement_(body, delReqAuth),
      });
    }
    if (action === 'tracker.generateJd') {
      authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGenerateJd_(body.input || body),
      });
    }
    if (action === 'tracker.setDailyTarget') {
      var targetAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetDailyTarget_(body.target || body, targetAuth),
      });
    }
    if (action === 'tracker.setMonthlyTarget') {
      var monthlyTargetAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetMonthlyTarget_(body.target || body, monthlyTargetAuth),
      });
    }
    if (action === 'tracker.updateMonthlyTarget') {
      var monthlyUpdateAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpdateMonthlyTarget_(body.target || body, monthlyUpdateAuth),
      });
    }
    if (action === 'tracker.getMonthlyTargets') {
      var getMonthlyAuth = authorizeTracker_(body, ALL_TRACKER_ROLES);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetMonthlyTargets_(body.filters || body, getMonthlyAuth),
      });
    }
    if (action === 'tracker.getRecruiterMonthlyPerformance') {
      var perfAuth = authorizeTracker_(body, ALL_TRACKER_ROLES);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGetRecruiterMonthlyPerformance_(body.input || body, perfAuth),
      });
    }
    if (action === 'tracker.upsertSubmission') {
      var subAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertSubmission_(body.submission || body, subAuth),
      });
    }
    if (action === 'tracker.company.list') {
      var compListAuth = authorizeTracker_(body, ALL_TRACKER_ROLES);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerCompanyList_(compListAuth),
      });
    }
    if (action === 'tracker.company.upsert') {
      var compUpsertAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerCompanyUpsert_(body.company || body, compUpsertAuth),
      });
    }
    if (action === 'tracker.settings.get') {
      var settingsGetAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSettingsGet_(settingsGetAuth),
      });
    }
    if (action === 'tracker.settings.upsert') {
      var settingsSetAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSettingsUpsert_(body.setting || body.settings || body, settingsSetAuth),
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
 * One-time manual helper to create tracker tabs, seed COMP-DEFAULT + initial Admin user
 * (never auto-seeding SUPER_ADMIN), and initialize AUTH_HMAC_SECRET in Script Properties.
 */
function setupPhase1TrackerSheets_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
  ensureTrackerSheet_(
    spreadsheet,
    TRACKER_SHEET_NAMES.PLATFORM_SETTINGS,
    TRACKER_HEADERS.PLATFORM_SETTINGS
  );
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
  ensureTrackerSheet_(
    spreadsheet,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.SUBMISSIONS, TRACKER_HEADERS.SUBMISSIONS);
  ensureDefaultCompanySeed_(spreadsheet);
  ensureDefaultAdminSeed_(spreadsheet);
  getAuthHmacSecret_();
}

function setupTrackerSheets() {
  var ss = getTrackerSpreadsheet_();
  setupPhase1TrackerSheets_(ss);
  if (typeof setupProfileSubmissionSheets_ === 'function') {
    setupProfileSubmissionSheets_(ss);
  }
  if (typeof setupOffersOnboardingSheets_ === 'function') {
    setupOffersOnboardingSheets_(ss);
  }
  if (typeof setupInterviewAutomationSheets_ === 'function') {
    setupInterviewAutomationSheets_(ss);
  }
}

/* -------------------------------------------------------------------------- */
/*                    Super Admin Bootstrap (One-Time + OTP)                  */
/* -------------------------------------------------------------------------- */

function getConfiguredSuperAdminEmail_() {
  var configured = PropertiesService.getScriptProperties().getProperty('SUPER_ADMIN_EMAIL');
  var clean = normalizeEmail_(configured || DEFAULT_SUPER_ADMIN_EMAIL);
  return isValidEmail_(clean) ? clean : DEFAULT_SUPER_ADMIN_EMAIL;
}

function readSuperAdminBootstrapState_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SUPER_ADMIN_BOOTSTRAP_STATE');
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    return null;
  }
}

function isVerifiedSuperAdminRow_(user) {
  if (!user || user.role !== TRACKER_ROLES.SUPER_ADMIN) {
    return false;
  }
  var props = PropertiesService.getScriptProperties();
  var bootstrapState = readSuperAdminBootstrapState_();
  var verifiedUserId = String(props.getProperty('SUPER_ADMIN_USER_ID') || '').trim();
  var expectedEmail = getConfiguredSuperAdminEmail_();

  return Boolean(
    bootstrapState &&
      bootstrapState.consumed === true &&
      verifiedUserId &&
      user.userId === verifiedUserId &&
      user.companyId === PLATFORM_COMPANY_ID &&
      normalizeEmail_(user.email) === expectedEmail
  );
}

/**
 * Manual one-time Apps Script setup helper run by the platform owner in the script editor.
 * Generates a short-lived single-use setup secret (stored only as an HMAC digest) and does
 * NOT grant SUPER_ADMIN privileges until Email OTP verification succeeds.
 */
function prepareSuperAdminBootstrap_(optEmail, optOptions) {
  var props = PropertiesService.getScriptProperties();
  var targetEmail = normalizeEmail_(
    optEmail || props.getProperty('SUPER_ADMIN_EMAIL') || DEFAULT_SUPER_ADMIN_EMAIL
  );
  if (!isValidEmail_(targetEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'A valid SUPER_ADMIN_EMAIL is required.');
  }
  props.setProperty('SUPER_ADMIN_EMAIL', targetEmail);

  var ss = getTrackerSpreadsheet_();
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
  ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  ensureDefaultCompanySeed_(ss);

  var existingBootstrap = readSuperAdminBootstrapState_();
  if (existingBootstrap && existingBootstrap.consumed === true) {
    throw trackerError_(
      'BOOTSTRAP_LOCKED',
      'Super Admin bootstrap has already been completed and is permanently locked.'
    );
  }

  var users = readUsersRows_(ss.getSheetByName(TRACKER_SHEET_NAMES.USERS));
  for (var i = 0; i < users.length; i++) {
    if (users[i].role === TRACKER_ROLES.SUPER_ADMIN && users[i].status === 'Active') {
      throw trackerError_(
        'BOOTSTRAP_LOCKED',
        'An Active SUPER_ADMIN account already exists. Bootstrap is locked.'
      );
    }
  }

  var authSecret = getAuthHmacSecret_();
  var randomBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    [
      Utilities.getUuid(),
      Utilities.getUuid(),
      targetEmail,
      String(Date.now()),
    ].join('|')
  );
  var setupSecret =
    'SB-' + Utilities.base64EncodeWebSafe(randomBytes).replace(/=+$/, '').slice(0, 32);
  var nowMs = Date.now();
  var expiresAt = nowMs + BOOTSTRAP_TTL_MS;
  var secretDigest = hmacSha256Base64Url_(targetEmail + ':' + setupSecret, authSecret);

  props.setProperty(
    'SUPER_ADMIN_BOOTSTRAP_STATE',
    JSON.stringify({
      email: targetEmail,
      secretDigest: secretDigest,
      issuedAt: nowMs,
      expiresAt: expiresAt,
      consumed: false,
    })
  );

  // Never write the raw setupSecret into persistent execution logs unless explicitly requested.
  var shouldLogSecret = Boolean(optOptions && optOptions.logSecret === true);
  if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
    if (shouldLogSecret) {
      Logger.log(
        '[SENSITIVE - DO NOT SHARE] Credence TA360 Super Admin Bootstrap prepared for ' +
          targetEmail +
          '. One-time setupSecret (valid 30 minutes): ' +
          setupSecret
      );
    } else {
      Logger.log(
        'Credence TA360 Super Admin Bootstrap prepared for ' +
          targetEmail +
          '. Valid for 30 minutes. Retrieve the one-time setupSecret directly from the return value; it is intentionally omitted from logs.'
      );
    }
  }

  return {
    email: targetEmail,
    expiresAt: expiresAt,
    expiresInMinutes: 30,
    setupSecret: setupSecret,
  };
}

function recordBootstrapSecretFailure_(cache, lockKey, normalizedEmail) {
  var failKey = 'bs_sec_fail_' + emailCacheKeyPart_(normalizedEmail);
  var current = parseInt(cache.get(failKey), 10) || 0;
  var next = current + 1;
  if (next >= TRACKER_AUTH_CONFIG.OTP_MAX_VERIFY_ATTEMPTS) {
    cache.remove(failKey);
    cache.put(lockKey, '1', TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS);
    throw trackerError_(
      'RATE_LIMITED',
      'Too many invalid bootstrap attempts. Wait 15 minutes and try again.'
    );
  }
  cache.put(failKey, String(next), TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS);
}

function handleTrackerBootstrapSuperAdminRequestOtp_(body) {
  var normalizedEmail = normalizeEmail_(body && body.email);
  var setupSecret = body && body.setupSecret ? String(body.setupSecret).trim() : '';
  if (!isValidEmail_(normalizedEmail) || !setupSecret) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Email address and one-time bootstrap setupSecret are required.'
    );
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var cache = CacheService.getScriptCache();
    var emailHash = emailCacheKeyPart_(normalizedEmail);
    var lockKey = 'bs_lock_' + emailHash;
    var cdKey = 'bs_cd_' + emailHash;
    var reqKey = 'bs_req_' + emailHash;
    var otpKey = 'bs_otp_' + emailHash;

    if (cache.get(lockKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many invalid bootstrap attempts. Wait 15 minutes and try again.'
      );
    }
    if (cache.get(cdKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'A bootstrap OTP was recently sent. Please wait 60 seconds.'
      );
    }

    var nowMs = Date.now();
    var windowStart = nowMs - TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS * 1000;
    var recentRequests = parseTimestampList_(cache.get(reqKey)).filter(function (ts) {
      return ts >= windowStart;
    });
    if (recentRequests.length >= TRACKER_AUTH_CONFIG.OTP_MAX_REQUESTS_PER_WINDOW) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many bootstrap verification code requests. Please wait 15 minutes and try again.'
      );
    }

    var state = readSuperAdminBootstrapState_();
    if (!state || state.consumed === true) {
      throw trackerError_(
        'BOOTSTRAP_LOCKED',
        'Super Admin bootstrap is not active or has already been completed.'
      );
    }
    if (!state.expiresAt || nowMs > Number(state.expiresAt)) {
      throw trackerError_(
        'BOOTSTRAP_EXPIRED',
        'Bootstrap setup window has expired. Re-run prepareSuperAdminBootstrap_() in Apps Script.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    for (var i = 0; i < users.length; i++) {
      if (users[i].role === TRACKER_ROLES.SUPER_ADMIN) {
        throw trackerError_('BOOTSTRAP_LOCKED', 'SUPER_ADMIN already exists. Bootstrap locked.');
      }
    }

    var authSecret = getAuthHmacSecret_();
    var expectedEmail = normalizeEmail_(state.email);
    var candidateDigest = hmacSha256Base64Url_(normalizedEmail + ':' + setupSecret, authSecret);
    if (
      !constantTimeEquals_(normalizedEmail, expectedEmail) ||
      !constantTimeEquals_(candidateDigest, String(state.secretDigest || ''))
    ) {
      recordBootstrapSecretFailure_(cache, lockKey, normalizedEmail);
      throw trackerError_('NOT_AUTHORIZED', 'Invalid Super Admin bootstrap credentials.');
    }

    var otp = generateSecureOtp6_(authSecret);
    var otpDigest = hmacSha256Base64Url_(
      'bootstrap:' + normalizedEmail + ':' + otp,
      authSecret
    );
    cache.put(
      otpKey,
      JSON.stringify({
        digest: otpDigest,
        attempts: 0,
        issuedAt: nowMs,
        expiresAt: nowMs + TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS * 1000,
      }),
      TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS
    );

    try {
      MailApp.sendEmail({
        to: expectedEmail,
        subject: 'Credence TA360 — Super Admin Bootstrap Verification Code',
        body: [
          'Hello,',
          '',
          'Your one-time Credence TA360 Super Admin bootstrap verification code is:',
          '',
          '    ' + otp,
          '',
          'This code expires in 5 minutes and can only be used once to claim the platform SUPER_ADMIN account.',
          'If you did not initiate this bootstrap, clear SUPER_ADMIN_BOOTSTRAP_STATE in Apps Script immediately.',
        ].join('\n'),
      });
    } catch (mailErr) {
      cache.remove(otpKey);
      throw trackerError_(
        'EMAIL_DELIVERY_FAILED',
        'Unable to deliver Super Admin verification email.'
      );
    }

    recentRequests.push(nowMs);
    cache.remove('bs_sec_fail_' + emailHash);
    cache.put(cdKey, '1', TRACKER_AUTH_CONFIG.OTP_COOLDOWN_SECONDS);
    cache.put(reqKey, JSON.stringify(recentRequests), TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS);
    return {
      email: expectedEmail,
      expiresInSeconds: TRACKER_AUTH_CONFIG.OTP_TTL_SECONDS,
      cooldownSeconds: TRACKER_AUTH_CONFIG.OTP_COOLDOWN_SECONDS,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerBootstrapSuperAdminVerify_(body) {
  var normalizedEmail = normalizeEmail_(body && body.email);
  var setupSecret = body && body.setupSecret ? String(body.setupSecret).trim() : '';
  var otp = body && body.otp != null ? String(body.otp).trim() : '';

  if (!isValidEmail_(normalizedEmail) || !setupSecret) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Email address and one-time bootstrap setupSecret are required.'
    );
  }
  if (!/^\d{6}$/.test(otp)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter the 6-digit numeric verification code.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var cache = CacheService.getScriptCache();
    var lockKey = 'bs_lock_' + emailCacheKeyPart_(normalizedEmail);
    var otpKey = 'bs_otp_' + emailCacheKeyPart_(normalizedEmail);

    if (cache.get(lockKey)) {
      throw trackerError_(
        'RATE_LIMITED',
        'Too many invalid verification attempts. Please wait 15 minutes.'
      );
    }

    var state = readSuperAdminBootstrapState_();
    if (!state || state.consumed === true) {
      throw trackerError_(
        'BOOTSTRAP_LOCKED',
        'Super Admin bootstrap is not active or has already been completed.'
      );
    }
    var nowMs = Date.now();
    if (!state.expiresAt || nowMs > Number(state.expiresAt)) {
      throw trackerError_(
        'BOOTSTRAP_EXPIRED',
        'Bootstrap setup window has expired. Re-run prepareSuperAdminBootstrap_().'
      );
    }

    var authSecret = getAuthHmacSecret_();
    var expectedEmail = normalizeEmail_(state.email);
    var candidateSecretDigest = hmacSha256Base64Url_(
      normalizedEmail + ':' + setupSecret,
      authSecret
    );
    if (
      !constantTimeEquals_(normalizedEmail, expectedEmail) ||
      !constantTimeEquals_(candidateSecretDigest, String(state.secretDigest || ''))
    ) {
      recordBootstrapSecretFailure_(cache, lockKey, normalizedEmail);
      throw trackerError_('NOT_AUTHORIZED', 'Invalid Super Admin bootstrap credentials.');
    }

    var rawOtp = cache.get(otpKey);
    if (!rawOtp) {
      throw trackerError_(
        'OTP_EXPIRED',
        'Bootstrap verification code expired or was not requested.'
      );
    }
    var otpRecord;
    try {
      otpRecord = JSON.parse(rawOtp);
    } catch (e) {
      cache.remove(otpKey);
      throw trackerError_('OTP_EXPIRED', 'Bootstrap verification code is no longer valid.');
    }
    if (!otpRecord || !otpRecord.digest || nowMs > Number(otpRecord.expiresAt || 0)) {
      cache.remove(otpKey);
      throw trackerError_('OTP_EXPIRED', 'Bootstrap verification code has expired.');
    }

    var candidateOtpDigest = hmacSha256Base64Url_(
      'bootstrap:' + normalizedEmail + ':' + otp,
      authSecret
    );
    if (!constantTimeEquals_(candidateOtpDigest, String(otpRecord.digest))) {
      var nextAttempts = (parseInt(otpRecord.attempts, 10) || 0) + 1;
      if (nextAttempts >= TRACKER_AUTH_CONFIG.OTP_MAX_VERIFY_ATTEMPTS) {
        cache.remove(otpKey);
        cache.put(lockKey, '1', TRACKER_AUTH_CONFIG.OTP_WINDOW_SECONDS);
        throw trackerError_(
          'RATE_LIMITED',
          'Maximum verification attempts exceeded. Wait 15 minutes before retrying.'
        );
      }
      otpRecord.attempts = nextAttempts;
      cache.put(
        otpKey,
        JSON.stringify(otpRecord),
        Math.max(1, Math.ceil((Number(otpRecord.expiresAt) - nowMs) / 1000))
      );
      throw trackerError_(
        'OTP_INVALID',
        'Invalid verification code. ' +
          (TRACKER_AUTH_CONFIG.OTP_MAX_VERIFY_ATTEMPTS - nextAttempts) +
          ' attempt(s) remaining.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
    ensureDefaultCompanySeed_(ss);
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

    for (var i = 0; i < users.length; i++) {
      if (users[i].role === TRACKER_ROLES.SUPER_ADMIN) {
        cache.remove(otpKey);
        throw trackerError_('BOOTSTRAP_LOCKED', 'SUPER_ADMIN already exists. Bootstrap locked.');
      }
    }

    // Consume OTP immediately before writing SUPER_ADMIN user
    cache.remove(otpKey);

    var values = usersSheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingUserId = '';
    var existingName = 'Platform Super Admin';
    var existingCreatedAt = new Date().toISOString();

    for (var r = 1; r < values.length; r++) {
      var rowEmail = unescapeCell_(values[r][2]).toLowerCase();
      if (rowEmail === expectedEmail) {
        targetRowIndex = r + 1;
        existingUserId = String(values[r][0] || '').trim();
        existingName = unescapeCell_(values[r][1]) || existingName;
        existingCreatedAt = normalizeTimestamp_(values[r][5]) || existingCreatedAt;
        break;
      }
    }

    var nowIso = new Date().toISOString();
    var finalUserId = existingUserId || 'USR-SUPERADMIN-01';
    var rowData = [
      finalUserId,
      sanitizeCell_(existingName),
      sanitizeCell_(expectedEmail),
      TRACKER_ROLES.SUPER_ADMIN,
      'Active',
      existingCreatedAt,
      PLATFORM_COMPANY_ID,
      '',
      nowIso,
      'OTP_BOOTSTRAP',
    ];

    if (targetRowIndex > 0) {
      usersSheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      usersSheet.appendRow(rowData);
    }

    var props = PropertiesService.getScriptProperties();
    props.setProperty('SUPER_ADMIN_EMAIL', expectedEmail);
    props.setProperty('SUPER_ADMIN_USER_ID', finalUserId);
    props.setProperty(
      'SUPER_ADMIN_BOOTSTRAP_STATE',
      JSON.stringify({
        email: expectedEmail,
        consumed: true,
        bootstrappedAt: nowIso,
        userId: finalUserId,
      })
    );

    var superAdminUser = {
      userId: finalUserId,
      name: existingName,
      email: expectedEmail,
      role: TRACKER_ROLES.SUPER_ADMIN,
      status: 'Active',
      createdAt: existingCreatedAt,
      companyId: PLATFORM_COMPANY_ID,
      managerId: '',
      updatedAt: nowIso,
      createdBy: 'OTP_BOOTSTRAP',
    };

    var issued = mintSessionToken_(superAdminUser, authSecret);
    return {
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        id: superAdminUser.userId,
        name: superAdminUser.name,
        email: superAdminUser.email,
        role: superAdminUser.role,
        displayRole: getDisplayRoleLabel_(superAdminUser.role),
        companyId: PLATFORM_COMPANY_ID,
        companyName: 'Credence TA360 Platform',
        managerId: '',
      },
    };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                       Email OTP & Session Auth Handlers                    */
/* -------------------------------------------------------------------------- */

function resolveCompanyForUser_(ss, user) {
  if (user.role === TRACKER_ROLES.SUPER_ADMIN) {
    return {
      companyId: PLATFORM_COMPANY_ID,
      companyName: 'Credence TA360 Platform',
      status: 'Active',
    };
  }
  var companyId = String(user.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  var compSheet = ss.getSheetByName(TRACKER_SHEET_NAMES.COMPANIES);
  if (!compSheet || compSheet.getLastRow() <= 1) {
    if (companyId === DEFAULT_COMPANY_ID) {
      return {
        companyId: DEFAULT_COMPANY_ID,
        companyName: DEFAULT_COMPANY_NAME,
        status: 'Active',
      };
    }
    throw trackerError_(
      'COMPANY_DISABLED',
      'Your organization is not active. Contact Platform Super Admin.'
    );
  }

  var companies = readCompaniesRows_(compSheet);
  var matched = null;
  for (var i = 0; i < companies.length; i++) {
    if (companies[i].companyId === companyId) {
      matched = companies[i];
      break;
    }
  }
  if (!matched) {
    if (companyId === DEFAULT_COMPANY_ID) {
      return {
        companyId: DEFAULT_COMPANY_ID,
        companyName: DEFAULT_COMPANY_NAME,
        status: 'Active',
      };
    }
    throw trackerError_(
      'COMPANY_DISABLED',
      'Your organization record was not found. Contact Platform Super Admin.'
    );
  }
  if (matched.status !== 'Active') {
    throw trackerError_(
      'COMPANY_DISABLED',
      'Your organization account is Inactive. Contact Platform Super Admin.'
    );
  }
  return matched;
}

function validateLoginUserEligibility_(ss, matchedUser) {
  if (!matchedUser) {
    throw trackerError_(
      'NOT_AUTHORIZED',
      'This email address is not registered. Contact an Admin to create your account.'
    );
  }
  if (ALL_TRACKER_ROLES.indexOf(matchedUser.role) === -1) {
    throw trackerError_('NOT_AUTHORIZED', 'Account role is invalid.');
  }
  if (matchedUser.role === TRACKER_ROLES.SUPER_ADMIN && !isVerifiedSuperAdminRow_(matchedUser)) {
    throw trackerError_(
      'NOT_AUTHORIZED',
      'Super Admin privileges require verified one-time Email OTP bootstrap.'
    );
  }
  if (matchedUser.status !== 'Active') {
    throw trackerError_(
      'USER_DISABLED',
      'Your account is currently Inactive. Contact an Admin.'
    );
  }
  return resolveCompanyForUser_(ss, matchedUser);
}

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
    validateLoginUserEligibility_(ss, matchedUser);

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

    var company;
    try {
      company = validateLoginUserEligibility_(ss, matchedUser);
    } catch (eligErr) {
      cache.remove(otpKey);
      throw eligErr;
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
        displayRole: getDisplayRoleLabel_(matchedUser.role),
        companyId: company.companyId,
        companyName: company.companyName,
        managerId: matchedUser.managerId || '',
      },
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerAuthMe_(body) {
  var auth = authorizeTracker_(body, ALL_TRACKER_ROLES);
  return {
    expiresAt: auth.expiresAt,
    user: {
      id: auth.userId,
      name: auth.name,
      email: auth.email,
      role: auth.role,
      displayRole: auth.displayRole,
      companyId: auth.companyId,
      companyName: auth.companyName,
      managerId: auth.managerId,
    },
  };
}

function handleTrackerAuthLogout_(body) {
  var token = body && body.token ? String(body.token).trim() : '';
  if (!token) {
    return { loggedOut: true };
  }

  var payload = null;
  try {
    payload = verifySignedTokenSignature_(token, getAuthHmacSecret_());
  } catch (err) {
    // Token already invalid or malformed; sign-out succeeds cleanly without persisting garbage.
    return { loggedOut: true };
  }

  if (payload && payload.jti) {
    var jti = String(payload.jti).trim();
    var expMs = Number(payload.exp || 0);
    var remainingSeconds = Math.ceil((expMs - Date.now()) / 1000);
    if (jti && remainingSeconds > 0) {
      var ttlSeconds = Math.min(21600, Math.max(60, remainingSeconds));
      CacheService.getScriptCache().put('revoked_jti_' + jti, '1', ttlSeconds);
      // CacheService caps TTL at 6h; persist JTIs with >6h remaining as per-JTI keys (avoids 9KB single-value cap).
      if (remainingSeconds > 21600) {
        try {
          recordDurableRevokedJti_(jti, expMs);
        } catch (revErr) {
          throw trackerError_(
            'REVOCATION_FAILED',
            'Unable to persist session revocation. Please retry sign-out.'
          );
        }
      }
    }
  }

  return { loggedOut: true };
}

function recordDurableRevokedJti_(jti, expiresAtMs) {
  var cleanJti = String(jti || '').trim();
  if (!cleanJti) {
    throw trackerError_('VALIDATION_ERROR', 'Session identifier missing.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('rev_jti_' + cleanJti, String(Number(expiresAtMs)));
    // Opportunistic pruning of expired per-JTI keys when getProperties is supported
    if (typeof props.getProperties === 'function' && typeof props.deleteProperty === 'function') {
      var allProps = props.getProperties() || {};
      var nowMs = Date.now();
      var keys = Object.keys(allProps);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('rev_jti_') === 0 && Number(allProps[keys[i]]) <= nowMs) {
          props.deleteProperty(keys[i]);
        }
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function isTokenRevoked_(jti) {
  var cleanJti = String(jti || '').trim();
  if (!cleanJti) return true;
  if (CacheService.getScriptCache().get('revoked_jti_' + cleanJti)) {
    return true;
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var perKeyExp = props.getProperty('rev_jti_' + cleanJti);
    if (perKeyExp) {
      if (Number(perKeyExp) > Date.now()) {
        return true;
      }
      if (typeof props.deleteProperty === 'function') {
        props.deleteProperty('rev_jti_' + cleanJti);
      }
    }
    // Transition check for legacy REVOKED_JTI_MAP entries (fails closed on parse error)
    var legacyRaw = props.getProperty('REVOKED_JTI_MAP');
    if (!legacyRaw) return false;
    var parsed = JSON.parse(legacyRaw);
    if (!parsed || typeof parsed !== 'object') return true;
    return Number(parsed[cleanJti]) > Date.now();
  } catch (e) {
    // Fail closed if revocation store cannot be read or parsed
    return true;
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
  if (matchedUser.role === TRACKER_ROLES.SUPER_ADMIN && !isVerifiedSuperAdminRow_(matchedUser)) {
    throw trackerError_(
      'NOT_AUTHORIZED',
      'Super Admin privileges require verified one-time Email OTP bootstrap.'
    );
  }
  if (matchedUser.status !== 'Active') {
    throw trackerError_('USER_DISABLED', 'Your account is Inactive. Contact an Admin.');
  }

  var company = resolveCompanyForUser_(ss, matchedUser);

  // Invalidate tokens minted prior to a role or company reassignment
  if (payload.role && String(payload.role).trim() !== String(matchedUser.role).trim()) {
    throw trackerError_(
      'SESSION_REVOKED',
      'Your role has changed. Please sign in again.'
    );
  }
  if (payload.cid && String(payload.cid).trim() !== String(company.companyId).trim()) {
    throw trackerError_(
      'SESSION_REVOKED',
      'Your organization assignment has changed. Please sign in again.'
    );
  }

  if (allowedRoles && allowedRoles.length > 0 && allowedRoles.indexOf(matchedUser.role) === -1) {
    throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
  }

  return {
    userId: matchedUser.userId,
    name: matchedUser.name,
    email: matchedUser.email,
    role: matchedUser.role,
    displayRole: getDisplayRoleLabel_(matchedUser.role),
    companyId: company.companyId,
    companyName: company.companyName,
    managerId: matchedUser.managerId || '',
    jti: String(payload.jti),
    expiresAt: Number(payload.exp),
  };
}

function isPlatformAdminRole_(role) {
  return String(role || '').trim() === TRACKER_ROLES.SUPER_ADMIN;
}

function isCompanyAdminRole_(role) {
  var r = String(role || '').trim();
  return r === TRACKER_ROLES.ADMIN || r === TRACKER_ROLES.MANAGER || r === 'MANAGER';
}

function isRecruiterRole_(role) {
  var r = String(role || '').trim();
  return r === TRACKER_ROLES.RECRUITER || r === 'RECRUITER';
}

function isPhase2MigrationComplete_() {
  return (
    PropertiesService.getScriptProperties().getProperty('PHASE2_MIGRATION_COMPLETE') === 'true'
  );
}

/**
 * Resolves the effective companyId scope for list/workspace/read queries.
 * - SUPER_ADMIN: '' (unrestricted across all companies) when omitted/'ALL'/'PLATFORM',
 *   or a specific companyId when filtering.
 * - Non-SUPER_ADMIN: always locked to auth.companyId; throws FORBIDDEN if caller
 *   requests 'ALL' or another organization's companyId.
 */
function resolveEffectiveCompanyScope_(auth, requestedCompanyId) {
  if (!auth) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required.');
  }
  var reqId = requestedCompanyId ? String(requestedCompanyId).trim() : '';
  if (isPlatformAdminRole_(auth.role)) {
    if (!reqId || reqId === 'ALL' || reqId === PLATFORM_COMPANY_ID) {
      return '';
    }
    return reqId;
  }
  var ownCompanyId = String(auth.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  if (reqId && reqId !== ownCompanyId) {
    throw trackerError_(
      'FORBIDDEN',
      'You do not have permission to access another organization.'
    );
  }
  return ownCompanyId;
}

/**
 * Enforces record-level tenant isolation for single-record reads & writes.
 * - SUPER_ADMIN: unrestricted across all companies.
 * - Non-SUPER_ADMIN: throws FORBIDDEN when recordCompanyId !== auth.companyId.
 */
function enforceRecordCompanyAccess_(auth, recordCompanyId, label) {
  if (!auth) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required.');
  }
  if (isPlatformAdminRole_(auth.role)) {
    return true;
  }
  var ownCompanyId = String(auth.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  var targetCompanyId = String(recordCompanyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  if (targetCompanyId !== ownCompanyId) {
    throw trackerError_(
      'FORBIDDEN',
      (label || 'Record') + ' belongs to another organization.'
    );
  }
  return true;
}

/**
 * Phase 1 Safety Gate for modules not yet migrated to multi-tenant schema/scoping
 * (Profile Submissions, Offers & Onboarding, Interview Automation).
 * Stays fail-closed until `migratePhase2MultiTenant_` marks `PHASE2_MIGRATION_COMPLETE = 'true'`.
 * Preserves COMP-DEFAULT Admin & Recruiter access while preventing cross-tenant leakage.
 */
function enforcePhase1UnmigratedModuleGate_(auth, moduleLabel) {
  if (!auth) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required.');
  }
  if (isPhase2MigrationComplete_()) {
    return;
  }
  var companyId = String(auth.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  var isLegacyRole = auth.role === TRACKER_ROLES.ADMIN || auth.role === TRACKER_ROLES.RECRUITER;
  if (companyId !== DEFAULT_COMPANY_ID || !isLegacyRole) {
    throw trackerError_(
      'PHASE2_MIGRATION_PENDING',
      (moduleLabel || 'This module') +
        ' is restricted during Phase 1 for multi-tenant organizations until Phase 2 tenant isolation is completed.'
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                Action Handlers                             */
/* -------------------------------------------------------------------------- */

function handleTrackerGetState_(auth, body) {
  var requestedCompanyId =
    body && body.companyId ? String(body.companyId).trim() : '';
  var fullState = readAllTrackerState_();
  return scopeTrackerStateForAuth_(fullState, auth, requestedCompanyId);
}

function handleTrackerUpsertUser_(input, auth) {
  if (!input || !input.name || !input.email) {
    throw trackerError_('VALIDATION_ERROR', 'User name and email are required.');
  }

  var normalizedEmail = normalizeEmail_(input.email);
  if (!isValidEmail_(normalizedEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter a valid work email address.');
  }

  var requestedRole = String(input.role || 'Recruiter').trim();
  if (ALL_TRACKER_ROLES.indexOf(requestedRole) === -1) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Role must be SUPER_ADMIN, Admin, Manager, or Recruiter.'
    );
  }

  var status = String(input.status || 'Active').trim();
  if (status !== 'Active' && status !== 'Inactive') {
    throw trackerError_('VALIDATION_ERROR', 'Status must be Active or Inactive.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
    ensureDefaultCompanySeed_(ss);
    var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    ensureDefaultAdminSeed_(ss);

    var now = new Date().toISOString();
    var cleanName = String(input.name).trim();
    var requestedId = input.userId ? String(input.userId).trim() : '';
    var requestedCompanyId = input.companyId ? String(input.companyId).trim() : '';
    var hasManagerField = input.managerId !== undefined;
    var requestedManagerId = hasManagerField ? String(input.managerId || '').trim() : '';

    var values = sheet.getDataRange().getValues();
    var allUsers = readUsersRows_(sheet);
    var companies = readCompaniesRows_(ss.getSheetByName(TRACKER_SHEET_NAMES.COMPANIES));

    var idMatchRowIndex = -1;
    var idMatchUser = null;
    var emailMatchRowIndex = -1;
    var emailMatchUser = null;
    var activeAdminsInExistingCompany = 0;

    for (var r = 1; r < values.length; r++) {
      var rowUserId = String(values[r][0] || '').trim();
      var rowEmail = unescapeCell_(values[r][2]).toLowerCase();
      if (requestedId && rowUserId === requestedId && idMatchRowIndex === -1) {
        idMatchRowIndex = r + 1;
        idMatchUser = findUserById_(allUsers, rowUserId);
      }
      if (rowEmail === normalizedEmail && emailMatchRowIndex === -1) {
        emailMatchRowIndex = r + 1;
        emailMatchUser = findUserById_(allUsers, rowUserId);
      }
    }

    if (idMatchUser && emailMatchUser && idMatchUser.userId !== emailMatchUser.userId) {
      throw trackerError_(
        'DUPLICATE_EMAIL',
        'Another account already uses this email address.'
      );
    }

    var targetRowIndex = idMatchRowIndex !== -1 ? idMatchRowIndex : emailMatchRowIndex;
    var existingUser = idMatchUser || emailMatchUser;

    // Protect verified SUPER_ADMIN row from modification/deactivation by non-SUPER_ADMIN or demotion
    if (existingUser && existingUser.role === TRACKER_ROLES.SUPER_ADMIN) {
      if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
        throw trackerError_(
          'FORBIDDEN',
          'Only Super Admin can update the Super Admin profile.'
        );
      }
      if (requestedRole !== TRACKER_ROLES.SUPER_ADMIN || status !== 'Active') {
        throw trackerError_(
          'VALIDATION_ERROR',
          'Super Admin account cannot be demoted or deactivated.'
        );
      }
    } else if (requestedRole === TRACKER_ROLES.SUPER_ADMIN) {
      throw trackerError_(
        'FORBIDDEN',
        'SUPER_ADMIN accounts can only be created via one-time OTP bootstrap.'
      );
    }

    // Fail closed if caller auth context is missing
    if (!auth || !auth.role) {
      throw trackerError_('UNAUTHORIZED', 'Authentication required.');
    }
    var callerRole = auth.role;
    var callerCompanyId =
      auth.companyId ? String(auth.companyId).trim() : DEFAULT_COMPANY_ID;
    var targetCompanyId = '';

    if (existingUser && existingUser.role === TRACKER_ROLES.SUPER_ADMIN) {
      targetCompanyId = PLATFORM_COMPANY_ID;
    } else if (callerRole === TRACKER_ROLES.SUPER_ADMIN) {
      targetCompanyId =
        requestedCompanyId ||
        (existingUser ? existingUser.companyId : '') ||
        DEFAULT_COMPANY_ID;
    } else {
      if (requestedCompanyId && requestedCompanyId !== callerCompanyId) {
        throw trackerError_(
          'FORBIDDEN',
          'You cannot create or manage users for another organization.'
        );
      }
      if (existingUser && existingUser.companyId !== callerCompanyId) {
        throw trackerError_(
          'FORBIDDEN',
          'You cannot access or modify users from another organization.'
        );
      }
      targetCompanyId = callerCompanyId;
    }

    // Verify target company exists and is not PLATFORM for tenant roles
    if (targetCompanyId !== PLATFORM_COMPANY_ID) {
      var matchedComp = null;
      for (var c = 0; c < companies.length; c++) {
        if (companies[c].companyId === targetCompanyId) {
          matchedComp = companies[c];
          break;
        }
      }
      if (!matchedComp) {
        throw trackerError_('VALIDATION_ERROR', 'Target company does not exist.');
      }
    }

    // Strict role permission enforcement
    if (callerRole === TRACKER_ROLES.ADMIN) {
      if (
        existingUser &&
        (existingUser.role === TRACKER_ROLES.ADMIN || existingUser.role === TRACKER_ROLES.SUPER_ADMIN)
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Company Admins can only manage Manager and Recruiter accounts in their organization.'
        );
      }
      if (requestedRole !== TRACKER_ROLES.MANAGER && requestedRole !== TRACKER_ROLES.RECRUITER) {
        throw trackerError_(
          'FORBIDDEN',
          'Company Admins can only create or assign Manager and Recruiter roles.'
        );
      }
    } else if (callerRole === TRACKER_ROLES.MANAGER) {
      if (!existingUser) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers cannot create new user accounts; contact your Company Admin.'
        );
      }
      if (
        existingUser.role !== TRACKER_ROLES.RECRUITER ||
        existingUser.companyId !== callerCompanyId ||
        existingUser.managerId !== auth.userId
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers can only manage Recruiters assigned to them.'
        );
      }
      if (requestedRole !== TRACKER_ROLES.RECRUITER) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers cannot promote or change roles to Admin or Manager.'
        );
      }
      if (hasManagerField && requestedManagerId !== auth.userId) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers cannot reassign recruiters to another manager.'
        );
      }
      if (normalizedEmail !== existingUser.email.toLowerCase()) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers cannot change recruiter login email addresses.'
        );
      }
    }

    // Validate managerId when role is Recruiter
    var finalManagerId = '';
    if (requestedRole === TRACKER_ROLES.RECRUITER) {
      finalManagerId = hasManagerField
        ? requestedManagerId
        : existingUser
          ? existingUser.managerId
          : '';
      if (finalManagerId) {
        var matchedManager = null;
        for (var m = 0; m < allUsers.length; m++) {
          if (allUsers[m].userId === finalManagerId) {
            matchedManager = allUsers[m];
            break;
          }
        }
        if (
          !matchedManager ||
          matchedManager.role !== TRACKER_ROLES.MANAGER ||
          matchedManager.companyId !== targetCompanyId
        ) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Assigned managerId must reference a Manager in the same organization.'
          );
        }
        if (matchedManager.status !== 'Active') {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Assigned manager account must be Active.'
          );
        }
      }
    }

    // Preserve per-company Admin safeguard using the user's ORIGINAL companyId
    // so moving/demoting/deactivating a sole Active Admin cannot orphan any company.
    if (existingUser && existingUser.role === TRACKER_ROLES.ADMIN && existingUser.companyId !== PLATFORM_COMPANY_ID) {
      var origAdminCompanyId = existingUser.companyId || DEFAULT_COMPANY_ID;
      var leavingActiveAdminRole =
        targetCompanyId !== origAdminCompanyId ||
        requestedRole !== TRACKER_ROLES.ADMIN ||
        status !== 'Active';
      if (leavingActiveAdminRole) {
        for (var k = 0; k < allUsers.length; k++) {
          if (
            allUsers[k].userId !== existingUser.userId &&
            allUsers[k].companyId === origAdminCompanyId &&
            allUsers[k].role === TRACKER_ROLES.ADMIN &&
            allUsers[k].status === 'Active'
          ) {
            activeAdminsInExistingCompany += 1;
          }
        }
        if (activeAdminsInExistingCompany === 0) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'At least one Active Company Admin must remain in this organization.'
          );
        }
      }
    }

    // Prevent orphaned recruiter managerId links when demoting, deactivating, or moving a Manager
    if (existingUser && existingUser.role === TRACKER_ROLES.MANAGER) {
      var leavingActiveManagerRole =
        targetCompanyId !== existingUser.companyId ||
        requestedRole !== TRACKER_ROLES.MANAGER ||
        status !== 'Active';
      if (leavingActiveManagerRole) {
        var assignedRecruiters = getManagedRecruiterIds_(
          allUsers,
          existingUser.companyId,
          existingUser.userId
        );
        if (assignedRecruiters.length > 0) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Reassign this Manager\'s ' +
              assignedRecruiters.length +
              ' recruiter(s) before changing role, status, or organization.'
          );
        }
      }
    }

    var finalUserId =
      (existingUser && existingUser.userId) || requestedId || generateTrackerId_('USR');
    var existingCreatedAt = (existingUser && existingUser.createdAt) || now;
    var existingCreatedBy =
      (existingUser && existingUser.createdBy) || (auth && auth.userId) || 'SYSTEM';

    var rowData = [
      finalUserId,
      sanitizeCell_(cleanName),
      sanitizeCell_(normalizedEmail),
      requestedRole,
      status,
      existingCreatedAt,
      targetCompanyId,
      finalManagerId,
      now,
      existingCreatedBy,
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
      role: requestedRole,
      displayRole: getDisplayRoleLabel_(requestedRole),
      status: status,
      createdAt: existingCreatedAt,
      companyId: targetCompanyId,
      managerId: finalManagerId,
      updatedAt: now,
      createdBy: existingCreatedBy,
    };

    var fullState = readAllTrackerState_();
    var scopedState = auth
      ? scopeTrackerStateForAuth_(fullState, auth, targetCompanyId)
      : fullState;

    return {
      user: savedUser,
      state: scopedState,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerUpsertRequirement_(input, auth) {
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

  var effectiveAuth = normalizeCompatAuth_(auth);
  if (!effectiveAuth || !effectiveAuth.role) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required.');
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
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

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
    var existingCompanyId = '';
    var existingAssignedRecruiters = [];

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
          existingCompanyId = String(values[r][15] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
          var rawExistingRecs = String(values[r][5] || '').trim();
          existingAssignedRecruiters = rawExistingRecs
            ? rawExistingRecs
                .split(',')
                .map(function (s) {
                  return s.trim();
                })
                .filter(Boolean)
            : [];
          break;
        }
      }
    }

    var targetCompanyId = resolveWriteCompanyId_(
      effectiveAuth,
      input.companyId ? String(input.companyId).trim() : '',
      existingCompanyId
    );

    if (targetRowIndex > 0 && existingCompanyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'You cannot modify a requirement belonging to another organization.'
      );
    }

    // Validate assignedRecruiterIds belong to targetCompanyId (and Manager's assigned recruiters)
    if (effectiveAuth) {
      var managedIds =
        effectiveAuth.role === TRACKER_ROLES.MANAGER
          ? getManagedRecruiterIds_(users, targetCompanyId, effectiveAuth.userId)
          : null;

      if (effectiveAuth.role === TRACKER_ROLES.MANAGER) {
        if (targetRowIndex > 0) {
          if (existingAssignedRecruiters.length === 0) {
            throw trackerError_(
              'FORBIDDEN',
              'Managers cannot modify requirements with no assigned recruiters.'
            );
          }
          for (var er = 0; er < existingAssignedRecruiters.length; er++) {
            if (managedIds.indexOf(existingAssignedRecruiters[er]) === -1) {
              throw trackerError_(
                'FORBIDDEN',
                'Managers can only modify requirements scoped to their assigned recruiters.'
              );
            }
          }
        }
        if (recruiterIds.length === 0) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Managers must assign at least one of their managed recruiters to the requirement.'
          );
        }
      }

      for (var ri = 0; ri < recruiterIds.length; ri++) {
        var recUser = findUserById_(users, recruiterIds[ri]);
        if (recUser) {
          if (recUser.companyId !== targetCompanyId || recUser.role !== TRACKER_ROLES.RECRUITER) {
            throw trackerError_(
              'FORBIDDEN',
              'All assigned recruiters must belong to the same organization.'
            );
          }
          if (managedIds && managedIds.indexOf(recUser.userId) === -1) {
            throw trackerError_(
              'FORBIDDEN',
              'Managers can only assign requirements to recruiters assigned to them.'
            );
          }
        } else {
          throw trackerError_(
            'FORBIDDEN',
            'All assigned recruiters must belong to the same organization.'
          );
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
      targetCompanyId,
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
      companyId: targetCompanyId,
    };

    var fullState = readAllTrackerState_();
    var scopedState = effectiveAuth
      ? scopeTrackerStateForAuth_(fullState, effectiveAuth, targetCompanyId)
      : fullState;

    return {
      requirement: savedRequirement,
      state: scopedState,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerDeleteRequirement_(input, auth) {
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
    var rowCompanyId = DEFAULT_COMPANY_ID;
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '').trim() === reqId) {
        targetRowIndex = r + 1;
        rowCompanyId = String(values[r][15] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
        break;
      }
    }

    if (targetRowIndex < 2) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + reqId);
    }

    var effectiveDelAuth = normalizeCompatAuth_(auth);
    if (!effectiveDelAuth || !effectiveDelAuth.role) {
      throw trackerError_('UNAUTHORIZED', 'Authentication required.');
    }
    if (
      effectiveDelAuth.companyId &&
      effectiveDelAuth.role !== TRACKER_ROLES.SUPER_ADMIN &&
      rowCompanyId !== effectiveDelAuth.companyId
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'You cannot delete a requirement belonging to another organization.'
      );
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

    var fullState = readAllTrackerState_();
    var scopedState =
      effectiveDelAuth && effectiveDelAuth.role
        ? scopeTrackerStateForAuth_(fullState, effectiveDelAuth, rowCompanyId)
        : fullState;

    return {
      deleted: true,
      requirementId: reqId,
      state: scopedState,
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
    var matchedRecruiter = findUserById_(users, recruiterId);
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

    var targetCompanyId = resolveWriteCompanyId_(
      auth,
      input.companyId ? String(input.companyId).trim() : '',
      matchedRecruiter.companyId
    );
    if (matchedRecruiter.companyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Cannot assign a daily target to a recruiter from another organization.'
      );
    }
    if (
      auth &&
      auth.role === TRACKER_ROLES.MANAGER &&
      matchedRecruiter.managerId !== auth.userId
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Managers can only set daily targets for recruiters assigned to them.'
      );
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
    if (matchedRequirement.companyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Requirement belongs to a different organization.'
      );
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
      targetCompanyId,
    ];

    if (targetRowIndex > 0) {
      var editRange = sheet.getRange(targetRowIndex, 1, 1, rowData.length);
      sheet.getRange(targetRowIndex, 2).setNumberFormat('@');
      editRange.setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
      sheet.getRange(sheet.getLastRow(), 2).setNumberFormat('@');
    }

    var fullState = readAllTrackerState_();
    var scopedState = auth
      ? scopeTrackerStateForAuth_(fullState, auth, targetCompanyId)
      : fullState;

    return {
      target: {
        targetId: finalTargetId,
        targetDate: targetDate,
        recruiterId: recruiterId,
        requirementId: requirementId,
        dailyTarget: dailyTarget,
        updatedBy: updatedBy,
        updatedAt: now,
        companyId: targetCompanyId,
      },
      state: scopedState,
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
    var matchedRecruiter = findUserById_(users, recruiterId);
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

    var targetCompanyId = resolveWriteCompanyId_(
      auth,
      input.companyId ? String(input.companyId).trim() : '',
      matchedRecruiter.companyId
    );
    if (matchedRecruiter.companyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Cannot assign a monthly target to a recruiter from another organization.'
      );
    }
    if (
      auth &&
      auth.role === TRACKER_ROLES.MANAGER &&
      matchedRecruiter.managerId !== auth.userId
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Managers can only set monthly targets for recruiters assigned to them.'
      );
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
      targetCompanyId,
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    var fullState = readAllTrackerState_();
    var scopedState = auth
      ? scopeTrackerStateForAuth_(fullState, auth, targetCompanyId)
      : fullState;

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
        companyId: targetCompanyId,
      },
      state: scopedState,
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
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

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
    var existingCompanyId = DEFAULT_COMPANY_ID;

    for (var r = 1; r < values.length; r++) {
      if (String(values[r][0] || '').trim() === requestedTargetId) {
        targetRowIndex = r + 1;
        existingRecruiterId = String(values[r][1] || '').trim();
        existingMonth = parseInt(values[r][2], 10);
        existingYear = parseInt(values[r][3], 10);
        existingCreatedAt = normalizeTimestamp_(values[r][5]);
        existingCompanyId = String(values[r][8] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
        break;
      }
    }

    if (targetRowIndex === -1) {
      throw trackerError_('NOT_FOUND', 'Monthly target record not found.');
    }

    var targetCompanyId = resolveWriteCompanyId_(
      auth,
      input.companyId ? String(input.companyId).trim() : '',
      existingCompanyId
    );
    if (existingCompanyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Cannot update a monthly target belonging to another organization.'
      );
    }

    var existingRecruiter = findUserById_(users, existingRecruiterId);
    if (
      auth &&
      auth.role === TRACKER_ROLES.MANAGER &&
      (!existingRecruiter ||
        existingRecruiter.companyId !== targetCompanyId ||
        existingRecruiter.managerId !== auth.userId)
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Managers can only update monthly targets for recruiters assigned to them.'
      );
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
      var matchedRecruiter = findUserById_(users, finalRecruiterId);
      if (
        !matchedRecruiter ||
        matchedRecruiter.role !== 'Recruiter' ||
        matchedRecruiter.status !== 'Active' ||
        matchedRecruiter.companyId !== targetCompanyId
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Selected recruiter must be an Active Recruiter in the same organization.'
        );
      }
      if (
        auth &&
        auth.role === TRACKER_ROLES.MANAGER &&
        matchedRecruiter.managerId !== auth.userId
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers can only update monthly targets for recruiters assigned to them.'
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
      targetCompanyId,
    ];

    sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);

    var fullState = readAllTrackerState_();
    var scopedState = auth
      ? scopeTrackerStateForAuth_(fullState, auth, targetCompanyId)
      : fullState;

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
        companyId: targetCompanyId,
      },
      state: scopedState,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerGetMonthlyTargets_(filters, auth) {
  var requestedRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';
  var requestedCompanyId = filters && filters.companyId ? String(filters.companyId).trim() : '';
  var ss = getTrackerSpreadsheet_();
  var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  var users = readUsersRows_(usersSheet);

  var effectiveCompanyId = '';
  var allowedRecruiterIds = null;

  if (auth) {
    if (auth.role === TRACKER_ROLES.SUPER_ADMIN) {
      effectiveCompanyId = requestedCompanyId;
    } else {
      if (requestedCompanyId && requestedCompanyId !== auth.companyId) {
        throw trackerError_('FORBIDDEN', 'Cannot view monthly targets for another organization.');
      }
      effectiveCompanyId = auth.companyId;
    }

    if (auth.role === TRACKER_ROLES.RECRUITER) {
      if (requestedRecruiterId && requestedRecruiterId !== auth.userId) {
        throw trackerError_(
          'FORBIDDEN',
          'Recruiters can only view their own monthly targets.'
        );
      }
      requestedRecruiterId = auth.userId;
    } else if (auth.role === TRACKER_ROLES.MANAGER) {
      allowedRecruiterIds = getManagedRecruiterIds_(users, auth.companyId, auth.userId);
      if (requestedRecruiterId && allowedRecruiterIds.indexOf(requestedRecruiterId) === -1) {
        throw trackerError_(
          'FORBIDDEN',
          'Managers can only view monthly targets for recruiters assigned to them.'
        );
      }
    } else if (auth.role === TRACKER_ROLES.ADMIN && requestedRecruiterId) {
      var targetRec = findUserById_(users, requestedRecruiterId);
      if (!targetRec || targetRec.companyId !== auth.companyId) {
        throw trackerError_(
          'FORBIDDEN',
          'Cannot view monthly targets for a recruiter outside your organization.'
        );
      }
    }
  }

  var filterMonth =
    filters && filters.targetMonth !== undefined && filters.targetMonth !== null && String(filters.targetMonth).trim() !== ''
      ? parseMonthInt_(filters.targetMonth)
      : null;
  var filterYear =
    filters && filters.targetYear !== undefined && filters.targetYear !== null && String(filters.targetYear).trim() !== ''
      ? parseYearInt_(filters.targetYear)
      : null;

  var sheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
    TRACKER_HEADERS.MONTHLY_TARGETS
  );
  var rows = readMonthlyTargetsRows_(sheet);

  var filtered = rows.filter(function (row) {
    if (effectiveCompanyId && row.companyId !== effectiveCompanyId) return false;
    if (allowedRecruiterIds && allowedRecruiterIds.indexOf(row.recruiterId) === -1) return false;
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
  var ss = getTrackerSpreadsheet_();
  var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  var users = readUsersRows_(usersSheet);

  if (auth && auth.role === TRACKER_ROLES.RECRUITER) {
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

  var targetUser = findUserById_(users, requestedRecruiterId);
  if (!targetUser) {
    if (auth && auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
      throw trackerError_(
        'FORBIDDEN',
        'You do not have permission to view performance for this recruiter.'
      );
    }
    throw trackerError_('NOT_FOUND', 'Recruiter not found.');
  }
  if (auth) {
    if (auth.role !== TRACKER_ROLES.SUPER_ADMIN && targetUser.companyId !== auth.companyId) {
      throw trackerError_(
        'FORBIDDEN',
        'You do not have permission to view performance for this recruiter.'
      );
    }
    if (
      auth.role === TRACKER_ROLES.MANAGER &&
      (targetUser.role !== TRACKER_ROLES.RECRUITER || targetUser.managerId !== auth.userId)
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Managers can only view performance for recruiters assigned to them.'
      );
    }
  }

  var targetMonth = parseMonthInt_(input.targetMonth);
  var targetYear = parseYearInt_(input.targetYear);
  var monthPrefix =
    String(targetYear) + '-' + ('00' + String(targetMonth)).slice(-2);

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
      row.companyId === targetUser.companyId &&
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
      sub.companyId === targetUser.companyId &&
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
    companyId: targetUser.companyId,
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
  if (auth && auth.role === TRACKER_ROLES.MANAGER) {
    throw trackerError_(
      'FORBIDDEN',
      'Managers have view-only access to recruiter submissions.'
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
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedRecruiter = findUserById_(users, recruiterId);
    if (!matchedRecruiter) {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter does not exist.');
    }
    if (matchedRecruiter.role !== TRACKER_ROLES.RECRUITER) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Submissions can only be recorded for Recruiter accounts.'
      );
    }
    if (matchedRecruiter.status !== 'Active') {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Selected recruiter account is Inactive.'
      );
    }

    var targetCompanyId = resolveWriteCompanyId_(
      auth,
      input.companyId ? String(input.companyId).trim() : '',
      matchedRecruiter.companyId
    );
    if (matchedRecruiter.companyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Recruiter does not belong to the target organization.'
      );
    }

    var reqSheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );
    var requirements = readRequirementsRows_(reqSheet);
    var targetReq = null;
    for (var i = 0; i < requirements.length; i++) {
      if (requirements[i].requirementId === requirementId) {
        targetReq = requirements[i];
        break;
      }
    }
    if (!targetReq) {
      throw trackerError_('VALIDATION_ERROR', 'Selected requirement does not exist.');
    }
    if (targetReq.companyId !== targetCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Requirement belongs to a different organization.'
      );
    }

    if (auth && auth.role === 'Recruiter') {
      if (targetReq.assignedRecruiterIds.indexOf(auth.userId) === -1) {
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

    // Always generate submissionId server-side on insert to prevent cross-company ID collisions.
    var finalSubmissionId = existingSubmissionId || generateTrackerId_('SUB');

    var rowData = [
      finalSubmissionId,
      submissionDate,
      recruiterId,
      requirementId,
      profilesSubmitted,
      sanitizeCell_(notes),
      now,
      targetCompanyId,
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 2).setNumberFormat('@');
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
      sheet.getRange(sheet.getLastRow(), 2).setNumberFormat('@');
    }

    var fullState = readAllTrackerState_();
    var nextState = auth
      ? scopeTrackerStateForAuth_(fullState, auth, targetCompanyId)
      : fullState;

    return {
      submission: {
        submissionId: finalSubmissionId,
        submissionDate: submissionDate,
        recruiterId: recruiterId,
        requirementId: requirementId,
        profilesSubmitted: profilesSubmitted,
        notes: notes,
        updatedAt: now,
        companyId: targetCompanyId,
      },
      state: nextState,
    };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                     Company & Platform Settings Handlers                   */
/* -------------------------------------------------------------------------- */

function handleTrackerCompanyList_(auth) {
  var ss = getTrackerSpreadsheet_();
  var compSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.COMPANIES,
    TRACKER_HEADERS.COMPANIES
  );
  ensureDefaultCompanySeed_(ss);
  var companies = readCompaniesRows_(compSheet);

  if (auth && auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    companies = companies.filter(function (c) {
      return c.companyId === auth.companyId;
    });
  }

  return {
    companies: companies,
  };
}

function handleTrackerCompanyUpsert_(input, auth) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    throw trackerError_('FORBIDDEN', 'Only Super Admin can manage client companies.');
  }
  if (!input || !input.companyName || !String(input.companyName).trim()) {
    throw trackerError_('VALIDATION_ERROR', 'companyName is required.');
  }

  var cleanName = String(input.companyName).trim();
  var requestedId = input.companyId ? String(input.companyId).trim() : '';
  if (requestedId) {
    if (requestedId === PLATFORM_COMPANY_ID) {
      throw trackerError_('VALIDATION_ERROR', 'PLATFORM is reserved and cannot be used as a client company.');
    }
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(requestedId)) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'companyId must be 2–40 characters using uppercase letters, numbers, hyphens, or underscores.'
      );
    }
  }

  var status = String(input.status || 'Active').trim();
  if (status !== 'Active' && status !== 'Inactive') {
    throw trackerError_('VALIDATION_ERROR', 'Company status must be Active or Inactive.');
  }
  if (requestedId === DEFAULT_COMPANY_ID && status !== 'Active') {
    throw trackerError_(
      'VALIDATION_ERROR',
      'COMP-DEFAULT cannot be set to Inactive while legacy modules rely on it.'
    );
  }

  var primaryAdminEmail = input.primaryAdminEmail ? normalizeEmail_(input.primaryAdminEmail) : '';
  if (primaryAdminEmail && !isValidEmail_(primaryAdminEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'primaryAdminEmail must be a valid email address.');
  }

  var domain = input.domain ? String(input.domain).trim() : '';
  var notes = input.notes ? String(input.notes).trim() : '';

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.COMPANIES,
      TRACKER_HEADERS.COMPANIES
    );
    ensureDefaultCompanySeed_(ss);

    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingCreatedAt = new Date().toISOString();
    var existingCreatedBy = auth.userId;
    var existingDomain = '';
    var existingNotes = '';
    var existingAdminEmail = '';

    for (var r = 1; r < values.length; r++) {
      var rowId = String(values[r][0] || '').trim();
      var rowName = unescapeCell_(values[r][1]).toLowerCase();
      if (requestedId && rowId === requestedId) {
        targetRowIndex = r + 1;
        existingCreatedAt = normalizeTimestamp_(values[r][6]) || existingCreatedAt;
        existingCreatedBy = unescapeCell_(values[r][8]) || auth.userId;
        existingAdminEmail = unescapeCell_(values[r][3]);
        existingDomain = unescapeCell_(values[r][4]);
        existingNotes = unescapeCell_(values[r][5]);
      } else if (rowId && rowName === cleanName.toLowerCase()) {
        throw trackerError_(
          'DUPLICATE_COMPANY',
          'A company with this name already exists.'
        );
      }
    }

    var finalCompanyId = requestedId || generateTrackerId_('COMP');
    var now = new Date().toISOString();
    var finalPrimaryEmail =
      input.primaryAdminEmail !== undefined ? primaryAdminEmail : existingAdminEmail;
    var finalDomain = input.domain !== undefined ? domain : existingDomain;
    var finalNotes = input.notes !== undefined ? notes : existingNotes;

    var rowData = [
      finalCompanyId,
      sanitizeCell_(cleanName),
      status,
      sanitizeCell_(finalPrimaryEmail),
      sanitizeCell_(finalDomain),
      sanitizeCell_(finalNotes),
      existingCreatedAt,
      now,
      sanitizeCell_(existingCreatedBy),
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    var companies = readCompaniesRows_(sheet);
    var savedCompany = null;
    for (var i = 0; i < companies.length; i++) {
      if (companies[i].companyId === finalCompanyId) {
        savedCompany = companies[i];
        break;
      }
    }

    return {
      company: savedCompany,
      companies: companies,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTrackerSettingsGet_(auth) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    throw trackerError_('FORBIDDEN', 'Only Super Admin can view platform settings.');
  }
  var ss = getTrackerSpreadsheet_();
  var sheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.PLATFORM_SETTINGS,
    TRACKER_HEADERS.PLATFORM_SETTINGS
  );
  return {
    settings: readPlatformSettingsRows_(sheet),
  };
}

function handleTrackerSettingsUpsert_(input, auth) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    throw trackerError_('FORBIDDEN', 'Only Super Admin can modify platform settings.');
  }
  var items = Array.isArray(input) ? input : [input];
  if (items.length === 0 || !items[0] || !items[0].settingKey) {
    throw trackerError_('VALIDATION_ERROR', 'settingKey and settingValue are required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.PLATFORM_SETTINGS,
      TRACKER_HEADERS.PLATFORM_SETTINGS
    );
    var now = new Date().toISOString();

    for (var k = 0; k < items.length; k++) {
      var item = items[k] || {};
      var key = String(item.settingKey || '').trim();
      if (!key) {
        throw trackerError_('VALIDATION_ERROR', 'settingKey cannot be empty.');
      }
      if (/(SECRET|PASSWORD|PRIVATE_KEY|API_KEY|TOKEN)/i.test(key)) {
        throw trackerError_(
          'VALIDATION_ERROR',
          'Secrets and API keys must be stored in Script Properties, not Platform_Settings.'
        );
      }
      var val = item.settingValue == null ? '' : String(item.settingValue).trim();
      var desc = item.description == null ? '' : String(item.description).trim();

      var values = sheet.getDataRange().getValues();
      var targetRowIndex = -1;
      var existingDesc = '';
      for (var r = 1; r < values.length; r++) {
        if (String(values[r][0] || '').trim() === key) {
          targetRowIndex = r + 1;
          existingDesc = unescapeCell_(values[r][2]);
          break;
        }
      }

      var rowData = [
        sanitizeCell_(key),
        sanitizeCell_(val),
        sanitizeCell_(item.description !== undefined ? desc : existingDesc),
        now,
        sanitizeCell_(auth.email || auth.userId),
      ];
      if (targetRowIndex > 0) {
        sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
      }
    }

    return {
      settings: readPlatformSettingsRows_(sheet),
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
  var compSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.COMPANIES,
    TRACKER_HEADERS.COMPANIES
  );
  ensureDefaultCompanySeed_(ss);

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
    companies: readCompaniesRows_(compSheet),
    users: readUsersRows_(usersSheet),
    requirements: readRequirementsRows_(reqSheet),
    targets: readTargetsRows_(tgtSheet),
    monthlyTargets: readMonthlyTargetsRows_(mtSheet),
    submissions: readSubmissionsRows_(subSheet),
  };
}

function resolveWriteCompanyId_(auth, requestedCompanyId, fallbackCompanyId) {
  if (!auth || !auth.role) {
    throw trackerError_('UNAUTHORIZED', 'Authentication required.');
  }
  if (auth.role === TRACKER_ROLES.SUPER_ADMIN) {
    var chosen = requestedCompanyId || fallbackCompanyId || '';
    if (!chosen || chosen === PLATFORM_COMPANY_ID) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'A valid client companyId is required for this operation.'
      );
    }
    return chosen;
  }
  var callerComp = String(auth.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  if (requestedCompanyId && requestedCompanyId !== callerComp) {
    throw trackerError_(
      'FORBIDDEN',
      'You cannot access or modify records belonging to another organization.'
    );
  }
  return callerComp;
}

function findUserById_(users, userId) {
  var cleanId = String(userId || '').trim();
  if (!cleanId) return null;
  for (var i = 0; i < users.length; i++) {
    if (users[i].userId === cleanId) {
      return users[i];
    }
  }
  return null;
}

function getManagedRecruiterIds_(users, companyId, managerId) {
  var out = [];
  for (var i = 0; i < users.length; i++) {
    if (
      users[i].companyId === companyId &&
      users[i].role === TRACKER_ROLES.RECRUITER &&
      users[i].managerId === managerId
    ) {
      out.push(users[i].userId);
    }
  }
  return out;
}

function normalizeCompatAuth_(auth) {
  if (!auth) return null;
  if (!auth.role && auth.user) {
    return {
      userId: auth.user.userId,
      name: auth.user.name,
      email: auth.user.email,
      role: auth.user.role,
      companyId: auth.user.companyId || DEFAULT_COMPANY_ID,
      managerId: auth.user.managerId || '',
    };
  }
  return auth;
}

function scopeTrackerStateForAuth_(fullState, auth, requestedCompanyId) {
  var allCompanies = fullState.companies || [];
  var effectiveAuth = normalizeCompatAuth_(auth);
  if (!effectiveAuth) {
    return fullState;
  }

  if (effectiveAuth.role === TRACKER_ROLES.SUPER_ADMIN) {
    var filterCompId = requestedCompanyId ? String(requestedCompanyId).trim() : '';
    if (!filterCompId || filterCompId === 'ALL' || filterCompId === PLATFORM_COMPANY_ID) {
      return {
        companies: allCompanies,
        activeCompanyId: filterCompId === 'ALL' ? 'ALL' : filterCompId || null,
        users: fullState.users,
        requirements: fullState.requirements,
        targets: fullState.targets,
        monthlyTargets: fullState.monthlyTargets || [],
        submissions: fullState.submissions,
      };
    }
    return {
      companies: allCompanies,
      activeCompanyId: filterCompId,
      users: fullState.users.filter(function (u) {
        return u.companyId === filterCompId;
      }),
      requirements: fullState.requirements.filter(function (r) {
        return r.companyId === filterCompId;
      }),
      targets: fullState.targets.filter(function (t) {
        return t.companyId === filterCompId;
      }),
      monthlyTargets: (fullState.monthlyTargets || []).filter(function (mt) {
        return mt.companyId === filterCompId;
      }),
      submissions: fullState.submissions.filter(function (s) {
        return s.companyId === filterCompId;
      }),
    };
  }

  var companyId = String(effectiveAuth.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  if (requestedCompanyId && requestedCompanyId !== companyId) {
    throw trackerError_(
      'FORBIDDEN',
      'You do not have permission to access another organization.'
    );
  }
  var ownCompanies = allCompanies.filter(function (c) {
    return c.companyId === companyId;
  });

  if (effectiveAuth.role === TRACKER_ROLES.ADMIN) {
    return {
      companies: ownCompanies,
      activeCompanyId: companyId,
      users: fullState.users.filter(function (u) {
        return u.companyId === companyId;
      }),
      requirements: fullState.requirements.filter(function (r) {
        return r.companyId === companyId;
      }),
      targets: fullState.targets.filter(function (t) {
        return t.companyId === companyId;
      }),
      monthlyTargets: (fullState.monthlyTargets || []).filter(function (mt) {
        return mt.companyId === companyId;
      }),
      submissions: fullState.submissions.filter(function (s) {
        return s.companyId === companyId;
      }),
    };
  }

  if (effectiveAuth.role === TRACKER_ROLES.MANAGER) {
    var managedIds = getManagedRecruiterIds_(fullState.users, companyId, effectiveAuth.userId);
    var managedSet = {};
    for (var m = 0; m < managedIds.length; m++) {
      managedSet[managedIds[m]] = true;
    }

    var mgrReqIds = {};
    var mgrReqs = fullState.requirements.filter(function (req) {
      if (req.companyId !== companyId) return false;
      for (var i = 0; i < req.assignedRecruiterIds.length; i++) {
        if (managedSet[req.assignedRecruiterIds[i]]) {
          mgrReqIds[req.requirementId] = true;
          return true;
        }
      }
      return false;
    });

    return {
      companies: ownCompanies,
      activeCompanyId: companyId,
      users: fullState.users.filter(function (u) {
        return (
          u.companyId === companyId &&
          (u.userId === effectiveAuth.userId || managedSet[u.userId])
        );
      }),
      requirements: mgrReqs,
      targets: fullState.targets.filter(function (t) {
        return (
          t.companyId === companyId &&
          managedSet[t.recruiterId] &&
          mgrReqIds[t.requirementId]
        );
      }),
      monthlyTargets: (fullState.monthlyTargets || []).filter(function (mt) {
        return mt.companyId === companyId && managedSet[mt.recruiterId];
      }),
      submissions: fullState.submissions.filter(function (s) {
        return (
          s.companyId === companyId &&
          managedSet[s.recruiterId] &&
          mgrReqIds[s.requirementId]
        );
      }),
    };
  }

  var scopedRec = scopeStateForRecruiter_(fullState, effectiveAuth.userId, companyId);
  scopedRec.companies = ownCompanies;
  scopedRec.activeCompanyId = companyId;
  return scopedRec;
}

function scopeStateForRecruiter_(fullState, recruiterId, companyId) {
  var filterComp = companyId || DEFAULT_COMPANY_ID;
  var assignedReqIds = {};
  var scopedRequirements = fullState.requirements.filter(function (req) {
    if ((req.companyId || DEFAULT_COMPANY_ID) !== filterComp) return false;
    var assigned = req.assignedRecruiterIds.indexOf(recruiterId) !== -1;
    if (assigned) {
      assignedReqIds[req.requirementId] = true;
    }
    return assigned;
  });

  return {
    users: fullState.users.filter(function (u) {
      return u.userId === recruiterId && (u.companyId || DEFAULT_COMPANY_ID) === filterComp;
    }),
    requirements: scopedRequirements,
    targets: fullState.targets.filter(function (t) {
      return (
        (t.companyId || DEFAULT_COMPANY_ID) === filterComp &&
        t.recruiterId === recruiterId &&
        assignedReqIds[t.requirementId]
      );
    }),
    monthlyTargets: (fullState.monthlyTargets || []).filter(function (t) {
      return (t.companyId || DEFAULT_COMPANY_ID) === filterComp && t.recruiterId === recruiterId;
    }),
    submissions: fullState.submissions.filter(function (s) {
      return (
        (s.companyId || DEFAULT_COMPANY_ID) === filterComp &&
        s.recruiterId === recruiterId &&
        assignedReqIds[s.requirementId]
      );
    }),
  };
}

function readCompaniesRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var companyId = String(values[r][0] || '').trim();
    if (!companyId) continue;
    out.push({
      companyId: companyId,
      companyName: unescapeCell_(values[r][1]),
      status: String(values[r][2] || 'Active').trim(),
      primaryAdminEmail: unescapeCell_(values[r][3]).toLowerCase(),
      domain: unescapeCell_(values[r][4]),
      notes: unescapeCell_(values[r][5]),
      createdAt: normalizeTimestamp_(values[r][6]),
      updatedAt: normalizeTimestamp_(values[r][7]),
      createdBy: unescapeCell_(values[r][8]),
    });
  }
  return out;
}

function readPlatformSettingsRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var settingKey = unescapeCell_(values[r][0]);
    if (!settingKey) continue;
    out.push({
      settingKey: settingKey,
      settingValue: unescapeCell_(values[r][1]),
      description: unescapeCell_(values[r][2]),
      updatedAt: normalizeTimestamp_(values[r][3]),
      updatedBy: unescapeCell_(values[r][4]),
    });
  }
  return out;
}

function readUsersRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var userId = String(values[r][0] || '').trim();
    if (!userId) continue;
    var role = String(values[r][3] || 'Recruiter').trim();
    var rawCompanyId = String(values[r][6] || '').trim();
    var companyId =
      rawCompanyId || (role === TRACKER_ROLES.SUPER_ADMIN ? '' : DEFAULT_COMPANY_ID);
    out.push({
      userId: userId,
      name: unescapeCell_(values[r][1]),
      email: unescapeCell_(values[r][2]).toLowerCase(),
      role: role,
      displayRole: getDisplayRoleLabel_(role),
      status: String(values[r][4] || 'Active').trim(),
      createdAt: normalizeTimestamp_(values[r][5]),
      companyId: companyId,
      managerId: String(values[r][7] || '').trim(),
      updatedAt: normalizeTimestamp_(values[r][8]),
      createdBy: unescapeCell_(values[r][9]),
    });
  }
  return out;
}

function readRequirementsRows_(sheet) {
  if (!sheet) return [];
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
      companyId: String(values[r][15] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID,
    });
  }
  return out;
}

function readTargetsRows_(sheet) {
  if (!sheet) return [];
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
      companyId: String(values[r][7] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID,
    });
  }
  return out;
}

function readMonthlyTargetsRows_(sheet) {
  if (!sheet) return [];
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
      companyId: String(values[r][8] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID,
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
  if (!sheet) return [];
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
      companyId: String(values[r][7] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID,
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
  var cid =
    user.companyId ||
    (user.role === TRACKER_ROLES.SUPER_ADMIN ? PLATFORM_COMPANY_ID : DEFAULT_COMPANY_ID);
  var payload = {
    jti: Utilities.getUuid(),
    uid: user.userId,
    email: user.email,
    role: user.role,
    cid: cid,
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

function ensureDefaultCompanySeed_(ss) {
  var sheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.COMPANIES,
    TRACKER_HEADERS.COMPANIES
  );
  if (sheet.getLastRow() <= 1) {
    var now = new Date().toISOString();
    var configuredCompanyName = PropertiesService.getScriptProperties().getProperty(
      'DEFAULT_COMPANY_NAME'
    );
    var defaultName = String(configuredCompanyName || DEFAULT_COMPANY_NAME).trim() || DEFAULT_COMPANY_NAME;
    sheet.appendRow([
      DEFAULT_COMPANY_ID,
      sanitizeCell_(defaultName),
      'Active',
      '',
      '',
      'Auto-created default organization preserving existing single-tenant records.',
      now,
      now,
      'SYSTEM_SEED',
    ]);
  }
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
    var now = new Date().toISOString();

    sheet.appendRow([
      'USR-ADMIN-01',
      'Recruitment Manager',
      sanitizeCell_(adminEmail),
      'Admin',
      'Active',
      now,
      DEFAULT_COMPANY_ID,
      '',
      now,
      'SYSTEM_SEED',
    ]);
  }
}

/* -------------------------------------------------------------------------- */
/*                Backup, Read-Only Dry-Run & Phase 1 Migration               */
/* -------------------------------------------------------------------------- */

function createPreMigrationSheetBackup_(options) {
  var ss = getTrackerSpreadsheet_();
  var fileId = ss.getId();
  var sourceFile = DriveApp.getFileById(fileId);
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'UTC', 'yyyyMMdd_HHmmss');
  var backupName = sourceFile.getName() + ' — Phase1_Backup_' + stamp;
  var backupFile = sourceFile.makeCopy(backupName);
  var result = {
    sourceSpreadsheetId: fileId,
    backupFileId: backupFile.getId(),
    backupFileName: backupFile.getName(),
    backupUrl: backupFile.getUrl(),
    createdAt: new Date().toISOString(),
  };
  if (options && options.recordInProperties === true) {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('LAST_PHASE1_BACKUP_FILE_ID', result.backupFileId);
    props.setProperty('LAST_PHASE1_BACKUP_AT', result.createdAt);
  }
  return result;
}

function normalizeHeaderToken_(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function inspectSheetHeaderCompatibility_(sheet, expectedHeaders) {
  var lastCol = sheet.getLastColumn();
  if (lastCol === 0 || sheet.getLastRow() === 0) {
    return {
      mismatches: [],
      columnsToAppend: expectedHeaders.slice(),
      headerIndexMap: {},
    };
  }
  var headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
  var mismatches = [];
  var headerIndexMap = {};
  var checkLen = Math.min(headerRow.length, expectedHeaders.length);
  for (var c = 0; c < checkLen; c++) {
    var actual = String(headerRow[c] || '').trim();
    var expected = expectedHeaders[c];
    if (actual) {
      headerIndexMap[actual] = c;
    }
    if (normalizeHeaderToken_(actual) !== normalizeHeaderToken_(expected)) {
      mismatches.push({
        columnNumber: c + 1,
        expected: expected,
        actual: actual || '(blank)',
      });
    }
  }
  for (var extra = checkLen; extra < headerRow.length; extra++) {
    var extraVal = String(headerRow[extra] || '').trim();
    if (extraVal) {
      headerIndexMap[extraVal] = extra;
    }
  }
  var columnsToAppend =
    lastCol < expectedHeaders.length ? expectedHeaders.slice(lastCol) : [];
  return {
    mismatches: mismatches,
    columnsToAppend: columnsToAppend,
    headerIndexMap: headerIndexMap,
  };
}

/**
 * 100% read-only Phase 1 migration dry-run. Does NOT insert sheets, modify headers,
 * write cells, or change Script Properties.
 */
function dryRunPhase1Migration_() {
  var ss = getTrackerSpreadsheet_();
  var props = PropertiesService.getScriptProperties();

  var phase1Specs = [
    { key: 'COMPANIES', name: TRACKER_SHEET_NAMES.COMPANIES, headers: TRACKER_HEADERS.COMPANIES, companyColIdx: 0 },
    { key: 'PLATFORM_SETTINGS', name: TRACKER_SHEET_NAMES.PLATFORM_SETTINGS, headers: TRACKER_HEADERS.PLATFORM_SETTINGS, companyColIdx: -1 },
    { key: 'USERS', name: TRACKER_SHEET_NAMES.USERS, headers: TRACKER_HEADERS.USERS, companyColIdx: 6 },
    { key: 'REQUIREMENTS', name: TRACKER_SHEET_NAMES.REQUIREMENTS, headers: TRACKER_HEADERS.REQUIREMENTS, companyColIdx: 15 },
    { key: 'TARGETS', name: TRACKER_SHEET_NAMES.TARGETS, headers: TRACKER_HEADERS.TARGETS, companyColIdx: 7 },
    { key: 'MONTHLY_TARGETS', name: TRACKER_SHEET_NAMES.MONTHLY_TARGETS, headers: TRACKER_HEADERS.MONTHLY_TARGETS, companyColIdx: 8 },
    { key: 'SUBMISSIONS', name: TRACKER_SHEET_NAMES.SUBMISSIONS, headers: TRACKER_HEADERS.SUBMISSIONS, companyColIdx: 7 },
  ];

  var report = {
    mode: 'DRY_RUN_READ_ONLY',
    generatedAt: new Date().toISOString(),
    readyToMigrate: true,
    missingSheetsToCreate: [],
    columnsToAppend: {},
    headerMismatches: {},
    duplicateUserEmails: [],
    rowsToBackfillToDefaultCompany: {},
    preservedUnmodifiedTabs: {},
    superAdminTargetEmail: getConfiguredSuperAdminEmail_(),
    superAdminExistingRow: null,
    bootstrapState: readSuperAdminBootstrapState_(),
    backupRecorded: Boolean(props.getProperty('LAST_PHASE1_BACKUP_FILE_ID')),
    scriptPropertiesStatus: {
      AUTH_HMAC_SECRET: Boolean(props.getProperty('AUTH_HMAC_SECRET')),
      TRACKER_SHEET_ID: Boolean(props.getProperty('TRACKER_SHEET_ID')),
      SUPER_ADMIN_EMAIL: Boolean(props.getProperty('SUPER_ADMIN_EMAIL')),
      GEMINI_API_KEY: Boolean(props.getProperty('GEMINI_API_KEY')),
      RESUME_FOLDER_ID: Boolean(props.getProperty('RESUME_FOLDER_ID') || props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID')),
    },
    warnings: [],
  };

  for (var i = 0; i < phase1Specs.length; i++) {
    var spec = phase1Specs[i];
    var sheet = ss.getSheetByName(spec.name);
    if (!sheet) {
      report.missingSheetsToCreate.push(spec.name);
      report.columnsToAppend[spec.name] = spec.headers.slice();
      report.rowsToBackfillToDefaultCompany[spec.name] = 0;
      continue;
    }

    var compat = inspectSheetHeaderCompatibility_(sheet, spec.headers);
    report.columnsToAppend[spec.name] = compat.columnsToAppend;
    if (compat.mismatches.length > 0) {
      report.headerMismatches[spec.name] = compat.mismatches;
      report.readyToMigrate = false;
      report.warnings.push(
        'Header order mismatch detected on ' +
          spec.name +
          '. Resolve before running migratePhase1MultiTenant_().'
      );
    }

    var vals = sheet.getDataRange().getValues();
    var backfillCount = 0;
    var seenEmails = {};
    for (var r = 1; r < vals.length; r++) {
      var idCell = String(vals[r][0] || '').trim();
      if (!idCell) continue;
      if (spec.name === TRACKER_SHEET_NAMES.USERS) {
        var rowEmail = unescapeCell_(vals[r][2]).toLowerCase();
        var rowRole = String(vals[r][3] || '').trim();
        var rowStatus = String(vals[r][4] || '').trim();
        if (rowEmail) {
          if (seenEmails[rowEmail]) {
            report.duplicateUserEmails.push(rowEmail);
            report.readyToMigrate = false;
          } else {
            seenEmails[rowEmail] = true;
          }
        }
        if (rowEmail === report.superAdminTargetEmail) {
          report.superAdminExistingRow = {
            userId: idCell,
            email: rowEmail,
            currentRole: rowRole,
            currentStatus: rowStatus,
          };
        }
        if (rowRole !== TRACKER_ROLES.SUPER_ADMIN && spec.companyColIdx >= 0 && !String(vals[r][spec.companyColIdx] || '').trim()) {
          backfillCount += 1;
        }
      } else if (spec.companyColIdx >= 0 && !String(vals[r][spec.companyColIdx] || '').trim()) {
        backfillCount += 1;
      }
    }
    report.rowsToBackfillToDefaultCompany[spec.name] = backfillCount;
  }

  if (report.duplicateUserEmails.length > 0) {
    report.warnings.push(
      'Duplicate email address(es) detected in Tracker_Users: ' +
        report.duplicateUserEmails.join(', ') +
        '. Deduplicate before migrating.'
    );
  }

  // Count active COMP-DEFAULT admins excluding target Super Admin email
  var usersSheet = ss.getSheetByName(TRACKER_SHEET_NAMES.USERS);
  var remainingActiveAdmins = 0;
  if (usersSheet) {
    var userVals = usersSheet.getDataRange().getValues();
    for (var u = 1; u < userVals.length; u++) {
      var uId = String(userVals[u][0] || '').trim();
      var uEmail = unescapeCell_(userVals[u][2]).toLowerCase();
      var uRole = String(userVals[u][3] || '').trim();
      var uStatus = String(userVals[u][4] || '').trim();
      if (uId && uRole === 'Admin' && uStatus === 'Active' && uEmail !== report.superAdminTargetEmail) {
        remainingActiveAdmins += 1;
      }
    }
  }
  report.activeCompDefaultAdminsAfterBootstrap = remainingActiveAdmins;
  if (report.superAdminExistingRow && report.superAdminExistingRow.currentRole === 'Admin' && remainingActiveAdmins === 0) {
    report.warnings.push(
      'Current sole Active Admin (' +
        report.superAdminTargetEmail +
        ') will become platform SUPER_ADMIN after OTP bootstrap; create or designate a separate Company Admin for COMP-DEFAULT if needed.'
    );
  }

  // Verify Phase-2 / Registration tabs are untouched
  var preservedNames = [
    'Submissions',
    'Profile_Submissions',
    'Profile_Stage_History',
    'Resume_Text_Cache',
    'Interviews',
    'Offers',
    'Offer_Audit_History',
    'Onboarding_Documents',
    'Employee_Onboarding',
    'Calendar_Connections_Meta',
    'Interview_Schedules',
    'Followup_Schedules',
    'Candidate_Consents',
    'Followup_Conversations',
    'Communication_Logs',
  ];
  for (var p = 0; p < preservedNames.length; p++) {
    var ps = ss.getSheetByName(preservedNames[p]);
    if (ps) {
      report.preservedUnmodifiedTabs[preservedNames[p]] = Math.max(0, ps.getLastRow() - 1);
    }
  }

  return report;
}

/**
 * Idempotent Phase 1 schema & COMP-DEFAULT backfill migration using header verification
 * and bulk column writes. Does NOT auto-grant SUPER_ADMIN; follow with
 * prepareSuperAdminBootstrap_() + Email OTP claim.
 */
function migratePhase1MultiTenant_(options) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var hasBackupEvidence = Boolean(
      (options && (options.backupFileId || options.confirmBackupCompleted === true)) ||
        props.getProperty('LAST_PHASE1_BACKUP_FILE_ID')
    );
    if (!hasBackupEvidence) {
      throw trackerError_(
        'MIGRATION_BACKUP_REQUIRED',
        'Run createPreMigrationSheetBackup_() first and pass { backupFileId } (or { confirmBackupCompleted: true }) before executing migration.'
      );
    }

    var preflight = dryRunPhase1Migration_();
    if (Object.keys(preflight.headerMismatches).length > 0) {
      throw trackerError_(
        'SCHEMA_MISMATCH',
        'Migration aborted because existing sheet headers do not match expected Phase 1 order: ' +
          Object.keys(preflight.headerMismatches).join(', ')
      );
    }
    if (preflight.duplicateUserEmails.length > 0) {
      throw trackerError_(
        'DUPLICATE_EMAIL',
        'Migration aborted because Tracker_Users contains duplicate email(s): ' +
          preflight.duplicateUserEmails.join(', ')
      );
    }

    var ss = getTrackerSpreadsheet_();
    setupPhase1TrackerSheets_(ss);

    var now = new Date().toISOString();
    var backfilled = {
      Tracker_Users: 0,
      Requirements: 0,
      Daily_Targets: 0,
      Monthly_Targets: 0,
      Daily_Submissions: 0,
    };

    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var userVals = usersSheet.getDataRange().getValues();
    if (userVals.length > 1) {
      var dataRowCount = userVals.length - 1;
      var compCol = [];
      var updatedAtCol = [];
      var createdByCol = [];
      var compDirty = false;
      var updatedDirty = false;
      var createdDirty = false;

      for (var u = 1; u < userVals.length; u++) {
        var uId = String(userVals[u][0] || '').trim();
        var uRole = String(userVals[u][3] || '').trim();
        var currentComp = String(userVals[u][6] || '').trim();
        var currentUpdated = String(userVals[u][8] || '').trim();
        var currentCreatedBy = String(userVals[u][9] || '').trim();

        if (uId && uRole !== TRACKER_ROLES.SUPER_ADMIN && !currentComp) {
          compCol.push([DEFAULT_COMPANY_ID]);
          compDirty = true;
          backfilled.Tracker_Users += 1;
          if (!currentUpdated) {
            updatedAtCol.push([now]);
            updatedDirty = true;
          } else {
            updatedAtCol.push([userVals[u][8]]);
          }
          if (!currentCreatedBy) {
            createdByCol.push(['PHASE1_MIGRATION']);
            createdDirty = true;
          } else {
            createdByCol.push([userVals[u][9]]);
          }
        } else {
          compCol.push([userVals[u][6] == null ? '' : userVals[u][6]]);
          updatedAtCol.push([userVals[u][8] == null ? '' : userVals[u][8]]);
          createdByCol.push([userVals[u][9] == null ? '' : userVals[u][9]]);
        }
      }

      if (compDirty) {
        usersSheet.getRange(2, 7, dataRowCount, 1).setValues(compCol);
      }
      if (updatedDirty) {
        usersSheet.getRange(2, 9, dataRowCount, 1).setValues(updatedAtCol);
      }
      if (createdDirty) {
        usersSheet.getRange(2, 10, dataRowCount, 1).setValues(createdByCol);
      }
    }

    var singleColSpecs = [
      { key: 'Requirements', sheetName: TRACKER_SHEET_NAMES.REQUIREMENTS, headers: TRACKER_HEADERS.REQUIREMENTS, colNum: 16 },
      { key: 'Daily_Targets', sheetName: TRACKER_SHEET_NAMES.TARGETS, headers: TRACKER_HEADERS.TARGETS, colNum: 8 },
      { key: 'Monthly_Targets', sheetName: TRACKER_SHEET_NAMES.MONTHLY_TARGETS, headers: TRACKER_HEADERS.MONTHLY_TARGETS, colNum: 9 },
      { key: 'Daily_Submissions', sheetName: TRACKER_SHEET_NAMES.SUBMISSIONS, headers: TRACKER_HEADERS.SUBMISSIONS, colNum: 8 },
    ];

    for (var s = 0; s < singleColSpecs.length; s++) {
      var spec = singleColSpecs[s];
      var sh = ensureTrackerSheet_(ss, spec.sheetName, spec.headers);
      var vals = sh.getDataRange().getValues();
      if (vals.length <= 1) continue;
      var colValues = [];
      var colDirty = false;
      for (var r = 1; r < vals.length; r++) {
        var rowId = String(vals[r][0] || '').trim();
        var rawCell = vals[r][spec.colNum - 1];
        if (rowId && !String(rawCell || '').trim()) {
          colValues.push([DEFAULT_COMPANY_ID]);
          colDirty = true;
          backfilled[spec.key] += 1;
        } else {
          colValues.push([rawCell == null ? '' : rawCell]);
        }
      }
      if (colDirty) {
        sh.getRange(2, spec.colNum, colValues.length, 1).setValues(colValues);
      }
    }

    return {
      migratedAt: now,
      defaultCompanyId: DEFAULT_COMPANY_ID,
      backupFileId:
        (options && options.backupFileId) || props.getProperty('LAST_PHASE1_BACKUP_FILE_ID') || null,
      backfilledRows: backfilled,
      verification: dryRunPhase1Migration_(),
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Phase 2 read-only preflight across Profile Submissions, Offers & Onboarding,
 * and Interview Automation tabs. Verifies header compatibility and counts rows
 * missing a `companyId` value before any migration writes.
 */
function dryRunPhase2Migration_() {
  var ss = getTrackerSpreadsheet_();
  var modules = {};
  var hasHeaderMismatch = false;

  if (typeof dryRunPhase2ProfileSubmissions_ === 'function') {
    modules.profileSubmissions = dryRunPhase2ProfileSubmissions_(ss);
    if (modules.profileSubmissions.hasHeaderMismatch) hasHeaderMismatch = true;
  }
  if (typeof dryRunPhase2OffersOnboarding_ === 'function') {
    modules.offersOnboarding = dryRunPhase2OffersOnboarding_(ss);
    if (modules.offersOnboarding.hasHeaderMismatch) hasHeaderMismatch = true;
  }
  if (typeof dryRunPhase2InterviewAutomation_ === 'function') {
    modules.interviewAutomation = dryRunPhase2InterviewAutomation_(ss);
    if (modules.interviewAutomation.hasHeaderMismatch) hasHeaderMismatch = true;
  }

  return {
    spreadsheetId: ss.getId(),
    phase2Complete: isPhase2MigrationComplete_(),
    hasHeaderMismatch: hasHeaderMismatch,
    modules: modules,
  };
}

/**
 * Idempotent Phase 2 tenant-isolation migration across all 3 downstream modules.
 * Requires explicit backup confirmation (or prior backup evidence) and matching headers.
 * Sets `PHASE2_MIGRATION_COMPLETE = 'true'` ONLY after every module succeeds.
 */
function migratePhase2MultiTenant_(options) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var props = PropertiesService.getScriptProperties();
    var confirmed = Boolean(options && options.confirmBackupCompleted === true);
    var hasBackupEvidence =
      Boolean(options && options.backupFileId) ||
      Boolean(props.getProperty('LAST_PHASE2_BACKUP_FILE_ID')) ||
      Boolean(props.getProperty('LAST_PHASE1_BACKUP_FILE_ID'));

    if (!confirmed && !hasBackupEvidence) {
      throw trackerError_(
        'BACKUP_REQUIRED',
        'Phase 2 migration aborted: confirm backup completed or run createMigrationBackup_() first.'
      );
    }

    var preflight = dryRunPhase2Migration_();
    if (preflight.hasHeaderMismatch) {
      throw trackerError_(
        'SCHEMA_MISMATCH',
        'Phase 2 migration aborted because one or more module sheet headers do not match expected order.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    var results = {};

    if (typeof migratePhase2ProfileSubmissions_ === 'function') {
      results.profileSubmissions = migratePhase2ProfileSubmissions_(ss);
    }
    if (typeof migratePhase2OffersOnboarding_ === 'function') {
      results.offersOnboarding = migratePhase2OffersOnboarding_(ss);
    }
    if (typeof migratePhase2InterviewAutomation_ === 'function') {
      results.interviewAutomation = migratePhase2InterviewAutomation_(ss);
    }

    var now = new Date().toISOString();
    if (options && options.backupFileId) {
      props.setProperty('LAST_PHASE2_BACKUP_FILE_ID', String(options.backupFileId));
    }
    props.setProperty('PHASE2_MIGRATION_COMPLETE', 'true');
    props.setProperty('PHASE2_MIGRATED_AT', now);

    return {
      migratedAt: now,
      defaultCompanyId: DEFAULT_COMPANY_ID,
      phase2Complete: true,
      backupFileId:
        (options && options.backupFileId) ||
        props.getProperty('LAST_PHASE2_BACKUP_FILE_ID') ||
        props.getProperty('LAST_PHASE1_BACKUP_FILE_ID') ||
        null,
      results: results,
      verification: dryRunPhase2Migration_(),
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Shared Phase 2 helper used by downstream modules to inspect trailing `companyId`
 * columns without modifying any sheet.
 */
function inspectModuleCompanyIdTabs_(ss, specs) {
  var tabs = {};
  var hasHeaderMismatch = false;
  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    var sh = ss.getSheetByName(spec.sheetName);
    if (!sh) {
      tabs[spec.sheetName] = { exists: false, rows: 0, missingCompanyId: 0, headerOk: true };
      continue;
    }
    var lastCol = Math.max(sh.getLastColumn(), spec.headers.length);
    var existingHeaders =
      sh.getLastRow() >= 1 ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
    var headerOk = true;
    for (var h = 0; h < spec.headers.length - 1; h++) {
      var found = String(existingHeaders[h] || '').trim();
      if (found && found !== spec.headers[h]) {
        headerOk = false;
        hasHeaderMismatch = true;
        break;
      }
    }
    var trailingFound = String(existingHeaders[spec.headers.length - 1] || '').trim();
    if (trailingFound && trailingFound !== 'companyId') {
      headerOk = false;
      hasHeaderMismatch = true;
    }
    var missing = 0;
    var lastRow = sh.getLastRow();
    var dataRows = Math.max(0, lastRow - 1);
    if (dataRows > 0) {
      var vals = sh.getRange(2, 1, dataRows, Math.max(spec.headers.length, 1)).getValues();
      for (var r = 0; r < vals.length; r++) {
        var rowId = String(vals[r][0] || '').trim();
        var compCell = String(vals[r][spec.headers.length - 1] || '').trim();
        if (rowId && !compCell) {
          missing += 1;
        }
      }
    }
    tabs[spec.sheetName] = {
      exists: true,
      rows: dataRows,
      missingCompanyId: missing,
      headerOk: headerOk,
    };
  }
  return { hasHeaderMismatch: hasHeaderMismatch, tabs: tabs };
}

/**
 * Shared Phase 2 helper that appends the trailing `companyId` header if absent
 * and idempotently backfills blank `companyId` cells using an optional resolver
 * (e.g., inheriting `companyId` from a parent requirement/submission row) or COMP-DEFAULT.
 */
function backfillModuleCompanyIdTabs_(ss, specs, resolveFn) {
  var backfilled = {};
  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    var sh = ensureTrackerSheet_(ss, spec.sheetName, spec.headers);
    var colNum = spec.headers.length;
    var headerVal = String(sh.getRange(1, colNum).getValue() || '').trim();
    if (!headerVal) {
      sh.getRange(1, colNum).setValue('companyId');
    }
    var lastRow = sh.getLastRow();
    backfilled[spec.sheetName] = 0;
    if (lastRow <= 1) continue;

    var vals = sh.getRange(2, 1, lastRow - 1, colNum).getValues();
    var colValues = [];
    var dirty = false;
    for (var r = 0; r < vals.length; r++) {
      var rowId = String(vals[r][0] || '').trim();
      var rawComp = vals[r][colNum - 1];
      if (rowId && !String(rawComp || '').trim()) {
        var resolved =
          typeof resolveFn === 'function' ? resolveFn(spec.sheetName, vals[r]) : '';
        var compId = String(resolved || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
        colValues.push([compId]);
        dirty = true;
        backfilled[spec.sheetName] += 1;
      } else {
        colValues.push([rawComp == null ? '' : rawComp]);
      }
    }
    if (dirty) {
      sh.getRange(2, colNum, colValues.length, 1).setValues(colValues);
    }
  }
  return backfilled;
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
