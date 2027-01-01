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
  CLIENT_WORKSPACES: 'Tracker_Client_Workspaces',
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
  CLIENT_WORKSPACES: [
    'companyId',
    'companyName',
    'status',
    'folderId',
    'spreadsheetId',
    'resumesFolderId',
    'offersFolderId',
    'onboardingDocsFolderId',
    'backupsFolderId',
    'recruiterName',
    'recruiterRole',
    'companyWebsite',
    'interviewDateTime',
    'legacyCompanyId',
    'updatedAt',
    'updatedBy',
    'poc1Name',
    'poc1Email',
    'poc1Contact',
    'poc2Name',
    'poc2Email',
    'poc2Contact',
    'officeWorkingDays',
    'officeOpeningTime',
    'officeClosingTime',
    'logoFileId',
    'logoMimeType',
    'logoFileName',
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
    'contactNumber',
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
  ADMIN_MANAGER: 'ADMIN_MANAGER',
  RECRUITER: 'RECRUITER',
};

var ALL_TRACKER_ROLES = ['SUPER_ADMIN', 'ADMIN_MANAGER', 'RECRUITER'];
var PLATFORM_COMPANY_ID = 'PLATFORM';
var DEFAULT_COMPANY_ID = 'COMP-DEFAULT';
var DEFAULT_COMPANY_NAME = 'Default Organization';
var DEFAULT_SUPER_ADMIN_EMAIL = 'jacoban335@gmail.com';
var CLIENTS_SUPER_ADMIN_EMAIL = 'jacoban335@gmail.com';
var LEGACY_DEFAULT_COMPANY_UUID = '6ceb9f13-e0a2-441c-928a-4adb21ad7b60';
var COMPANIES_REGISTRY_JSON_NAME = 'Credence_TA360_Companies.json';
var BOOTSTRAP_TTL_MS = 30 * 60 * 1000; // 30-minute one-time claim window

var TRACKER_AUTH_CONFIG = {
  OTP_TTL_SECONDS: 300, // 5 minutes
  OTP_COOLDOWN_SECONDS: 60, // 1 minute between resend requests
  OTP_WINDOW_SECONDS: 900, // 15-minute sliding window for rate limiting & lockout
  OTP_MAX_REQUESTS_PER_WINDOW: 3,
  OTP_MAX_VERIFY_ATTEMPTS: 5,
  SESSION_TTL_MS: 8 * 60 * 60 * 1000, // 8 hours (durable revocation beyond CacheService 21600s cap)
};

/**
 * Canonicalizes stored/incoming role strings to the active 3-role hierarchy:
 *   - SUPER_ADMIN (platform-level only, never elevated from tenant roles)
 *   - ADMIN_MANAGER (client company admin/manager; maps legacy Admin/Manager on read)
 *   - RECRUITER (company-level recruiter; maps legacy Recruiter on read)
 */
function normalizeTrackerRole_(rawRole) {
  var cleaned = String(rawRole || '')
    .trim()
    .toUpperCase()
    .replace(/\s*\/\s*/g, '_')
    .replace(/[\s-]+/g, '_');
  if (cleaned === 'SUPER_ADMIN') return TRACKER_ROLES.SUPER_ADMIN;
  if (
    cleaned === 'ADMIN_MANAGER' ||
    cleaned === 'COMPANY_ADMIN' ||
    cleaned === 'ADMIN' ||
    cleaned === 'MANAGER'
  ) {
    return TRACKER_ROLES.ADMIN_MANAGER;
  }
  if (cleaned === 'RECRUITER') return TRACKER_ROLES.RECRUITER;
  return String(rawRole || '').trim();
}

function getDisplayRoleLabel_(role) {
  var normalized = normalizeTrackerRole_(role);
  if (normalized === TRACKER_ROLES.SUPER_ADMIN) return 'Super Admin';
  if (normalized === TRACKER_ROLES.ADMIN_MANAGER) return 'Admin / Manager';
  if (normalized === TRACKER_ROLES.RECRUITER) return 'Recruiter';
  return String(role || '');
}

/**
 * Dispatcher called from existing doPost(e).
 * Returns ContentService TextOutput when `body.action` is a `tracker.*` action,
 * or null so existing candidate registration & Android doPost handlers execute untouched.
 */
function dispatchTrackerAction_(body) {
  resetTrackerRequestCache_();
  var action = body && body.action ? String(body.action).trim() : '';
  if (action.indexOf('tracker.') !== 0) {
    return null;
  }

  if (typeof dispatchCandidatePoolAction_ === 'function') {
    var poolResponse = dispatchCandidatePoolAction_(action, body);
    if (poolResponse !== null) {
      return poolResponse;
    }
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
      var upsertUserAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertUser_(body.user || body, upsertUserAuth),
      });
    }
    if (action === 'tracker.deleteUser') {
      var delUserAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerDeleteUser_(body, delUserAuth),
      });
    }
    if (action === 'tracker.upsertRequirement') {
      var upsertReqAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertRequirement_(body.requirement || body, upsertReqAuth),
      });
    }
    if (action === 'tracker.deleteRequirement') {
      var delReqAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerDeleteRequirement_(body, delReqAuth),
      });
    }
    if (action === 'tracker.generateJd') {
      authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerGenerateJd_(body.input || body),
      });
    }
    if (action === 'tracker.setDailyTarget') {
      var targetAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetDailyTarget_(body.target || body, targetAuth),
      });
    }
    if (action === 'tracker.setMonthlyTarget') {
      var monthlyTargetAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetMonthlyTarget_(body.target || body, monthlyTargetAuth),
      });
    }
    if (action === 'tracker.updateMonthlyTarget') {
      var monthlyUpdateAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER']);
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
      var subAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER', 'RECRUITER']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerUpsertSubmission_(body.submission || body, subAuth),
      });
    }
    if (action === 'tracker.scope.set') {
      var setScopeAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerSetPortalScope_(body, setScopeAuth),
      });
    }
    if (action === 'tracker.company.list') {
      var compListAuth = authorizeTracker_(body, ALL_TRACKER_ROLES);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerCompanyList_(compListAuth, body),
      });
    }
    if (action === 'tracker.company.upsert') {
      var compUpsertAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      assertNotInClientViewForClientsApi_(compUpsertAuth, body);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerCompanyUpsert_(body.company || body, compUpsertAuth),
      });
    }
    if (action === 'tracker.company.provision') {
      var compProvisionAuth = authorizeTracker_(body, ['SUPER_ADMIN']);
      assertNotInClientViewForClientsApi_(compProvisionAuth, body);
      return trackerJsonResponse_({
        success: true,
        data: handleTrackerCompanyProvision_(body.company || body, compProvisionAuth),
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
    var errPayload = {
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'TRACKER_ERROR',
      message: err && err.message ? err.message : 'Unexpected tracker error.',
    };
    if (err && err.trackerData && typeof err.trackerData === 'object') {
      errPayload.data = err.trackerData;
    }
    return trackerJsonResponse_(errPayload);
  }
}

/**
 * One-time manual helper to create tracker tabs, seed COMP-DEFAULT + initial Admin user
 * (never auto-seeding SUPER_ADMIN), and initialize AUTH_HMAC_SECRET in Script Properties.
 * Preserves legacy Phase 1 sheets if present, never recreating retired target tabs on fresh setups.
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
  if (spreadsheet.getSheetByName(TRACKER_SHEET_NAMES.TARGETS)) {
    ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
  }
  if (spreadsheet.getSheetByName(TRACKER_SHEET_NAMES.MONTHLY_TARGETS)) {
    ensureTrackerSheet_(
      spreadsheet,
      TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
      TRACKER_HEADERS.MONTHLY_TARGETS
    );
  }
  ensureTrackerSheet_(spreadsheet, TRACKER_SHEET_NAMES.SUBMISSIONS, TRACKER_HEADERS.SUBMISSIONS);
  ensureDefaultCompanySeed_(spreadsheet);
  ensureDefaultAdminSeed_(spreadsheet);
  getAuthHmacSecret_();
}

/**
 * Idempotently ensures all 20 active operational sheets with exact schema definitions.
 * Candidates columns A–N are strictly preserved. Retired target sheets are NOT created.
 */
function setupAll20OperationalSheets_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  var sheets = [
    { name: TRACKER_SHEET_NAMES.COMPANIES, headers: TRACKER_HEADERS.COMPANIES },
    { name: TRACKER_SHEET_NAMES.PLATFORM_SETTINGS, headers: TRACKER_HEADERS.PLATFORM_SETTINGS },
    { name: TRACKER_SHEET_NAMES.USERS, headers: TRACKER_HEADERS.USERS },
    { name: TRACKER_SHEET_NAMES.REQUIREMENTS, headers: TRACKER_HEADERS.REQUIREMENTS },
    { name: TRACKER_SHEET_NAMES.SUBMISSIONS, headers: TRACKER_HEADERS.SUBMISSIONS },
    {
      name: 'Candidates',
      headers: [
        'Date',
        'Time',
        'Candidate Name',
        'Contact Number',
        'Email ID',
        'Total Experience',
        'Applied Role',
        'Current Company',
        'Current CTC',
        'Expected CTC',
        'Notice Period',
        'Source',
        'Resume Filename',
        'Resume URL',
      ],
    },
  ];

  for (var i = 0; i < sheets.length; i++) {
    ensureTrackerSheet_(spreadsheet, sheets[i].name, sheets[i].headers);
  }
  if (typeof setupProfileSubmissionSheets_ === 'function') {
    setupProfileSubmissionSheets_(spreadsheet);
  }
  if (typeof setupOffersOnboardingSheets_ === 'function') {
    setupOffersOnboardingSheets_(spreadsheet);
  }
  if (typeof setupInterviewAutomationSheets_ === 'function') {
    setupInterviewAutomationSheets_(spreadsheet);
  }

  try {
    var defaultSheet = spreadsheet.getSheetByName('Sheet1');
    if (defaultSheet && spreadsheet.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
      spreadsheet.deleteSheet(defaultSheet);
    }
  } catch (ignore) {}

  return [
    'Tracker_Companies',
    'Platform_Settings',
    'Tracker_Users',
    'Requirements',
    'Daily_Submissions',
    'Candidates',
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
}

function setupTrackerSheets() {
  var ss = getTrackerSpreadsheet_();
  setupAll20OperationalSheets_(ss);
  if (ss.getSheetByName(TRACKER_SHEET_NAMES.TARGETS)) {
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.TARGETS, TRACKER_HEADERS.TARGETS);
  }
  if (ss.getSheetByName(TRACKER_SHEET_NAMES.MONTHLY_TARGETS)) {
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.MONTHLY_TARGETS, TRACKER_HEADERS.MONTHLY_TARGETS);
  }
  ensureDefaultCompanySeed_(ss);
  ensureDefaultAdminSeed_(ss);
  getAuthHmacSecret_();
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

function getAuthUserCacheKey_(userId) {
  return 'AUTH_USER_V1:' + String(userId || '').trim();
}

function getAuthCompanyCacheKey_(companyId) {
  return 'AUTH_COMP_V1:' + String(companyId || '').trim();
}

function invalidateAuthUserCache_(userId) {
  var cleanId = String(userId || '').trim();
  if (!cleanId) return;
  if (_trackerRequestCache_) {
    delete _trackerRequestCache_.usersById[cleanId];
    _trackerRequestCache_.allUsers = null;
  }
  if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      CacheService.getScriptCache().remove(getAuthUserCacheKey_(cleanId));
    } catch (ignoreCache) {}
  }
}

function invalidateAuthCompanyCache_(companyId) {
  var cleanId = String(companyId || '').trim();
  if (!cleanId) return;
  if (_trackerRequestCache_) {
    delete _trackerRequestCache_.companiesById[cleanId];
    _trackerRequestCache_.allCompanies = null;
  }
  if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      CacheService.getScriptCache().remove(getAuthCompanyCacheKey_(cleanId));
    } catch (ignoreCache) {}
  }
}

function resolveCompanyForUser_(ss, user) {
  if (user.role === TRACKER_ROLES.SUPER_ADMIN) {
    return {
      companyId: PLATFORM_COMPANY_ID,
      companyName: 'Credence TA360 Platform',
      status: 'Active',
    };
  }
  var companyId = String(user.companyId || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
  var cache =
    typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function'
      ? CacheService.getScriptCache()
      : null;
  var cacheKey = getAuthCompanyCacheKey_(companyId);
  if (cache) {
    try {
      var cachedRaw = cache.get(cacheKey);
      if (cachedRaw) {
        var cachedComp = JSON.parse(cachedRaw);
        if (cachedComp && cachedComp.companyId === companyId) {
          if (cachedComp.status !== 'Active') {
            throw trackerError_(
              'COMPANY_DISABLED',
              'Your organization account is Inactive. Contact Platform Super Admin.'
            );
          }
          return cachedComp;
        }
      }
    } catch (err) {
      if (err && err.trackerCode) throw err;
    }
  }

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
  if (cache) {
    try {
      cache.put(
        cacheKey,
        JSON.stringify({
          companyId: matched.companyId,
          companyName: matched.companyName,
          status: matched.status,
        }),
        60
      );
    } catch (ignoreCachePut) {}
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
      phase2Complete: isPhase2MigrationComplete_(),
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
    phase2Complete: isPhase2MigrationComplete_(),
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
      clearPortalSessionScopeByJti_(jti);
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
  var cache =
    typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function'
      ? CacheService.getScriptCache()
      : null;
  var matchedUser = null;
  var userCacheKey = getAuthUserCacheKey_(payload.uid);
  if (cache) {
    try {
      var cachedUserRaw = cache.get(userCacheKey);
      if (cachedUserRaw) {
        var parsedUser = JSON.parse(cachedUserRaw);
        if (
          parsedUser &&
          parsedUser.userId === payload.uid &&
          String(parsedUser.email || '').toLowerCase() === String(payload.email || '').toLowerCase()
        ) {
          matchedUser = parsedUser;
        }
      }
    } catch (ignoreAuthCacheRead) {}
  }

  if (!matchedUser) {
    var usersSheet = ss.getSheetByName(TRACKER_SHEET_NAMES.USERS) || ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

    for (var i = 0; i < users.length; i++) {
      if (
        users[i].userId === payload.uid &&
        users[i].email.toLowerCase() === String(payload.email || '').toLowerCase()
      ) {
        matchedUser = users[i];
        break;
      }
    }

    if (matchedUser && cache) {
      try {
        cache.put(
          userCacheKey,
          JSON.stringify({
            userId: matchedUser.userId,
            name: matchedUser.name,
            email: matchedUser.email,
            role: matchedUser.role,
            storedRole: matchedUser.storedRole,
            status: matchedUser.status,
            companyId: matchedUser.companyId,
            managerId: matchedUser.managerId || '',
            createdBy: matchedUser.createdBy || '',
          }),
          60
        );
      } catch (ignoreAuthCachePut) {}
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

  // Invalidate tokens minted prior to an effective role or company reassignment
  var tokenCanonicalRole = payload.role ? normalizeTrackerRole_(payload.role) : '';
  if (tokenCanonicalRole && tokenCanonicalRole !== matchedUser.role) {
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

  if (allowedRoles && allowedRoles.length > 0) {
    var normalizedAllowed = allowedRoles.map(normalizeTrackerRole_);
    if (normalizedAllowed.indexOf(matchedUser.role) === -1) {
      throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
    }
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
  return normalizeTrackerRole_(role) === TRACKER_ROLES.SUPER_ADMIN;
}

function isCompanyAdminRole_(role) {
  return normalizeTrackerRole_(role) === TRACKER_ROLES.ADMIN_MANAGER;
}

function isRecruiterRole_(role) {
  return normalizeTrackerRole_(role) === TRACKER_ROLES.RECRUITER;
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
  var ownCompanyId =
    String(auth.companyId || '').trim() ||
    (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
  if (!ownCompanyId) {
    throw trackerError_(
      'FORBIDDEN',
      'Authenticated account is missing a verified organization assignment.'
    );
  }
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
  var ownCompanyId =
    String(auth.companyId || '').trim() ||
    (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
  var targetCompanyId =
    String(recordCompanyId || '').trim() ||
    (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
  if (!ownCompanyId || !targetCompanyId || targetCompanyId !== ownCompanyId) {
    throw trackerError_(
      'FORBIDDEN',
      (label || 'Record') + ' belongs to another organization or has no verified organization.'
    );
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/*                                Action Handlers                             */
/* -------------------------------------------------------------------------- */

function handleTrackerGetState_(auth, body) {
  var requestedCompanyId =
    body && body.companyId ? String(body.companyId).trim() : '';
  var fullState = readAllTrackerState_(auth, requestedCompanyId);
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

  var rawRequestedRole = String(input.role || 'Recruiter').trim();
  var requestedRoleToken = rawRequestedRole
    .toUpperCase()
    .replace(/\s*\/\s*/g, '_')
    .replace(/[\s-]+/g, '_');
  var requestedRole = '';
  var storedRole = '';
  if (requestedRoleToken === 'SUPER_ADMIN') {
    requestedRole = TRACKER_ROLES.SUPER_ADMIN;
    storedRole = 'SUPER_ADMIN';
  } else if (requestedRoleToken === 'ADMIN') {
    requestedRole = TRACKER_ROLES.ADMIN_MANAGER;
    storedRole = 'Admin';
  } else if (requestedRoleToken === 'MANAGER') {
    requestedRole = TRACKER_ROLES.ADMIN_MANAGER;
    storedRole = 'Manager';
  } else if (requestedRoleToken === 'ADMIN_MANAGER') {
    requestedRole = TRACKER_ROLES.ADMIN_MANAGER;
    storedRole = 'ADMIN_MANAGER';
  } else if (requestedRoleToken === 'RECRUITER') {
    requestedRole = TRACKER_ROLES.RECRUITER;
    storedRole = rawRequestedRole === 'RECRUITER' ? 'RECRUITER' : 'Recruiter';
  } else {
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
    var allUsers = parseUsersRowsFromValues_(values);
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

    var rejectDuplicate = input.rejectDuplicate === true;
    var allowReassign =
      input.allowReassign === true &&
      Boolean(auth && auth.role === TRACKER_ROLES.SUPER_ADMIN);
    var hasContactField = input.contactNumber !== undefined;
    var requestedContactNumber = hasContactField
      ? String(input.contactNumber || '').trim()
      : '';

    if (idMatchUser && emailMatchUser && idMatchUser.userId !== emailMatchUser.userId) {
      throw trackerError_(
        'DUPLICATE_EMAIL',
        'Another account already uses this email address.'
      );
    }

    if (
      rejectDuplicate &&
      !requestedId &&
      emailMatchUser &&
      (!requestedCompanyId ||
        !emailMatchUser.companyId ||
        emailMatchUser.companyId === requestedCompanyId)
    ) {
      var sameCompErr = trackerError_(
        'DUPLICATE_EMAIL',
        'An account with this email address already exists in this organization.'
      );
      if (
        auth &&
        auth.role === TRACKER_ROLES.SUPER_ADMIN &&
        emailMatchUser.role !== TRACKER_ROLES.SUPER_ADMIN
      ) {
        sameCompErr.trackerData = {
          sameCompany: true,
          existingUser: {
            userId: emailMatchUser.userId,
            name: emailMatchUser.name,
            email: emailMatchUser.email,
            role: emailMatchUser.role,
            storedRole: emailMatchUser.storedRole || emailMatchUser.role,
            status: emailMatchUser.status,
            companyId: emailMatchUser.companyId || '',
            contactNumber: emailMatchUser.contactNumber || '',
          },
        };
      }
      throw sameCompErr;
    }

    if (
      !requestedId &&
      emailMatchUser &&
      requestedCompanyId &&
      emailMatchUser.companyId &&
      emailMatchUser.companyId !== requestedCompanyId &&
      !allowReassign
    ) {
      var crossOrgErr = trackerError_(
        'DUPLICATE_EMAIL',
        'This email address is already registered under another organization.'
      );
      if (
        auth &&
        auth.role === TRACKER_ROLES.SUPER_ADMIN &&
        emailMatchUser.role !== TRACKER_ROLES.SUPER_ADMIN
      ) {
        crossOrgErr.trackerData = {
          sameCompany: false,
          canReassign: true,
          existingUser: {
            userId: emailMatchUser.userId,
            name: emailMatchUser.name,
            email: emailMatchUser.email,
            role: emailMatchUser.role,
            storedRole: emailMatchUser.storedRole || emailMatchUser.role,
            status: emailMatchUser.status,
            companyId: emailMatchUser.companyId || '',
            contactNumber: emailMatchUser.contactNumber || '',
          },
        };
      }
      throw crossOrgErr;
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
      (auth.companyId ? String(auth.companyId).trim() : '') ||
      (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
    var targetCompanyId = '';

    if (existingUser && existingUser.role === TRACKER_ROLES.SUPER_ADMIN) {
      if (requestedCompanyId && requestedCompanyId !== PLATFORM_COMPANY_ID) {
        throw trackerError_(
          'FORBIDDEN',
          'Super Admin account cannot be assigned to a client or internal company.'
        );
      }
      targetCompanyId = PLATFORM_COMPANY_ID;
    } else if (callerRole === TRACKER_ROLES.SUPER_ADMIN) {
      targetCompanyId =
        requestedCompanyId ||
        (existingUser ? existingUser.companyId : '') ||
        (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
      if (!targetCompanyId) {
        throw trackerError_(
          'VALIDATION_ERROR',
          'companyId is required when creating or updating a tenant user account.'
        );
      }
    } else {
      if (!callerCompanyId) {
        throw trackerError_(
          'FORBIDDEN',
          'Authenticated account is missing a verified organization assignment.'
        );
      }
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

    // Prevent tenant roles from being assigned to PLATFORM
    if (requestedRole !== TRACKER_ROLES.SUPER_ADMIN && targetCompanyId === PLATFORM_COMPANY_ID) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'ADMIN_MANAGER and RECRUITER accounts cannot be assigned to the PLATFORM organization.'
      );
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
    var callerCanonicalRole = normalizeTrackerRole_(callerRole);
    if (callerCanonicalRole === TRACKER_ROLES.ADMIN_MANAGER) {
      if (
        existingUser &&
        (existingUser.role === TRACKER_ROLES.ADMIN_MANAGER ||
          existingUser.role === TRACKER_ROLES.SUPER_ADMIN)
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Admin / Managers can only manage RECRUITER accounts in their organization.'
        );
      }
      if (requestedRole !== TRACKER_ROLES.RECRUITER) {
        throw trackerError_(
          'FORBIDDEN',
          'Admin / Managers can only create or assign RECRUITER accounts in their organization.'
        );
      }
    }

    // Validate optional managerId when role is RECRUITER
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
          matchedManager.role !== TRACKER_ROLES.ADMIN_MANAGER ||
          matchedManager.companyId !== targetCompanyId
        ) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Assigned managerId must reference an ADMIN_MANAGER in the same organization.'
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

    // Preserve per-company ADMIN_MANAGER safeguard using the user's ORIGINAL companyId
    // so moving/demoting/deactivating a sole Active ADMIN_MANAGER cannot orphan any client company.
    if (
      existingUser &&
      existingUser.role === TRACKER_ROLES.ADMIN_MANAGER &&
      existingUser.companyId !== PLATFORM_COMPANY_ID
    ) {
      var origAdminCompanyId = existingUser.companyId || DEFAULT_COMPANY_ID;
      var leavingActiveAdminRole =
        targetCompanyId !== origAdminCompanyId ||
        requestedRole !== TRACKER_ROLES.ADMIN_MANAGER ||
        status !== 'Active';
      if (leavingActiveAdminRole) {
        for (var k = 0; k < allUsers.length; k++) {
          if (
            allUsers[k].userId !== existingUser.userId &&
            allUsers[k].companyId === origAdminCompanyId &&
            allUsers[k].role === TRACKER_ROLES.ADMIN_MANAGER &&
            allUsers[k].status === 'Active'
          ) {
            activeAdminsInExistingCompany += 1;
          }
        }
        if (activeAdminsInExistingCompany === 0) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'At least one Active ADMIN_MANAGER must remain in this organization.'
          );
        }
      }
    }

    var finalUserId =
      (existingUser && existingUser.userId) || requestedId || generateTrackerId_('USR');
    var existingCreatedAt = (existingUser && existingUser.createdAt) || now;
    var existingCreatedBy =
      (existingUser && existingUser.createdBy) || (auth && auth.userId) || 'SYSTEM';

    var finalContactNumber = hasContactField
      ? requestedContactNumber
      : existingUser && existingUser.contactNumber
        ? String(existingUser.contactNumber).trim()
        : '';

    var rowData = [
      finalUserId,
      sanitizeCell_(cleanName),
      sanitizeCell_(normalizedEmail),
      storedRole,
      status,
      existingCreatedAt,
      targetCompanyId,
      finalManagerId,
      now,
      existingCreatedBy,
      sanitizeCell_(finalContactNumber),
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }
    invalidateAuthUserCache_(finalUserId);

    var savedUser = {
      userId: finalUserId,
      name: cleanName,
      email: normalizedEmail,
      role: requestedRole,
      storedRole: storedRole,
      displayRole:
        storedRole === 'Admin' || storedRole === 'Manager'
          ? storedRole
          : getDisplayRoleLabel_(requestedRole),
      status: status,
      createdAt: existingCreatedAt,
      companyId: targetCompanyId,
      managerId: finalManagerId,
      updatedAt: now,
      createdBy: existingCreatedBy,
      contactNumber: finalContactNumber,
    };

    var fullState = readAllTrackerState_(auth, targetCompanyId);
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
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

    var now = new Date().toISOString();
    var requestedId = input.requirementId ? String(input.requirementId).trim() : '';

    var ss = masterSs;
    var sheet = ensureTrackerSheet_(
      ss,
      TRACKER_SHEET_NAMES.REQUIREMENTS,
      TRACKER_HEADERS.REQUIREMENTS
    );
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
      var scopeInfo = getTenantSpreadsheetsForScope_(
        effectiveAuth,
        input.companyId ? String(input.companyId).trim() : '',
        masterSs
      );
      for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
        var candSs = scopeInfo.spreadsheets[si];
        var candSheet = ensureTrackerSheet_(
          candSs,
          TRACKER_SHEET_NAMES.REQUIREMENTS,
          TRACKER_HEADERS.REQUIREMENTS
        );
        var candValues = candSheet.getDataRange().getValues();
        for (var r = 1; r < candValues.length; r++) {
          if (String(candValues[r][0] || '').trim() === requestedId) {
            ss = candSs;
            sheet = candSheet;
            values = candValues;
            targetRowIndex = r + 1;
            existingCreatedAt = normalizeTimestamp_(candValues[r][8]) || now;
            existingCompanyName = unescapeCell_(candValues[r][10]);
            existingExperience = unescapeCell_(candValues[r][11]);
            existingSkills = unescapeCell_(candValues[r][12]);
            existingJobDescription = unescapeCell_(candValues[r][13]);
            existingJdSource = normalizeJdSource_(candValues[r][14]);
            existingCompanyId =
              String(candValues[r][15] || '').trim() ||
              (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
            var rawExistingRecs = String(candValues[r][5] || '').trim();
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
        if (targetRowIndex > 0) break;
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

    if (targetRowIndex === -1) {
      ss = getTenantSpreadsheetForCompany_(targetCompanyId, masterSs);
      sheet = ensureTrackerSheet_(
        ss,
        TRACKER_SHEET_NAMES.REQUIREMENTS,
        TRACKER_HEADERS.REQUIREMENTS
      );
    }

    // Validate assignedRecruiterIds belong to targetCompanyId (and optional ADMIN_MANAGER check)
    if (effectiveAuth) {
      if (effectiveAuth.role === TRACKER_ROLES.ADMIN_MANAGER && targetRowIndex > 0 && existingAssignedRecruiters.length > 0) {
        for (var er = 0; er < existingAssignedRecruiters.length; er++) {
          var existingRecUser = findUserById_(users, existingAssignedRecruiters[er]);
          if (existingRecUser && existingRecUser.companyId !== targetCompanyId) {
            throw trackerError_(
              'FORBIDDEN',
              'Admin / Managers can only modify requirements inside their organization.'
            );
          }
        }
      }

      var managedIds = null;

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

    var fullState = readAllTrackerState_(effectiveAuth, targetCompanyId);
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
    var effectiveDelAuth = normalizeCompatAuth_(auth);
    if (!effectiveDelAuth || !effectiveDelAuth.role) {
      throw trackerError_('UNAUTHORIZED', 'Authentication required.');
    }

    var masterSs = getTrackerSpreadsheet_();
    var reqCompHint =
      input && typeof input === 'object' && input.companyId
        ? String(input.companyId).trim()
        : '';
    var scopeInfo = getTenantSpreadsheetsForScope_(effectiveDelAuth, reqCompHint, masterSs);

    var sheet = null;
    var targetRowIndex = -1;
    var rowCompanyId = isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var candSheet = ensureTrackerSheet_(
        candSs,
        TRACKER_SHEET_NAMES.REQUIREMENTS,
        TRACKER_HEADERS.REQUIREMENTS
      );
      var values = candSheet.getDataRange().getValues();
      for (var r = 1; r < values.length; r++) {
        if (String(values[r][0] || '').trim() === reqId) {
          sheet = candSheet;
          targetRowIndex = r + 1;
          rowCompanyId =
            String(values[r][15] || '').trim() ||
            (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
          break;
        }
      }
      if (targetRowIndex >= 2) break;
    }

    if (targetRowIndex < 2 || !sheet) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + reqId);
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

    var fullState = readAllTrackerState_(effectiveDelAuth, rowCompanyId);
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

function handleTrackerDeleteUser_(input, auth) {
  var targetUserId = '';
  var targetCompanyHint = '';
  if (typeof input === 'string') {
    targetUserId = input.trim();
  } else if (input && typeof input === 'object') {
    targetUserId = String(input.userId || '').trim();
    targetCompanyHint = String(input.companyId || '').trim();
  }

  if (!targetUserId) {
    throw trackerError_('VALIDATION_ERROR', 'userId is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var effectiveAuth = normalizeCompatAuth_(auth);
    if (!effectiveAuth || !effectiveAuth.role) {
      throw trackerError_('UNAUTHORIZED', 'Authentication required.');
    }

    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var values = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var targetUser = null;

    for (var r = 1; r < values.length; r++) {
      var rowUserId = String(values[r][0] || '').trim();
      if (rowUserId === targetUserId) {
        targetRowIndex = r + 1;
        targetUser = {
          userId: rowUserId,
          name: unescapeCell_(values[r][1]),
          email: unescapeCell_(values[r][2]),
          role: normalizeTrackerRole_(values[r][3]),
          status: String(values[r][4] || '').trim(),
          companyId:
            String(values[r][6] || '').trim() ||
            (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID),
        };
        break;
      }
    }

    if (targetRowIndex < 2 || !targetUser) {
      throw trackerError_('NOT_FOUND', 'User not found: ' + targetUserId);
    }

    if (targetUser.role === TRACKER_ROLES.SUPER_ADMIN) {
      throw trackerError_('FORBIDDEN', 'Super Admin account cannot be deleted.');
    }

    if (targetUser.userId === effectiveAuth.userId) {
      throw trackerError_('FORBIDDEN', 'You cannot delete your own active account.');
    }

    var callerRole = normalizeTrackerRole_(effectiveAuth.role);
    var callerCompanyId =
      String(effectiveAuth.companyId || '').trim() ||
      (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);

    if (callerRole === TRACKER_ROLES.ADMIN_MANAGER) {
      if (targetUser.companyId !== callerCompanyId) {
        throw trackerError_(
          'FORBIDDEN',
          'You cannot delete users belonging to another organization.'
        );
      }
      if (targetUser.role !== TRACKER_ROLES.RECRUITER) {
        throw trackerError_(
          'FORBIDDEN',
          'Admin / Managers can only delete Recruiter accounts in their organization.'
        );
      }
    } else if (callerRole !== TRACKER_ROLES.SUPER_ADMIN) {
      throw trackerError_('FORBIDDEN', 'You do not have permission to delete users.');
    }

    if (
      callerRole === TRACKER_ROLES.SUPER_ADMIN &&
      targetCompanyHint &&
      targetCompanyHint !== 'ALL' &&
      targetUser.companyId !== targetCompanyHint
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Selected team member does not belong to this organization.'
      );
    }

    if (
      targetUser.role === TRACKER_ROLES.ADMIN_MANAGER &&
      targetUser.status === 'Active' &&
      targetUser.companyId &&
      targetUser.companyId !== PLATFORM_COMPANY_ID
    ) {
      var remainingActiveAdmins = 0;
      for (var ar = 1; ar < values.length; ar++) {
        var checkId = String(values[ar][0] || '').trim();
        var checkRole = normalizeTrackerRole_(values[ar][3]);
        var checkStatus = String(values[ar][4] || '').trim();
        var checkCompanyId =
          String(values[ar][6] || '').trim() ||
          (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
        if (
          checkId !== targetUser.userId &&
          checkCompanyId === targetUser.companyId &&
          checkRole === TRACKER_ROLES.ADMIN_MANAGER &&
          checkStatus === 'Active'
        ) {
          remainingActiveAdmins += 1;
        }
      }
      if (remainingActiveAdmins === 0) {
        throw trackerError_(
          'VALIDATION_ERROR',
          'At least one Active ADMIN_MANAGER must remain in this organization.'
        );
      }
    }

    sheet.deleteRow(targetRowIndex);
    invalidateAuthUserCache_(targetUserId);
    if (
      typeof SpreadsheetApp !== 'undefined' &&
      SpreadsheetApp &&
      typeof SpreadsheetApp.flush === 'function'
    ) {
      SpreadsheetApp.flush();
    }

    var scopeCompany =
      callerRole === TRACKER_ROLES.SUPER_ADMIN
        ? targetCompanyHint || targetUser.companyId
        : callerCompanyId;
    var fullState = readAllTrackerState_(effectiveAuth, scopeCompany);
    var scopedState = scopeTrackerStateForAuth_(fullState, effectiveAuth, scopeCompany);

    return {
      deleted: true,
      deletedUserId: targetUserId,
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
      'AI JD generation is not configured on Apps Script. Add GEMINI_API_KEY to Apps Script Script Properties.'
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
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedRecruiter = findUserById_(users, recruiterId);
    if (!matchedRecruiter) {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter does not exist.');
    }
    if (!isRecruiterRole_(matchedRecruiter.role)) {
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

    var ss = getTenantSpreadsheetForCompany_(targetCompanyId, masterSs);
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

    var fullState = readAllTrackerState_(auth, targetCompanyId);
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
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);
    var matchedRecruiter = findUserById_(users, recruiterId);
    if (!matchedRecruiter) {
      throw trackerError_('VALIDATION_ERROR', 'Selected recruiter does not exist.');
    }
    if (!isRecruiterRole_(matchedRecruiter.role)) {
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

    var ss = getTenantSpreadsheetForCompany_(targetCompanyId, masterSs);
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

    var fullState = readAllTrackerState_(auth, targetCompanyId);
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
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

    var scopeInfo = getTenantSpreadsheetsForScope_(
      auth,
      input.companyId ? String(input.companyId).trim() : '',
      masterSs
    );
    var ss = masterSs;
    var sheet = null;
    var values = [];
    var targetRowIndex = -1;
    var existingRecruiterId = '';
    var existingMonth = 0;
    var existingYear = 0;
    var existingCreatedAt = '';
    var existingCompanyId = DEFAULT_COMPANY_ID;

    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var candSheet = ensureTrackerSheet_(
        candSs,
        TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
        TRACKER_HEADERS.MONTHLY_TARGETS
      );
      var candValues = candSheet.getDataRange().getValues();
      for (var r = 1; r < candValues.length; r++) {
        if (String(candValues[r][0] || '').trim() === requestedTargetId) {
          ss = candSs;
          sheet = candSheet;
          values = candValues;
          targetRowIndex = r + 1;
          existingRecruiterId = String(candValues[r][1] || '').trim();
          existingMonth = parseInt(candValues[r][2], 10);
          existingYear = parseInt(candValues[r][3], 10);
          existingCreatedAt = normalizeTimestamp_(candValues[r][5]);
          existingCompanyId = String(candValues[r][8] || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
          break;
        }
      }
      if (targetRowIndex !== -1) break;
    }

    if (targetRowIndex === -1 || !sheet) {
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
      isCompanyAdminRole_(auth.role) &&
      existingRecruiter &&
      existingRecruiter.companyId !== targetCompanyId
    ) {
      throw trackerError_(
        'FORBIDDEN',
        'Cannot update a monthly target for a recruiter from another organization.'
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
        !isRecruiterRole_(matchedRecruiter.role) ||
        matchedRecruiter.status !== 'Active' ||
        matchedRecruiter.companyId !== targetCompanyId
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Selected recruiter must be an Active Recruiter in the same organization.'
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

    var fullState = readAllTrackerState_(auth, targetCompanyId);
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
    effectiveCompanyId = resolveEffectiveCompanyScope_(auth, requestedCompanyId);

    if (isRecruiterRole_(auth.role)) {
      if (requestedRecruiterId && requestedRecruiterId !== auth.userId) {
        throw trackerError_(
          'FORBIDDEN',
          'Recruiters can only view their own monthly targets.'
        );
      }
      requestedRecruiterId = auth.userId;
    } else if (isCompanyAdminRole_(auth.role) && requestedRecruiterId) {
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

  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo = getTenantSpreadsheetsForScope_(auth, effectiveCompanyId, masterSs);
  var rows = [];
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var sheet = ensureTrackerSheet_(
      scopeInfo.spreadsheets[si],
      TRACKER_SHEET_NAMES.MONTHLY_TARGETS,
      TRACKER_HEADERS.MONTHLY_TARGETS
    );
    rows = rows.concat(readMonthlyTargetsRows_(sheet));
  }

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
  var requestedCompanyId = input && input.companyId ? String(input.companyId).trim() : '';
  var scopedCompanyId = auth
    ? resolveEffectiveCompanyScope_(auth, requestedCompanyId)
    : requestedCompanyId;
  var masterSs = getTrackerSpreadsheet_();
  var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  var users = readUsersRows_(usersSheet);

  if (auth && isRecruiterRole_(auth.role)) {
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
    if (!isPlatformAdminRole_(auth.role) && targetUser.companyId !== auth.companyId) {
      throw trackerError_(
        'FORBIDDEN',
        'You do not have permission to view performance for this recruiter.'
      );
    }
    if (scopedCompanyId && targetUser.companyId !== scopedCompanyId) {
      throw trackerError_(
        'FORBIDDEN',
        'Recruiter does not belong to the selected organization.'
      );
    }
  }

  var targetMonth = parseMonthInt_(input.targetMonth);
  var targetYear = parseYearInt_(input.targetYear);
  var monthPrefix =
    String(targetYear) + '-' + ('00' + String(targetMonth)).slice(-2);

  var ss = getTenantSpreadsheetForCompany_(targetUser.companyId, masterSs);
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
  var submissionDate = normalizeIsoDate_(input.submissionDate);
  var requestedRecruiterId = input.recruiterId ? String(input.recruiterId).trim() : '';
  var isSubRecruiter = auth && isRecruiterRole_(auth.role);
  var recruiterId = isSubRecruiter ? auth.userId : requestedRecruiterId;

  if (!recruiterId) {
    throw trackerError_('VALIDATION_ERROR', 'recruiterId is required.');
  }
  if (isSubRecruiter && requestedRecruiterId && requestedRecruiterId !== auth.userId) {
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
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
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

    var ss = getTenantSpreadsheetForCompany_(targetCompanyId, masterSs);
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

    if (auth && isRecruiterRole_(auth.role)) {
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

    var fullState = readAllTrackerState_(auth, targetCompanyId);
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

function isAuthorizedClientsSuperAdmin_(auth) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    return false;
  }
  return normalizeEmail_(auth.email) === CLIENTS_SUPER_ADMIN_EMAIL;
}

function isCredenceBrightLabsCompany_(companyId, companyName, existingWorkspace) {
  var cid = String(companyId || '').trim();
  var cname = String(companyName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (cid === DEFAULT_COMPANY_ID || cid === LEGACY_DEFAULT_COMPANY_UUID) {
    return true;
  }
  if (cname === 'credence bright labs') {
    return true;
  }
  if (existingWorkspace && existingWorkspace.legacyCompanyId === LEGACY_DEFAULT_COMPANY_UUID) {
    return true;
  }
  return false;
}

function readClientWorkspacesMap_(masterSs) {
  var map = {};
  if (!masterSs) return map;
  var sheet = masterSs.getSheetByName(TRACKER_SHEET_NAMES.CLIENT_WORKSPACES);
  if (!sheet) return map;
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    var cid = String(values[r][0] || '').trim();
    if (!cid) continue;
    map[cid] = {
      rowNum: r + 1,
      companyId: cid,
      companyName: unescapeCell_(values[r][1]),
      status: String(values[r][2] || 'Active').trim(),
      folderId: String(values[r][3] || '').trim(),
      spreadsheetId: String(values[r][4] || '').trim(),
      resumesFolderId: String(values[r][5] || '').trim(),
      offersFolderId: String(values[r][6] || '').trim(),
      onboardingDocsFolderId: String(values[r][7] || '').trim(),
      backupsFolderId: String(values[r][8] || '').trim(),
      recruiterName: unescapeCell_(values[r][9]),
      recruiterRole: unescapeCell_(values[r][10]),
      companyWebsite: unescapeCell_(values[r][11]),
      interviewDateTime: unescapeCell_(values[r][12]),
      legacyCompanyId: String(values[r][13] || '').trim(),
      updatedAt: normalizeTimestamp_(values[r][14]),
      updatedBy: unescapeCell_(values[r][15]),
      poc1Name: unescapeCell_(values[r][16]),
      poc1Email: unescapeCell_(values[r][17]),
      poc1Contact: unescapeCell_(values[r][18]),
      poc2Name: unescapeCell_(values[r][19]),
      poc2Email: unescapeCell_(values[r][20]),
      poc2Contact: unescapeCell_(values[r][21]),
      officeWorkingDays: unescapeCell_(values[r][22]),
      officeOpeningTime: unescapeCell_(values[r][23]),
      officeClosingTime: unescapeCell_(values[r][24]),
      logoFileId: String(values[r][25] || '').trim(),
      logoMimeType: String(values[r][26] || '').trim(),
      logoFileName: unescapeCell_(values[r][27]),
    };
  }
  return map;
}

function upsertClientWorkspaceRow_(masterSs, record) {
  var sheet = ensureTrackerSheet_(
    masterSs,
    TRACKER_SHEET_NAMES.CLIENT_WORKSPACES,
    TRACKER_HEADERS.CLIENT_WORKSPACES
  );
  // Append any newly added trailing headers on existing live sheets without shifting existing columns.
  var headers = TRACKER_HEADERS.CLIENT_WORKSPACES;
  if (typeof sheet.getLastColumn === 'function' && sheet.getLastColumn() < headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  var existingMap = readClientWorkspacesMap_(masterSs);
  var existing = existingMap[record.companyId] || null;
  var row = [
    record.companyId,
    sanitizeCell_(record.companyName || ''),
    record.status || 'Active',
    String(record.folderId || '').trim(),
    String(record.spreadsheetId || '').trim(),
    String(record.resumesFolderId || '').trim(),
    String(record.offersFolderId || '').trim(),
    String(record.onboardingDocsFolderId || '').trim(),
    String(record.backupsFolderId || '').trim(),
    sanitizeCell_(record.recruiterName || ''),
    sanitizeCell_(record.recruiterRole || ''),
    sanitizeCell_(record.companyWebsite || ''),
    sanitizeCell_(record.interviewDateTime || ''),
    String(record.legacyCompanyId || '').trim(),
    record.updatedAt || new Date().toISOString(),
    sanitizeCell_(record.updatedBy || ''),
    sanitizeCell_(record.poc1Name || ''),
    sanitizeCell_(record.poc1Email || ''),
    sanitizeCell_(record.poc1Contact || ''),
    sanitizeCell_(record.poc2Name || ''),
    sanitizeCell_(record.poc2Email || ''),
    sanitizeCell_(record.poc2Contact || ''),
    sanitizeCell_(record.officeWorkingDays || ''),
    sanitizeCell_(record.officeOpeningTime || ''),
    sanitizeCell_(record.officeClosingTime || ''),
    String(record.logoFileId || '').trim(),
    String(record.logoMimeType || '').trim(),
    sanitizeCell_(record.logoFileName || ''),
  ];
  if (existing && existing.rowNum > 1) {
    sheet.getRange(existing.rowNum, 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }
  return record;
}

function getWorkspaceRootFolderOrNull_() {
  if (typeof DriveApp === 'undefined' || !DriveApp) return null;
  var props = PropertiesService.getScriptProperties();
  var propId =
    props.getProperty('WORKSPACE_FOLDER_ID') ||
    props.getProperty('PARENT_FOLDER_ID');
  if (propId && String(propId).trim()) {
    try {
      return DriveApp.getFolderById(String(propId).trim());
    } catch (ignore) {}
  }
  if (typeof DriveApp.getFoldersByName === 'function') {
    var names = ['Credence TA360', 'HireSheet'];
    for (var i = 0; i < names.length; i++) {
      try {
        var iter = DriveApp.getFoldersByName(names[i]);
        if (iter && iter.hasNext()) {
          return iter.next();
        }
      } catch (ignoreSearch) {}
    }
  }
  return null;
}

function mergeCompanyWithWorkspace_(company, workspace, masterSs, options) {
  var includeLogo = !(options && options.includeLogo === false);
  var out = {
    companyId: company.companyId,
    companyName: company.companyName,
    status: company.status,
    primaryAdminEmail: company.primaryAdminEmail || '',
    domain: company.domain || '',
    notes: company.notes || '',
    createdAt: company.createdAt || '',
    updatedAt: company.updatedAt || '',
    createdBy: company.createdBy || '',
  };

  if (workspace) {
    if (workspace.folderId) out.folderId = workspace.folderId;
    if (workspace.spreadsheetId) out.spreadsheetId = workspace.spreadsheetId;
    if (workspace.resumesFolderId) out.resumesFolderId = workspace.resumesFolderId;
    if (workspace.offersFolderId) out.offersFolderId = workspace.offersFolderId;
    if (workspace.onboardingDocsFolderId) out.onboardingDocsFolderId = workspace.onboardingDocsFolderId;
    if (workspace.backupsFolderId) out.backupsFolderId = workspace.backupsFolderId;
    if (workspace.recruiterName) out.recruiterName = workspace.recruiterName;
    if (workspace.recruiterRole) out.recruiterRole = workspace.recruiterRole;
    if (workspace.companyWebsite) out.companyWebsite = workspace.companyWebsite;
    if (workspace.interviewDateTime) out.interviewDateTime = workspace.interviewDateTime;
    if (workspace.poc1Name) out.poc1Name = workspace.poc1Name;
    if (workspace.poc1Email) out.poc1Email = workspace.poc1Email;
    if (workspace.poc1Contact) out.poc1Contact = workspace.poc1Contact;
    if (workspace.poc2Name) out.poc2Name = workspace.poc2Name;
    if (workspace.poc2Email) out.poc2Email = workspace.poc2Email;
    if (workspace.poc2Contact) out.poc2Contact = workspace.poc2Contact;
    if (workspace.officeWorkingDays) out.officeWorkingDays = workspace.officeWorkingDays;
    if (workspace.officeOpeningTime) out.officeOpeningTime = workspace.officeOpeningTime;
    if (workspace.officeClosingTime) out.officeClosingTime = workspace.officeClosingTime;
    if (workspace.legacyCompanyId) out.legacyCompanyId = workspace.legacyCompanyId;
    if (workspace.logoFileId) out.logoFileId = workspace.logoFileId;
    if (workspace.logoMimeType) out.logoMimeType = workspace.logoMimeType;
    if (workspace.logoFileName) out.logoFileName = workspace.logoFileName;
    if (includeLogo && workspace.logoFileId) {
      var resolvedLogoUri = resolveCompanyLogoDataUri_(
        company.companyId,
        workspace.logoFileId,
        workspace.logoMimeType
      );
      if (resolvedLogoUri) {
        out.logoDataUri = resolvedLogoUri;
      }
    }
  } else if (isCredenceBrightLabsCompany_(company.companyId, company.companyName, null)) {
    var props = PropertiesService.getScriptProperties();
    var masterId = '';
    try {
      masterId =
        String(props.getProperty('TRACKER_SHEET_ID') || '').trim() ||
        (masterSs && typeof masterSs.getId === 'function' ? masterSs.getId() : '');
    } catch (ignoreMasterId) {}
    var propRootId = String(
      props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID') || ''
    ).trim();
    var propResId = String(
      props.getProperty('RESUME_FOLDER_ID') ||
        props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
        ''
    ).trim();
    var propOfferId = String(
      props.getProperty('OFFER_LETTERS_DRIVE_FOLDER_ID') ||
        props.getProperty('OFFERS_DRIVE_FOLDER_ID') ||
        ''
    ).trim();
    var propOnbId = String(
      props.getProperty('ONBOARDING_DOCS_DRIVE_FOLDER_ID') ||
        props.getProperty('ONBOARDING_DOCUMENTS_DRIVE_FOLDER_ID') ||
        ''
    ).trim();
    var propBakId = String(
      props.getProperty('BACKUP_DRIVE_FOLDER_ID') || props.getProperty('BACKUPS_FOLDER_ID') || ''
    ).trim();
    if (propRootId) out.folderId = propRootId;
    if (masterId) out.spreadsheetId = masterId;
    if (propResId) out.resumesFolderId = propResId;
    if (propOfferId) out.offersFolderId = propOfferId;
    if (propOnbId) out.onboardingDocsFolderId = propOnbId;
    if (propBakId) out.backupsFolderId = propBakId;
    out.legacyCompanyId = LEGACY_DEFAULT_COMPANY_UUID;
  }

  return out;
}

var COMPANY_LOGO_MAX_BYTES = 512000;

function normalizeCompanyLogoMime_(rawMime) {
  var m = String(rawMime || '').trim().toLowerCase();
  if (m === 'image/jpg') return 'image/jpeg';
  if (m === 'image/png' || m === 'image/jpeg' || m === 'image/webp') return m;
  return '';
}

function getCompanyLogoExtensionForMime_(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

function verifyCompanyLogoMagicBytes_(bytes, mime) {
  if (!bytes || bytes.length < 12) return false;
  var b0 = bytes[0] & 0xff;
  var b1 = bytes[1] & 0xff;
  var b2 = bytes[2] & 0xff;
  var b3 = bytes[3] & 0xff;
  if (mime === 'image/png') {
    var b4 = bytes[4] & 0xff;
    var b5 = bytes[5] & 0xff;
    var b6 = bytes[6] & 0xff;
    var b7 = bytes[7] & 0xff;
    return b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47 &&
      b4 === 0x0d && b5 === 0x0a && b6 === 0x1a && b7 === 0x0a;
  }
  if (mime === 'image/jpeg') {
    return b0 === 0xff && b1 === 0xd8 && b2 === 0xff;
  }
  if (mime === 'image/webp') {
    var b8 = bytes[8] & 0xff;
    var b9 = bytes[9] & 0xff;
    var b10 = bytes[10] & 0xff;
    var b11 = bytes[11] & 0xff;
    return (
      b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 &&
      b8 === 0x57 && b9 === 0x45 && b10 === 0x42 && b11 === 0x50
    );
  }
  return false;
}

function sanitizeCompanyLogoFileName_(rawName, ext) {
  var base = String(rawName || '').trim().split(/[\\/]/).pop() || '';
  base = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!base) base = 'logo.' + ext;
  if (base.length > 80) base = base.slice(0, 80);
  if (!/\.(png|jpg|jpeg|webp)$/i.test(base)) {
    base = base.replace(/\.[^.]*$/, '') + '.' + ext;
  }
  return base;
}

function validateAndDecodeCompanyLogoInput_(input) {
  if (!input || typeof input !== 'object') {
    return { action: 'keep' };
  }
  var uploadObj = input.logoUpload && typeof input.logoUpload === 'object' ? input.logoUpload : null;
  var rawContent = uploadObj
    ? (uploadObj.base64Content || uploadObj.dataUri || '')
    : (input.logoBase64 || input.logoDataUri || '');
  var rawMime = uploadObj ? uploadObj.mimeType : input.logoMimeType;
  var rawFileName = uploadObj ? uploadObj.fileName : input.logoFileName;

  if (!String(rawContent || '').trim()) {
    if (input.removeLogo === true) {
      return { action: 'remove' };
    }
    return { action: 'keep' };
  }

  var rawStr = String(rawContent || '').trim();
  var base64Part = rawStr;
  var dataUriMatch = rawStr.match(/^data:([^;]+);base64,([\s\S]+)$/i);
  var declaredMime = normalizeCompanyLogoMime_(rawMime);
  if (dataUriMatch) {
    var uriMime = normalizeCompanyLogoMime_(dataUriMatch[1]);
    if (!uriMime) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Company logo must be a PNG, JPEG, or WebP image.'
      );
    }
    if (declaredMime && declaredMime !== uriMime) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Company logo MIME type does not match the image payload.'
      );
    }
    declaredMime = uriMime;
    base64Part = String(dataUriMatch[2] || '').replace(/\s+/g, '');
  } else {
    base64Part = rawStr.replace(/\s+/g, '');
  }

  if (!declaredMime) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Company logo must be a PNG, JPEG, or WebP image.'
    );
  }

  // Reject bloated base64 strings early before decoding
  if (base64Part.length > Math.ceil((COMPANY_LOGO_MAX_BYTES * 4) / 3) + 64) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Company logo exceeds the 500 KB maximum file size.'
    );
  }

  var bytes = null;
  try {
    bytes = Utilities.base64Decode(base64Part);
  } catch (decodeErr) {
    throw trackerError_('VALIDATION_ERROR', 'Invalid base64 image data for company logo.');
  }

  if (!bytes || bytes.length < 12) {
    throw trackerError_('VALIDATION_ERROR', 'Uploaded company logo image is empty or corrupted.');
  }
  if (bytes.length > COMPANY_LOGO_MAX_BYTES) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Company logo exceeds the 500 KB maximum file size.'
    );
  }
  if (!verifyCompanyLogoMagicBytes_(bytes, declaredMime)) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'Uploaded file content does not match a valid PNG, JPEG, or WebP image.'
    );
  }

  var ext = getCompanyLogoExtensionForMime_(declaredMime);
  return {
    action: 'set',
    mimeType: declaredMime,
    ext: ext,
    fileName: sanitizeCompanyLogoFileName_(rawFileName, ext),
    bytes: bytes,
  };
}

function getCompanyLogoCacheKey_(companyId, logoFileId) {
  return 'COMPANY_LOGO_URI_V1:' + String(companyId || '').trim() + ':' + String(logoFileId || '').trim();
}

function invalidateCompanyLogoCache_(companyId, logoFileId) {
  if (!companyId || !logoFileId) return;
  if (typeof CacheService === 'undefined' || !CacheService || typeof CacheService.getScriptCache !== 'function') {
    return;
  }
  try {
    CacheService.getScriptCache().remove(getCompanyLogoCacheKey_(companyId, logoFileId));
  } catch (ignoreCache) {}
}

function resolveCompanyLogoDataUri_(companyId, logoFileId, logoMimeType) {
  var fid = String(logoFileId || '').trim();
  if (!fid || typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.getFileById !== 'function') {
    return '';
  }
  var cacheKey = getCompanyLogoCacheKey_(companyId, fid);
  if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      var cached = CacheService.getScriptCache().get(cacheKey);
      if (cached && /^data:image\/(png|jpeg|webp);base64,/i.test(cached)) {
        return cached;
      }
    } catch (ignoreCacheRead) {}
  }
  try {
    var file = DriveApp.getFileById(fid);
    if (!file || (typeof file.isTrashed === 'function' && file.isTrashed())) {
      return '';
    }
    var blob = file.getBlob();
    if (!blob) return '';
    var bytes = typeof blob.getBytes === 'function' ? blob.getBytes() : null;
    if (!bytes || bytes.length === 0) return '';
    var mime =
      normalizeCompanyLogoMime_(logoMimeType) ||
      normalizeCompanyLogoMime_(typeof blob.getContentType === 'function' ? blob.getContentType() : '') ||
      'image/png';
    var dataUri = 'data:' + mime + ';base64,' + Utilities.base64Encode(bytes);
    if (
      dataUri.length <= 95000 &&
      typeof CacheService !== 'undefined' &&
      CacheService &&
      typeof CacheService.getScriptCache === 'function'
    ) {
      try {
        CacheService.getScriptCache().put(cacheKey, dataUri, 21600);
      } catch (ignoreCachePut) {}
    }
    return dataUri;
  } catch (err) {
    return '';
  }
}

function isLogoFileOwnedByCompanyWorkspace_(fileObj, companyFolderId) {
  if (!fileObj) return false;
  var targetRootId = String(companyFolderId || '').trim();
  if (!targetRootId || typeof fileObj.getParents !== 'function') {
    // Only reached when Drive mock does not expose getParents(); caller already matched existingWs.logoFileId scoped to companyId
    return true;
  }
  try {
    var parents = fileObj.getParents();
    while (parents && parents.hasNext()) {
      var parent = parents.next();
      if (!parent) continue;
      if (parent.getId() === targetRootId) return true;
      if (typeof parent.getParents === 'function') {
        var grandParents = parent.getParents();
        while (grandParents && grandParents.hasNext()) {
          var gp = grandParents.next();
          if (gp && gp.getId() === targetRootId) return true;
        }
      }
    }
  } catch (ignoreParents) {
    return false;
  }
  return false;
}

function trashCompanyLogoFileSafely_(companyId, existingFileId, companyFolderId) {
  var fid = String(existingFileId || '').trim();
  if (!fid) return;
  invalidateCompanyLogoCache_(companyId, fid);
  if (typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.getFileById !== 'function') {
    return;
  }
  try {
    var existingFile = DriveApp.getFileById(fid);
    if (!existingFile) return;
    if (!isLogoFileOwnedByCompanyWorkspace_(existingFile, companyFolderId)) {
      return;
    }
    if (typeof existingFile.setTrashed === 'function') {
      existingFile.setTrashed(true);
    }
  } catch (ignoreTrash) {}
}

function applyCompanyLogoMutation_(baseRecord, existingWs, logoMutation, targetFolder) {
  if (!logoMutation || logoMutation.action === 'keep') {
    return;
  }
  var prevFileId = (existingWs && existingWs.logoFileId) || baseRecord.logoFileId || '';
  var companyFolderId = baseRecord.folderId || (targetFolder && typeof targetFolder.getId === 'function' ? targetFolder.getId() : '');

  if (logoMutation.action === 'remove') {
    if (prevFileId) {
      trashCompanyLogoFileSafely_(baseRecord.companyId, prevFileId, companyFolderId);
    }
    baseRecord.logoFileId = '';
    baseRecord.logoMimeType = '';
    baseRecord.logoFileName = '';
    return;
  }

  if (logoMutation.action === 'set') {
    if (
      !targetFolder ||
      typeof targetFolder.createFile !== 'function' ||
      typeof DriveApp === 'undefined' ||
      !DriveApp
    ) {
      throw trackerError_(
        'DRIVE_UNAVAILABLE',
        'Company Google Drive workspace is not provisioned yet. Provision the workspace before uploading a logo.'
      );
    }
    var brandingFolder = getOrCreateChildFolderIdempotent_(targetFolder, 'Branding', '');
    var storedName = baseRecord.companyId + '-logo.' + logoMutation.ext;
    var blob = Utilities.newBlob(logoMutation.bytes, logoMutation.mimeType, storedName);
    var savedFile = brandingFolder.createFile(blob);
    var savedFileId = savedFile && typeof savedFile.getId === 'function' ? String(savedFile.getId() || '').trim() : '';
    if (!savedFileId) {
      throw trackerError_('DRIVE_WRITE_FAILED', 'Unable to save company logo file in Google Drive.');
    }

    if (prevFileId && prevFileId !== savedFileId) {
      trashCompanyLogoFileSafely_(baseRecord.companyId, prevFileId, companyFolderId);
    }
    invalidateCompanyLogoCache_(baseRecord.companyId, savedFileId);
    baseRecord.logoFileId = savedFileId;
    baseRecord.logoMimeType = logoMutation.mimeType;
    baseRecord.logoFileName = logoMutation.fileName || storedName;
  }
}

function enrichCompaniesWithWorkspaces_(masterSs, companies, options) {
  var wsMap = readClientWorkspacesMap_(masterSs);
  return (companies || []).map(function (c) {
    return mergeCompanyWithWorkspace_(c, wsMap[c.companyId] || null, masterSs, options);
  });
}

function getOrCreateChildFolderIdempotent_(parentFolder, childName, savedId) {
  if (savedId && String(savedId).trim()) {
    try {
      var byId = DriveApp.getFolderById(String(savedId).trim());
      if (byId && (typeof byId.isTrashed !== 'function' || !byId.isTrashed())) {
        return byId;
      }
    } catch (ignore) {}
  }
  if (parentFolder && typeof parentFolder.getFoldersByName === 'function') {
    var iter = parentFolder.getFoldersByName(childName);
    while (iter && iter.hasNext()) {
      var match = iter.next();
      if (typeof match.isTrashed !== 'function' || !match.isTrashed()) {
        return match;
      }
    }
    return parentFolder.createFolder(childName);
  }
  return DriveApp.createFolder(childName);
}

function setupTenantClientSpreadsheet_(tenantSs) {
  if (!tenantSs) return;
  var candidatesHeaders = [
    'Date',
    'Time',
    'Candidate Name',
    'Contact Number',
    'Email ID',
    'Total Experience',
    'Applied Role',
    'Current Company',
    'Current CTC',
    'Expected CTC',
    'Notice Period',
    'Source',
    'Resume Filename',
    'Resume URL',
  ];
  ensureTrackerSheet_(tenantSs, 'Candidates', candidatesHeaders);
  ensureTrackerSheet_(tenantSs, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  ensureTrackerSheet_(tenantSs, TRACKER_SHEET_NAMES.SUBMISSIONS, TRACKER_HEADERS.SUBMISSIONS);
  if (typeof setupProfileSubmissionSheets_ === 'function') {
    setupProfileSubmissionSheets_(tenantSs);
  }
  if (typeof setupOffersOnboardingSheets_ === 'function') {
    setupOffersOnboardingSheets_(tenantSs);
  }
  if (typeof setupInterviewAutomationSheets_ === 'function') {
    setupInterviewAutomationSheets_(tenantSs);
  }
  try {
    var defaultSheet = tenantSs.getSheetByName('Sheet1');
    if (defaultSheet && tenantSs.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
      tenantSs.deleteSheet(defaultSheet);
    }
  } catch (ignore) {}
}

function getOrCreateClientSpreadsheet_(companyFolder, companyName, savedSpreadsheetId) {
  if (savedSpreadsheetId && String(savedSpreadsheetId).trim()) {
    try {
      var existingSs = SpreadsheetApp.openById(String(savedSpreadsheetId).trim());
      if (existingSs) {
        setupTenantClientSpreadsheet_(existingSs);
        return existingSs;
      }
    } catch (ignore) {}
  }

  var ssName = String(companyName || 'Client').trim() + ' - TA360 Tracker';
  if (companyFolder && typeof companyFolder.getFilesByName === 'function') {
    try {
      var iter = companyFolder.getFilesByName(ssName);
      while (iter && iter.hasNext()) {
        var existingFile = iter.next();
        if (typeof existingFile.isTrashed !== 'function' || !existingFile.isTrashed()) {
          var opened = SpreadsheetApp.openById(existingFile.getId());
          setupTenantClientSpreadsheet_(opened);
          return opened;
        }
      }
    } catch (ignoreSearch) {}
  }

  var createdSs = SpreadsheetApp.create(ssName);
  setupTenantClientSpreadsheet_(createdSs);

  if (companyFolder && typeof DriveApp !== 'undefined' && DriveApp && typeof DriveApp.getFileById === 'function') {
    try {
      var ssFile = DriveApp.getFileById(createdSs.getId());
      if (ssFile && typeof ssFile.moveTo === 'function') {
        ssFile.moveTo(companyFolder);
      } else if (companyFolder && typeof companyFolder.addFile === 'function') {
        companyFolder.addFile(ssFile);
      }
    } catch (ignoreMove) {}
  }

  return createdSs;
}

function syncCompaniesJsonRegistry_(masterSs, optRootFolder) {
  try {
    var rootFolder = optRootFolder || getWorkspaceRootFolderOrNull_();
    if (!rootFolder || typeof rootFolder.getFilesByName !== 'function') return;

    var compSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
    var companies = enrichCompaniesWithWorkspaces_(masterSs, readCompaniesRows_(compSheet));

    var file = null;
    var existingEntries = [];
    var files = rootFolder.getFilesByName(COMPANIES_REGISTRY_JSON_NAME);
    if (files && files.hasNext()) {
      file = files.next();
      try {
        var raw = file.getBlob().getDataAsString();
        var parsed = raw ? JSON.parse(raw) : {};
        existingEntries = Array.isArray(parsed.companies) ? parsed.companies : [];
      } catch (ignoreParse) {
        existingEntries = [];
      }
    }

    var byId = {};
    for (var i = 0; i < existingEntries.length; i++) {
      if (existingEntries[i] && existingEntries[i].id) {
        byId[String(existingEntries[i].id)] = existingEntries[i];
      }
    }

    var merged = [];
    var seenIds = {};
    for (var j = 0; j < companies.length; j++) {
      var comp = companies[j];
      var existingEntry =
        byId[comp.companyId] ||
        (comp.legacyCompanyId ? byId[comp.legacyCompanyId] : null) ||
        null;

      if (isCredenceBrightLabsCompany_(comp.companyId, comp.companyName, comp)) {
        if (existingEntry) {
          existingEntry.status = comp.status || 'Active';
          if (comp.logoFileId) {
            existingEntry.logoFileId = comp.logoFileId;
            existingEntry.logoMimeType = comp.logoMimeType || '';
            existingEntry.logoFileName = comp.logoFileName || '';
          } else {
            delete existingEntry.logoFileId;
            delete existingEntry.logoMimeType;
            delete existingEntry.logoFileName;
          }
          merged.push(existingEntry);
          seenIds[String(existingEntry.id)] = true;
          seenIds[comp.companyId] = true;
          continue;
        }
      }

      var entry = existingEntry ? Object.assign({}, existingEntry) : {};
      entry.id = existingEntry && existingEntry.id ? existingEntry.id : comp.companyId;
      entry.companyId = comp.companyId;
      entry.name = comp.companyName;
      entry.status = comp.status || 'Active';
      if (comp.folderId) entry.folderId = comp.folderId;
      if (comp.spreadsheetId) entry.spreadsheetId = comp.spreadsheetId;
      if (comp.resumesFolderId) entry.resumesFolderId = comp.resumesFolderId;
      if (comp.offersFolderId) entry.offersFolderId = comp.offersFolderId;
      if (comp.onboardingDocsFolderId) entry.onboardingDocsFolderId = comp.onboardingDocsFolderId;
      if (comp.backupsFolderId) entry.backupsFolderId = comp.backupsFolderId;
      if (comp.recruiterName !== undefined) entry.recruiterName = comp.recruiterName || '';
      if (comp.recruiterRole !== undefined) entry.recruiterRole = comp.recruiterRole || '';
      if (comp.companyWebsite !== undefined) entry.companyWebsite = comp.companyWebsite || '';
      if (comp.interviewDateTime !== undefined) entry.interviewDateTime = comp.interviewDateTime || '';
      if (comp.poc1Name !== undefined) entry.poc1Name = comp.poc1Name || '';
      if (comp.poc1Email !== undefined) entry.poc1Email = comp.poc1Email || '';
      if (comp.poc1Contact !== undefined) entry.poc1Contact = comp.poc1Contact || '';
      if (comp.poc2Name !== undefined) entry.poc2Name = comp.poc2Name || '';
      if (comp.poc2Email !== undefined) entry.poc2Email = comp.poc2Email || '';
      if (comp.poc2Contact !== undefined) entry.poc2Contact = comp.poc2Contact || '';
      if (comp.officeWorkingDays !== undefined) entry.officeWorkingDays = comp.officeWorkingDays || '';
      if (comp.officeOpeningTime !== undefined) entry.officeOpeningTime = comp.officeOpeningTime || '';
      if (comp.officeClosingTime !== undefined) entry.officeClosingTime = comp.officeClosingTime || '';
      if (comp.logoFileId) {
        entry.logoFileId = comp.logoFileId;
        entry.logoMimeType = comp.logoMimeType || '';
        entry.logoFileName = comp.logoFileName || '';
      } else {
        delete entry.logoFileId;
        delete entry.logoMimeType;
        delete entry.logoFileName;
      }
      if (comp.primaryAdminEmail !== undefined) entry.primaryAdminEmail = comp.primaryAdminEmail || '';
      if (comp.domain !== undefined) entry.domain = comp.domain || '';
      merged.push(entry);
      seenIds[String(entry.id)] = true;
      seenIds[comp.companyId] = true;
    }

    for (var k = 0; k < existingEntries.length; k++) {
      var left = existingEntries[k];
      if (left && left.id && !seenIds[String(left.id)]) {
        merged.push(left);
      }
    }

    var json = JSON.stringify({ companies: merged }, null, 2);
    if (file && typeof file.setContent === 'function') {
      file.setContent(json);
    } else if (typeof rootFolder.createFile === 'function') {
      rootFolder.createFile(COMPANIES_REGISTRY_JSON_NAME, json, 'text/plain');
    }
  } catch (ignoreSync) {}
}

function provisionClientCompanyInfrastructure_(masterSs, savedCompany, inputDetails, actor, forceProvision) {
  var wsMap = readClientWorkspacesMap_(masterSs);
  var existingWs = wsMap[savedCompany.companyId] || null;
  var now = new Date().toISOString();
  var details = inputDetails || {};

  var baseRecord = {
    companyId: savedCompany.companyId,
    companyName: savedCompany.companyName,
    status: savedCompany.status || 'Active',
    folderId: (existingWs && existingWs.folderId) || '',
    spreadsheetId: (existingWs && existingWs.spreadsheetId) || '',
    resumesFolderId: (existingWs && existingWs.resumesFolderId) || '',
    offersFolderId: (existingWs && existingWs.offersFolderId) || '',
    onboardingDocsFolderId: (existingWs && existingWs.onboardingDocsFolderId) || '',
    backupsFolderId: (existingWs && existingWs.backupsFolderId) || '',
    recruiterName:
      details.recruiterName !== undefined
        ? String(details.recruiterName || '').trim()
        : (existingWs && existingWs.recruiterName) || '',
    recruiterRole:
      details.recruiterRole !== undefined
        ? String(details.recruiterRole || '').trim()
        : (existingWs && existingWs.recruiterRole) || '',
    companyWebsite:
      details.companyWebsite !== undefined
        ? String(details.companyWebsite || '').trim()
        : (existingWs && existingWs.companyWebsite) || '',
    interviewDateTime:
      details.interviewDateTime !== undefined
        ? String(details.interviewDateTime || '').trim()
        : (existingWs && existingWs.interviewDateTime) || '',
    poc1Name:
      details.poc1Name !== undefined
        ? String(details.poc1Name || '').trim()
        : (existingWs && existingWs.poc1Name) || '',
    poc1Email:
      details.poc1Email !== undefined
        ? normalizeEmail_(details.poc1Email || '')
        : (existingWs && existingWs.poc1Email) || '',
    poc1Contact:
      details.poc1Contact !== undefined
        ? String(details.poc1Contact || '').trim()
        : (existingWs && existingWs.poc1Contact) || '',
    poc2Name:
      details.poc2Name !== undefined
        ? String(details.poc2Name || '').trim()
        : (existingWs && existingWs.poc2Name) || '',
    poc2Email:
      details.poc2Email !== undefined
        ? normalizeEmail_(details.poc2Email || '')
        : (existingWs && existingWs.poc2Email) || '',
    poc2Contact:
      details.poc2Contact !== undefined
        ? String(details.poc2Contact || '').trim()
        : (existingWs && existingWs.poc2Contact) || '',
    officeWorkingDays:
      details.officeWorkingDays !== undefined
        ? String(details.officeWorkingDays || '').trim()
        : (existingWs && existingWs.officeWorkingDays) || '',
    officeOpeningTime:
      details.officeOpeningTime !== undefined
        ? String(details.officeOpeningTime || '').trim()
        : (existingWs && existingWs.officeOpeningTime) || '',
    officeClosingTime:
      details.officeClosingTime !== undefined
        ? String(details.officeClosingTime || '').trim()
        : (existingWs && existingWs.officeClosingTime) || '',
    logoFileId: (existingWs && existingWs.logoFileId) || '',
    logoMimeType: (existingWs && existingWs.logoMimeType) || '',
    logoFileName: (existingWs && existingWs.logoFileName) || '',
    legacyCompanyId:
      details.legacyCompanyId !== undefined
        ? String(details.legacyCompanyId || '').trim()
        : (existingWs && existingWs.legacyCompanyId) || '',
    updatedAt: now,
    updatedBy: actor || '',
  };

  var logoMutation =
    details._validatedLogoMutation || validateAndDecodeCompanyLogoInput_(details);

  if (isCredenceBrightLabsCompany_(savedCompany.companyId, savedCompany.companyName, existingWs)) {
    var props = PropertiesService.getScriptProperties();
    var masterId =
      String(props.getProperty('TRACKER_SHEET_ID') || '').trim() ||
      (masterSs && typeof masterSs.getId === 'function' ? masterSs.getId() : '');
    baseRecord.folderId =
      baseRecord.folderId ||
      String(props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID') || '').trim();
    baseRecord.spreadsheetId = baseRecord.spreadsheetId || masterId;
    baseRecord.resumesFolderId =
      baseRecord.resumesFolderId ||
      String(props.getProperty('RESUME_FOLDER_ID') || props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') || '').trim();
    baseRecord.offersFolderId =
      baseRecord.offersFolderId ||
      String(props.getProperty('OFFER_LETTERS_DRIVE_FOLDER_ID') || props.getProperty('OFFERS_DRIVE_FOLDER_ID') || '').trim();
    baseRecord.onboardingDocsFolderId =
      baseRecord.onboardingDocsFolderId ||
      String(props.getProperty('ONBOARDING_DOCS_DRIVE_FOLDER_ID') || props.getProperty('ONBOARDING_DOCUMENTS_DRIVE_FOLDER_ID') || '').trim();
    baseRecord.backupsFolderId =
      baseRecord.backupsFolderId ||
      String(props.getProperty('BACKUP_DRIVE_FOLDER_ID') || props.getProperty('BACKUPS_FOLDER_ID') || '').trim();
    baseRecord.legacyCompanyId = baseRecord.legacyCompanyId || LEGACY_DEFAULT_COMPANY_UUID;

    if (logoMutation.action !== 'keep') {
      var defaultRootFolder = null;
      if (
        baseRecord.folderId &&
        typeof DriveApp !== 'undefined' &&
        DriveApp &&
        typeof DriveApp.getFolderById === 'function'
      ) {
        try {
          defaultRootFolder = DriveApp.getFolderById(baseRecord.folderId);
        } catch (ignoreDefaultFolder) {}
      }
      if (!defaultRootFolder) {
        defaultRootFolder = getWorkspaceRootFolderOrNull_();
      }
      applyCompanyLogoMutation_(baseRecord, existingWs, logoMutation, defaultRootFolder);
    }

    upsertClientWorkspaceRow_(masterSs, baseRecord);
    syncCompaniesJsonRegistry_(masterSs, getWorkspaceRootFolderOrNull_());
    return baseRecord;
  }

  var hasDriveCreate =
    typeof DriveApp !== 'undefined' &&
    DriveApp &&
    typeof DriveApp.createFolder === 'function';
  var hasSpreadsheetCreate =
    typeof SpreadsheetApp !== 'undefined' &&
    SpreadsheetApp &&
    typeof SpreadsheetApp.create === 'function';

  if (!hasDriveCreate || !hasSpreadsheetCreate) {
    if (forceProvision === true || logoMutation.action === 'set') {
      throw trackerError_(
        'PROVISIONING_UNAVAILABLE',
        'Google Drive and Spreadsheet provisioning services are not available in this runtime.'
      );
    }
    var hasMetadataUpdates =
      Boolean(existingWs) ||
      details.recruiterName !== undefined ||
      details.recruiterRole !== undefined ||
      details.companyWebsite !== undefined ||
      details.interviewDateTime !== undefined ||
      details.poc1Name !== undefined ||
      details.poc1Email !== undefined ||
      details.poc1Contact !== undefined ||
      details.poc2Name !== undefined ||
      details.poc2Email !== undefined ||
      details.poc2Contact !== undefined ||
      details.officeWorkingDays !== undefined ||
      details.officeOpeningTime !== undefined ||
      details.officeClosingTime !== undefined ||
      details.legacyCompanyId !== undefined ||
      logoMutation.action !== 'keep';
    if (logoMutation.action === 'remove') {
      applyCompanyLogoMutation_(baseRecord, existingWs, logoMutation, null);
    }
    if (hasMetadataUpdates) {
      upsertClientWorkspaceRow_(masterSs, baseRecord);
    }
    return baseRecord;
  }

  var rootFolder = getWorkspaceRootFolderOrNull_();
  if (!rootFolder && hasDriveCreate) {
    rootFolder = DriveApp.createFolder('Credence TA360');
  }
  var companyFolder = getOrCreateChildFolderIdempotent_(
    rootFolder,
    savedCompany.companyName,
    baseRecord.folderId
  );
  var resumesFolder = getOrCreateChildFolderIdempotent_(
    companyFolder,
    'Resumes',
    baseRecord.resumesFolderId
  );
  var offersFolder = getOrCreateChildFolderIdempotent_(
    companyFolder,
    'Offers',
    baseRecord.offersFolderId
  );
  var onboardingFolder = getOrCreateChildFolderIdempotent_(
    companyFolder,
    'Onboarding_Documents',
    baseRecord.onboardingDocsFolderId
  );
  var backupsFolder = getOrCreateChildFolderIdempotent_(
    companyFolder,
    'Backups',
    baseRecord.backupsFolderId
  );

  var clientSs = getOrCreateClientSpreadsheet_(
    companyFolder,
    savedCompany.companyName,
    baseRecord.spreadsheetId
  );

  baseRecord.folderId = companyFolder.getId();
  baseRecord.spreadsheetId = clientSs.getId();
  baseRecord.resumesFolderId = resumesFolder.getId();
  baseRecord.offersFolderId = offersFolder.getId();
  baseRecord.onboardingDocsFolderId = onboardingFolder.getId();
  baseRecord.backupsFolderId = backupsFolder.getId();

  if (logoMutation.action !== 'keep') {
    applyCompanyLogoMutation_(baseRecord, existingWs, logoMutation, companyFolder);
  }

  upsertClientWorkspaceRow_(masterSs, baseRecord);
  syncCompaniesJsonRegistry_(masterSs, rootFolder);
  return baseRecord;
}

function getCompanyWorkspaceRecord_(companyId, optMasterSs) {
  var cid = String(companyId || '').trim();
  if (!cid || cid === PLATFORM_COMPANY_ID) return null;
  var masterSs = optMasterSs || getTrackerSpreadsheet_();
  var wsMap = readClientWorkspacesMap_(masterSs);
  return wsMap[cid] || null;
}

function getTenantSpreadsheetForCompany_(companyId, optMasterSs) {
  var masterSs = optMasterSs || getTrackerSpreadsheet_();
  var cid = String(companyId || '').trim();
  if (!cid || cid === PLATFORM_COMPANY_ID) {
    return masterSs;
  }
  var ws = getCompanyWorkspaceRecord_(cid, masterSs);
  if (!ws || !ws.spreadsheetId) {
    return masterSs;
  }
  if (isCredenceBrightLabsCompany_(cid, ws.companyName, ws)) {
    return masterSs;
  }
  try {
    var masterId = typeof masterSs.getId === 'function' ? masterSs.getId() : '';
    if (masterId && ws.spreadsheetId === masterId) {
      return masterSs;
    }
    var tenantSs = SpreadsheetApp.openById(ws.spreadsheetId);
    if (tenantSs) {
      return tenantSs;
    }
  } catch (ignoreOpen) {}
  return masterSs;
}

function getTenantSpreadsheetsForScope_(auth, requestedCompanyId, optMasterSs) {
  var masterSs = optMasterSs || getTrackerSpreadsheet_();
  var scopeCompanyId =
    auth && typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, requestedCompanyId)
      : String(requestedCompanyId || '').trim();

  if (scopeCompanyId && scopeCompanyId !== 'ALL' && scopeCompanyId !== PLATFORM_COMPANY_ID) {
    var scopedSs = getTenantSpreadsheetForCompany_(scopeCompanyId, masterSs);
    return {
      masterSs: masterSs,
      spreadsheets: [scopedSs],
      scopeCompanyId: scopeCompanyId,
    };
  }

  var spreadsheets = [masterSs];
  var seenIds = {};
  try {
    var masterId = typeof masterSs.getId === 'function' ? masterSs.getId() : '';
    if (masterId) seenIds[masterId] = true;
  } catch (ignoreMaster) {}

  var wsMap = readClientWorkspacesMap_(masterSs);
  for (var cid in wsMap) {
    if (!Object.prototype.hasOwnProperty.call(wsMap, cid)) continue;
    var ws = wsMap[cid];
    if (!ws || !ws.spreadsheetId || seenIds[ws.spreadsheetId]) continue;
    try {
      var tenantSs = openSpreadsheetCached_(ws.spreadsheetId);
      if (tenantSs) {
        spreadsheets.push(tenantSs);
        seenIds[ws.spreadsheetId] = true;
      }
    } catch (ignoreTenant) {}
  }

  return {
    masterSs: masterSs,
    spreadsheets: spreadsheets,
    scopeCompanyId: scopeCompanyId,
  };
}

function getCompanyDriveFolder_(companyId, folderKind) {
  var cid = String(companyId || '').trim();
  var kind = String(folderKind || 'resumes').trim().toLowerCase();
  var masterSs = null;
  try {
    masterSs = getTrackerSpreadsheet_();
  } catch (ignoreMasterSs) {
    return null;
  }
  var ws = cid ? getCompanyWorkspaceRecord_(cid, masterSs) : null;
  var isDefault = !cid || isCredenceBrightLabsCompany_(cid, ws ? ws.companyName : '', ws);

  if (!isDefault && ws) {
    var mappedFolderId = '';
    if (kind === 'root') mappedFolderId = ws.folderId;
    else if (kind === 'resumes') mappedFolderId = ws.resumesFolderId;
    else if (kind === 'offers') mappedFolderId = ws.offersFolderId;
    else if (kind === 'onboarding') mappedFolderId = ws.onboardingDocsFolderId;
    else if (kind === 'backups') mappedFolderId = ws.backupsFolderId;

    if (mappedFolderId) {
      try {
        return DriveApp.getFolderById(mappedFolderId);
      } catch (ignoreMapped) {}
    }

    if (ws.folderId) {
      try {
        var compFolder = DriveApp.getFolderById(ws.folderId);
        if (kind === 'root') return compFolder;
        var childName =
          kind === 'offers'
            ? 'Offers'
            : kind === 'onboarding'
              ? 'Onboarding_Documents'
              : kind === 'backups'
                ? 'Backups'
                : 'Resumes';
        var childFolder = getOrCreateChildFolderIdempotent_(compFolder, childName, '');
        if (kind === 'resumes') ws.resumesFolderId = childFolder.getId();
        else if (kind === 'offers') ws.offersFolderId = childFolder.getId();
        else if (kind === 'onboarding') ws.onboardingDocsFolderId = childFolder.getId();
        else if (kind === 'backups') ws.backupsFolderId = childFolder.getId();
        ws.updatedAt = new Date().toISOString();
        upsertClientWorkspaceRow_(masterSs, ws);
        return childFolder;
      } catch (ignoreCompFolder) {}
    }
  }

  return null;
}

function isInternalPortalScopeValue_(scopeCompanyId) {
  var clean = String(scopeCompanyId || '').trim();
  if (!clean || clean === 'ALL' || clean === PLATFORM_COMPANY_ID) {
    return true;
  }
  return clean.toUpperCase() === DEFAULT_COMPANY_ID || clean.toLowerCase() === LEGACY_DEFAULT_COMPANY_UUID;
}

function clearPortalSessionScopeByJti_(jti) {
  var cleanJti = String(jti || '').trim();
  if (!cleanJti) return;
  try {
    CacheService.getScriptCache().remove('portal_scope_' + cleanJti);
  } catch (ignoreCacheErr) {}
  try {
    var props = PropertiesService.getScriptProperties();
    if (typeof props.deleteProperty === 'function') {
      props.deleteProperty('scope_jti_' + cleanJti);
    }
  } catch (ignorePropErr) {}
}

function getPortalSessionScope_(auth) {
  var jti = auth && auth.jti ? String(auth.jti).trim() : '';
  if (!jti) return '';
  try {
    var cached = CacheService.getScriptCache().get('portal_scope_' + jti);
    if (cached) {
      return String(cached).trim();
    }
  } catch (ignoreCacheReadErr) {}
  try {
    var stored = PropertiesService.getScriptProperties().getProperty('scope_jti_' + jti);
    return stored ? String(stored).trim() : '';
  } catch (ignorePropReadErr) {
    return '';
  }
}

function handleTrackerSetPortalScope_(body, auth) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    throw trackerError_('FORBIDDEN', 'Only Super Admin can switch portal scope.');
  }
  var requested = String(
    (body && (body.companyId || body.scopeCompanyId || body.activeCompanyId)) || ''
  ).trim();
  var jti = String(auth.jti || '').trim();
  var ss = getTrackerSpreadsheet_();
  var compSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.COMPANIES,
    TRACKER_HEADERS.COMPANIES
  );
  ensureDefaultCompanySeed_(ss);
  var companies = readCompaniesRows_(compSheet);

  if (isInternalPortalScopeValue_(requested)) {
    clearPortalSessionScopeByJti_(jti);
    return {
      mode: 'INTERNAL_COMPANY',
      activeCompanyId: DEFAULT_COMPANY_ID,
      clientView: false,
    };
  }

  var matchedCompany = null;
  for (var i = 0; i < companies.length; i++) {
    if (companies[i].companyId === requested) {
      matchedCompany = companies[i];
      break;
    }
  }
  if (!matchedCompany) {
    throw trackerError_('VALIDATION_ERROR', 'Target company does not exist.');
  }
  if (isCredenceBrightLabsCompany_(matchedCompany.companyId, matchedCompany.companyName, matchedCompany.legacyCompanyId)) {
    clearPortalSessionScopeByJti_(jti);
    return {
      mode: 'INTERNAL_COMPANY',
      activeCompanyId: matchedCompany.companyId,
      clientView: false,
    };
  }

  if (jti) {
    var ttl = Math.min(21600, Math.max(60, Math.ceil((Number(auth.expiresAt || 0) - Date.now()) / 1000) || 3600));
    try {
      CacheService.getScriptCache().put('portal_scope_' + jti, matchedCompany.companyId, ttl);
    } catch (ignoreCachePutErr) {}
    try {
      PropertiesService.getScriptProperties().setProperty('scope_jti_' + jti, matchedCompany.companyId);
    } catch (ignorePropPutErr) {}
  }

  return {
    mode: 'CLIENT_VIEW',
    activeCompanyId: matchedCompany.companyId,
    clientView: true,
  };
}

function assertNotInClientViewForClientsApi_(auth, body) {
  if (!auth || auth.role !== TRACKER_ROLES.SUPER_ADMIN) {
    return;
  }
  var explicitClientView = Boolean(body && body.clientView === true);
  var hintScope = String(
    (body && (body.scopeCompanyId || body.activeCompanyId || body.viewScope)) || ''
  ).trim();
  if (explicitClientView || (hintScope && !isInternalPortalScopeValue_(hintScope))) {
    throw trackerError_(
      'FORBIDDEN',
      'Clients management is disabled while Client View is active. Return to Internal Company mode first.'
    );
  }
  var sessionScope = getPortalSessionScope_(auth);
  if (sessionScope && !isInternalPortalScopeValue_(sessionScope)) {
    throw trackerError_(
      'FORBIDDEN',
      'Clients management is disabled while Client View is active. Return to Internal Company mode first.'
    );
  }
}

function handleTrackerCompanyList_(auth, body) {
  if (auth && auth.role === TRACKER_ROLES.SUPER_ADMIN) {
    assertNotInClientViewForClientsApi_(auth, body);
  }
  var ss = getTrackerSpreadsheet_();
  var compSheet = ensureTrackerSheet_(
    ss,
    TRACKER_SHEET_NAMES.COMPANIES,
    TRACKER_HEADERS.COMPANIES
  );
  ensureDefaultCompanySeed_(ss);
  var companies = enrichCompaniesWithWorkspaces_(ss, readCompaniesRows_(compSheet));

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
  if (!isAuthorizedClientsSuperAdmin_(auth)) {
    throw trackerError_(
      'FORBIDDEN',
      'Only Credence Super Admin (jacoban335@gmail.com) can manage client companies.'
    );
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

  var poc1Email = input.poc1Email ? normalizeEmail_(input.poc1Email) : '';
  if (poc1Email && !isValidEmail_(poc1Email)) {
    throw trackerError_('VALIDATION_ERROR', 'POC 1 Email ID must be a valid email address.');
  }

  var poc2Email = input.poc2Email ? normalizeEmail_(input.poc2Email) : '';
  if (poc2Email && !isValidEmail_(poc2Email)) {
    throw trackerError_('VALIDATION_ERROR', 'POC 2 Email ID must be a valid email address.');
  }

  // Validate logo payload before acquiring ScriptLock or creating Drive/Sheet resources
  var validatedLogoMutation = validateAndDecodeCompanyLogoInput_(input);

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
    if (isCredenceBrightLabsCompany_(finalCompanyId, cleanName, null) && status !== 'Active') {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Credence Bright Labs (COMP-DEFAULT) cannot be set to Inactive.'
      );
    }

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

    var savedCompanyRaw = {
      companyId: finalCompanyId,
      companyName: cleanName,
      status: status,
      primaryAdminEmail: finalPrimaryEmail,
      domain: finalDomain,
      notes: finalNotes,
      createdAt: existingCreatedAt,
      updatedAt: now,
      createdBy: existingCreatedBy,
    };

    provisionClientCompanyInfrastructure_(
      ss,
      savedCompanyRaw,
      Object.assign({}, input, { _validatedLogoMutation: validatedLogoMutation }),
      auth.email || auth.userId,
      input.provisionResources === true
    );

    var companies = enrichCompaniesWithWorkspaces_(ss, readCompaniesRows_(sheet));
    var savedCompany = null;
    for (var i = 0; i < companies.length; i++) {
      if (companies[i].companyId === finalCompanyId) {
        savedCompany = companies[i];
        break;
      }
    }
    invalidateAuthCompanyCache_(finalCompanyId);
    if (typeof invalidateCompanyDetailsCache_ === 'function') {
      invalidateCompanyDetailsCache_(finalCompanyId);
      if (savedCompany && savedCompany.legacyCompanyId) {
        invalidateCompanyDetailsCache_(savedCompany.legacyCompanyId);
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

function handleTrackerCompanyProvision_(input, auth) {
  if (!isAuthorizedClientsSuperAdmin_(auth)) {
    throw trackerError_(
      'FORBIDDEN',
      'Only Credence Super Admin (jacoban335@gmail.com) can provision client workspaces.'
    );
  }
  var companyId = String((input && input.companyId) || '').trim();
  if (!companyId) {
    throw trackerError_('VALIDATION_ERROR', 'companyId is required.');
  }
  if (companyId === PLATFORM_COMPANY_ID) {
    throw trackerError_('VALIDATION_ERROR', 'PLATFORM cannot be provisioned as a client workspace.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var sheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
    ensureDefaultCompanySeed_(ss);
    var rows = readCompaniesRows_(sheet);
    var target = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].companyId === companyId) {
        target = rows[i];
        break;
      }
    }
    if (!target) {
      throw trackerError_('NOT_FOUND', 'Client company not found: ' + companyId);
    }

    provisionClientCompanyInfrastructure_(
      ss,
      target,
      input || {},
      auth.email || auth.userId,
      true
    );

    var companies = enrichCompaniesWithWorkspaces_(ss, readCompaniesRows_(sheet));
    var updatedCompany = null;
    for (var j = 0; j < companies.length; j++) {
      if (companies[j].companyId === companyId) {
        updatedCompany = companies[j];
        break;
      }
    }
    invalidateAuthCompanyCache_(companyId);
    if (typeof invalidateCompanyDetailsCache_ === 'function') {
      invalidateCompanyDetailsCache_(companyId);
      if (updatedCompany && updatedCompany.legacyCompanyId) {
        invalidateCompanyDetailsCache_(updatedCompany.legacyCompanyId);
      }
    }

    return {
      company: updatedCompany,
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

function readAllTrackerState_(optAuth, optRequestedCompanyId) {
  var ss = getTrackerSpreadsheet_();
  var compSheet =
    ss.getSheetByName(TRACKER_SHEET_NAMES.COMPANIES) ||
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES);
  if (compSheet.getLastRow() <= 1) {
    ensureDefaultCompanySeed_(ss);
  }

  var usersSheet =
    ss.getSheetByName(TRACKER_SHEET_NAMES.USERS) ||
    ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  if (usersSheet.getLastRow() <= 1) {
    ensureDefaultAdminSeed_(ss);
  }

  var scopeInfo = getTenantSpreadsheetsForScope_(optAuth, optRequestedCompanyId, ss);
  var reqs = [];
  var tgts = [];
  var mts = [];
  var subs = [];

  for (var i = 0; i < scopeInfo.spreadsheets.length; i++) {
    var tenantSs = scopeInfo.spreadsheets[i];
    var reqSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.REQUIREMENTS);
    if (reqSheet) {
      reqs = reqs.concat(readRequirementsRows_(reqSheet));
    }

    var tgtSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.TARGETS);
    if (tgtSheet) {
      tgts = tgts.concat(readTargetsRows_(tgtSheet));
    }

    var mtSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.MONTHLY_TARGETS);
    if (mtSheet) {
      mts = mts.concat(readMonthlyTargetsRows_(mtSheet));
    }

    var subSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.SUBMISSIONS);
    if (subSheet) {
      subs = subs.concat(readSubmissionsRows_(subSheet));
    }
  }

  return {
    // Omit heavy Base64 logo blobs from general tracker.getState responses.
    // Full company branding & logos are returned by tracker.company.list and companyDetails.
    companies: enrichCompaniesWithWorkspaces_(ss, readCompaniesRows_(compSheet), { includeLogo: false }),
    users: readUsersRows_(usersSheet),
    requirements: reqs,
    targets: tgts,
    monthlyTargets: mts,
    submissions: subs,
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
  var callerComp =
    String(auth.companyId || '').trim() ||
    (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
  if (!callerComp) {
    throw trackerError_(
      'FORBIDDEN',
      'Authenticated account is missing a verified organization assignment.'
    );
  }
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
      companyId:
        auth.user.companyId ||
        (auth.user.role === TRACKER_ROLES.SUPER_ADMIN
          ? PLATFORM_COMPANY_ID
          : isPhase2MigrationComplete_()
            ? ''
            : DEFAULT_COMPANY_ID),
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
        return u.companyId === filterCompId && u.role !== TRACKER_ROLES.SUPER_ADMIN;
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

  var companyId =
    String(effectiveAuth.companyId || '').trim() ||
    (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID);
  if (!companyId) {
    throw trackerError_(
      'FORBIDDEN',
      'Authenticated account is missing a verified organization assignment.'
    );
  }
  if (requestedCompanyId && requestedCompanyId !== companyId) {
    throw trackerError_(
      'FORBIDDEN',
      'You do not have permission to access another organization.'
    );
  }
  var ownCompanies = allCompanies.filter(function (c) {
    return c.companyId === companyId;
  });

  if (isCompanyAdminRole_(effectiveAuth.role)) {
    return {
      companies: ownCompanies,
      activeCompanyId: companyId,
      users: fullState.users.filter(function (u) {
        return u.companyId === companyId && u.role !== TRACKER_ROLES.SUPER_ADMIN;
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

  var scopedRec = scopeStateForRecruiter_(fullState, effectiveAuth.userId, companyId);
  scopedRec.companies = ownCompanies;
  scopedRec.activeCompanyId = companyId;
  return scopedRec;
}

function scopeStateForRecruiter_(fullState, recruiterId, companyId) {
  var legacyFallback = isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID;
  var filterComp = companyId || legacyFallback;
  var assignedReqIds = {};
  var scopedRequirements = fullState.requirements.filter(function (req) {
    if (!filterComp || (req.companyId || legacyFallback) !== filterComp) return false;
    var assigned = req.assignedRecruiterIds.indexOf(recruiterId) !== -1;
    if (assigned) {
      assignedReqIds[req.requirementId] = true;
    }
    return assigned;
  });

  return {
    users: fullState.users.filter(function (u) {
      return (
        u.userId === recruiterId &&
        Boolean(filterComp) &&
        (u.companyId || legacyFallback) === filterComp
      );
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
        Boolean(filterComp) &&
        (s.companyId || legacyFallback) === filterComp &&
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

function parseUsersRowsFromValues_(values) {
  if (!values || values.length <= 1) return [];
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var userId = String(values[r][0] || '').trim();
    if (!userId) continue;
    var rawRole = String(values[r][3] || '').trim();
    var role = normalizeTrackerRole_(rawRole || TRACKER_ROLES.RECRUITER);
    var rawCompanyId = String(values[r][6] || '').trim();
    var companyId =
      rawCompanyId ||
      (role === TRACKER_ROLES.SUPER_ADMIN
        ? ''
        : isPhase2MigrationComplete_()
          ? ''
          : DEFAULT_COMPANY_ID);
    out.push({
      userId: userId,
      name: unescapeCell_(values[r][1]),
      email: unescapeCell_(values[r][2]).toLowerCase(),
      role: role,
      storedRole: rawRole || role,
      displayRole:
        rawRole === 'Admin' || rawRole === 'Manager' ? rawRole : getDisplayRoleLabel_(role),
      status: String(values[r][4] || 'Active').trim(),
      createdAt: normalizeTimestamp_(values[r][5]),
      companyId: companyId,
      managerId: String(values[r][7] || '').trim(),
      updatedAt: normalizeTimestamp_(values[r][8]),
      createdBy: unescapeCell_(values[r][9]),
      contactNumber: values[r].length > 10 ? unescapeCell_(values[r][10]) : '',
    });
  }
  return out;
}

function readUsersRows_(sheet) {
  if (!sheet) return [];
  return parseUsersRowsFromValues_(sheet.getDataRange().getValues());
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
      companyId:
        String(values[r][15] || '').trim() ||
        (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID),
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
      companyId:
        String(values[r][7] || '').trim() ||
        (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID),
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
      companyId:
        String(values[r][8] || '').trim() ||
        (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID),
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
      companyId:
        String(values[r][7] || '').trim() ||
        (isPhase2MigrationComplete_() ? '' : DEFAULT_COMPANY_ID),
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

var _trackerRequestCache_ = null;

function resetTrackerRequestCache_() {
  _trackerRequestCache_ = {
    spreadsheetsById: {},
    masterSs: null,
    usersById: {},
    allUsers: null,
    companiesById: {},
    allCompanies: null,
  };
}

function openSpreadsheetCached_(spreadsheetId) {
  var cleanId = String(spreadsheetId || '').trim();
  if (!cleanId) return null;
  if (_trackerRequestCache_ && _trackerRequestCache_.spreadsheetsById[cleanId]) {
    return _trackerRequestCache_.spreadsheetsById[cleanId];
  }
  var ss = SpreadsheetApp.openById(cleanId);
  if (ss && _trackerRequestCache_) {
    _trackerRequestCache_.spreadsheetsById[cleanId] = ss;
  }
  return ss;
}

function getTrackerSpreadsheet_() {
  if (_trackerRequestCache_ && _trackerRequestCache_.masterSs) {
    return _trackerRequestCache_.masterSs;
  }
  var propId = PropertiesService.getScriptProperties().getProperty('TRACKER_SHEET_ID');
  if (propId && String(propId).trim()) {
    var ss = openSpreadsheetCached_(String(propId).trim());
    if (_trackerRequestCache_) {
      _trackerRequestCache_.masterSs = ss;
    }
    return ss;
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    if (_trackerRequestCache_) {
      _trackerRequestCache_.masterSs = active;
    }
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
      'Admin / Manager',
      sanitizeCell_(adminEmail),
      TRACKER_ROLES.ADMIN_MANAGER,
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
  var props = PropertiesService.getScriptProperties();
  var backupFolderId =
    props.getProperty('BACKUP_DRIVE_FOLDER_ID') ||
    props.getProperty('BACKUPS_FOLDER_ID');
  var backupFile;
  if (backupFolderId && String(backupFolderId).trim()) {
    try {
      var targetFolder = DriveApp.getFolderById(String(backupFolderId).trim());
      backupFile = sourceFile.makeCopy(backupName, targetFolder);
    } catch (e) {
      backupFile = sourceFile.makeCopy(backupName);
    }
  } else {
    var parentId = props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID');
    if (parentId && String(parentId).trim()) {
      try {
        var parent = DriveApp.getFolderById(String(parentId).trim());
        var bIter = parent.getFoldersByName('Backups');
        var bFolder = bIter.hasNext() ? bIter.next() : parent.createFolder('Backups');
        props.setProperty('BACKUP_DRIVE_FOLDER_ID', bFolder.getId());
        backupFile = sourceFile.makeCopy(backupName, bFolder);
      } catch (err) {
        backupFile = sourceFile.makeCopy(backupName);
      }
    } else {
      backupFile = sourceFile.makeCopy(backupName);
    }
  }

  var result = {
    sourceSpreadsheetId: fileId,
    backupFileId: backupFile.getId(),
    backupFileName: backupFile.getName(),
    backupUrl: backupFile.getUrl(),
    createdAt: new Date().toISOString(),
  };
  if (options && options.recordInProperties === true) {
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
      var uRole = normalizeTrackerRole_(String(userVals[u][3] || '').trim());
      var uStatus = String(userVals[u][4] || '').trim();
      if (
        uId &&
        uRole === TRACKER_ROLES.ADMIN_MANAGER &&
        uStatus === 'Active' &&
        uEmail !== report.superAdminTargetEmail
      ) {
        remainingActiveAdmins += 1;
      }
    }
  }
  report.activeCompDefaultAdminsAfterBootstrap = remainingActiveAdmins;
  if (
    report.superAdminExistingRow &&
    normalizeTrackerRole_(report.superAdminExistingRow.currentRole) === TRACKER_ROLES.ADMIN_MANAGER &&
    remainingActiveAdmins === 0
  ) {
    report.warnings.push(
      'Current sole Active Admin / Manager (' +
        report.superAdminTargetEmail +
        ') will become platform SUPER_ADMIN after OTP bootstrap; preserve separate RECRUITER accounts for COMP-DEFAULT.'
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
 * Verifies required Phase 2 module dry-run (and optionally migration) handlers
 * exist on the global Apps Script scope before inspecting or migrating data.
 */
function assertPhase2ModuleHandlers_(includeMigrations) {
  var missing = [];
  if (typeof dryRunPhase2ProfileSubmissions_ !== 'function') missing.push('dryRunPhase2ProfileSubmissions_');
  if (typeof dryRunPhase2OffersOnboarding_ !== 'function') missing.push('dryRunPhase2OffersOnboarding_');
  if (typeof dryRunPhase2InterviewAutomation_ !== 'function') missing.push('dryRunPhase2InterviewAutomation_');
  if (includeMigrations) {
    if (typeof migratePhase2ProfileSubmissions_ !== 'function') missing.push('migratePhase2ProfileSubmissions_');
    if (typeof migratePhase2OffersOnboarding_ !== 'function') missing.push('migratePhase2OffersOnboarding_');
    if (typeof migratePhase2InterviewAutomation_ !== 'function') missing.push('migratePhase2InterviewAutomation_');
  }
  if (missing.length > 0) {
    throw trackerError_(
      'MISSING_MODULE_HANDLER',
      'Phase 2 ' +
        (includeMigrations ? 'migration' : 'dry-run') +
        ' aborted: missing required module function(s): ' +
        missing.join(', ') +
        '.'
    );
  }
}

/**
 * Validates that a Phase 2 dry-run/verification snapshot covers all 3 modules
 * with zero header mismatches, zero remaining blank companyId values, and
 * zero ambiguous or unresolvable records.
 */
function verifyPhase2MigrationResult_(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.modules) {
    throw trackerError_(
      'VERIFICATION_FAILED',
      'Phase 2 verification aborted: invalid verification snapshot. PHASE2_MIGRATION_COMPLETE was not set.'
    );
  }
  var requiredKeys = ['profileSubmissions', 'offersOnboarding', 'interviewAutomation'];
  var missingModules = [];
  var headerMismatchTabs = [];
  var missingCompanyIdTabs = [];
  var ambiguousTabs = [];
  var unresolvableTabs = [];

  for (var i = 0; i < requiredKeys.length; i++) {
    var key = requiredKeys[i];
    var mod = snapshot.modules[key];
    if (!mod || typeof mod !== 'object' || !mod.tabs || typeof mod.tabs !== 'object') {
      missingModules.push(key);
      continue;
    }
    var tabNames = Object.keys(mod.tabs);
    var modHeaderFlagged = false;
    for (var t = 0; t < tabNames.length; t++) {
      var tabName = tabNames[t];
      var tab = mod.tabs[tabName];
      if (!tab || typeof tab !== 'object') {
        missingModules.push(key + '.' + tabName);
        continue;
      }
      if (tab.headerOk === false) {
        headerMismatchTabs.push(tabName);
        modHeaderFlagged = true;
      }
      if (
        typeof tab.missingCompanyId !== 'number' ||
        isNaN(tab.missingCompanyId) ||
        tab.missingCompanyId > 0
      ) {
        missingCompanyIdTabs.push(tabName + ' (' + String(tab.missingCompanyId) + ')');
      }
      if (typeof tab.ambiguousCount === 'number' && tab.ambiguousCount > 0) {
        ambiguousTabs.push(tabName + ' (' + String(tab.ambiguousCount) + ')');
      }
      if (typeof tab.unresolvableCount === 'number' && tab.unresolvableCount > 0) {
        unresolvableTabs.push(tabName + ' (' + String(tab.unresolvableCount) + ')');
      }
    }
    if (mod.hasHeaderMismatch === true && !modHeaderFlagged) {
      headerMismatchTabs.push(key);
    }
  }

  if (missingModules.length > 0) {
    throw trackerError_(
      'VERIFICATION_FAILED',
      'Phase 2 verification aborted: incomplete module report for ' +
        missingModules.join(', ') +
        '. PHASE2_MIGRATION_COMPLETE was not set.'
    );
  }
  if (snapshot.hasHeaderMismatch === true || headerMismatchTabs.length > 0) {
    throw trackerError_(
      'SCHEMA_MISMATCH',
      'Phase 2 verification aborted due to header mismatch in: ' +
        (headerMismatchTabs.length > 0 ? headerMismatchTabs.join(', ') : 'unknown module') +
        '. PHASE2_MIGRATION_COMPLETE was not set.'
    );
  }
  if (missingCompanyIdTabs.length > 0 || ambiguousTabs.length > 0 || unresolvableTabs.length > 0) {
    var details = [];
    if (missingCompanyIdTabs.length > 0) {
      details.push('missing companyId in ' + missingCompanyIdTabs.join(', '));
    }
    if (ambiguousTabs.length > 0) {
      details.push('ambiguous ownership in ' + ambiguousTabs.join(', '));
    }
    if (unresolvableTabs.length > 0) {
      details.push('unresolvable ownership in ' + unresolvableTabs.join(', '));
    }
    throw trackerError_(
      'INCOMPLETE_MIGRATION',
      'Phase 2 verification aborted: ' +
        details.join('; ') +
        '. PHASE2_MIGRATION_COMPLETE was not set.'
    );
  }
  return true;
}

/**
 * Phase 2 read-only preflight across Profile Submissions, Offers & Onboarding,
 * and Interview Automation tabs. Aborts if any of the 3 module dry-run functions
 * is missing, verifies header compatibility, counts rows missing a `companyId`,
 * and reports any ambiguous or unresolvable records without modifying any sheet.
 */
function dryRunPhase2Migration_() {
  assertPhase2ModuleHandlers_(false);

  var ss = getTrackerSpreadsheet_();
  var modules = {
    profileSubmissions: dryRunPhase2ProfileSubmissions_(ss),
    offersOnboarding: dryRunPhase2OffersOnboarding_(ss),
    interviewAutomation: dryRunPhase2InterviewAutomation_(ss),
  };

  var moduleKeys = ['profileSubmissions', 'offersOnboarding', 'interviewAutomation'];
  var hasHeaderMismatch = false;
  var totalMissingCompanyId = 0;
  var totalAmbiguous = 0;
  var totalUnresolvable = 0;
  var totalRows = 0;
  var unresolvedRows = [];

  for (var i = 0; i < moduleKeys.length; i++) {
    var key = moduleKeys[i];
    var mod = modules[key];
    if (!mod || typeof mod !== 'object' || !mod.tabs || typeof mod.tabs !== 'object') {
      throw trackerError_(
        'VERIFICATION_FAILED',
        'Phase 2 dry-run aborted: module ' + key + ' returned an invalid inspection result.'
      );
    }
    if (mod.hasHeaderMismatch) hasHeaderMismatch = true;
    var tabNames = Object.keys(mod.tabs);
    for (var t = 0; t < tabNames.length; t++) {
      var tab = mod.tabs[tabNames[t]];
      if (tab && tab.headerOk === false) {
        hasHeaderMismatch = true;
      }
      if (tab && typeof tab.rows === 'number' && !isNaN(tab.rows)) {
        totalRows += tab.rows;
      }
      if (tab && typeof tab.missingCompanyId === 'number' && !isNaN(tab.missingCompanyId)) {
        totalMissingCompanyId += tab.missingCompanyId;
      }
      if (tab && typeof tab.ambiguousCount === 'number' && !isNaN(tab.ambiguousCount)) {
        totalAmbiguous += tab.ambiguousCount;
      }
      if (tab && typeof tab.unresolvableCount === 'number' && !isNaN(tab.unresolvableCount)) {
        totalUnresolvable += tab.unresolvableCount;
      }
    }
    if (Array.isArray(mod.unresolvedRows)) {
      for (var u = 0; u < mod.unresolvedRows.length; u++) {
        unresolvedRows.push(mod.unresolvedRows[u]);
      }
    }
  }

  return {
    spreadsheetId: ss.getId(),
    phase2Complete: isPhase2MigrationComplete_(),
    hasHeaderMismatch: hasHeaderMismatch,
    totalRows: totalRows,
    totalMissingCompanyId: totalMissingCompanyId,
    totalAmbiguous: totalAmbiguous,
    totalUnresolvable: totalUnresolvable,
    unresolvedRows: unresolvedRows,
    allModulesVerified:
      !hasHeaderMismatch &&
      totalMissingCompanyId === 0 &&
      totalAmbiguous === 0 &&
      totalUnresolvable === 0,
    modules: modules,
  };
}

/**
 * Idempotent Phase 2 tenant-isolation migration across all 3 downstream modules.
 * Requires explicit backup confirmation (or prior backup evidence), presence of
 * all 3 dry-run and migration functions, matching headers, successful execution
 * of all 3 modules, and clean post-migration verification with zero missing
 * `companyId` values before setting `PHASE2_MIGRATION_COMPLETE = 'true'`.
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

    // Mandatory safeguard 1: abort before any writes if any dry-run or migration function is missing.
    assertPhase2ModuleHandlers_(true);

    var preflight = dryRunPhase2Migration_();
    if (preflight.hasHeaderMismatch) {
      throw trackerError_(
        'SCHEMA_MISMATCH',
        'Phase 2 migration aborted because one or more module sheet headers do not match expected order.'
      );
    }

    var ss = getTrackerSpreadsheet_();
    var results = {};
    var moduleSteps = [
      { key: 'profileSubmissions', fn: migratePhase2ProfileSubmissions_ },
      { key: 'offersOnboarding', fn: migratePhase2OffersOnboarding_ },
      { key: 'interviewAutomation', fn: migratePhase2InterviewAutomation_ },
    ];

    for (var i = 0; i < moduleSteps.length; i++) {
      var step = moduleSteps[i];
      var modResult;
      try {
        modResult = step.fn(ss);
      } catch (err) {
        throw trackerError_(
          'MIGRATION_FAILED',
          'Phase 2 migration aborted during ' +
            step.key +
            ': ' +
            (err && err.message ? err.message : String(err)) +
            '. PHASE2_MIGRATION_COMPLETE was not set.'
        );
      }
      if (!modResult || typeof modResult !== 'object' || modResult.success === false) {
        throw trackerError_(
          'MIGRATION_FAILED',
          'Phase 2 migration aborted: module ' +
            step.key +
            ' failed or returned an invalid result. PHASE2_MIGRATION_COMPLETE was not set.'
        );
      }
      results[step.key] = modResult;
    }

    if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.flush) {
      SpreadsheetApp.flush();
    }

    // Mandatory safeguards 2 & 3: verify all 3 modules strictly BEFORE setting completion flag.
    var verification = dryRunPhase2Migration_();
    verifyPhase2MigrationResult_(verification);

    var now = new Date().toISOString();
    if (options && options.backupFileId) {
      props.setProperty('LAST_PHASE2_BACKUP_FILE_ID', String(options.backupFileId));
    }
    props.setProperty('PHASE2_MIGRATION_COMPLETE', 'true');
    props.setProperty('PHASE2_MIGRATED_AT', now);
    verification.phase2Complete = isPhase2MigrationComplete_();

    return {
      migratedAt: now,
      defaultCompanyId: DEFAULT_COMPANY_ID,
      phase2Complete: true,
      backupFileId:
        (options && options.backupFileId) ||
        props.getProperty('LAST_PHASE2_BACKUP_FILE_ID') ||
        props.getProperty('LAST_PHASE1_BACKUP_FILE_ID') ||
        null,
      preflight: preflight,
      results: results,
      verification: verification,
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Resolves a record's companyId strictly from verified ownership signals.
 * Never guesses DEFAULT_COMPANY_ID when signals are missing or conflict.
 */
function resolvePhase2CompanySignals_(signals, fallbackReason) {
  var unique = [];
  var uniqueMap = {};
  var sources = [];
  var ambiguousReasons = [];
  var candidateSet = {};
  var allCandidates = [];

  for (var i = 0; i < signals.length; i++) {
    var sig = signals[i];
    if (!sig) continue;
    if (sig.ambiguous) {
      ambiguousReasons.push(sig.reason || sig.source || 'ambiguous_reference');
      if (Array.isArray(sig.candidates)) {
        for (var c = 0; c < sig.candidates.length; c++) {
          var cand = String(sig.candidates[c] || '').trim();
          if (cand && !candidateSet[cand]) {
            candidateSet[cand] = true;
            allCandidates.push(cand);
          }
        }
      }
      continue;
    }
    var cid = String(sig.companyId || '').trim();
    if (!cid) continue;
    sources.push(sig.source + '=' + cid);
    if (!uniqueMap[cid]) {
      uniqueMap[cid] = true;
      unique.push(cid);
    }
    if (!candidateSet[cid]) {
      candidateSet[cid] = true;
      allCandidates.push(cid);
    }
  }

  if (ambiguousReasons.length > 0) {
    return {
      companyId: '',
      status: 'ambiguous',
      reason: ambiguousReasons.join('; '),
      candidates: allCandidates,
    };
  }
  if (unique.length === 1) {
    return {
      companyId: unique[0],
      status: 'resolved',
      reason: sources.join(', '),
      candidates: unique,
    };
  }
  if (unique.length > 1) {
    return {
      companyId: '',
      status: 'ambiguous',
      reason: 'Conflicting companyId values: ' + sources.join(' vs '),
      candidates: unique,
    };
  }
  return {
    companyId: '',
    status: 'unresolvable',
    reason: fallbackReason || 'No linked record with a verified companyId',
    candidates: [],
  };
}

/**
 * Helper to record a raw lookup entry and flag duplicate keys with conflicting
 * companyId values as ambiguous instead of silently overwriting.
 */
function recordRawPhase2Lookup_(map, key, companyId, extra) {
  if (!key) return;
  var cid = String(companyId || '').trim();
  if (!map[key]) {
    var entry = {
      companyId: cid,
      ambiguous: false,
      candidates: cid ? [cid] : [],
      hasBlank: !cid,
    };
    if (extra) {
      var eKeys = Object.keys(extra);
      for (var k = 0; k < eKeys.length; k++) entry[eKeys[k]] = extra[eKeys[k]];
    }
    map[key] = entry;
    return;
  }
  var existing = map[key];
  if (!cid) {
    existing.hasBlank = true;
    return;
  }
  if (existing.candidates.indexOf(cid) === -1) {
    existing.candidates.push(cid);
  }
  if (!existing.companyId) {
    existing.companyId = cid;
  } else if (existing.companyId !== cid) {
    existing.companyId = '';
    existing.ambiguous = true;
  }
}

/**
 * Reads RAW company ownership maps directly from sheet cells without using
 * row readers that substitute DEFAULT_COMPANY_ID for blank companyId cells.
 */
function readRawPhase2CompanyMaps_(ss) {
  var reqById = {};
  var reqSheet = ss.getSheetByName(TRACKER_SHEET_NAMES.REQUIREMENTS);
  if (reqSheet && reqSheet.getLastRow() > 1) {
    var reqVals = reqSheet.getDataRange().getValues();
    for (var r = 1; r < reqVals.length; r++) {
      var reqId = String(reqVals[r][0] || '').trim();
      if (!reqId) continue;
      var reqComp = reqVals[r].length > 15 ? String(reqVals[r][15] || '').trim() : '';
      recordRawPhase2Lookup_(reqById, reqId, reqComp);
    }
  }

  var userById = {};
  var userByEmail = {};
  var userSheet = ss.getSheetByName(TRACKER_SHEET_NAMES.USERS);
  if (userSheet && userSheet.getLastRow() > 1) {
    var userVals = userSheet.getDataRange().getValues();
    for (var u = 1; u < userVals.length; u++) {
      var userId = String(userVals[u][0] || '').trim();
      if (!userId) continue;
      var uEmail = String(userVals[u][2] || '').trim().toLowerCase();
      var uRole = String(userVals[u][3] || '').trim();
      // Preserve blank companyId (e.g., SUPER_ADMIN or unmigrated rows) — never default!
      var uComp = userVals[u].length > 6 ? String(userVals[u][6] || '').trim() : '';
      recordRawPhase2Lookup_(userById, userId, uComp, { email: uEmail, role: uRole });
      if (uEmail) {
        recordRawPhase2Lookup_(userByEmail, uEmail, uComp, { role: uRole });
      }
    }
  }

  var subById = {};
  var fileCompanyMap = {};
  var subSheet =
    typeof PROFILE_SHEET_NAMES !== 'undefined'
      ? ss.getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS)
      : null;
  if (subSheet && subSheet.getLastRow() > 1) {
    var subVals = subSheet.getDataRange().getValues();
    for (var s = 1; s < subVals.length; s++) {
      var row = subVals[s];
      var subId = String(row[0] || '').trim();
      if (!subId) continue;
      var sReqId = String(row[1] || '').trim();
      var sRecId = String(row[2] || '').trim();
      var sFileId = String(row[12] || '').trim();
      var sOwnComp = row.length > 25 ? String(row[25] || '').trim() : '';

      var resolved = resolvePhase2SubmissionSignal_(sOwnComp, sReqId, sRecId, reqById, userById);
      recordRawPhase2Lookup_(
        subById,
        subId,
        resolved.status === 'resolved' ? resolved.companyId : '',
        {
          requirementId: sReqId,
          recruiterId: sRecId,
          resumeFileId: sFileId,
          ownCompanyId: sOwnComp,
          resolution: resolved,
        }
      );
      if (resolved.status === 'ambiguous' && subById[subId]) {
        subById[subId].ambiguous = true;
        subById[subId].companyId = '';
        subById[subId].candidates = resolved.candidates || [];
      }

      if (sFileId) {
        if (!fileCompanyMap[sFileId]) {
          fileCompanyMap[sFileId] = {
            companyId: resolved.status === 'resolved' ? resolved.companyId : '',
            ambiguous: resolved.status === 'ambiguous',
            hasUnresolved: resolved.status !== 'resolved',
            candidates: resolved.candidates ? resolved.candidates.slice() : [],
          };
        } else {
          var fm = fileCompanyMap[sFileId];
          if (resolved.status !== 'resolved') {
            fm.hasUnresolved = true;
            if (resolved.status === 'ambiguous') fm.ambiguous = true;
          } else {
            if (fm.candidates.indexOf(resolved.companyId) === -1) {
              fm.candidates.push(resolved.companyId);
            }
            if (!fm.companyId) {
              fm.companyId = resolved.companyId;
            } else if (fm.companyId !== resolved.companyId) {
              fm.companyId = '';
              fm.ambiguous = true;
            }
          }
          if (Array.isArray(resolved.candidates)) {
            for (var fc = 0; fc < resolved.candidates.length; fc++) {
              if (fm.candidates.indexOf(resolved.candidates[fc]) === -1) {
                fm.candidates.push(resolved.candidates[fc]);
              }
            }
          }
        }
      }
    }
  }

  return {
    reqById: reqById,
    userById: userById,
    userByEmail: userByEmail,
    subById: subById,
    fileCompanyMap: fileCompanyMap,
  };
}

/**
 * Helper to resolve a Profile_Submissions row from its own raw companyId,
 * its Requirement's raw companyId, and conflict-checking its Recruiter's raw companyId.
 * Never assigns DEFAULT_COMPANY_ID by guesswork.
 */
function resolvePhase2SubmissionSignal_(ownCompanyId, reqId, recId, reqById, userById) {
  var signals = [];
  if (ownCompanyId) {
    signals.push({ source: 'Profile_Submissions.companyId', companyId: ownCompanyId });
  }
  if (reqId && reqById[reqId]) {
    var reqEntry = reqById[reqId];
    if (reqEntry.ambiguous) {
      signals.push({
        source: 'Requirements(' + reqId + ')',
        ambiguous: true,
        reason: 'Duplicate Requirements rows for ' + reqId + ' have conflicting companyId values',
        candidates: reqEntry.candidates,
      });
    } else if (reqEntry.companyId) {
      signals.push({ source: 'Requirements(' + reqId + ')', companyId: reqEntry.companyId });
    }
  }
  // Recruiter companyId is used strictly as a conflict check when a recruiter belongs
  // to a specific company (never overrides or guesses when requirement/own companyId is absent).
  if (signals.length > 0 && recId && userById[recId]) {
    var recEntry = userById[recId];
    if (recEntry.ambiguous) {
      signals.push({
        source: 'Tracker_Users(' + recId + ')',
        ambiguous: true,
        reason: 'Duplicate Tracker_Users rows for ' + recId + ' have conflicting companyId values',
        candidates: recEntry.candidates,
      });
    } else if (recEntry.companyId) {
      signals.push({ source: 'Tracker_Users(' + recId + ')', companyId: recEntry.companyId });
    }
  }
  return resolvePhase2CompanySignals_(
    signals,
    reqId
      ? 'Requirement ' + reqId + ' is missing or has no verified companyId'
      : 'No requirementId or verified companyId on submission row'
  );
}

/**
 * Shared Phase 2 helper used by downstream modules to inspect trailing `companyId`
 * columns, row counts, and (when resolveFn is supplied) ambiguous/unresolvable
 * records without modifying any sheet.
 */
function inspectModuleCompanyIdTabs_(ss, specs, resolveFn) {
  var tabs = {};
  var hasHeaderMismatch = false;
  var unresolvedRows = [];
  var totalAmbiguous = 0;
  var totalUnresolvable = 0;

  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    var sh = ss.getSheetByName(spec.sheetName);
    if (!sh) {
      tabs[spec.sheetName] = {
        exists: false,
        rows: 0,
        missingCompanyId: 0,
        resolvableCount: 0,
        ambiguousCount: 0,
        unresolvableCount: 0,
        headerOk: true,
        hasTrailingCompanyIdHeader: false,
      };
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
    var resolvableCount = 0;
    var ambiguousCount = 0;
    var unresolvableCount = 0;
    var lastRow = sh.getLastRow();
    var dataRows = Math.max(0, lastRow - 1);
    if (dataRows > 0) {
      var vals = sh.getRange(2, 1, dataRows, Math.max(spec.headers.length, 1)).getValues();
      for (var r = 0; r < vals.length; r++) {
        var rowId = String(vals[r][0] || '').trim();
        var compCell = String(vals[r][spec.headers.length - 1] || '').trim();
        if (rowId && !compCell) {
          missing += 1;
          if (typeof resolveFn === 'function') {
            var res = normalizePhase2Resolution_(resolveFn(spec.sheetName, vals[r]));
            if (res.status === 'resolved') {
              resolvableCount += 1;
            } else if (res.status === 'ambiguous') {
              ambiguousCount += 1;
              totalAmbiguous += 1;
              unresolvedRows.push({
                sheetName: spec.sheetName,
                rowNumber: r + 2,
                recordId: rowId,
                status: 'ambiguous',
                reason: res.reason,
                candidates: res.candidates,
              });
            } else {
              unresolvableCount += 1;
              totalUnresolvable += 1;
              unresolvedRows.push({
                sheetName: spec.sheetName,
                rowNumber: r + 2,
                recordId: rowId,
                status: 'unresolvable',
                reason: res.reason,
                candidates: [],
              });
            }
          }
        }
      }
    }
    tabs[spec.sheetName] = {
      exists: true,
      rows: dataRows,
      missingCompanyId: missing,
      resolvableCount: resolvableCount,
      ambiguousCount: ambiguousCount,
      unresolvableCount: unresolvableCount,
      headerOk: headerOk,
      hasTrailingCompanyIdHeader: trailingFound === 'companyId',
    };
  }
  return {
    hasHeaderMismatch: hasHeaderMismatch,
    ambiguousCount: totalAmbiguous,
    unresolvableCount: totalUnresolvable,
    unresolvedRows: unresolvedRows,
    tabs: tabs,
  };
}

function normalizePhase2Resolution_(raw) {
  if (raw && typeof raw === 'object') {
    var cid = String(raw.companyId || '').trim();
    if (raw.status === 'resolved' && cid) {
      return {
        companyId: cid,
        status: 'resolved',
        reason: raw.reason || '',
        candidates: Array.isArray(raw.candidates) ? raw.candidates : [cid],
      };
    }
    if (raw.status === 'ambiguous') {
      return {
        companyId: '',
        status: 'ambiguous',
        reason: raw.reason || 'Ambiguous company ownership',
        candidates: Array.isArray(raw.candidates) ? raw.candidates : [],
      };
    }
    return {
      companyId: '',
      status: 'unresolvable',
      reason: raw.reason || 'Unresolvable company ownership',
      candidates: [],
    };
  }
  var str = String(raw || '').trim();
  if (str) {
    return { companyId: str, status: 'resolved', reason: '', candidates: [str] };
  }
  return {
    companyId: '',
    status: 'unresolvable',
    reason: 'No verified companyId resolved',
    candidates: [],
  };
}

/**
 * Shared Phase 2 helper that validates existing headers, appends the trailing
 * `companyId` header if absent, and idempotently backfills blank `companyId`
 * cells ONLY when `resolveFn` returns a verified unambiguous companyId.
 * Ambiguous and unresolvable records are left untouched and reported.
 */
function backfillModuleCompanyIdTabs_(ss, specs, resolveFn) {
  var precheck = inspectModuleCompanyIdTabs_(ss, specs);
  if (precheck.hasHeaderMismatch) {
    throw trackerError_(
      'SCHEMA_MISMATCH',
      'Phase 2 module migration aborted before writing due to header mismatch.'
    );
  }

  var backfilled = {};
  var beforeCounts = {};
  var afterCounts = {};
  var unresolvedRows = [];
  var ambiguousCount = 0;
  var unresolvableCount = 0;

  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    var sh = ensureTrackerSheet_(ss, spec.sheetName, spec.headers);
    var colNum = spec.headers.length;
    var headerVal = String(sh.getRange(1, colNum).getValue() || '').trim();
    if (!headerVal) {
      sh.getRange(1, colNum).setValue('companyId');
    } else if (headerVal !== 'companyId') {
      throw trackerError_(
        'SCHEMA_MISMATCH',
        'Phase 2 migration aborted: unexpected trailing header "' +
          headerVal +
          '" in ' +
          spec.sheetName +
          '.'
      );
    }

    var beforeRows = Math.max(0, sh.getLastRow() - 1);
    beforeCounts[spec.sheetName] = beforeRows;
    backfilled[spec.sheetName] = 0;
    if (beforeRows === 0) {
      afterCounts[spec.sheetName] = 0;
      continue;
    }

    var vals = sh.getRange(2, 1, beforeRows, colNum).getValues();
    var colValues = [];
    var dirty = false;
    for (var r = 0; r < vals.length; r++) {
      var rowId = String(vals[r][0] || '').trim();
      var rawComp = vals[r][colNum - 1];
      if (rowId && !String(rawComp || '').trim()) {
        var resolved =
          typeof resolveFn === 'function'
            ? normalizePhase2Resolution_(resolveFn(spec.sheetName, vals[r]))
            : { companyId: '', status: 'unresolvable', reason: 'No resolver supplied', candidates: [] };
        if (resolved.status === 'resolved' && resolved.companyId) {
          colValues.push([resolved.companyId]);
          dirty = true;
          backfilled[spec.sheetName] += 1;
        } else {
          // Never guess ownership — preserve blank cell and report record.
          colValues.push([rawComp == null ? '' : rawComp]);
          if (resolved.status === 'ambiguous') {
            ambiguousCount += 1;
          } else {
            unresolvableCount += 1;
          }
          unresolvedRows.push({
            sheetName: spec.sheetName,
            rowNumber: r + 2,
            recordId: rowId,
            status: resolved.status,
            reason: resolved.reason,
            candidates: resolved.candidates,
          });
        }
      } else {
        colValues.push([rawComp == null ? '' : rawComp]);
      }
    }
    if (dirty) {
      sh.getRange(2, colNum, colValues.length, 1).setValues(colValues);
    }
    var afterRows = Math.max(0, sh.getLastRow() - 1);
    afterCounts[spec.sheetName] = afterRows;
    if (afterRows !== beforeRows) {
      throw trackerError_(
        'MIGRATION_FAILED',
        'Phase 2 migration detected row count change in ' +
          spec.sheetName +
          ' (before: ' +
          beforeRows +
          ', after: ' +
          afterRows +
          ').'
      );
    }
  }

  backfilled.beforeCounts = beforeCounts;
  backfilled.afterCounts = afterCounts;
  backfilled.ambiguousCount = ambiguousCount;
  backfilled.unresolvableCount = unresolvableCount;
  backfilled.unresolvedCount = ambiguousCount + unresolvableCount;
  backfilled.unresolvedRows = unresolvedRows;
  return backfilled;
}

/**
 * Checks whether a non-empty companyId value is syntactically valid and not a
 * reserved/placeholder string. Uses the raw cell value so leading/trailing or
 * whitespace-only values are caught accurately.
 */
function isAuditPlaceholderOrMalformedCompanyId_(value) {
  var raw = String(value == null ? '' : value);
  var trimmed = raw.trim();
  if (!trimmed) return true;
  if (raw !== trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return true;
  var upper = trimmed.toUpperCase();
  if (
    upper === 'ALL' ||
    upper === 'PLATFORM' ||
    upper === 'NULL' ||
    upper === 'UNDEFINED' ||
    upper === 'N/A' ||
    upper === 'NA' ||
    upper === 'NONE' ||
    upper === 'UNKNOWN'
  ) {
    return true;
  }
  return !/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(trimmed);
}

function inspectAuditSheetSchema_(ss, sheetName, expectedHeaders, primaryIdHeader, companyIdHeader, extraFieldHeaders) {
  var byId = {};
  var rows = [];
  var malformedRows = [];
  var sh = ss.getSheetByName(sheetName);
  var requestedFields = Array.isArray(extraFieldHeaders) ? extraFieldHeaders : [];
  if (!sh) {
    return {
      exists: false,
      sheetName: sheetName,
      headerMissing: false,
      missingColumns: expectedHeaders.slice(),
      duplicateHeaders: [],
      extraHeaders: [],
      reorderedHeaders: [],
      columnIndexByName: {},
      canReadPrimaryId: false,
      canReadCompanyId: false,
      canReadField: function () {
        return false;
      },
      byId: byId,
      rows: rows,
      malformedRows: malformedRows,
    };
  }

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow === 0 || lastCol === 0) {
    return {
      exists: true,
      sheetName: sheetName,
      headerMissing: true,
      missingColumns: expectedHeaders.slice(),
      duplicateHeaders: [],
      extraHeaders: [],
      reorderedHeaders: [],
      columnIndexByName: {},
      canReadPrimaryId: false,
      canReadCompanyId: false,
      canReadField: function () {
        return false;
      },
      byId: byId,
      rows: rows,
      malformedRows: malformedRows,
    };
  }

  var headerRow = sh.getRange(1, 1, 1, lastCol).getValues()[0] || [];
  var exactCols = {};
  var lowerCols = {};
  var hasNonEmptyHeader = false;

  for (var c = 0; c < headerRow.length; c++) {
    var hName = headerRow[c] != null ? String(headerRow[c]).trim() : '';
    if (!hName) continue;
    hasNonEmptyHeader = true;
    if (!exactCols[hName]) exactCols[hName] = [];
    exactCols[hName].push(c);
    var hLower = hName.toLowerCase();
    if (!lowerCols[hLower]) {
      lowerCols[hLower] = { cols: [], names: {} };
    }
    lowerCols[hLower].cols.push(c);
    lowerCols[hLower].names[hName] = true;
  }

  if (!hasNonEmptyHeader) {
    return {
      exists: true,
      sheetName: sheetName,
      headerMissing: true,
      missingColumns: expectedHeaders.slice(),
      duplicateHeaders: [],
      extraHeaders: [],
      reorderedHeaders: [],
      columnIndexByName: {},
      canReadPrimaryId: false,
      canReadCompanyId: false,
      canReadField: function () {
        return false;
      },
      byId: byId,
      rows: rows,
      malformedRows: malformedRows,
    };
  }

  var expectedSet = {};
  for (var e = 0; e < expectedHeaders.length; e++) {
    expectedSet[expectedHeaders[e]] = true;
  }

  var duplicateHeaders = [];
  var duplicateLowerReported = {};
  var ambiguousLower = {};

  var lowerKeys = Object.keys(lowerCols);
  for (var lk = 0; lk < lowerKeys.length; lk++) {
    var lKey = lowerKeys[lk];
    var entry = lowerCols[lKey];
    if (entry.cols.length > 1) {
      ambiguousLower[lKey] = true;
      if (!duplicateLowerReported[lKey]) {
        duplicateLowerReported[lKey] = true;
        duplicateHeaders.push({
          header: Object.keys(entry.names).join(' / '),
          columns: entry.cols.map(function (idx0) {
            return idx0 + 1;
          }),
          caseVariantCollision: Object.keys(entry.names).length > 1,
        });
      }
    }
  }

  var columnIndexByName = {};
  var missingColumns = [];
  var reorderedHeaders = [];
  var extraHeaders = [];

  for (var h = 0; h < expectedHeaders.length; h++) {
    var expectedName = expectedHeaders[h];
    var exactMatchCols = exactCols[expectedName] || [];
    var isAmbiguous = Boolean(ambiguousLower[expectedName.toLowerCase()]);
    if (exactMatchCols.length === 0) {
      missingColumns.push(expectedName + ' (expected col ' + (h + 1) + ')');
    } else if (!isAmbiguous && exactMatchCols.length === 1) {
      var actualIdx = exactMatchCols[0];
      columnIndexByName[expectedName] = actualIdx;
      if (actualIdx !== h) {
        reorderedHeaders.push({
          header: expectedName,
          expectedColumn: h + 1,
          actualColumn: actualIdx + 1,
        });
      }
    }
  }

  for (var c2 = 0; c2 < headerRow.length; c2++) {
    var colName = headerRow[c2] != null ? String(headerRow[c2]).trim() : '';
    if (!colName) continue;
    if (!expectedSet[colName]) {
      extraHeaders.push({
        header: colName,
        column: c2 + 1,
      });
    }
  }

  function hasMappedColumn(headerName) {
    return typeof headerName === 'string' && typeof columnIndexByName[headerName] === 'number' && columnIndexByName[headerName] >= 0;
  }

  var canReadPrimaryId = hasMappedColumn(primaryIdHeader);
  var canReadCompanyId = hasMappedColumn(companyIdHeader);
  var idCol = canReadPrimaryId ? columnIndexByName[primaryIdHeader] : -1;
  var compCol = canReadCompanyId ? columnIndexByName[companyIdHeader] : -1;
  var mappedFieldCols = {};
  for (var f = 0; f < requestedFields.length; f++) {
    var fName = requestedFields[f];
    if (hasMappedColumn(fName)) {
      mappedFieldCols[fName] = columnIndexByName[fName];
    }
  }

  if (lastRow <= 1) {
    return {
      exists: true,
      sheetName: sheetName,
      headerMissing: false,
      missingColumns: missingColumns,
      duplicateHeaders: duplicateHeaders,
      extraHeaders: extraHeaders,
      reorderedHeaders: reorderedHeaders,
      columnIndexByName: columnIndexByName,
      canReadPrimaryId: canReadPrimaryId,
      canReadCompanyId: canReadCompanyId,
      canReadField: hasMappedColumn,
      byId: byId,
      rows: rows,
      malformedRows: malformedRows,
    };
  }

  var vals = sh.getDataRange().getValues();
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    var hasAnyValue = false;
    for (var rc = 0; rc < row.length; rc++) {
      if (row[rc] !== null && row[rc] !== undefined && String(row[rc]).trim() !== '') {
        hasAnyValue = true;
        break;
      }
    }
    if (!hasAnyValue) continue;

    var rawCid = compCol >= 0 && row.length > compCol && row[compCol] != null ? String(row[compCol]) : '';
    var cid = rawCid.trim();

    var rawId = '';
    var id = '';
    if (canReadPrimaryId) {
      rawId = row.length > idCol && row[idCol] != null ? String(row[idCol]) : '';
      id = rawId.trim();

      if (!id) {
        malformedRows.push({
          rowNumber: r + 1,
          recordId: '(blank)',
          rawCompanyId: rawCid,
          companyId: cid,
          reason:
            'Row has data' +
            (canReadCompanyId && rawCid ? ' (companyId="' + rawCid + '")' : '') +
            ' but missing primary identifier in header "' +
            primaryIdHeader +
            '" (col ' +
            (idCol + 1) +
            ')',
        });
        continue;
      }

      if (rawId !== id || /[\u0000-\u001F\u007F]/.test(id)) {
        malformedRows.push({
          rowNumber: r + 1,
          recordId: id,
          rawCompanyId: rawCid,
          companyId: cid,
          reason:
            'Primary identifier "' +
            rawId +
            '" in ' +
            primaryIdHeader +
            ' (col ' +
            (idCol + 1) +
            ') has leading/trailing whitespace or control characters',
        });
      }
    } else {
      id = '(unidentified-row-' + (r + 1) + ')';
    }

    var rec = {
      rowNumber: r + 1,
      id: id,
      rawId: rawId,
      hasMappedId: canReadPrimaryId,
      companyId: cid,
      rawCompanyId: rawCid,
      rawRow: row,
    };
    if (canReadPrimaryId && primaryIdHeader && primaryIdHeader !== companyIdHeader) {
      rec[primaryIdHeader] = id;
    }
    var mappedKeys = Object.keys(mappedFieldCols);
    for (var k = 0; k < mappedKeys.length; k++) {
      var keyName = mappedKeys[k];
      var colIdx = mappedFieldCols[keyName];
      rec[keyName] = row.length > colIdx && row[colIdx] != null ? String(row[colIdx]).trim() : '';
    }
    rows.push(rec);
    if (canReadPrimaryId) {
      if (!byId[id]) byId[id] = [];
      byId[id].push(rec);
    }
  }

  return {
    exists: true,
    sheetName: sheetName,
    headerMissing: false,
    missingColumns: missingColumns,
    duplicateHeaders: duplicateHeaders,
    extraHeaders: extraHeaders,
    reorderedHeaders: reorderedHeaders,
    columnIndexByName: columnIndexByName,
    canReadPrimaryId: canReadPrimaryId,
    canReadCompanyId: canReadCompanyId,
    canReadField: hasMappedColumn,
    byId: byId,
    rows: rows,
    malformedRows: malformedRows,
  };
}

function auditRecordDuplicateKey_(tracker, sheetName, fieldName, keyVal, rowNumber, recordId, companyId) {
  if (!keyVal || !companyId) return;
  var bucketKey = sheetName + '::' + fieldName + '::' + keyVal;
  if (!tracker[bucketKey]) {
    tracker[bucketKey] = [];
  }
  tracker[bucketKey].push({
    sheetName: sheetName,
    fieldName: fieldName,
    keyValue: keyVal,
    rowNumber: rowNumber,
    recordId: recordId,
    companyId: companyId,
  });
}

/**
 * 100% read-only audit of ALL existing non-empty `companyId` values across
 * Profile Submissions, Offers & Onboarding, and Interview Automation.
 *
 * Uses header-name-based column mapping so manually inserted or reordered columns
 * are read accurately. If required headers are missing or duplicated, emits
 * explicit warnings, skips affected relationship/validation checks without
 * reading wrong columns, and never returns `passed: true`.
 *
 * NEVER modifies any spreadsheet cell, Drive file, or Script Property.
 */
function auditExistingCompanyIds_(optSpreadsheet) {
  var ss = optSpreadsheet || getTrackerSpreadsheet_();
  var findings = [];
  var warnings = [];
  var byCategory = {
    INVALID_COMPANY_ID: [],
    PARENT_CHILD_MISMATCH: [],
    ORPHANED_RECORD: [],
    DUPLICATE_ID_CROSS_COMPANY: [],
    MALFORMED_RECORD: [],
  };
  var byModule = {
    profileSubmissions: { checked: 0, nonEmptyCompanyId: 0, blankCompanyId: 0, malformedRows: 0, findingsCount: 0, warningsCount: 0 },
    offersOnboarding: { checked: 0, nonEmptyCompanyId: 0, blankCompanyId: 0, malformedRows: 0, findingsCount: 0, warningsCount: 0 },
    interviewAutomation: { checked: 0, nonEmptyCompanyId: 0, blankCompanyId: 0, malformedRows: 0, findingsCount: 0, warningsCount: 0 },
    coreReferences: { checked: 0, nonEmptyCompanyId: 0, blankCompanyId: 0, malformedRows: 0, findingsCount: 0, warningsCount: 0 },
  };
  var missingSheets = [];
  var missingColumns = [];
  var duplicateHeaders = [];
  var skippedChecks = [];
  var skippedCheckKeys = {};
  var blankCompanyIdRecords = [];
  var sheetsWithInsertedColumns = [];
  var sheetsWithReorderedColumns = [];
  var dupBuckets = {};

  function addFinding(moduleKey, sheetName, rowNumber, recordId, companyId, category, reason, relatedRecords) {
    var f = {
      module: moduleKey,
      sheetName: sheetName,
      rowNumber: rowNumber,
      recordId: recordId,
      companyId: companyId,
      category: category,
      reason: reason,
      relatedRecords: Array.isArray(relatedRecords) ? relatedRecords : [],
    };
    findings.push(f);
    if (byCategory[category]) byCategory[category].push(f);
    if (byModule[moduleKey]) byModule[moduleKey].findingsCount += 1;
  }

  function addWarning(moduleKey, sheetName, rowNumber, recordId, warningCategory, message, details) {
    var w = {
      module: moduleKey,
      sheetName: sheetName,
      rowNumber: rowNumber,
      recordId: recordId,
      category: warningCategory,
      message: message,
      details: Array.isArray(details) ? details : [],
    };
    warnings.push(w);
    if (byModule[moduleKey]) byModule[moduleKey].warningsCount += 1;
  }

  function recordSkippedCheck(moduleKey, sheetName, checkName, reason) {
    var dedupKey = moduleKey + '::' + sheetName + '::' + checkName;
    if (skippedCheckKeys[dedupKey]) return;
    skippedCheckKeys[dedupKey] = true;
    var item = {
      module: moduleKey,
      sheetName: sheetName,
      check: checkName,
      reason: reason,
    };
    skippedChecks.push(item);
    addWarning(
      moduleKey,
      sheetName,
      1,
      '',
      'SKIPPED_RELATIONSHIP_CHECK',
      'Skipped ' + checkName + ' on "' + sheetName + '": ' + reason,
      [checkName]
    );
  }

  function recordSchemaInspection(moduleKey, idx, expectedHeaders) {
    if (!idx.exists) {
      missingSheets.push(idx.sheetName);
      addWarning(
        moduleKey,
        idx.sheetName,
        0,
        '',
        'MISSING_SHEET',
        'Required sheet "' + idx.sheetName + '" does not exist in workbook.',
        []
      );
      return;
    }
    if (idx.headerMissing) {
      missingColumns.push({ sheetName: idx.sheetName, missingColumns: expectedHeaders.slice() });
      addWarning(
        moduleKey,
        idx.sheetName,
        1,
        '',
        'MISSING_HEADER',
        'Sheet "' + idx.sheetName + '" has no header row (row 1 is empty).',
        expectedHeaders
      );
      return;
    }
    if (idx.missingColumns.length > 0) {
      missingColumns.push({ sheetName: idx.sheetName, missingColumns: idx.missingColumns });
      addWarning(
        moduleKey,
        idx.sheetName,
        1,
        '',
        'MISSING_COLUMN',
        'Sheet "' + idx.sheetName + '" is missing expected column header(s): ' + idx.missingColumns.join(', '),
        idx.missingColumns
      );
    }
    if (idx.duplicateHeaders.length > 0) {
      duplicateHeaders.push({ sheetName: idx.sheetName, duplicates: idx.duplicateHeaders });
      addWarning(
        moduleKey,
        idx.sheetName,
        1,
        '',
        'DUPLICATE_HEADER',
        'Sheet "' +
          idx.sheetName +
          '" has duplicate header(s): ' +
          idx.duplicateHeaders
            .map(function (d) {
              return '"' + d.header + '" (cols ' + d.columns.join(', ') + ')';
            })
            .join('; '),
        idx.duplicateHeaders
      );
    }
    if (idx.extraHeaders.length > 0) {
      sheetsWithInsertedColumns.push({ sheetName: idx.sheetName, extraHeaders: idx.extraHeaders });
    }
    if (idx.reorderedHeaders.length > 0) {
      sheetsWithReorderedColumns.push({ sheetName: idx.sheetName, reorderedHeaders: idx.reorderedHeaders });
    }
    for (var mf = 0; mf < idx.malformedRows.length; mf++) {
      var mRow = idx.malformedRows[mf];
      if (byModule[moduleKey]) byModule[moduleKey].malformedRows += 1;
      addFinding(
        moduleKey,
        idx.sheetName,
        mRow.rowNumber,
        mRow.recordId,
        mRow.rawCompanyId || '',
        'MALFORMED_RECORD',
        mRow.reason,
        []
      );
    }
  }

  function makeAbsentIndex(sheetName) {
    return {
      exists: false,
      sheetName: sheetName,
      headerMissing: false,
      missingColumns: [],
      duplicateHeaders: [],
      extraHeaders: [],
      reorderedHeaders: [],
      columnIndexByName: {},
      canReadPrimaryId: false,
      canReadCompanyId: false,
      canReadField: function () {
        return false;
      },
      byId: {},
      rows: [],
      malformedRows: [],
    };
  }

  // Verify module constants are loaded in global Apps Script project
  if (typeof PROFILE_SHEET_NAMES === 'undefined' || typeof PROFILE_HEADERS === 'undefined') {
    addWarning('profileSubmissions', '', 0, '', 'MISSING_MODULE_SCHEMA', 'ProfileSubmissions.gs schema definitions are not loaded.', []);
  }
  if (typeof OO_SHEET_NAMES === 'undefined' || typeof OO_HEADERS === 'undefined') {
    addWarning('offersOnboarding', '', 0, '', 'MISSING_MODULE_SCHEMA', 'OffersOnboarding.gs schema definitions are not loaded.', []);
  }
  if (typeof IA_SHEET_NAMES === 'undefined' || typeof IA_HEADERS === 'undefined') {
    addWarning('interviewAutomation', '', 0, '', 'MISSING_MODULE_SCHEMA', 'InterviewAutomation.gs schema definitions are not loaded.', []);
  }

  // Load core reference registries via header-name mapping (zero DEFAULT_COMPANY_ID substitution)
  var companiesIdx = inspectAuditSheetSchema_(ss, TRACKER_SHEET_NAMES.COMPANIES, TRACKER_HEADERS.COMPANIES, 'companyId', 'companyId', []);
  recordSchemaInspection('coreReferences', companiesIdx, TRACKER_HEADERS.COMPANIES);
  if (companiesIdx.exists && !companiesIdx.headerMissing && !companiesIdx.canReadPrimaryId) {
    recordSkippedCheck(
      'coreReferences',
      TRACKER_SHEET_NAMES.COMPANIES,
      'companyRegistryMembership',
      'Header "companyId" is missing or duplicated in Tracker_Companies.'
    );
  }
  var hasCompanyRegistry = companiesIdx.exists && !companiesIdx.headerMissing && companiesIdx.canReadPrimaryId && companiesIdx.rows.length > 0;
  if (companiesIdx.exists && !companiesIdx.headerMissing && companiesIdx.canReadPrimaryId && companiesIdx.rows.length === 0) {
    addWarning(
      'coreReferences',
      TRACKER_SHEET_NAMES.COMPANIES,
      0,
      '',
      'MISSING_COMPANY_REGISTRY',
      'Tracker_Companies contains no company rows; companyId membership cannot be verified against a registry.',
      []
    );
  }

  var validCompanyMap = {};
  var companyCaseMap = {};
  if (companiesIdx.canReadPrimaryId) {
    for (var c = 0; c < companiesIdx.rows.length; c++) {
      var cRec = companiesIdx.rows[c];
      validCompanyMap[cRec.id] = true;
      var cLower = cRec.id.toLowerCase();
      if (!companyCaseMap[cLower]) companyCaseMap[cLower] = [];
      companyCaseMap[cLower].push(cRec);
      if (companyCaseMap[cLower].length > 1) {
        addFinding(
          'coreReferences',
          TRACKER_SHEET_NAMES.COMPANIES,
          cRec.rowNumber,
          cRec.id,
          cRec.id,
          'DUPLICATE_ID_CROSS_COMPANY',
          'Duplicate companyId in Tracker_Companies (case-insensitive collision)',
          companyCaseMap[cLower].map(function (x) {
            return TRACKER_SHEET_NAMES.COMPANIES + '!R' + x.rowNumber + ':' + x.id;
          })
        );
      }
    }
  }

  var reqIdx = inspectAuditSheetSchema_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS, 'requirementId', 'companyId', []);
  recordSchemaInspection('coreReferences', reqIdx, TRACKER_HEADERS.REQUIREMENTS);

  var userIdx = inspectAuditSheetSchema_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS, 'userId', 'companyId', ['email', 'role']);
  recordSchemaInspection('coreReferences', userIdx, TRACKER_HEADERS.USERS);

  if (userIdx.exists && !userIdx.headerMissing) {
    if (!userIdx.canReadPrimaryId) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.USERS, 'userIdLookup', 'Header "userId" is missing or duplicated.');
    }
    if (!userIdx.canReadCompanyId) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.USERS, 'companyIdValidation', 'Header "companyId" is missing or duplicated.');
    }
    if (!userIdx.canReadField('role')) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.USERS, 'superAdminRoleCheck', 'Header "role" is missing or duplicated.');
    }
    if (!userIdx.canReadField('email')) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.USERS, 'emailLookupAndDuplicateCheck', 'Header "email" is missing or duplicated.');
    }
  }

  var userByEmail = {};
  var canReadUserEmail = userIdx.canReadField('email');
  var canReadUserRole = userIdx.canReadField('role');
  for (var u = 0; u < userIdx.rows.length; u++) {
    var uRec = userIdx.rows[u];
    byModule.coreReferences.checked += 1;
    if (userIdx.canReadCompanyId) {
      if (uRec.rawCompanyId !== '') {
        byModule.coreReferences.nonEmptyCompanyId += 1;
        if (isAuditPlaceholderOrMalformedCompanyId_(uRec.rawCompanyId)) {
          addFinding(
            'coreReferences',
            TRACKER_SHEET_NAMES.USERS,
            uRec.rowNumber,
            uRec.id,
            uRec.rawCompanyId,
            'INVALID_COMPANY_ID',
            'Tracker_Users companyId "' + uRec.rawCompanyId + '" is malformed, reserved, or contains whitespace',
            []
          );
        } else if (hasCompanyRegistry && !validCompanyMap[uRec.companyId]) {
          addFinding(
            'coreReferences',
            TRACKER_SHEET_NAMES.USERS,
            uRec.rowNumber,
            uRec.id,
            uRec.companyId,
            'INVALID_COMPANY_ID',
            'Tracker_Users companyId "' + uRec.companyId + '" does not exist in Tracker_Companies',
            []
          );
        }
      } else if (canReadUserRole && uRec.role !== TRACKER_ROLES.SUPER_ADMIN) {
        byModule.coreReferences.blankCompanyId += 1;
        blankCompanyIdRecords.push({
          module: 'coreReferences',
          sheetName: TRACKER_SHEET_NAMES.USERS,
          rowNumber: uRec.rowNumber,
          recordId: uRec.id,
        });
        addWarning(
          'coreReferences',
          TRACKER_SHEET_NAMES.USERS,
          uRec.rowNumber,
          uRec.id,
          'BLANK_COMPANY_ID',
          'Non-SUPER_ADMIN user "' + uRec.id + '" has blank companyId.',
          []
        );
      }
    }

    if (canReadUserEmail) {
      var uEmailLower = uRec.email.toLowerCase();
      if (uEmailLower) {
        if (!userByEmail[uEmailLower]) userByEmail[uEmailLower] = [];
        userByEmail[uEmailLower].push(uRec);
      }
      if (userIdx.canReadCompanyId && uEmailLower) {
        auditRecordDuplicateKey_(
          dupBuckets,
          TRACKER_SHEET_NAMES.USERS,
          'email',
          uEmailLower,
          uRec.rowNumber,
          uRec.id,
          uRec.companyId
        );
      }
    }
    if (userIdx.canReadPrimaryId && userIdx.canReadCompanyId) {
      auditRecordDuplicateKey_(
        dupBuckets,
        TRACKER_SHEET_NAMES.USERS,
        'userId',
        uRec.id,
        uRec.rowNumber,
        uRec.id,
        uRec.companyId
      );
    }
  }

  if (reqIdx.exists && !reqIdx.headerMissing) {
    if (!reqIdx.canReadPrimaryId) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.REQUIREMENTS, 'requirementIdLookup', 'Header "requirementId" is missing or duplicated.');
    }
    if (!reqIdx.canReadCompanyId) {
      recordSkippedCheck('coreReferences', TRACKER_SHEET_NAMES.REQUIREMENTS, 'companyIdValidation', 'Header "companyId" is missing or duplicated.');
    }
  }

  for (var rq = 0; rq < reqIdx.rows.length; rq++) {
    var rRec = reqIdx.rows[rq];
    byModule.coreReferences.checked += 1;
    if (reqIdx.canReadCompanyId) {
      if (rRec.rawCompanyId !== '') {
        byModule.coreReferences.nonEmptyCompanyId += 1;
        if (isAuditPlaceholderOrMalformedCompanyId_(rRec.rawCompanyId)) {
          addFinding(
            'coreReferences',
            TRACKER_SHEET_NAMES.REQUIREMENTS,
            rRec.rowNumber,
            rRec.id,
            rRec.rawCompanyId,
            'INVALID_COMPANY_ID',
            'Requirements companyId "' + rRec.rawCompanyId + '" is malformed, reserved, or contains whitespace',
            []
          );
        } else if (hasCompanyRegistry && !validCompanyMap[rRec.companyId]) {
          addFinding(
            'coreReferences',
            TRACKER_SHEET_NAMES.REQUIREMENTS,
            rRec.rowNumber,
            rRec.id,
            rRec.companyId,
            'INVALID_COMPANY_ID',
            'Requirements companyId "' + rRec.companyId + '" does not exist in Tracker_Companies',
            []
          );
        }
      } else {
        byModule.coreReferences.blankCompanyId += 1;
        blankCompanyIdRecords.push({
          module: 'coreReferences',
          sheetName: TRACKER_SHEET_NAMES.REQUIREMENTS,
          rowNumber: rRec.rowNumber,
          recordId: rRec.id,
        });
        addWarning(
          'coreReferences',
          TRACKER_SHEET_NAMES.REQUIREMENTS,
          rRec.rowNumber,
          rRec.id,
          'BLANK_COMPANY_ID',
          'Requirement "' + rRec.id + '" has blank companyId.',
          []
        );
      }
      if (reqIdx.canReadPrimaryId) {
        auditRecordDuplicateKey_(
          dupBuckets,
          TRACKER_SHEET_NAMES.REQUIREMENTS,
          'requirementId',
          rRec.id,
          rRec.rowNumber,
          rRec.id,
          rRec.companyId
        );
      }
    }
  }

  // Load all 14 module sheets using header-name column mapping + validate schemas
  var pSubName = typeof PROFILE_SHEET_NAMES !== 'undefined' ? PROFILE_SHEET_NAMES.SUBMISSIONS : 'Profile_Submissions';
  var pHistName = typeof PROFILE_SHEET_NAMES !== 'undefined' ? PROFILE_SHEET_NAMES.STAGE_HISTORY : 'Profile_Stage_History';
  var pCacheName = typeof PROFILE_SHEET_NAMES !== 'undefined' ? PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE : 'Resume_Text_Cache';

  var subIdx =
    typeof PROFILE_SHEET_NAMES !== 'undefined' && typeof PROFILE_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, pSubName, PROFILE_HEADERS.SUBMISSIONS, 'submissionId', 'companyId', ['requirementId', 'recruiterId', 'resumeFileId'])
      : makeAbsentIndex(pSubName);
  if (typeof PROFILE_HEADERS !== 'undefined') recordSchemaInspection('profileSubmissions', subIdx, PROFILE_HEADERS.SUBMISSIONS);

  var histIdx =
    typeof PROFILE_SHEET_NAMES !== 'undefined' && typeof PROFILE_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, pHistName, PROFILE_HEADERS.STAGE_HISTORY, 'historyId', 'companyId', ['submissionId', 'requirementId', 'recruiterId'])
      : makeAbsentIndex(pHistName);
  if (typeof PROFILE_HEADERS !== 'undefined') recordSchemaInspection('profileSubmissions', histIdx, PROFILE_HEADERS.STAGE_HISTORY);

  var cacheIdx =
    typeof PROFILE_SHEET_NAMES !== 'undefined' && typeof PROFILE_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, pCacheName, PROFILE_HEADERS.RESUME_TEXT_CACHE, 'resumeFileId', 'companyId', [])
      : makeAbsentIndex(pCacheName);
  if (typeof PROFILE_HEADERS !== 'undefined') recordSchemaInspection('profileSubmissions', cacheIdx, PROFILE_HEADERS.RESUME_TEXT_CACHE);

  var oIntName = typeof OO_SHEET_NAMES !== 'undefined' ? OO_SHEET_NAMES.INTERVIEWS : 'Interviews';
  var oOffName = typeof OO_SHEET_NAMES !== 'undefined' ? OO_SHEET_NAMES.OFFERS : 'Offers';
  var oAudName = typeof OO_SHEET_NAMES !== 'undefined' ? OO_SHEET_NAMES.OFFER_AUDIT : 'Offer_Audit_History';
  var oDocName = typeof OO_SHEET_NAMES !== 'undefined' ? OO_SHEET_NAMES.DOCUMENTS : 'Onboarding_Documents';
  var oOnbName = typeof OO_SHEET_NAMES !== 'undefined' ? OO_SHEET_NAMES.ONBOARDING : 'Employee_Onboarding';

  var intIdx =
    typeof OO_SHEET_NAMES !== 'undefined' && typeof OO_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, oIntName, OO_HEADERS.INTERVIEWS, 'interviewId', 'companyId', ['submissionId', 'requirementId', 'recruiterId'])
      : makeAbsentIndex(oIntName);
  if (typeof OO_HEADERS !== 'undefined') recordSchemaInspection('offersOnboarding', intIdx, OO_HEADERS.INTERVIEWS);

  var offIdx =
    typeof OO_SHEET_NAMES !== 'undefined' && typeof OO_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, oOffName, OO_HEADERS.OFFERS, 'offerId', 'companyId', ['offerNumber', 'submissionId', 'requirementId', 'recruiterId', 'pdfFileId'])
      : makeAbsentIndex(oOffName);
  if (typeof OO_HEADERS !== 'undefined') recordSchemaInspection('offersOnboarding', offIdx, OO_HEADERS.OFFERS);

  var audIdx =
    typeof OO_SHEET_NAMES !== 'undefined' && typeof OO_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, oAudName, OO_HEADERS.OFFER_AUDIT, 'historyId', 'companyId', ['offerId', 'submissionId'])
      : makeAbsentIndex(oAudName);
  if (typeof OO_HEADERS !== 'undefined') recordSchemaInspection('offersOnboarding', audIdx, OO_HEADERS.OFFER_AUDIT);

  var docIdx =
    typeof OO_SHEET_NAMES !== 'undefined' && typeof OO_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, oDocName, OO_HEADERS.DOCUMENTS, 'documentId', 'companyId', ['offerId', 'submissionId', 'recruiterId', 'fileId'])
      : makeAbsentIndex(oDocName);
  if (typeof OO_HEADERS !== 'undefined') recordSchemaInspection('offersOnboarding', docIdx, OO_HEADERS.DOCUMENTS);

  var onbIdx =
    typeof OO_SHEET_NAMES !== 'undefined' && typeof OO_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, oOnbName, OO_HEADERS.ONBOARDING, 'onboardingId', 'companyId', ['offerId', 'submissionId', 'recruiterId'])
      : makeAbsentIndex(oOnbName);
  if (typeof OO_HEADERS !== 'undefined') recordSchemaInspection('offersOnboarding', onbIdx, OO_HEADERS.ONBOARDING);

  var iCalName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.CALENDAR_META : 'Calendar_Connections_Meta';
  var iSchName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.SCHEDULES : 'Interview_Schedules';
  var iRuleName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.FOLLOWUP_RULES : 'Followup_Schedules';
  var iConName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.CONSENTS : 'Candidate_Consents';
  var iConvName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.CONVERSATIONS : 'Followup_Conversations';
  var iLogName = typeof IA_SHEET_NAMES !== 'undefined' ? IA_SHEET_NAMES.COMM_LOGS : 'Communication_Logs';

  var calIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iCalName, IA_HEADERS.CALENDAR_META, 'connectionId', 'companyId', ['userId', 'userEmail', 'accountEmail'])
      : makeAbsentIndex(iCalName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', calIdx, IA_HEADERS.CALENDAR_META);

  var schIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iSchName, IA_HEADERS.SCHEDULES, 'scheduleId', 'companyId', ['submissionId', 'requirementId', 'recruiterId', 'externalEventId', 'icsUid', 'linkedInterviewId'])
      : makeAbsentIndex(iSchName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', schIdx, IA_HEADERS.SCHEDULES);

  var ruleIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iRuleName, IA_HEADERS.FOLLOWUP_RULES, 'ruleId', 'companyId', [])
      : makeAbsentIndex(iRuleName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', ruleIdx, IA_HEADERS.FOLLOWUP_RULES);

  var consentIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iConName, IA_HEADERS.CONSENTS, 'submissionId', 'companyId', [])
      : makeAbsentIndex(iConName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', consentIdx, IA_HEADERS.CONSENTS);

  var convIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iConvName, IA_HEADERS.CONVERSATIONS, 'conversationId', 'companyId', ['submissionId', 'requirementId', 'recruiterId'])
      : makeAbsentIndex(iConvName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', convIdx, IA_HEADERS.CONVERSATIONS);

  var logIdx =
    typeof IA_SHEET_NAMES !== 'undefined' && typeof IA_HEADERS !== 'undefined'
      ? inspectAuditSheetSchema_(ss, iLogName, IA_HEADERS.COMM_LOGS, 'messageId', 'companyId', ['conversationId', 'submissionId', 'triggerKey'])
      : makeAbsentIndex(iLogName);
  if (typeof IA_HEADERS !== 'undefined') recordSchemaInspection('interviewAutomation', logIdx, IA_HEADERS.COMM_LOGS);

  // Index Profile_Submissions by resumeFileId for Resume_Text_Cache cross-check ONLY when header is uniquely mapped
  var subsByFileId = {};
  var canReadSubFileId = subIdx.canReadField('resumeFileId');
  if (canReadSubFileId) {
    for (var sf = 0; sf < subIdx.rows.length; sf++) {
      var sRec = subIdx.rows[sf];
      if (sRec.resumeFileId) {
        if (!subsByFileId[sRec.resumeFileId]) subsByFileId[sRec.resumeFileId] = [];
        subsByFileId[sRec.resumeFileId].push(sRec);
      }
    }
  }
  var subByFileParentIdx = {
    exists: subIdx.exists,
    headerMissing: subIdx.headerMissing,
    canReadPrimaryId: canReadSubFileId,
    canReadCompanyId: subIdx.canReadCompanyId,
  };

  function validateCompanyIdCell(moduleKey, sheetName, rec) {
    if (isAuditPlaceholderOrMalformedCompanyId_(rec.rawCompanyId)) {
      addFinding(
        moduleKey,
        sheetName,
        rec.rowNumber,
        rec.id,
        rec.rawCompanyId,
        'INVALID_COMPANY_ID',
        'companyId "' + rec.rawCompanyId + '" is malformed, reserved, placeholder, or has invalid whitespace',
        []
      );
      return;
    }
    if (hasCompanyRegistry && !validCompanyMap[rec.companyId]) {
      addFinding(
        moduleKey,
        sheetName,
        rec.rowNumber,
        rec.id,
        rec.companyId,
        'INVALID_COMPANY_ID',
        'companyId "' + rec.companyId + '" does not exist in Tracker_Companies',
        []
      );
    }
  }

  function recordBlankCompanyId(moduleKey, sheetName, rec) {
    if (byModule[moduleKey]) byModule[moduleKey].blankCompanyId += 1;
    blankCompanyIdRecords.push({
      module: moduleKey,
      sheetName: sheetName,
      rowNumber: rec.rowNumber,
      recordId: rec.id,
    });
    addWarning(
      moduleKey,
      sheetName,
      rec.rowNumber,
      rec.id,
      'BLANK_COMPANY_ID',
      sheetName + ' row ' + rec.rowNumber + ' (' + rec.id + ') has blank companyId.',
      []
    );
  }

  function checkParentLink(moduleKey, childIdx, rec, fkHeader, parentSheet, parentIdx, parentLookupKey, requiredOrphan) {
    if (!childIdx.canReadField(fkHeader)) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'parentLink(' + fkHeader + '->' + parentSheet + ')',
        'Header "' + fkHeader + '" on "' + childIdx.sheetName + '" is missing or duplicated.'
      );
      return;
    }
    if (parentIdx.exists && (parentIdx.headerMissing || !parentIdx.canReadPrimaryId)) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'parentLink(' + fkHeader + '->' + parentSheet + ')',
        'Parent sheet "' + parentSheet + '" is missing/duplicated its lookup key header.'
      );
      return;
    }

    var parentId = fkHeader === '__self_primary__' ? rec.id : rec[fkHeader];
    if (!parentId) {
      if (requiredOrphan) {
        addFinding(
          moduleKey,
          childIdx.sheetName,
          rec.rowNumber,
          rec.id,
          rec.companyId,
          'ORPHANED_RECORD',
          'Missing required parent identifier for ' + parentSheet,
          []
        );
      }
      return;
    }

    var parentList = parentLookupKey ? parentLookupKey[parentId] : null;
    if (!parentList || parentList.length === 0) {
      if (requiredOrphan) {
        addFinding(
          moduleKey,
          childIdx.sheetName,
          rec.rowNumber,
          rec.id,
          rec.companyId,
          'ORPHANED_RECORD',
          'Parent ' + parentSheet + ' record "' + parentId + '" does not exist',
          [parentSheet + ':' + parentId]
        );
      } else {
        addWarning(
          moduleKey,
          childIdx.sheetName,
          rec.rowNumber,
          rec.id,
          'MISSING_OPTIONAL_PARENT',
          'Optional parent reference ' + parentSheet + ' "' + parentId + '" does not exist.',
          [parentSheet + ':' + parentId]
        );
      }
      return;
    }

    if (!parentIdx.canReadCompanyId) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'parentCompanyMatch(' + fkHeader + '->' + parentSheet + ')',
        'Parent sheet "' + parentSheet + '" is missing or has duplicated "companyId" header.'
      );
      return;
    }

    var mismatchParents = [];
    var blankParents = [];
    for (var p = 0; p < parentList.length; p++) {
      var pRec = parentList[p];
      if (!pRec.companyId) {
        blankParents.push(parentSheet + '!R' + pRec.rowNumber + ':' + pRec.id);
        continue;
      }
      if (pRec.companyId !== rec.companyId) {
        mismatchParents.push(
          parentSheet + '!R' + pRec.rowNumber + ':' + pRec.id + ' (companyId=' + pRec.companyId + ')'
        );
      }
    }
    if (mismatchParents.length > 0) {
      addFinding(
        moduleKey,
        childIdx.sheetName,
        rec.rowNumber,
        rec.id,
        rec.companyId,
        'PARENT_CHILD_MISMATCH',
        'Record companyId "' + rec.companyId + '" disagrees with ' + parentSheet + ' "' + parentId + '"',
        mismatchParents
      );
    } else if (blankParents.length === parentList.length) {
      addWarning(
        moduleKey,
        childIdx.sheetName,
        rec.rowNumber,
        rec.id,
        'UNVERIFIED_PARENT_COMPANY_ID',
        'Parent ' + parentSheet + ' "' + parentId + '" exists but has blank companyId; ownership cross-check is incomplete.',
        blankParents
      );
    }
  }

  function checkRecruiterLink(moduleKey, childIdx, rec, fkHeader) {
    if (!childIdx.canReadField(fkHeader)) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'recruiterLink(' + fkHeader + ')',
        'Header "' + fkHeader + '" on "' + childIdx.sheetName + '" is missing or duplicated.'
      );
      return;
    }
    if (userIdx.exists && (userIdx.headerMissing || !userIdx.canReadPrimaryId)) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'recruiterLink(' + fkHeader + ')',
        'Header "userId" on "' + TRACKER_SHEET_NAMES.USERS + '" is missing or duplicated.'
      );
      return;
    }
    var recId = rec[fkHeader];
    if (!recId) return;
    var uList = userIdx.byId[recId];
    if (!uList || uList.length === 0) {
      addWarning(
        moduleKey,
        childIdx.sheetName,
        rec.rowNumber,
        rec.id,
        'UNRESOLVED_RECRUITER',
        'Referenced recruiter "' + recId + '" does not exist in Tracker_Users.',
        [TRACKER_SHEET_NAMES.USERS + ':' + recId]
      );
      return;
    }
    if (!userIdx.canReadCompanyId) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'recruiterCompanyMatch(' + fkHeader + ')',
        'Header "companyId" on "' + TRACKER_SHEET_NAMES.USERS + '" is missing or duplicated.'
      );
      return;
    }
    if (!canReadUserRole) {
      recordSkippedCheck(
        moduleKey,
        childIdx.sheetName,
        'recruiterRoleCheck(' + fkHeader + ')',
        'Header "role" on "' + TRACKER_SHEET_NAMES.USERS + '" is missing or duplicated.'
      );
      return;
    }
    var conflicts = [];
    var blankNonSuper = [];
    for (var ui = 0; ui < uList.length; ui++) {
      var uRow = uList[ui];
      if (uRow.role === TRACKER_ROLES.SUPER_ADMIN && !uRow.companyId) continue;
      if (!uRow.companyId) {
        blankNonSuper.push(TRACKER_SHEET_NAMES.USERS + '!R' + uRow.rowNumber + ':' + uRow.id);
        continue;
      }
      if (uRow.companyId !== rec.companyId) {
        conflicts.push(
          TRACKER_SHEET_NAMES.USERS + '!R' + uRow.rowNumber + ':' + uRow.id + ' (companyId=' + uRow.companyId + ')'
        );
      }
    }
    if (conflicts.length > 0) {
      addFinding(
        moduleKey,
        childIdx.sheetName,
        rec.rowNumber,
        rec.id,
        rec.companyId,
        'PARENT_CHILD_MISMATCH',
        'Record companyId "' + rec.companyId + '" disagrees with recruiter "' + recId + '"',
        conflicts
      );
    }
    if (blankNonSuper.length > 0) {
      addWarning(
        moduleKey,
        childIdx.sheetName,
        rec.rowNumber,
        rec.id,
        'UNVERIFIED_RECRUITER_COMPANY_ID',
        'Referenced non-SUPER_ADMIN recruiter "' + recId + '" has blank companyId.',
        blankNonSuper
      );
    }
  }

  function recordDuplicateIfMapped(idx, fieldHeader, keyVal, rec) {
    if (!idx.canReadField(fieldHeader)) {
      recordSkippedCheck(
        sheetToModule[idx.sheetName] || 'coreReferences',
        idx.sheetName,
        'duplicateCheck(' + fieldHeader + ')',
        'Header "' + fieldHeader + '" on "' + idx.sheetName + '" is missing or duplicated.'
      );
      return;
    }
    if (keyVal) {
      auditRecordDuplicateKey_(dupBuckets, idx.sheetName, fieldHeader, keyVal, rec.rowNumber, rec.id, rec.companyId);
    }
  }

  var sheetToModule = {};
  sheetToModule[TRACKER_SHEET_NAMES.USERS] = 'coreReferences';
  sheetToModule[TRACKER_SHEET_NAMES.REQUIREMENTS] = 'coreReferences';
  sheetToModule[pSubName] = 'profileSubmissions';
  sheetToModule[pHistName] = 'profileSubmissions';
  sheetToModule[pCacheName] = 'profileSubmissions';
  sheetToModule[oIntName] = 'offersOnboarding';
  sheetToModule[oOffName] = 'offersOnboarding';
  sheetToModule[oAudName] = 'offersOnboarding';
  sheetToModule[oDocName] = 'offersOnboarding';
  sheetToModule[oOnbName] = 'offersOnboarding';
  sheetToModule[iCalName] = 'interviewAutomation';
  sheetToModule[iSchName] = 'interviewAutomation';
  sheetToModule[iRuleName] = 'interviewAutomation';
  sheetToModule[iConName] = 'interviewAutomation';
  sheetToModule[iConvName] = 'interviewAutomation';
  sheetToModule[iLogName] = 'interviewAutomation';

  // Pre-register skipped primary-key / companyId schema checks for all module sheets
  var moduleSheetChecks = [
    ['profileSubmissions', subIdx, 'submissionId'],
    ['profileSubmissions', histIdx, 'historyId'],
    ['profileSubmissions', cacheIdx, 'resumeFileId'],
    ['offersOnboarding', intIdx, 'interviewId'],
    ['offersOnboarding', offIdx, 'offerId'],
    ['offersOnboarding', audIdx, 'historyId'],
    ['offersOnboarding', docIdx, 'documentId'],
    ['offersOnboarding', onbIdx, 'onboardingId'],
    ['interviewAutomation', calIdx, 'connectionId'],
    ['interviewAutomation', schIdx, 'scheduleId'],
    ['interviewAutomation', ruleIdx, 'ruleId'],
    ['interviewAutomation', consentIdx, 'submissionId'],
    ['interviewAutomation', convIdx, 'conversationId'],
    ['interviewAutomation', logIdx, 'messageId'],
  ];
  for (var msc = 0; msc < moduleSheetChecks.length; msc++) {
    var mKey = moduleSheetChecks[msc][0];
    var mIdx = moduleSheetChecks[msc][1];
    var mPrimary = moduleSheetChecks[msc][2];
    if (mIdx.exists && !mIdx.headerMissing) {
      if (!mIdx.canReadPrimaryId) {
        recordSkippedCheck(mKey, mIdx.sheetName, 'primaryIdCheck(' + mPrimary + ')', 'Header "' + mPrimary + '" is missing or duplicated.');
      }
      if (!mIdx.canReadCompanyId) {
        recordSkippedCheck(mKey, mIdx.sheetName, 'companyIdAndOwnershipAudit', 'Header "companyId" is missing or duplicated.');
      }
    }
  }

  // Track totals
  var totalRowsChecked = 0;
  var nonEmptyCompanyIdRows = 0;
  var blankCompanyIdRows = 0;

  function processModuleRow(moduleKey, idx, rec) {
    totalRowsChecked += 1;
    byModule[moduleKey].checked += 1;
    if (!idx.canReadCompanyId) {
      return false;
    }
    // Empty string (strictly empty before trim) is a blank companyId; whitespace-only is invalid!
    if (rec.rawCompanyId === '') {
      blankCompanyIdRows += 1;
      recordBlankCompanyId(moduleKey, idx.sheetName, rec);
      return false;
    }
    nonEmptyCompanyIdRows += 1;
    byModule[moduleKey].nonEmptyCompanyId += 1;
    validateCompanyIdCell(moduleKey, idx.sheetName, rec);
    return true;
  }

  // --- Module 1: Profile Submissions ---
  for (var i = 0; i < subIdx.rows.length; i++) {
    var ps = subIdx.rows[i];
    if (!processModuleRow('profileSubmissions', subIdx, ps)) continue;
    checkParentLink('profileSubmissions', subIdx, ps, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, true);
    checkRecruiterLink('profileSubmissions', subIdx, ps, 'recruiterId');
    recordDuplicateIfMapped(subIdx, 'submissionId', ps.hasMappedId ? ps.id : '', ps);
    recordDuplicateIfMapped(subIdx, 'resumeFileId', ps.resumeFileId || '', ps);
  }

  for (var ih = 0; ih < histIdx.rows.length; ih++) {
    var ph = histIdx.rows[ih];
    if (!processModuleRow('profileSubmissions', histIdx, ph)) continue;
    checkParentLink('profileSubmissions', histIdx, ph, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    checkParentLink('profileSubmissions', histIdx, ph, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, Boolean(ph.requirementId));
    checkRecruiterLink('profileSubmissions', histIdx, ph, 'recruiterId');
    recordDuplicateIfMapped(histIdx, 'historyId', ph.hasMappedId ? ph.id : '', ph);
  }

  for (var ic = 0; ic < cacheIdx.rows.length; ic++) {
    var pc = cacheIdx.rows[ic];
    if (!processModuleRow('profileSubmissions', cacheIdx, pc)) continue;
    checkParentLink('profileSubmissions', cacheIdx, pc, 'resumeFileId', pSubName + '.resumeFileId', subByFileParentIdx, subsByFileId, true);
    recordDuplicateIfMapped(cacheIdx, 'resumeFileId', pc.hasMappedId ? pc.id : '', pc);
  }

  // --- Module 2: Offers & Onboarding ---
  for (var ii = 0; ii < intIdx.rows.length; ii++) {
    var iv = intIdx.rows[ii];
    if (!processModuleRow('offersOnboarding', intIdx, iv)) continue;
    checkParentLink('offersOnboarding', intIdx, iv, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    checkParentLink('offersOnboarding', intIdx, iv, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, Boolean(iv.requirementId));
    checkRecruiterLink('offersOnboarding', intIdx, iv, 'recruiterId');
    recordDuplicateIfMapped(intIdx, 'interviewId', iv.hasMappedId ? iv.id : '', iv);
  }

  for (var io = 0; io < offIdx.rows.length; io++) {
    var ov = offIdx.rows[io];
    if (!processModuleRow('offersOnboarding', offIdx, ov)) continue;
    checkParentLink('offersOnboarding', offIdx, ov, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    checkParentLink('offersOnboarding', offIdx, ov, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, Boolean(ov.requirementId));
    checkRecruiterLink('offersOnboarding', offIdx, ov, 'recruiterId');
    recordDuplicateIfMapped(offIdx, 'offerId', ov.hasMappedId ? ov.id : '', ov);
    recordDuplicateIfMapped(offIdx, 'offerNumber', ov.offerNumber || '', ov);
    recordDuplicateIfMapped(offIdx, 'pdfFileId', ov.pdfFileId || '', ov);
  }

  for (var ia = 0; ia < audIdx.rows.length; ia++) {
    var av = audIdx.rows[ia];
    if (!processModuleRow('offersOnboarding', audIdx, av)) continue;
    checkParentLink('offersOnboarding', audIdx, av, 'offerId', oOffName, offIdx, offIdx.byId, true);
    checkParentLink('offersOnboarding', audIdx, av, 'submissionId', pSubName, subIdx, subIdx.byId, Boolean(av.submissionId));
    recordDuplicateIfMapped(audIdx, 'historyId', av.hasMappedId ? av.id : '', av);
  }

  for (var id = 0; id < docIdx.rows.length; id++) {
    var dv = docIdx.rows[id];
    if (!processModuleRow('offersOnboarding', docIdx, dv)) continue;
    checkParentLink('offersOnboarding', docIdx, dv, 'offerId', oOffName, offIdx, offIdx.byId, true);
    checkParentLink('offersOnboarding', docIdx, dv, 'submissionId', pSubName, subIdx, subIdx.byId, Boolean(dv.submissionId));
    checkRecruiterLink('offersOnboarding', docIdx, dv, 'recruiterId');
    recordDuplicateIfMapped(docIdx, 'documentId', dv.hasMappedId ? dv.id : '', dv);
    recordDuplicateIfMapped(docIdx, 'fileId', dv.fileId || '', dv);
  }

  for (var ib = 0; ib < onbIdx.rows.length; ib++) {
    var bv = onbIdx.rows[ib];
    if (!processModuleRow('offersOnboarding', onbIdx, bv)) continue;
    checkParentLink('offersOnboarding', onbIdx, bv, 'offerId', oOffName, offIdx, offIdx.byId, true);
    checkParentLink('offersOnboarding', onbIdx, bv, 'submissionId', pSubName, subIdx, subIdx.byId, Boolean(bv.submissionId));
    checkRecruiterLink('offersOnboarding', onbIdx, bv, 'recruiterId');
    recordDuplicateIfMapped(onbIdx, 'onboardingId', bv.hasMappedId ? bv.id : '', bv);
  }

  // --- Module 3: Interview Automation ---
  var calCanReadUserId = calIdx.canReadField('userId');
  var calCanReadUserEmail = calIdx.canReadField('userEmail');
  for (var icm = 0; icm < calIdx.rows.length; icm++) {
    var cv = calIdx.rows[icm];
    if (!processModuleRow('interviewAutomation', calIdx, cv)) continue;
    if (!calCanReadUserId) {
      recordSkippedCheck('interviewAutomation', iCalName, 'userLink(userId)', 'Header "userId" on "' + iCalName + '" is missing or duplicated.');
    }
    if (!calCanReadUserEmail) {
      recordSkippedCheck('interviewAutomation', iCalName, 'userLink(userEmail)', 'Header "userEmail" on "' + iCalName + '" is missing or duplicated.');
    }
    if (userIdx.exists && (userIdx.headerMissing || (!userIdx.canReadPrimaryId && !canReadUserEmail))) {
      recordSkippedCheck('interviewAutomation', iCalName, 'userLink(Tracker_Users)', 'Parent sheet "' + TRACKER_SHEET_NAMES.USERS + '" cannot resolve userId or email.');
    } else if (!calCanReadUserId && !calCanReadUserEmail) {
      // already recorded skipped checks above
    } else {
      var calEmailLower = calCanReadUserEmail && cv.userEmail ? cv.userEmail.toLowerCase() : '';
      var hasUserById = Boolean(calCanReadUserId && userIdx.canReadPrimaryId && cv.userId && userIdx.byId[cv.userId] && userIdx.byId[cv.userId].length > 0);
      var hasUserByEmail = Boolean(calCanReadUserEmail && canReadUserEmail && calEmailLower && userByEmail[calEmailLower] && userByEmail[calEmailLower].length > 0);

      if (!hasUserById && !hasUserByEmail) {
        if (calCanReadUserId && calCanReadUserEmail && (!userIdx.exists || (userIdx.canReadPrimaryId && canReadUserEmail))) {
          addFinding(
            'interviewAutomation',
            iCalName,
            cv.rowNumber,
            cv.id,
            cv.companyId,
            'ORPHANED_RECORD',
            'Linked user "' + (cv.userId || cv.userEmail || '(blank)') + '" does not exist in Tracker_Users',
            [TRACKER_SHEET_NAMES.USERS + ':' + (cv.userId || cv.userEmail)]
          );
        } else {
          recordSkippedCheck('interviewAutomation', iCalName, 'userLinkFallback', 'Cannot verify user existence safely because userId or userEmail lookup header is missing or duplicated.');
        }
      } else {
        if (calCanReadUserId && cv.userId && userIdx.canReadPrimaryId) {
          if (!hasUserById) {
            addWarning(
              'interviewAutomation',
              iCalName,
              cv.rowNumber,
              cv.id,
              'ORPHANED_USER_ID',
              'Calendar connection userId "' + cv.userId + '" was not found in Tracker_Users (matched only by email).',
              [TRACKER_SHEET_NAMES.USERS + ':' + cv.userId]
            );
          } else {
            checkParentLink('interviewAutomation', calIdx, cv, 'userId', TRACKER_SHEET_NAMES.USERS, userIdx, userIdx.byId, false);
          }
        }
        if (calEmailLower && hasUserByEmail) {
          var userEmailParentIdx = {
            exists: userIdx.exists,
            headerMissing: userIdx.headerMissing,
            canReadPrimaryId: canReadUserEmail,
            canReadCompanyId: userIdx.canReadCompanyId,
          };
          var normalizedEmailMap = {};
          normalizedEmailMap[cv.userEmail] = userByEmail[calEmailLower];
          checkParentLink('interviewAutomation', calIdx, cv, 'userEmail', TRACKER_SHEET_NAMES.USERS + '.email', userEmailParentIdx, normalizedEmailMap, false);
        }
      }
    }
    recordDuplicateIfMapped(calIdx, 'connectionId', cv.hasMappedId ? cv.id : '', cv);
    recordDuplicateIfMapped(calIdx, 'userId', cv.userId || '', cv);
    recordDuplicateIfMapped(calIdx, 'accountEmail', cv.accountEmail ? cv.accountEmail.toLowerCase() : '', cv);
  }

  for (var isc = 0; isc < schIdx.rows.length; isc++) {
    var sv = schIdx.rows[isc];
    if (!processModuleRow('interviewAutomation', schIdx, sv)) continue;
    checkParentLink('interviewAutomation', schIdx, sv, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    checkParentLink('interviewAutomation', schIdx, sv, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, Boolean(sv.requirementId));
    checkRecruiterLink('interviewAutomation', schIdx, sv, 'recruiterId');
    if (schIdx.canReadField('linkedInterviewId')) {
      if (sv.linkedInterviewId) {
        checkParentLink('interviewAutomation', schIdx, sv, 'linkedInterviewId', oIntName, intIdx, intIdx.byId, true);
      }
    } else {
      recordSkippedCheck('interviewAutomation', iSchName, 'parentLink(linkedInterviewId->' + oIntName + ')', 'Header "linkedInterviewId" on "' + iSchName + '" is missing or duplicated.');
    }
    recordDuplicateIfMapped(schIdx, 'scheduleId', sv.hasMappedId ? sv.id : '', sv);
    recordDuplicateIfMapped(schIdx, 'icsUid', sv.icsUid || '', sv);
    recordDuplicateIfMapped(schIdx, 'externalEventId', sv.externalEventId || '', sv);
  }

  for (var irl = 0; irl < ruleIdx.rows.length; irl++) {
    var rv = ruleIdx.rows[irl];
    if (!processModuleRow('interviewAutomation', ruleIdx, rv)) continue;
    recordDuplicateIfMapped(ruleIdx, 'ruleId', rv.hasMappedId ? rv.id : '', rv);
  }

  for (var icons = 0; icons < consentIdx.rows.length; icons++) {
    var cnv = consentIdx.rows[icons];
    if (!processModuleRow('interviewAutomation', consentIdx, cnv)) continue;
    checkParentLink('interviewAutomation', consentIdx, cnv, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    recordDuplicateIfMapped(consentIdx, 'submissionId', cnv.hasMappedId ? cnv.id : '', cnv);
  }

  for (var icv = 0; icv < convIdx.rows.length; icv++) {
    var vv = convIdx.rows[icv];
    if (!processModuleRow('interviewAutomation', convIdx, vv)) continue;
    checkParentLink('interviewAutomation', convIdx, vv, 'submissionId', pSubName, subIdx, subIdx.byId, true);
    checkParentLink('interviewAutomation', convIdx, vv, 'requirementId', TRACKER_SHEET_NAMES.REQUIREMENTS, reqIdx, reqIdx.byId, Boolean(vv.requirementId));
    checkRecruiterLink('interviewAutomation', convIdx, vv, 'recruiterId');
    recordDuplicateIfMapped(convIdx, 'conversationId', vv.hasMappedId ? vv.id : '', vv);
    recordDuplicateIfMapped(convIdx, 'submissionId', vv.submissionId || '', vv);
  }

  for (var il = 0; il < logIdx.rows.length; il++) {
    var lv = logIdx.rows[il];
    if (!processModuleRow('interviewAutomation', logIdx, lv)) continue;
    checkParentLink('interviewAutomation', logIdx, lv, 'conversationId', iConvName, convIdx, convIdx.byId, true);
    checkParentLink('interviewAutomation', logIdx, lv, 'submissionId', pSubName, subIdx, subIdx.byId, Boolean(lv.submissionId));
    recordDuplicateIfMapped(logIdx, 'messageId', lv.hasMappedId ? lv.id : '', lv);
    recordDuplicateIfMapped(logIdx, 'triggerKey', lv.triggerKey || '', lv);
  }

  var bucketKeys = Object.keys(dupBuckets);
  for (var bk = 0; bk < bucketKeys.length; bk++) {
    var entries = dupBuckets[bucketKeys[bk]];
    if (entries.length < 2) continue;
    var seenComps = {};
    var uniqueComps = [];
    for (var e = 0; e < entries.length; e++) {
      var ec = entries[e].companyId;
      if (!seenComps[ec]) {
        seenComps[ec] = true;
        uniqueComps.push(ec);
      }
    }
    if (uniqueComps.length > 1) {
      var refs = entries.map(function (x) {
        return x.sheetName + '!R' + x.rowNumber + ':' + x.recordId + ' (companyId=' + x.companyId + ')';
      });
      var first = entries[0];
      addFinding(
        sheetToModule[first.sheetName] || 'coreReferences',
        first.sheetName,
        first.rowNumber,
        first.recordId,
        uniqueComps.join(', '),
        'DUPLICATE_ID_CROSS_COMPANY',
        'Identifier ' + first.fieldName + '="' + first.keyValue + '" is used across multiple companies: ' + uniqueComps.join(', '),
        refs
      );
    }
  }

  return {
    auditedAt: new Date().toISOString(),
    spreadsheetId: ss.getId(),
    readOnly: true,
    passed: findings.length === 0 && warnings.length === 0,
    summary: {
      totalRowsChecked: totalRowsChecked,
      nonEmptyCompanyIdRows: nonEmptyCompanyIdRows,
      blankCompanyIdRows: blankCompanyIdRows,
      malformedRecordCount: byCategory.MALFORMED_RECORD.length,
      invalidCompanyIdCount: byCategory.INVALID_COMPANY_ID.length,
      parentChildMismatchCount: byCategory.PARENT_CHILD_MISMATCH.length,
      orphanedRecordCount: byCategory.ORPHANED_RECORD.length,
      duplicateIdCrossCompanyCount: byCategory.DUPLICATE_ID_CROSS_COMPANY.length,
      totalFindings: findings.length,
      warningsCount: warnings.length,
      missingSheetsCount: missingSheets.length,
      missingColumnsCount: missingColumns.length,
      duplicateHeadersCount: duplicateHeaders.length,
      skippedChecksCount: skippedChecks.length,
    },
    missingSheets: missingSheets,
    missingColumns: missingColumns,
    duplicateHeaders: duplicateHeaders,
    skippedChecks: skippedChecks,
    columnLayout: {
      sheetsWithInsertedColumns: sheetsWithInsertedColumns,
      sheetsWithReorderedColumns: sheetsWithReorderedColumns,
    },
    blankCompanyIdRecords: blankCompanyIdRecords,
    warnings: warnings,
    byModule: byModule,
    byCategory: byCategory,
    findings: findings,
  };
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
