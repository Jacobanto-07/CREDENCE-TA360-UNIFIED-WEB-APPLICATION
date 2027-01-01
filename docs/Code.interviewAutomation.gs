/**
 * Credence TA360 — Interview Scheduling (Multi-Provider Calendar + Meet/Teams + ICS)
 * & Automated Candidate Follow-up (WhatsApp Business API + Email)
 *
 * Security & Privacy Guarantees:
 * - Provider-independent emails: Admin/Recruiter login and candidate/interviewer invitations
 *   work with ANY valid email domain (GoDaddy, Outlook, Yahoo, Gmail, custom domains).
 * - Per-recruiter independent calendar OAuth tokens (Google Calendar & Microsoft Outlook)
 *   are stored ONLY in `PropertiesService.getScriptProperties()` keyed by `CAL_TOKEN_<userId>`,
 *   NEVER in Google Sheets and NEVER returned in any client API response.
 * - Strict RBAC: Admin views/manages all team interviews & follow-up rules; Recruiter can
 *   only view/manage interviews and conversations belonging to their own submitted candidates
 *   and their own personal calendar connection.
 * - Deduplication: Automated stage follow-ups enforce unique `triggerKey` checks against
 *   `Communication_Logs` so duplicate follow-ups are never sent.
 * - Consent & Opt-Out: Opted-out channels are respected on both automated stage triggers
 *   and direct Email/WhatsApp follow-up messages.
 */

var IA_SHEET_NAMES = {
  CALENDAR_META: 'Calendar_Connections_Meta',
  SCHEDULES: 'Interview_Schedules',
  FOLLOWUP_RULES: 'Followup_Schedules',
  CONSENTS: 'Candidate_Consents',
  CONVERSATIONS: 'Followup_Conversations',
  COMM_LOGS: 'Communication_Logs',
};

var IA_HEADERS = {
  CALENDAR_META: [
    'connectionId',
    'userId',
    'userEmail',
    'provider',
    'accountEmail',
    'displayName',
    'status',
    'scopes',
    'tokenExpiresAt',
    'connectedAt',
    'updatedAt',
    'companyId',
  ],
  SCHEDULES: [
    'scheduleId',
    'submissionId',
    'requirementId',
    'recruiterId',
    'candidateName',
    'candidateEmail',
    'candidatePhone',
    'roundName',
    'roundNumber',
    'startTimeIso',
    'endTimeIso',
    'timezone',
    'calendarProvider',
    'organizerEmail',
    'interviewerName',
    'interviewerEmail',
    'attendeeEmails',
    'externalEventId',
    'calendarEventLink',
    'meetingProvider',
    'meetUrl',
    'scheduleStatus',
    'inviteSentAt',
    'icsUid',
    'icsSequence',
    'notes',
    'linkedInterviewId',
    'createdAt',
    'updatedAt',
    'updatedBy',
    'companyId',
    'meetStatus',
    'meetError',
  ],
  FOLLOWUP_RULES: [
    'ruleId',
    'stage',
    'delayMinutes',
    'channel',
    'enabled',
    'subjectTemplate',
    'templateText',
    'updatedAt',
    'updatedBy',
    'companyId',
  ],
  CONSENTS: [
    'submissionId',
    'candidateEmail',
    'candidatePhone',
    'emailConsent',
    'whatsappConsent',
    'optedOutAt',
    'optOutReason',
    'source',
    'updatedAt',
    'companyId',
  ],
  CONVERSATIONS: [
    'conversationId',
    'submissionId',
    'requirementId',
    'recruiterId',
    'candidateName',
    'candidateEmail',
    'candidatePhone',
    'currentStage',
    'aiPaused',
    'takenOverBy',
    'escalated',
    'escalationReason',
    'lastChannel',
    'lastInboundAt',
    'lastOutboundAt',
    'updatedAt',
    'companyId',
  ],
  COMM_LOGS: [
    'messageId',
    'conversationId',
    'submissionId',
    'stage',
    'triggerKey',
    'direction',
    'channel',
    'senderType',
    'senderLabel',
    'recipientAddress',
    'subject',
    'body',
    'deliveryStatus',
    'externalMessageId',
    'errorMessage',
    'createdAt',
    'companyId',
  ],
};

var IA_STAGES = [
  'Profile Submission',
  'Interview Scheduling',
  'Interview Completion',
  'Offer',
  'Joining',
];

var IA_DEFAULT_RULES = [
  {
    ruleId: 'RULE-PROFILE-SUB',
    stage: 'Profile Submission',
    delayMinutes: 0,
    channel: 'email',
    enabled: true,
    subjectTemplate: 'Application Received — {{jobTitle}} at {{companyName}}',
    templateText:
      'Hi {{candidateName}}, your profile for {{jobTitle}} has been submitted with {{companyName}}. Our recruiting team will keep you updated on next steps.',
  },
  {
    ruleId: 'RULE-INT-SCHED',
    stage: 'Interview Scheduling',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Interview Reminder — {{roundName}} for {{jobTitle}}',
    templateText:
      'Hi {{candidateName}}, your {{roundName}} interview for {{jobTitle}} is scheduled on {{interviewTime}}.{{#meetUrl}} Join link: {{meetUrl}}{{/meetUrl}}',
  },
  {
    ruleId: 'RULE-INT-COMP',
    stage: 'Interview Completion',
    delayMinutes: 60,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Thank You for Interviewing — {{jobTitle}}',
    templateText:
      'Hi {{candidateName}}, thank you for completing your {{roundName}} interview for {{jobTitle}}. Our hiring team is reviewing next steps and will share verified updates soon.',
  },
  {
    ruleId: 'RULE-OFFER',
    stage: 'Offer',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Offer Update — {{jobTitle}} at {{companyName}}',
    templateText:
      'Hi {{candidateName}}, your offer for {{jobTitle}} has been issued. Please review the details shared by HR and let us know if you have any onboarding questions.',
  },
  {
    ruleId: 'RULE-JOINING',
    stage: 'Joining',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Welcome & Joining Details — {{companyName}}',
    templateText:
      'Hi {{candidateName}}, we look forward to welcoming you to {{companyName}} for {{jobTitle}}. Joining date recorded: {{joiningDate}}. Reply anytime with joining questions.',
  },
];

/* -------------------------------------------------------------------------- */
/*                               Sheet Setup                                  */
/* -------------------------------------------------------------------------- */

function setupInterviewAutomationSheets_(optSpreadsheet) {
  var ss = optSpreadsheet || getTrackerSpreadsheet_();
  ensureTrackerSheet_(ss, IA_SHEET_NAMES.CALENDAR_META, IA_HEADERS.CALENDAR_META);
  ensureTrackerSheet_(ss, IA_SHEET_NAMES.SCHEDULES, IA_HEADERS.SCHEDULES);
  var rulesSheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.FOLLOWUP_RULES, IA_HEADERS.FOLLOWUP_RULES);
  ensureTrackerSheet_(ss, IA_SHEET_NAMES.CONSENTS, IA_HEADERS.CONSENTS);
  ensureTrackerSheet_(ss, IA_SHEET_NAMES.CONVERSATIONS, IA_HEADERS.CONVERSATIONS);
  ensureTrackerSheet_(ss, IA_SHEET_NAMES.COMM_LOGS, IA_HEADERS.COMM_LOGS);

  if (rulesSheet.getLastRow() <= 1 && IA_DEFAULT_RULES.length > 0) {
    var now = new Date().toISOString();
    var ruleRows = [];
    for (var i = 0; i < IA_DEFAULT_RULES.length; i++) {
      var r = IA_DEFAULT_RULES[i];
      ruleRows.push([
        r.ruleId,
        r.stage,
        r.delayMinutes,
        r.channel,
        r.enabled ? 'true' : 'false',
        sanitizeCell_(r.subjectTemplate),
        sanitizeCell_(r.templateText),
        now,
        'System Default',
        DEFAULT_COMPANY_ID,
      ]);
    }
    rulesSheet.getRange(2, 1, ruleRows.length, IA_HEADERS.FOLLOWUP_RULES.length).setValues(ruleRows);
  }
}

/* -------------------------------------------------------------------------- */
/*                                Action Router                               */
/* -------------------------------------------------------------------------- */

function dispatchInterviewAutomationAction_(action, body) {
  if (
    action.indexOf('tracker.calendar.') !== 0 &&
    action.indexOf('tracker.schedule.') !== 0 &&
    action.indexOf('tracker.followup.') !== 0
  ) {
    return null;
  }

  try {
    var iaAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER', 'RECRUITER']);
    var iaAllowed =
      typeof isPlatformAdminRole_ === 'function'
        ? isPlatformAdminRole_(iaAuth.role) ||
          isCompanyAdminRole_(iaAuth.role) ||
          isRecruiterRole_(iaAuth.role)
        : iaAuth.role === 'SUPER_ADMIN' ||
          iaAuth.role === 'ADMIN_MANAGER' ||
          iaAuth.role === 'RECRUITER';
    if (!iaAllowed) {
      throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
    }

    function requireIaAdmin_() {
      var isIaAdmin =
        typeof isPlatformAdminRole_ === 'function'
          ? isPlatformAdminRole_(iaAuth.role) || isCompanyAdminRole_(iaAuth.role)
          : iaAuth.role === 'SUPER_ADMIN' || iaAuth.role === 'ADMIN_MANAGER';
      if (!iaAuth || !isIaAdmin) {
        throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
      }
      return iaAuth;
    }

    // Public / signed inbound webhook or server-to-Apps-Script helper routes can still require auth or webhook secret
    if (action === 'tracker.calendar.getStatus') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaGetCalendarStatus_(iaAuth),
      });
    }
    if (action === 'tracker.calendar.getAuthorizeUrl') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaGetAuthorizeUrl_(body, iaAuth),
      });
    }
    if (action === 'tracker.calendar.exchangeCode') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaExchangeCalendarOAuthCode_(body, iaAuth),
      });
    }
    if (action === 'tracker.calendar.saveConnection') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaSaveCalendarConnection_(body, iaAuth),
      });
    }
    if (action === 'tracker.calendar.disconnect') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaDisconnectCalendar_(body, iaAuth),
      });
    }
    if (action === 'tracker.calendar.checkAvailability') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaCheckAvailability_(body, iaAuth),
      });
    }
    if (action === 'tracker.calendar.generateMeetLink') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaGenerateMeetLink_(body, iaAuth),
      });
    }

    if (action === 'tracker.schedule.list') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaListSchedules_(body, iaAuth),
      });
    }
    if (action === 'tracker.schedule.create') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaCreateOrRescheduleSchedule_(body, iaAuth, false),
      });
    }
    if (action === 'tracker.schedule.reschedule') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaCreateOrRescheduleSchedule_(body, iaAuth, true),
      });
    }
    if (action === 'tracker.schedule.cancel') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaCancelSchedule_(body, iaAuth),
      });
    }
    if (action === 'tracker.schedule.complete') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaCompleteSchedule_(body, iaAuth),
      });
    }

    if (action === 'tracker.followup.overview') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaFollowupOverview_(body, iaAuth),
      });
    }
    if (action === 'tracker.followup.updateRule') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaUpdateFollowupRule_(body, requireIaAdmin_()),
      });
    }
    if (action === 'tracker.followup.setConsent') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaSetConsent_(body, iaAuth),
      });
    }
    if (action === 'tracker.followup.sendManual') {
      return trackerJsonResponse_({
        success: true,
        data: handleIaSendManualFollowup_(body, iaAuth),
      });
    }
    if (action === 'tracker.followup.runScheduler') {
      var iaSchedulerAdmin = requireIaAdmin_();
      return trackerJsonResponse_({
        success: true,
        data: runScheduledFollowUpsInternal_(
          formatActorLabel_(iaSchedulerAdmin),
          iaSchedulerAdmin,
          body && body.companyId
        ),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported interview automation action: ' + action,
    });
  } catch (err) {
    return trackerJsonResponse_({
      success: false,
      code: (err && err.trackerCode) || 'INTERVIEW_AUTOMATION_ERROR',
      message: err && err.message ? err.message : 'Unable to process interview automation request.',
    });
  }
}

/* -------------------------------------------------------------------------- */
/*                      Per-Recruiter Calendar Connections                    */
/* -------------------------------------------------------------------------- */

function getCalendarTokenPropKey_(userId) {
  return 'CAL_TOKEN_' + String(userId || '').trim();
}

function getStoredCalendarTokens_(userId) {
  if (!userId) return null;
  var raw = PropertiesService.getScriptProperties().getProperty(getCalendarTokenPropKey_(userId));
  if (!raw) return null;
  try {
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (err) {
    return null;
  }
}

function saveStoredCalendarTokens_(userId, tokenPayload) {
  if (!userId || !tokenPayload) return;
  var sanitized = {
    provider: String(tokenPayload.provider || '').trim(),
    accountEmail: String(tokenPayload.accountEmail || '').trim(),
    accessToken: String(tokenPayload.accessToken || '').trim(),
    refreshToken: String(tokenPayload.refreshToken || '').trim(),
    expiresAtMs: Number(tokenPayload.expiresAtMs || 0),
    updatedAt: String(tokenPayload.updatedAt || new Date().toISOString()),
  };
  PropertiesService.getScriptProperties().setProperty(
    getCalendarTokenPropKey_(userId),
    JSON.stringify(sanitized)
  );
}

function clearStoredCalendarTokens_(userId) {
  if (!userId) return;
  PropertiesService.getScriptProperties().deleteProperty(getCalendarTokenPropKey_(userId));
}

function iaGetGoogleOAuthClientId_(props) {
  return String(
    props.getProperty('GOOGLE_CALENDAR_CLIENT_ID') ||
    props.getProperty('GOOGLE_OAUTH_CLIENT_ID') ||
    ''
  ).trim();
}

function getCalendarOAuthCapabilities_() {
  var props = PropertiesService.getScriptProperties();
  return {
    googleConfigured: Boolean(iaGetGoogleOAuthClientId_(props) && props.getProperty('GOOGLE_CALENDAR_CLIENT_SECRET')),
    microsoftConfigured: Boolean(props.getProperty('MICROSOFT_OAUTH_CLIENT_ID') && props.getProperty('MICROSOFT_OAUTH_CLIENT_SECRET')),
    whatsappConfigured: Boolean(props.getProperty('WHATSAPP_ACCESS_TOKEN') && props.getProperty('WHATSAPP_PHONE_NUMBER_ID')),
    geminiConfigured: Boolean(props.getProperty('GEMINI_API_KEY')),
  };
}

function isIaPhase2Active_() {
  return typeof isPhase2MigrationComplete_ === 'function' && isPhase2MigrationComplete_();
}

function iaLegacyCompanyFallback_() {
  return isIaPhase2Active_() ? '' : DEFAULT_COMPANY_ID;
}

function readCalendarMetaRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var connectionId = String(values[r][0] || '').trim();
    if (!connectionId) continue;
    out.push({
      connectionId: connectionId,
      userId: String(values[r][1] || '').trim(),
      userEmail: unescapeCell_(values[r][2]),
      provider: String(values[r][3] || '').trim(),
      accountEmail: unescapeCell_(values[r][4]),
      displayName: unescapeCell_(values[r][5]),
      status: String(values[r][6] || 'Disconnected').trim(),
      scopes: unescapeCell_(values[r][7]),
      tokenExpiresAt: normalizeTimestamp_(values[r][8]),
      connectedAt: normalizeTimestamp_(values[r][9]),
      updatedAt: normalizeTimestamp_(values[r][10]),
      companyId:
        (values[r].length > 11 ? String(values[r][11] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function calendarMetaToRow_(m) {
  return [
    m.connectionId,
    m.userId,
    sanitizeCell_(m.userEmail),
    m.provider,
    sanitizeCell_(m.accountEmail),
    sanitizeCell_(m.displayName),
    m.status,
    sanitizeCell_(m.scopes),
    m.tokenExpiresAt,
    m.connectedAt,
    m.updatedAt,
    m.companyId || iaLegacyCompanyFallback_(),
  ];
}

function getUserActiveCalendarConnection_(ss, userId) {
  var metaSheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.CALENDAR_META, IA_HEADERS.CALENDAR_META);
  var rows = readCalendarMetaRows_(metaSheet);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].userId === userId && rows[i].status === 'Connected') {
      return rows[i];
    }
  }
  return null;
}

function iaIsMasterCalendarOwner_(masterSs, userId, rowCompanyId) {
  var uid = String(userId || '').trim();
  if (!uid) return false;
  var cid = String(rowCompanyId || '').trim().toUpperCase();
  if (cid === 'PLATFORM') return true;
  try {
    var usersSheet = masterSs.getSheetByName(TRACKER_SHEET_NAMES.USERS);
    if (usersSheet && typeof readUsersRows_ === 'function') {
      var users = readUsersRows_(usersSheet);
      for (var i = 0; i < users.length; i++) {
        if (users[i].userId === uid) {
          var status = String(users[i].status || 'Active').trim().toLowerCase();
          if (status === 'inactive' || status === 'disabled') return false;
          if (typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(users[i].role)) {
            return true;
          }
          var uCid = String(users[i].companyId || '').trim().toUpperCase();
          if (uCid === 'PLATFORM') return true;
          if (
            (typeof DEFAULT_COMPANY_ID === 'string' && uCid === DEFAULT_COMPANY_ID) ||
            cid === 'COMP-DEFAULT'
          ) {
            if (typeof isCompanyAdminRole_ === 'function' && isCompanyAdminRole_(users[i].role)) {
              return true;
            }
            if (String(users[i].role || '').toUpperCase() === 'ADMIN_MANAGER') {
              return true;
            }
          }
          return false;
        }
      }
    }
  } catch (ignoreUsersErr) {
    // Fall through to companyId check
  }
  return cid === 'COMP-DEFAULT';
}

function iaGetMasterGoogleCalendarConnection_(masterSs) {
  var metaSheet = ensureTrackerSheet_(masterSs, IA_SHEET_NAMES.CALENDAR_META, IA_HEADERS.CALENDAR_META);
  var rows = readCalendarMetaRows_(metaSheet);
  var bestFallback = null;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (row.provider !== 'google' || row.status !== 'Connected') continue;
    var tok = getStoredCalendarTokens_(row.userId);
    if (!tok || (!tok.accessToken && !tok.refreshToken)) continue;
    if (!iaIsMasterCalendarOwner_(masterSs, row.userId, row.companyId)) continue;
    var rowCid = String(row.companyId || '').trim().toUpperCase();
    if (rowCid === 'PLATFORM') return row;
    if (!bestFallback) bestFallback = row;
  }
  return bestFallback;
}

function iaResolveScheduleCalendarConnection_(masterSs, actorUserId, existingSchedule) {
  var personal = getUserActiveCalendarConnection_(masterSs, actorUserId);
  // If rescheduling/cancelling an event owned by a different connected master calendar, prefer that organizer's connection so the existing event & Meet link stay intact
  if (existingSchedule && existingSchedule.externalEventId && existingSchedule.organizerEmail) {
    var existingOrg = normalizeEmail_(existingSchedule.organizerEmail);
    if (
      personal &&
      personal.provider === existingSchedule.calendarProvider &&
      normalizeEmail_(personal.accountEmail) === existingOrg
    ) {
      return { connection: personal, tokenOwnerUserId: personal.userId, isMasterCalendar: false };
    }
    if (existingSchedule.calendarProvider === 'google') {
      var masterMatch = iaGetMasterGoogleCalendarConnection_(masterSs);
      if (masterMatch && normalizeEmail_(masterMatch.accountEmail) === existingOrg) {
        return { connection: masterMatch, tokenOwnerUserId: masterMatch.userId, isMasterCalendar: true };
      }
    }
  }
  if (personal) {
    return { connection: personal, tokenOwnerUserId: personal.userId, isMasterCalendar: false };
  }
  var masterConn = iaGetMasterGoogleCalendarConnection_(masterSs);
  if (masterConn) {
    return { connection: masterConn, tokenOwnerUserId: masterConn.userId, isMasterCalendar: true };
  }
  return { connection: null, tokenOwnerUserId: '', isMasterCalendar: false };
}

function iaMaskEmailIfExternal_(auth, ownerCompanyId, email) {
  var isPlatform =
    typeof isPlatformAdminRole_ === 'function'
      ? isPlatformAdminRole_(auth && auth.role)
      : Boolean(auth && auth.role === 'SUPER_ADMIN');
  var authCid = String((auth && auth.companyId) || '').trim().toUpperCase();
  var defCid = typeof DEFAULT_COMPANY_ID === 'string' ? DEFAULT_COMPANY_ID : 'COMP-DEFAULT';
  if (isPlatform || authCid === defCid || authCid === String(ownerCompanyId || '').trim().toUpperCase()) {
    return email || '';
  }
  return '';
}

function handleIaGetCalendarStatus_(auth, optMasterSs) {
  var ss = optMasterSs || getTrackerSpreadsheet_();
  var metaSheet = ss.getSheetByName(IA_SHEET_NAMES.CALENDAR_META);
  var rows = readCalendarMetaRows_(metaSheet).filter(function (row) {
    return row.userId === auth.userId;
  });

  var activeConnection = null;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].status === 'Connected') {
      activeConnection = rows[i];
      break;
    }
  }

  var masterGoogle = iaGetMasterGoogleCalendarConnection_(ss);
  var masterAvailable = Boolean(masterGoogle);
  var effectiveProvider = activeConnection
    ? activeConnection.provider
    : masterAvailable
      ? 'google'
      : 'none';
  var effectiveLabel = activeConnection
    ? activeConnection.accountEmail
    : masterAvailable
      ? (iaMaskEmailIfExternal_(auth, masterGoogle.companyId, masterGoogle.accountEmail) || 'Connected Master Google Calendar')
      : '';

  return {
    connection: activeConnection,
    connections: rows,
    capabilities: getCalendarOAuthCapabilities_(),
    emailInvitesSupported: true,
    loginEmail: auth.email,
    masterCalendarAvailable: masterAvailable,
    effectiveCalendarProvider: effectiveProvider,
    effectiveCalendarLabel: effectiveLabel,
  };
}

function iaConstantTimeEqual_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (sa.length !== sb.length) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function iaGetOAuthStateSecret_() {
  var props = PropertiesService.getScriptProperties();
  var explicit = String(props.getProperty('OAUTH_STATE_SECRET') || '').trim();
  if (explicit) return explicit;
  if (typeof getAuthHmacSecret_ === 'function') {
    return getAuthHmacSecret_();
  }
  return String(props.getProperty('AUTH_HMAC_SECRET') || '').trim();
}

function iaSignOAuthState_(payloadObj) {
  var secret = iaGetOAuthStateSecret_();
  if (!secret) {
    throw trackerError_('OAUTH_NOT_CONFIGURED', 'OAuth state signing secret is unavailable.');
  }
  var json = JSON.stringify(payloadObj);
  var bodyB64 = Utilities.base64EncodeWebSafe(json).replace(/=+$/, '');
  var sigBytes = Utilities.computeHmacSha256Signature(bodyB64, secret);
  var sigB64 = Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, '');
  if (typeof CacheService !== 'undefined' && CacheService.getScriptCache && payloadObj.nonce) {
    try {
      CacheService.getScriptCache().put('CAL_OAUTH_NONCE_' + payloadObj.nonce, payloadObj.userId, 600);
    } catch (cacheErr) {
      // Proceed; HMAC + expiry still protect state if cache is temporarily unavailable
    }
  }
  return bodyB64 + '.' + sigB64;
}

function iaVerifyAndConsumeOAuthState_(stateToken, auth) {
  var raw = String(stateToken || '').trim();
  var parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw trackerError_('OAUTH_INVALID_STATE', 'Invalid or unsigned calendar OAuth state.');
  }
  var secret = iaGetOAuthStateSecret_();
  if (!secret) {
    throw trackerError_('OAUTH_NOT_CONFIGURED', 'OAuth state signing secret is unavailable.');
  }
  var expectedBytes = Utilities.computeHmacSha256Signature(parts[0], secret);
  var expectedB64 = Utilities.base64EncodeWebSafe(expectedBytes).replace(/=+$/, '');
  if (!iaConstantTimeEqual_(parts[1], expectedB64)) {
    throw trackerError_('OAUTH_INVALID_STATE', 'Calendar OAuth state signature verification failed.');
  }
  var padded = parts[0].replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4 !== 0) padded += '=';
  var decoded;
  try {
    var bytes = Utilities.base64Decode(padded);
    decoded = JSON.parse(Utilities.newBlob(bytes).getDataAsString());
  } catch (parseErr) {
    throw trackerError_('OAUTH_INVALID_STATE', 'Unable to decode calendar OAuth state payload.');
  }
  if (!decoded || typeof decoded !== 'object') {
    throw trackerError_('OAUTH_INVALID_STATE', 'Malformed calendar OAuth state payload.');
  }
  if (!decoded.exp || Date.now() > Number(decoded.exp)) {
    throw trackerError_('OAUTH_STATE_EXPIRED', 'Calendar OAuth session expired. Please try connecting again.');
  }
  if (String(decoded.userId || '') !== String(auth.userId || '')) {
    throw trackerError_('FORBIDDEN', 'Calendar OAuth state does not match the signed-in user.');
  }
  if (decoded.nonce && typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
    try {
      var cache = CacheService.getScriptCache();
      var key = 'CAL_OAUTH_NONCE_' + String(decoded.nonce);
      var stored = cache.get(key);
      if (stored !== String(auth.userId)) {
        throw trackerError_('OAUTH_INVALID_STATE', 'Calendar OAuth state has already been used or expired.');
      }
      cache.remove(key);
    } catch (nonceErr) {
      if (nonceErr && nonceErr.trackerCode) throw nonceErr;
    }
  }
  return decoded;
}

function handleIaGetAuthorizeUrl_(body, auth) {
  var provider = String((body && body.provider) || 'google').trim().toLowerCase();
  var props = PropertiesService.getScriptProperties();
  var returnOrigin = String((body && body.returnOrigin) || '').trim().replace(/\/+$/, '');

  if (provider === 'google') {
    var clientId = iaGetGoogleOAuthClientId_(props);
    if (!clientId) {
      throw trackerError_(
        'OAUTH_NOT_CONFIGURED',
        'Google Calendar OAuth is not configured. Set GOOGLE_CALENDAR_CLIENT_ID in Apps Script Properties.'
      );
    }
    var redirectUri = returnOrigin ? (returnOrigin + '/oauth/calendar/callback') : 'https://developers.google.com/oauthplayground';
    var statePayload = {
      userId: auth.userId,
      email: auth.email,
      provider: 'google',
      nonce: Utilities.getUuid(),
      exp: Date.now() + 600000,
    };
    var state = iaSignOAuthState_(statePayload);
    var scope = encodeURIComponent('https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly email profile');
    var authorizeUrl =
      'https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=' +
      encodeURIComponent(clientId) +
      '&redirect_uri=' +
      encodeURIComponent(redirectUri) +
      '&scope=' +
      scope +
      '&access_type=offline&prompt=consent&state=' +
      encodeURIComponent(state);

    return {
      authorizeUrl: authorizeUrl,
      provider: 'google',
    };
  }

  if (provider === 'microsoft') {
    var msClientId = props.getProperty('MICROSOFT_OAUTH_CLIENT_ID');
    if (!msClientId) {
      throw trackerError_(
        'OAUTH_NOT_CONFIGURED',
        'Microsoft OAuth is not configured. Set MICROSOFT_OAUTH_CLIENT_ID in Apps Script Properties.'
      );
    }
    var msTenant = String(props.getProperty('MICROSOFT_OAUTH_TENANT_ID') || 'common').trim() || 'common';
    var msRedirectUri = returnOrigin ? (returnOrigin + '/oauth/calendar/callback') : 'https://login.microsoftonline.com/common/oauth2/nativeclient';
    var msStatePayload = {
      userId: auth.userId,
      email: auth.email,
      provider: 'microsoft',
      nonce: Utilities.getUuid(),
      exp: Date.now() + 600000,
    };
    var msState = iaSignOAuthState_(msStatePayload);
    var msScope = encodeURIComponent('offline_access User.Read Calendars.ReadWrite Calendars.Read OnlineMeetings.ReadWrite');
    var msAuthorizeUrl =
      'https://login.microsoftonline.com/' +
      encodeURIComponent(msTenant) +
      '/oauth2/v2.0/authorize?client_id=' +
      encodeURIComponent(msClientId) +
      '&response_type=code&redirect_uri=' +
      encodeURIComponent(msRedirectUri) +
      '&response_mode=query&scope=' +
      msScope +
      '&state=' +
      encodeURIComponent(msState);

    return {
      authorizeUrl: msAuthorizeUrl,
      provider: 'microsoft',
    };
  }

  throw trackerError_('VALIDATION_ERROR', 'Unsupported calendar provider: ' + provider);
}

function handleIaExchangeCalendarOAuthCode_(body, auth) {
  var code = String((body && body.code) || '').trim();
  var state = String((body && body.state) || '').trim();
  var returnOrigin = String((body && body.returnOrigin) || '').trim().replace(/\/+$/, '');
  if (!code || !state) {
    throw trackerError_('VALIDATION_ERROR', 'Authorization code and state are required.');
  }

  var stateData = iaVerifyAndConsumeOAuthState_(state, auth);
  var provider = String(stateData.provider || '').trim().toLowerCase();
  var redirectUri = returnOrigin ? (returnOrigin + '/oauth/calendar/callback') : '';
  var props = PropertiesService.getScriptProperties();

  if (provider === 'google') {
    var gClientId = iaGetGoogleOAuthClientId_(props);
    var gSecret = String(props.getProperty('GOOGLE_CALENDAR_CLIENT_SECRET') || '').trim();
    if (!gClientId || !gSecret) {
      throw trackerError_('OAUTH_NOT_CONFIGURED', 'Google Calendar OAuth credentials are incomplete in Apps Script Properties.');
    }
    var gTokResp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        code: code,
        client_id: gClientId,
        client_secret: gSecret,
        redirect_uri: redirectUri || 'https://developers.google.com/oauthplayground',
        grant_type: 'authorization_code',
      },
    });
    if (gTokResp.getResponseCode() < 200 || gTokResp.getResponseCode() >= 300) {
      throw trackerError_('OAUTH_EXCHANGE_FAILED', 'Google token exchange failed (' + gTokResp.getResponseCode() + ').');
    }
    var gTok = JSON.parse(gTokResp.getContentText());
    var gProfileResp = UrlFetchApp.fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      method: 'get',
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + gTok.access_token },
    });
    var gProfile = gProfileResp.getResponseCode() >= 200 && gProfileResp.getResponseCode() < 300
      ? JSON.parse(gProfileResp.getContentText())
      : {};
    return handleIaSaveCalendarConnection_({
      provider: 'google',
      accountEmail: gProfile.email || auth.email,
      displayName: gProfile.name || auth.name,
      accessToken: gTok.access_token,
      refreshToken: gTok.refresh_token || '',
      scopes: gTok.scope || '',
      expiresIn: Number(gTok.expires_in) || 3600,
    }, auth);
  }

  if (provider === 'microsoft') {
    var mClientId = String(props.getProperty('MICROSOFT_OAUTH_CLIENT_ID') || '').trim();
    var mSecret = String(props.getProperty('MICROSOFT_OAUTH_CLIENT_SECRET') || '').trim();
    var mTenant = String(props.getProperty('MICROSOFT_OAUTH_TENANT_ID') || 'common').trim() || 'common';
    if (!mClientId || !mSecret) {
      throw trackerError_('OAUTH_NOT_CONFIGURED', 'Microsoft OAuth credentials are incomplete in Apps Script Properties.');
    }
    var mTokResp = UrlFetchApp.fetch('https://login.microsoftonline.com/' + encodeURIComponent(mTenant) + '/oauth2/v2.0/token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        code: code,
        client_id: mClientId,
        client_secret: mSecret,
        redirect_uri: redirectUri || 'https://login.microsoftonline.com/common/oauth2/nativeclient',
        grant_type: 'authorization_code',
        scope: 'offline_access User.Read Calendars.ReadWrite Calendars.Read OnlineMeetings.ReadWrite',
      },
    });
    if (mTokResp.getResponseCode() < 200 || mTokResp.getResponseCode() >= 300) {
      throw trackerError_('OAUTH_EXCHANGE_FAILED', 'Microsoft token exchange failed (' + mTokResp.getResponseCode() + ').');
    }
    var mTok = JSON.parse(mTokResp.getContentText());
    var mProfileResp = UrlFetchApp.fetch('https://graph.microsoft.com/v1.0/me', {
      method: 'get',
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + mTok.access_token },
    });
    var mProfile = mProfileResp.getResponseCode() >= 200 && mProfileResp.getResponseCode() < 300
      ? JSON.parse(mProfileResp.getContentText())
      : {};
    return handleIaSaveCalendarConnection_({
      provider: 'microsoft',
      accountEmail: mProfile.mail || mProfile.userPrincipalName || auth.email,
      displayName: mProfile.displayName || auth.name,
      accessToken: mTok.access_token,
      refreshToken: mTok.refresh_token || '',
      scopes: mTok.scope || '',
      expiresIn: Number(mTok.expires_in) || 3600,
    }, auth);
  }

  throw trackerError_('VALIDATION_ERROR', 'Unsupported calendar provider in OAuth state: ' + provider);
}

function handleIaSaveCalendarConnection_(body, auth) {
  var provider = String((body && body.provider) || '').trim().toLowerCase();
  if (provider !== 'google' && provider !== 'microsoft') {
    throw trackerError_('VALIDATION_ERROR', 'Calendar provider must be "google" or "microsoft".');
  }

  var accountEmail = normalizeEmail_(body && body.accountEmail);
  if (!isValidEmail_(accountEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'A valid calendar account email address is required.');
  }

  var accessToken = String((body && body.accessToken) || '').trim();
  var refreshToken = String((body && body.refreshToken) || '').trim();
  if (!accessToken && !refreshToken) {
    throw trackerError_('VALIDATION_ERROR', 'Calendar OAuth token is required to establish connection.');
  }

  var displayName = iaCleanText_(body && body.displayName, 120) || auth.name;
  var scopes = iaCleanText_(body && body.scopes, 400);
  var expiresInSec = Math.max(60, parseInt((body && body.expiresIn) || 3600, 10) || 3600);
  var tokenExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    setupInterviewAutomationSheets_(ss);
    var metaSheet = ss.getSheetByName(IA_SHEET_NAMES.CALENDAR_META);
    var rows = readCalendarMetaRows_(metaSheet);
    var now = new Date().toISOString();

    var existingSame = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].userId === auth.userId) {
        if (rows[i].provider === provider) {
          existingSame = rows[i];
        } else if (rows[i].status === 'Connected') {
          // Disconnect previously active different provider for this user cleanly
          rows[i].status = 'Disconnected';
          rows[i].updatedAt = now;
          var otherRow = findIaRowById_(metaSheet, rows[i].connectionId);
          if (otherRow !== -1) {
            metaSheet.getRange(otherRow, 1, 1, IA_HEADERS.CALENDAR_META.length).setValues([calendarMetaToRow_(rows[i])]);
          }
        }
      }
    }

    var record = {
      connectionId: existingSame ? existingSame.connectionId : generateTrackerId_('CAL'),
      userId: auth.userId,
      userEmail: auth.email,
      provider: provider,
      accountEmail: accountEmail,
      displayName: displayName,
      status: 'Connected',
      scopes: scopes,
      tokenExpiresAt: tokenExpiresAt,
      connectedAt: existingSame && existingSame.connectedAt ? existingSame.connectedAt : now,
      updatedAt: now,
      companyId:
        String((auth && auth.companyId) || (existingSame && existingSame.companyId) || '').trim() ||
        iaLegacyCompanyFallback_(),
    };

    if (existingSame) {
      var rowNum = findIaRowById_(metaSheet, record.connectionId);
      if (rowNum !== -1) {
        metaSheet.getRange(rowNum, 1, 1, IA_HEADERS.CALENDAR_META.length).setValues([calendarMetaToRow_(record)]);
      } else {
        metaSheet.appendRow(calendarMetaToRow_(record));
      }
    } else {
      metaSheet.appendRow(calendarMetaToRow_(record));
    }

    var prevTokens = getStoredCalendarTokens_(auth.userId);
    saveStoredCalendarTokens_(auth.userId, {
      provider: provider,
      accountEmail: accountEmail,
      accessToken: accessToken,
      refreshToken: refreshToken || (prevTokens && prevTokens.provider === provider ? prevTokens.refreshToken : ''),
      expiresAtMs: Date.now() + expiresInSec * 1000,
      updatedAt: now,
    });

    return { connection: record };
  } finally {
    lock.releaseLock();
  }
}

function handleIaDisconnectCalendar_(body, auth) {
  var providerFilter = String((body && body.provider) || '').trim().toLowerCase();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    setupInterviewAutomationSheets_(ss);
    var metaSheet = ss.getSheetByName(IA_SHEET_NAMES.CALENDAR_META);
    var rows = readCalendarMetaRows_(metaSheet);
    var now = new Date().toISOString();

    for (var i = 0; i < rows.length; i++) {
      if (rows[i].userId === auth.userId && (!providerFilter || rows[i].provider === providerFilter)) {
        rows[i].status = 'Disconnected';
        rows[i].updatedAt = now;
        var rowNum = findIaRowById_(metaSheet, rows[i].connectionId);
        if (rowNum !== -1) {
          metaSheet.getRange(rowNum, 1, 1, IA_HEADERS.CALENDAR_META.length).setValues([calendarMetaToRow_(rows[i])]);
        }
      }
    }

    clearStoredCalendarTokens_(auth.userId);
    return { disconnected: true };
  } finally {
    lock.releaseLock();
  }
}

function ensureValidCalendarAccessToken_(userId) {
  var tokens = getStoredCalendarTokens_(userId);
  if (!tokens || !tokens.provider) {
    return null;
  }

  var isExpiredOrExpiring = Boolean(
    tokens.expiresAtMs && tokens.expiresAtMs - Date.now() <= 120000
  );
  // Still valid with 2-minute buffer
  if (tokens.accessToken && (!tokens.expiresAtMs || !isExpiredOrExpiring)) {
    return tokens;
  }

  if (!tokens.refreshToken) {
    if (tokens.accessToken && !isExpiredOrExpiring) {
      return tokens;
    }
    throw trackerError_(
      'OAUTH_RECONNECT_REQUIRED',
      (tokens.provider === 'microsoft' ? 'Microsoft Outlook' : 'Google Calendar') +
        ' authorization expired and no refresh token is stored. Reconnect your calendar to continue.'
    );
  }

  var props = PropertiesService.getScriptProperties();
  if (tokens.provider === 'google') {
    var gClientId = iaGetGoogleOAuthClientId_(props);
    var gSecret = String(props.getProperty('GOOGLE_CALENDAR_CLIENT_SECRET') || '').trim();
    if (!gClientId || !gSecret) {
      if (isExpiredOrExpiring) {
        throw trackerError_(
          'OAUTH_NOT_CONFIGURED',
          'Google Calendar authorization expired and OAuth client credentials are incomplete in Apps Script Properties.'
        );
      }
      return tokens;
    }

    var gResp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        client_id: gClientId,
        client_secret: gSecret,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
      },
    });
    var gCode = gResp.getResponseCode();
    if (gCode >= 200 && gCode < 300) {
      var gJson = JSON.parse(gResp.getContentText());
      tokens.accessToken = gJson.access_token || tokens.accessToken;
      tokens.expiresAtMs = Date.now() + (Number(gJson.expires_in) || 3600) * 1000;
      saveStoredCalendarTokens_(userId, tokens);
      return tokens;
    }
    var gErrDetail = '';
    try {
      var gErrJson = JSON.parse(gResp.getContentText());
      gErrDetail = String(gErrJson.error_description || gErrJson.error || '').trim();
    } catch (ignoreGErr) {}
    throw trackerError_(
      'OAUTH_RECONNECT_REQUIRED',
      'Google Calendar authorization expired or was revoked (HTTP ' + gCode + (gErrDetail ? ': ' + gErrDetail : '') + '). Reconnect Google Calendar to generate Google Meet links.'
    );
  }

  if (tokens.provider === 'microsoft') {
    var mClientId = String(props.getProperty('MICROSOFT_OAUTH_CLIENT_ID') || '').trim();
    var mSecret = String(props.getProperty('MICROSOFT_OAUTH_CLIENT_SECRET') || '').trim();
    var tenant = String(props.getProperty('MICROSOFT_OAUTH_TENANT_ID') || 'common').trim() || 'common';
    if (!mClientId || !mSecret) return tokens;

    var mResp = UrlFetchApp.fetch('https://login.microsoftonline.com/' + encodeURIComponent(tenant) + '/oauth2/v2.0/token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        client_id: mClientId,
        client_secret: mSecret,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
        scope: 'offline_access User.Read Calendars.ReadWrite Calendars.Read OnlineMeetings.ReadWrite',
      },
    });
    var mCode = mResp.getResponseCode();
    if (mCode >= 200 && mCode < 300) {
      var mJson = JSON.parse(mResp.getContentText());
      tokens.accessToken = mJson.access_token || tokens.accessToken;
      if (mJson.refresh_token) tokens.refreshToken = mJson.refresh_token;
      tokens.expiresAtMs = Date.now() + (Number(mJson.expires_in) || 3600) * 1000;
      saveStoredCalendarTokens_(userId, tokens);
      return tokens;
    }
    throw trackerError_(
      'OAUTH_RECONNECT_REQUIRED',
      'Microsoft Outlook authorization expired or was revoked (HTTP ' + mCode + '). Reconnect your Microsoft account to continue.'
    );
  }

  return tokens;
}

/* -------------------------------------------------------------------------- */
/*                            Availability Checking                           */
/* -------------------------------------------------------------------------- */

function handleIaCheckAvailability_(body, auth) {
  var timezone = iaResolveTimeZone_(iaCleanText_(body && body.timezone, 60) || 'Asia/Kolkata');
  var startTimeIso = iaNormalizeScheduleDatetime_(body && body.startTimeIso, timezone);
  var endTimeIso = iaNormalizeScheduleDatetime_(body && body.endTimeIso, timezone);
  var excludeScheduleId = String((body && body.excludeScheduleId) || '').trim();
  var submissionId = String((body && body.submissionId) || '').trim();
  var interviewerEmail = normalizeEmail_(body && body.interviewerEmail);

  if (!startTimeIso || !endTimeIso) {
    throw trackerError_('VALIDATION_ERROR', 'Valid startTimeIso and endTimeIso are required.');
  }
  var startMs = Date.parse(startTimeIso);
  var endMs = Date.parse(endTimeIso);
  if (!isFinite(startMs) || !isFinite(endMs) || endMs <= startMs) {
    throw trackerError_('VALIDATION_ERROR', 'End time must be after start time.');
  }

  var masterSs = getTrackerSpreadsheet_();
  var availCompanyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, body && body.companyId)
      : '';
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, availCompanyScope || 'ALL', masterSs)
      : { spreadsheets: [masterSs] };
  var scopedSpreadsheets =
    scopeInfo && Array.isArray(scopeInfo.spreadsheets)
      ? scopeInfo.spreadsheets
      : [masterSs];
  var schedules = [];
  for (var sc = 0; sc < scopedSpreadsheets.length; sc++) {
    var scSs = scopedSpreadsheets[sc];
    setupInterviewAutomationSheets_(scSs);
    var scSheet = scSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES);
    var scRows = readIaScheduleRows_(scSheet);
    for (var sr = 0; sr < scRows.length; sr++) {
      schedules.push(scRows[sr]);
    }
  }

  var activeConn = getUserActiveCalendarConnection_(masterSs, auth.userId);
  var internalConflicts = [];
  for (var i = 0; i < schedules.length; i++) {
    var s = schedules[i];
    if (availCompanyScope && (s.companyId || iaLegacyCompanyFallback_()) !== availCompanyScope) continue;
    if (s.scheduleStatus === 'Cancelled') continue;
    if (excludeScheduleId && s.scheduleId === excludeScheduleId) continue;
    var sStart = Date.parse(s.startTimeIso);
    var sEnd = Date.parse(s.endTimeIso);
    if (!isFinite(sStart) || !isFinite(sEnd)) continue;

    if (startMs < sEnd && endMs > sStart) {
      var sameRecruiter = s.recruiterId === auth.userId;
      var sameOrganizer =
        Boolean(s.organizerEmail) &&
        (normalizeEmail_(s.organizerEmail) === normalizeEmail_(auth.email) ||
          Boolean(
            activeConn &&
              activeConn.accountEmail &&
              normalizeEmail_(s.organizerEmail) === normalizeEmail_(activeConn.accountEmail)
          ));
      var sameCandidate = submissionId && s.submissionId === submissionId;
      var sameInterviewer = interviewerEmail && normalizeEmail_(s.interviewerEmail) === interviewerEmail;
      if (sameRecruiter || sameOrganizer || sameCandidate || sameInterviewer) {
        internalConflicts.push({
          scheduleId: s.scheduleId,
          candidateName: s.candidateName,
          roundName: s.roundName,
          startTimeIso: s.startTimeIso,
          endTimeIso: s.endTimeIso,
          reason: sameCandidate
            ? 'Candidate already has an interview at this time'
            : sameInterviewer
              ? 'Interviewer already has an interview scheduled'
              : sameRecruiter
                ? 'Recruiter already has an interview scheduled'
                : 'Organizer already has an interview scheduled',
        });
      }
    }
  }

  var externalBusySlots = [];
  var providerChecked = 'ta360_internal';
  var warning = '';

  var tokens = null;
  if (activeConn) {
    try {
      tokens = ensureValidCalendarAccessToken_(auth.userId);
    } catch (availTokErr) {
      warning = availTokErr && availTokErr.message
        ? String(availTokErr.message)
        : 'Connected calendar authorization expired. Reconnect your calendar to check live availability.';
    }
  }

  if (activeConn && tokens && tokens.accessToken) {
    if (activeConn.provider === 'google') {
      providerChecked = 'google';
      try {
        var gRes = checkGoogleFreeBusy_(tokens.accessToken, activeConn.accountEmail, startTimeIso, endTimeIso);
        externalBusySlots = gRes.busySlots;
      } catch (gErr) {
        warning = 'Google Calendar availability check failed: ' + (gErr && gErr.message ? gErr.message : 'Unknown error');
      }
    } else if (activeConn.provider === 'microsoft') {
      providerChecked = 'microsoft';
      try {
        var emailsToCheck = [activeConn.accountEmail];
        if (interviewerEmail && interviewerEmail !== activeConn.accountEmail) {
          emailsToCheck.push(interviewerEmail);
        }
        var mRes = checkMicrosoftSchedule_(tokens.accessToken, emailsToCheck, startTimeIso, endTimeIso, String((body && body.timezone) || 'UTC'));
        externalBusySlots = mRes.busySlots;
      } catch (mErr) {
        warning = 'Microsoft Outlook availability check failed: ' + (mErr && mErr.message ? mErr.message : 'Unknown error');
      }
    }
  }

  var available = internalConflicts.length === 0 && externalBusySlots.length === 0;
  return {
    available: available,
    providerChecked: providerChecked,
    connectedAccountEmail: activeConn ? activeConn.accountEmail : '',
    internalConflicts: internalConflicts,
    externalBusySlots: externalBusySlots,
    warning: warning,
  };
}

function checkGoogleFreeBusy_(accessToken, calendarId, startTimeIso, endTimeIso) {
  var resp = UrlFetchApp.fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + accessToken },
    payload: JSON.stringify({
      timeMin: startTimeIso,
      timeMax: endTimeIso,
      items: [{ id: calendarId || 'primary' }],
    }),
  });
  var code = resp.getResponseCode();
  var text = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('HTTP ' + code + ' ' + text.slice(0, 180));
  }
  var parsed = JSON.parse(text);
  var cals = parsed.calendars || {};
  var target = cals[calendarId] || cals.primary || {};
  var busy = Array.isArray(target.busy) ? target.busy : [];
  return {
    busySlots: busy.map(function (b) {
      return { start: b.start, end: b.end, account: calendarId || 'primary' };
    }),
  };
}

function checkMicrosoftSchedule_(accessToken, schedulesEmails, startTimeIso, endTimeIso, timezone) {
  var tz = iaResolveTimeZone_(timezone);
  var resp = UrlFetchApp.fetch('https://graph.microsoft.com/v1.0/me/calendar/getSchedule', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + accessToken,
      Prefer: 'outlook.timezone="' + tz + '"',
    },
    payload: JSON.stringify({
      schedules: schedulesEmails,
      startTime: { dateTime: iaFormatWallClockDateTime_(startTimeIso, tz), timeZone: tz },
      endTime: { dateTime: iaFormatWallClockDateTime_(endTimeIso, tz), timeZone: tz },
      availabilityViewInterval: 30,
    }),
  });
  var code = resp.getResponseCode();
  var text = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('HTTP ' + code + ' ' + text.slice(0, 180));
  }
  var parsed = JSON.parse(text);
  var list = Array.isArray(parsed.value) ? parsed.value : [];
  var busySlots = [];
  for (var i = 0; i < list.length; i++) {
    var items = Array.isArray(list[i].scheduleItems) ? list[i].scheduleItems : [];
    for (var j = 0; j < items.length; j++) {
      var st = String(items[j].status || '').toLowerCase();
      if (st && st !== 'free') {
        busySlots.push({
          start: items[j].start ? items[j].start.dateTime : startTimeIso,
          end: items[j].end ? items[j].end.dateTime : endTimeIso,
          account: list[i].scheduleId || '',
          status: items[j].status,
        });
      }
    }
  }
  return { busySlots: busySlots };
}

/* -------------------------------------------------------------------------- */
/*                    Schedule List / Create / Reschedule / Cancel            */
/* -------------------------------------------------------------------------- */

function handleIaListSchedules_(body, auth) {
  var masterSs = getTrackerSpreadsheet_();
  var companyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, body && body.companyId)
      : '';
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, companyScope, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  var schedules = [];
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var tenantSs = scopeInfo.spreadsheets[si];
    schedules = schedules.concat(readIaScheduleRows_(tenantSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES)));
  }

  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';

  schedules = schedules.filter(function (s) {
    if (companyScope && (s.companyId || iaLegacyCompanyFallback_()) !== companyScope) return false;
    if (isRecruiter && s.recruiterId !== auth.userId) return false;
    return true;
  });

  var submissionFilter = String((body && body.submissionId) || '').trim();
  if (submissionFilter) {
    schedules = schedules.filter(function (s) {
      return s.submissionId === submissionFilter;
    });
  }

  schedules.sort(function (a, b) {
    return String(a.startTimeIso || '').localeCompare(String(b.startTimeIso || ''));
  });

  var calStatus = handleIaGetCalendarStatus_(auth, masterSs);
  return {
    schedules: schedules,
    calendarConnection: calStatus.connection,
    capabilities: calStatus.capabilities,
    masterCalendarAvailable: calStatus.masterCalendarAvailable,
    effectiveCalendarProvider: calStatus.effectiveCalendarProvider,
    effectiveCalendarLabel: calStatus.effectiveCalendarLabel,
  };
}

function handleIaCreateOrRescheduleSchedule_(body, auth, isReschedule) {
  if (!body || typeof body !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Schedule payload is required.');
  }

  var scheduleId = String(body.scheduleId || '').trim();
  var submissionId = String(body.submissionId || '').trim();
  var roundName = iaCleanText_(body.roundName, 80) || 'Technical Round 1';
  var roundNumber = Math.max(1, parseInt(body.roundNumber || 1, 10) || 1);
  var timezone = iaResolveTimeZone_(iaCleanText_(body.timezone, 60) || 'Asia/Kolkata');
  var startTimeIso = iaNormalizeScheduleDatetime_(body.startTimeIso, timezone);
  var endTimeIso = iaNormalizeScheduleDatetime_(body.endTimeIso, timezone);
  var interviewerName = iaCleanText_(body.interviewerName, 120);
  var interviewerEmail = normalizeEmail_(body.interviewerEmail);
  var customMeetUrl = iaCleanUrl_(body.customMeetUrl);
  var notes = iaCleanMultiline_(body.notes, 1500);
  var ignoreConflicts = Boolean(body.ignoreConflicts);
  var sendInvites = body.sendInvites !== false;
  var rawIdemKey = String(body.idempotencyKey || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  var idemCacheKey = !isReschedule && rawIdemKey ? 'IA_SCH_IDEM_' + auth.userId + '_' + rawIdemKey : '';

  if (isReschedule && !scheduleId) {
    throw trackerError_('VALIDATION_ERROR', 'scheduleId is required to reschedule an interview.');
  }
  if (!isReschedule && !submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'Candidate submissionId is required.');
  }
  if (!startTimeIso || !endTimeIso) {
    throw trackerError_('VALIDATION_ERROR', 'Start and end date/time (ISO-8601) are required.');
  }
  if (Date.parse(endTimeIso) <= Date.parse(startTimeIso)) {
    throw trackerError_('VALIDATION_ERROR', 'Interview end time must be after start time.');
  }
  if (!interviewerName) {
    throw trackerError_('VALIDATION_ERROR', 'Interviewer name is required.');
  }
  if (!isValidEmail_(interviewerEmail)) {
    throw trackerError_('VALIDATION_ERROR', 'Enter a valid interviewer email address (any email provider supported).');
  }

  var extraAttendees = parseEmailList_(body.attendeeEmails);

  // Return already-created schedule on idempotent retry (prevents duplicate Calendar events)
  if (idemCacheKey && typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
    try {
      var cachedSchedId = CacheService.getScriptCache().get(idemCacheKey);
      if (cachedSchedId) {
        var dupSs = getTrackerSpreadsheet_();
        setupInterviewAutomationSheets_(dupSs);
        var dupRows = readIaScheduleRows_(dupSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES));
        for (var di = 0; di < dupRows.length; di++) {
          if (dupRows[di].scheduleId === cachedSchedId) {
            if (typeof enforceRecordCompanyAccess_ === 'function') {
              enforceRecordCompanyAccess_(auth, dupRows[di].companyId, 'Interview schedule');
            }
            return { schedule: dupRows[di], inviteDelivery: null, idempotentReplay: true };
          }
        }
      }
    } catch (idemErr) {
      if (idemErr && idemErr.trackerCode) throw idemErr;
    }
  }

  var masterSs;
  var ss;
  var schedSheet;
  var existing = null;
  var profile;
  var profileCompanyId;
  var jobTitle;
  var companyName;
  var activeConn;
  var calendarTokenOwnerId = '';
  var scheduleIdCandidate;
  var nextSeq;
  var sameExternalOwner;

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };

    var existing = null;
    var resolvedSs = masterSs;
    var resolvedProfile = null;
    if (isReschedule) {
      for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
        var candSs = scopeInfo.spreadsheets[si];
        setupInterviewAutomationSheets_(candSs);
        var candRows = readIaScheduleRows_(candSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES));
        for (var i = 0; i < candRows.length; i++) {
          if (candRows[i].scheduleId === scheduleId) {
            existing = candRows[i];
            resolvedSs = candSs;
            break;
          }
        }
        if (existing) break;
      }
      if (!existing) {
        throw trackerError_('NOT_FOUND', 'Interview schedule not found: ' + scheduleId);
      }
      if (typeof enforceRecordCompanyAccess_ === 'function') {
        enforceRecordCompanyAccess_(auth, existing.companyId, 'Interview schedule');
      }
      var isReschedRecruiter =
        typeof isRecruiterRole_ === 'function'
          ? isRecruiterRole_(auth.role)
          : auth.role === 'RECRUITER';
      if (isReschedRecruiter && existing.recruiterId !== auth.userId) {
        throw trackerError_('FORBIDDEN', 'You can only reschedule interviews for your own candidates.');
      }
      if (existing.scheduleStatus === 'Cancelled') {
        throw trackerError_('VALIDATION_ERROR', 'Cancelled interviews cannot be rescheduled. Please create a new schedule.');
      }
      submissionId = existing.submissionId;
      var existProfileSheet = ensureTrackerSheet_(resolvedSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var existProfiles = readProfileSubmissionRows_(existProfileSheet);
      var epIdx = findProfileIndexById_(existProfiles, submissionId);
      if (epIdx !== -1) resolvedProfile = existProfiles[epIdx];
    } else {
      for (var pi = 0; pi < scopeInfo.spreadsheets.length; pi++) {
        var pCandSs = scopeInfo.spreadsheets[pi];
        setupInterviewAutomationSheets_(pCandSs);
        var pSheet = ensureTrackerSheet_(pCandSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
        var pRows = readProfileSubmissionRows_(pSheet);
        var foundIdx = findProfileIndexById_(pRows, submissionId);
        if (foundIdx !== -1) {
          resolvedSs = pCandSs;
          resolvedProfile = pRows[foundIdx];
          break;
        }
      }
    }

    ss = resolvedSs;
    setupInterviewAutomationSheets_(ss);
    schedSheet = ss.getSheetByName(IA_SHEET_NAMES.SCHEDULES);
    var existingRows = readIaScheduleRows_(schedSheet);
    if (!resolvedProfile) {
      throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
    }
    var profile = resolvedProfile;
    var profileCompanyId = String(profile.companyId || '').trim() || iaLegacyCompanyFallback_();
    if (isIaPhase2Active_() && !profileCompanyId) {
      throw trackerError_('VALIDATION_ERROR', 'Candidate profile is missing a verified companyId.');
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, profileCompanyId, 'Candidate profile');
    }
    var isSchedRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    if (isSchedRecruiter && profile.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only schedule interviews for your own submitted candidates.');
    }
    if (!isValidEmail_(normalizeEmail_(profile.email))) {
      throw trackerError_('VALIDATION_ERROR', 'Candidate profile does not have a valid email address.');
    }

    var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
    var reqs = readRequirementsRows_(reqSheet);
    var reqObj = findRequirementById_(reqs, profile.requirementId);
    var jobTitle = reqObj ? reqObj.jobTitle : profile.requirementId;
    var companyName = (reqObj && reqObj.companyName) || getIaCompanyName_(ss, profileCompanyId);

    // Check internal conflicts unless explicitly overridden
    if (!ignoreConflicts) {
      var avail = handleIaCheckAvailability_({
        startTimeIso: startTimeIso,
        endTimeIso: endTimeIso,
        excludeScheduleId: existing ? existing.scheduleId : '',
        submissionId: profile.submissionId,
        interviewerEmail: interviewerEmail,
        timezone: timezone,
        companyId: profileCompanyId,
      }, auth);
      if (!avail.available) {
        throw trackerError_(
          'SCHEDULE_CONFLICT',
          avail.internalConflicts.length > 0
            ? avail.internalConflicts[0].reason
            : 'Selected time slot is busy on the connected calendar.'
        );
      }
    }

    var pregeneratedEventId = !existing && body && body.pregeneratedEventId
      ? String(body.pregeneratedEventId).trim()
      : '';
    var pregeneratedUseMaster = Boolean(body && body.pregeneratedUseMaster);

    // Prefer caller's connected calendar; fall back to connected master Google Calendar.
    // When confirming a pre-generated draft Google Meet event, bind to the exact calendar that created it.
    var resolvedCal = iaResolveScheduleCalendarConnection_(masterSs, auth.userId, existing);
    if (!existing && pregeneratedEventId && pregeneratedUseMaster) {
      var pregenMasterConn = iaGetMasterGoogleCalendarConnection_(masterSs);
      if (pregenMasterConn) {
        resolvedCal = { connection: pregenMasterConn, tokenOwnerUserId: pregenMasterConn.userId, isMasterCalendar: true };
      }
    } else if (!existing && pregeneratedEventId && (!resolvedCal.connection || resolvedCal.connection.provider !== 'google')) {
      var fallbackMasterConn = iaGetMasterGoogleCalendarConnection_(masterSs);
      if (fallbackMasterConn) {
        resolvedCal = { connection: fallbackMasterConn, tokenOwnerUserId: fallbackMasterConn.userId, isMasterCalendar: true };
      }
    }
    activeConn = resolvedCal.connection;
    calendarTokenOwnerId = resolvedCal.tokenOwnerUserId;
    scheduleIdCandidate = existing ? existing.scheduleId : generateTrackerId_('SCH');
    nextSeq = existing ? Math.max(0, Number(existing.icsSequence || 0)) + 1 : 0;
    sameExternalOwner =
      Boolean(existing && existing.externalEventId && activeConn) &&
      existing.calendarProvider === activeConn.provider &&
      normalizeEmail_(existing.organizerEmail) === normalizeEmail_(activeConn.accountEmail || auth.email);
  } finally {
    // Release script lock BEFORE external Calendar, MailApp/GmailApp, and AI calls
    lock.releaseLock();
  }

  var tokens = null;
  var calendarProvider = 'ics_email';
  var organizerEmail = auth.email;
  var externalEventId = existing ? existing.externalEventId : '';
  var calendarEventLink = existing ? iaSafeHttpUrl_(existing.calendarEventLink) : '';
  var existingSafeMeetUrl = existing ? iaSafeHttpUrl_(existing.meetUrl) : '';
  var existingIsGoogleMeet = Boolean(
    existingSafeMeetUrl &&
      (existing.meetingProvider === 'google_meet' || iaIsGoogleMeetUrl_(existingSafeMeetUrl))
  );
  var meetingProvider = customMeetUrl
    ? (iaIsGoogleMeetUrl_(customMeetUrl) ? 'google_meet' : 'custom')
    : existingSafeMeetUrl
      ? (existingIsGoogleMeet ? 'google_meet' : (existing.meetingProvider || 'none'))
      : 'none';
  var meetUrl = customMeetUrl || existingSafeMeetUrl;
  var meetStatus = meetUrl ? 'ready' : 'not_configured';
  var meetError = '';
  // Use a fresh unique requestId on retries after failed/missing Meet creation so Google never ignores createRequest
  var calendarRequestId = rawIdemKey
    ? ('ta360-' + rawIdemKey + '-' + String(nextSeq)).slice(0, 64)
    : (scheduleIdCandidate + '-' + String(nextSeq) + (existing && !existingIsGoogleMeet ? '-' + String(Date.now()).slice(-6) : ''));

  var allAttendees = dedupeEmails_([normalizeEmail_(profile.email), interviewerEmail].concat(extraAttendees));
  var summaryTitle = 'Interview: ' + profile.candidateName + ' — ' + roundName + ' (' + jobTitle + ')';
  var eventDescription = [
    'Candidate: ' + profile.candidateName + ' (' + normalizeEmail_(profile.email) + ')',
    'Role: ' + jobTitle + ' · ' + companyName,
    'Round: ' + roundName,
    'Interviewer: ' + interviewerName + ' (' + interviewerEmail + ')',
    (customMeetUrl || existingSafeMeetUrl) ? 'Meeting Link: ' + (customMeetUrl || existingSafeMeetUrl) : '',
    notes ? 'Notes: ' + notes : '',
  ].filter(Boolean).join('\n');

  if (activeConn && calendarTokenOwnerId) {
    try {
      tokens = ensureValidCalendarAccessToken_(calendarTokenOwnerId);
    } catch (tokErr) {
      if (activeConn.provider === 'google' && !customMeetUrl) {
        meetStatus = existingSafeMeetUrl && sameExternalOwner ? 'ready' : 'failed';
        meetError = tokErr && tokErr.message ? String(tokErr.message) : 'Google Calendar authorization expired. Reconnect Google Calendar to generate a Google Meet link.';
        if (!existingSafeMeetUrl || !sameExternalOwner) {
          meetUrl = '';
          meetingProvider = 'google_meet_failed';
        }
      } else {
        throw tokErr;
      }
    }
  }

  if (activeConn && tokens && tokens.accessToken) {
    if (activeConn.provider === 'google') {
      // If the user clicked "Generate Google Meet Link" before confirming a new interview,
      // verify the draft event directly against Google Calendar (never trusting raw client URLs) and PATCH it.
      var verifiedDraftEventId = '';
      var verifiedDraftMeetUrl = '';
      if (!existing && pregeneratedEventId) {
        var draftEv = fetchGoogleCalendarEvent_(tokens.accessToken, pregeneratedEventId);
        if (draftEv && draftEv.id) {
          verifiedDraftEventId = String(draftEv.id);
          verifiedDraftMeetUrl = iaExtractGoogleMeetUrl_(draftEv);
          if (verifiedDraftMeetUrl && !customMeetUrl) {
            eventDescription = [
              'Candidate: ' + profile.candidateName + ' (' + normalizeEmail_(profile.email) + ')',
              'Role: ' + jobTitle + ' · ' + companyName,
              'Round: ' + roundName,
              'Interviewer: ' + interviewerName + ' (' + interviewerEmail + ')',
              'Meeting Link: ' + verifiedDraftMeetUrl,
              notes ? 'Notes: ' + notes : '',
            ].filter(Boolean).join('\n');
          }
        }
      }

      var targetGoogleEventId = sameExternalOwner ? existing.externalEventId : verifiedDraftEventId;
      var effectiveExistingMeetUrl = verifiedDraftMeetUrl || existingSafeMeetUrl;
      var hasExistingGoogleMeet = Boolean(
        (existingIsGoogleMeet && sameExternalOwner) ||
          (verifiedDraftEventId && verifiedDraftMeetUrl)
      );
      var shouldRequestGoogleMeet = !customMeetUrl && (!targetGoogleEventId || !hasExistingGoogleMeet);
      try {
        var gEvent = upsertGoogleCalendarEvent_(
          tokens.accessToken,
          targetGoogleEventId,
          {
            summary: summaryTitle,
            description: eventDescription,
            startTimeIso: startTimeIso,
            endTimeIso: endTimeIso,
            timezone: timezone,
            attendees: allAttendees,
            requestId: calendarRequestId,
            hasMeet: hasExistingGoogleMeet,
            existingMeetUrl: effectiveExistingMeetUrl,
            requestConference: shouldRequestGoogleMeet,
            sendUpdates: sendInvites ? 'all' : 'none',
          }
        );
        calendarProvider = 'google';
        organizerEmail = activeConn.accountEmail || auth.email;
        externalEventId = gEvent.eventId || externalEventId;
        calendarEventLink = iaSafeHttpUrl_(gEvent.htmlLink) || calendarEventLink;

        if (customMeetUrl) {
          meetUrl = customMeetUrl;
          meetingProvider = iaIsGoogleMeetUrl_(customMeetUrl) ? 'google_meet' : 'custom';
          meetStatus = 'ready';
          meetError = '';
        } else if (gEvent.meetUrl) {
          meetUrl = gEvent.meetUrl;
          meetingProvider = 'google_meet';
          meetStatus = 'ready';
          meetError = '';
        } else if (hasExistingGoogleMeet) {
          // Preserve existing valid Meet link when rescheduling even if Google omitted it in PATCH response
          meetUrl = effectiveExistingMeetUrl;
          meetingProvider = 'google_meet';
          meetStatus = 'ready';
          meetError = '';
        } else if (existingSafeMeetUrl && sameExternalOwner && gEvent.meetStatus !== 'failed') {
          meetUrl = existingSafeMeetUrl;
          meetingProvider = existing.meetingProvider || 'google_meet';
          meetStatus = 'ready';
          meetError = '';
        } else if (gEvent.meetStatus === 'pending') {
          meetUrl = '';
          meetingProvider = 'google_meet_pending';
          meetStatus = 'pending';
          meetError = gEvent.meetError || 'Google Meet link is still being generated by Google Calendar.';
        } else {
          meetUrl = '';
          meetingProvider = 'google_meet_failed';
          meetStatus = 'failed';
          meetError = gEvent.meetError || 'Google Calendar did not return a Google Meet link.';
        }
      } catch (gApiErr) {
        if (customMeetUrl) {
          meetUrl = customMeetUrl;
          meetingProvider = iaIsGoogleMeetUrl_(customMeetUrl) ? 'google_meet' : 'custom';
          meetStatus = 'ready';
          meetError = gApiErr && gApiErr.message ? String(gApiErr.message) : '';
        } else if (existingSafeMeetUrl && sameExternalOwner) {
          meetUrl = existingSafeMeetUrl;
          meetingProvider = existingIsGoogleMeet ? 'google_meet' : (existing.meetingProvider || 'google_meet');
          meetStatus = 'ready';
          meetError = gApiErr && gApiErr.message ? String(gApiErr.message) : '';
        } else {
          meetUrl = '';
          meetingProvider = 'google_meet_failed';
          meetStatus = 'failed';
          meetError = gApiErr && gApiErr.message ? String(gApiErr.message) : 'Google Calendar API failed while creating the Google Meet link.';
        }
      }
    } else if (activeConn.provider === 'microsoft') {
      calendarProvider = 'microsoft';
      organizerEmail = activeConn.accountEmail || auth.email;
      var mEvent = upsertMicrosoftCalendarEvent_(
        tokens.accessToken,
        sameExternalOwner ? existing.externalEventId : '',
        {
          subject: summaryTitle,
          bodyText: eventDescription,
          startTimeIso: startTimeIso,
          endTimeIso: endTimeIso,
          timezone: timezone,
          attendees: allAttendees,
        }
      );
      externalEventId = mEvent.eventId || externalEventId;
      calendarEventLink = iaSafeHttpUrl_(mEvent.webLink) || calendarEventLink;
      var safeMsUrl = iaSafeHttpUrl_(mEvent.meetUrl);
      if (safeMsUrl && !customMeetUrl) {
        meetUrl = safeMsUrl;
        meetingProvider = 'microsoft_teams';
        meetStatus = 'ready';
        meetError = '';
      }
    }
  }

    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    var icsUid = existing && existing.icsUid ? existing.icsUid : ('ta360-' + generateTrackerId_('ICS').toLowerCase() + '@credenceta360');

    var record = {
      scheduleId: scheduleIdCandidate,
      submissionId: profile.submissionId,
      requirementId: profile.requirementId,
      recruiterId: profile.recruiterId,
      candidateName: profile.candidateName,
      candidateEmail: normalizeEmail_(profile.email),
      candidatePhone: profile.mobile,
      roundName: roundName,
      roundNumber: roundNumber,
      startTimeIso: startTimeIso,
      endTimeIso: endTimeIso,
      timezone: timezone,
      calendarProvider: calendarProvider,
      organizerEmail: organizerEmail,
      interviewerName: interviewerName,
      interviewerEmail: interviewerEmail,
      attendeeEmails: extraAttendees.join(', '),
      externalEventId: externalEventId,
      calendarEventLink: calendarEventLink,
      meetingProvider: meetingProvider,
      meetUrl: meetUrl,
      meetStatus: meetStatus,
      meetError: meetError,
      scheduleStatus: existing ? 'Rescheduled' : 'Scheduled',
      inviteSentAt: '',
      icsUid: icsUid,
      icsSequence: nextSeq,
      notes: notes,
      linkedInterviewId: existing ? existing.linkedInterviewId : '',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      updatedBy: actor,
      companyId: existing ? existing.companyId || profileCompanyId : profileCompanyId,
    };

  // Dispatch invite email outside the global ScriptLock
  var inviteDelivery = null;
  if (sendInvites) {
    inviteDelivery = sendUniversalIcsInvitationEmail_(record, jobTitle, companyName, allAttendees, 'REQUEST');
    if (inviteDelivery.sent) {
      record.inviteSentAt = now;
    }
  }

  // Acquire brief lock strictly for sheet persistence
  var writeLock = LockService.getScriptLock();
  writeLock.waitLock(15000);
  try {
    // Sync summary row in Interviews sheet cleanly inside lock without altering OO_HEADERS
    record.linkedInterviewId = syncScheduleToOoInterviews_(ss, profile, record, auth);

    if (sendInvites && inviteDelivery) {
      logInterviewInviteDelivery_(ss, profile, record, inviteDelivery, 'REQUEST', actor);
    }

    if (existing) {
      var rowNum = findIaRowById_(schedSheet, record.scheduleId);
      if (rowNum !== -1) {
        schedSheet.getRange(rowNum, 1, 1, IA_HEADERS.SCHEDULES.length).setValues([iaScheduleToRow_(record)]);
      } else {
        schedSheet.appendRow(iaScheduleToRow_(record));
      }
    } else {
      schedSheet.appendRow(iaScheduleToRow_(record));
    }

    if (idemCacheKey && typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
      try {
        CacheService.getScriptCache().put(idemCacheKey, record.scheduleId, 3600);
      } catch (idemSaveErr) {
        // Non-blocking cache write
      }
    }

    // Update Profile_Submissions interviewStatus smoothly
    if (typeof syncProfileStageFromWorkflow_ === 'function') {
      syncProfileStageFromWorkflow_(ss, profile, {
        interviewStatus: 'Scheduled',
        notes: (isReschedule ? 'Interview rescheduled: ' : 'Interview scheduled: ') + roundName,
      }, auth);
    }
  } finally {
    writeLock.releaseLock();
  }

  // Trigger deduplicated automated follow-up outside the ScriptLock
  triggerInterviewAutomationStageHook_(
    ss,
    profile.submissionId,
    'Interview Scheduling',
    record.scheduleId + '-v' + String(record.icsSequence),
    actor,
    record
  );

  return {
    schedule: record,
    inviteDelivery: inviteDelivery,
    meetStatus: meetStatus,
    meetError: meetError,
  };
}

function handleIaCancelSchedule_(body, auth) {
  var scheduleId = String((body && body.scheduleId) || '').trim();
  var reason = iaCleanText_(body && body.reason, 400) || 'Interview cancelled by recruiting team.';
  if (!scheduleId) {
    throw trackerError_('VALIDATION_ERROR', 'scheduleId is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var schedSheet = null;
    var target = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupInterviewAutomationSheets_(candSs);
      var candSheet = candSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES);
      var rows = readIaScheduleRows_(candSheet);
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].scheduleId === scheduleId) {
          ss = candSs;
          schedSheet = candSheet;
          target = rows[i];
          break;
        }
      }
      if (target) break;
    }
    if (!target || !schedSheet) throw trackerError_('NOT_FOUND', 'Interview schedule not found: ' + scheduleId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, target.companyId, 'Interview schedule');
    }
    var isCancelRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    if (isCancelRecruiter && target.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only cancel interviews for your own candidates.');
    }

    if (target.externalEventId && (target.calendarProvider === 'google' || target.calendarProvider === 'microsoft')) {
      var cancelResolved = iaResolveScheduleCalendarConnection_(masterSs, auth.userId, target);
      var cancelConn = cancelResolved.connection;
      var ownsExternalEvent =
        Boolean(cancelConn && cancelResolved.tokenOwnerUserId) &&
        cancelConn.provider === target.calendarProvider &&
        normalizeEmail_(cancelConn.accountEmail || auth.email) === normalizeEmail_(target.organizerEmail);
      if (ownsExternalEvent) {
        try {
          var tokens = ensureValidCalendarAccessToken_(cancelResolved.tokenOwnerUserId);
          if (tokens && tokens.accessToken) {
            if (target.calendarProvider === 'google') {
              deleteGoogleCalendarEvent_(tokens.accessToken, target.externalEventId);
            } else if (target.calendarProvider === 'microsoft') {
              deleteMicrosoftCalendarEvent_(tokens.accessToken, target.externalEventId);
            }
          }
        } catch (delErr) {
          // Proceed with TA360 cancellation + ICS METHOD:CANCEL notice even if remote token expired or event was removed
        }
      }
    }

    var now = new Date().toISOString();
    target.scheduleStatus = 'Cancelled';
    target.icsSequence = Math.max(0, Number(target.icsSequence || 0)) + 1;
    target.notes = [target.notes, 'Cancellation reason: ' + reason].filter(Boolean).join('\n');
    target.updatedAt = now;
    target.updatedBy = formatActorLabel_(auth);

    var rowNum = findIaRowById_(schedSheet, target.scheduleId);
    if (rowNum !== -1) {
      schedSheet.getRange(rowNum, 1, 1, IA_HEADERS.SCHEDULES.length).setValues([iaScheduleToRow_(target)]);
    }

    var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
    var reqs = readRequirementsRows_(reqSheet);
    var reqObj = findRequirementById_(reqs, target.requirementId);
    var jobTitle = reqObj ? reqObj.jobTitle : target.requirementId;
    var companyName = (reqObj && reqObj.companyName) || getIaCompanyName_(ss, target.companyId);
    var allAttendees = dedupeEmails_(
      [target.candidateEmail, target.interviewerEmail].concat(parseEmailList_(target.attendeeEmails))
    );
    var cancelInviteDelivery = sendUniversalIcsInvitationEmail_(target, jobTitle, companyName, allAttendees, 'CANCEL', reason);
    try {
      var pSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var pRows = readProfileSubmissionRows_(pSheet);
      var pIdx = findProfileIndexById_(pRows, target.submissionId);
      if (pIdx !== -1) {
        logInterviewInviteDelivery_(ss, pRows[pIdx], target, cancelInviteDelivery, 'CANCEL', formatActorLabel_(auth));
      }
    } catch (logErr) {
      // Do not fail cancellation if delivery log lookup fails
    }

    return { schedule: target, inviteDelivery: cancelInviteDelivery };
  } finally {
    lock.releaseLock();
  }
}

function handleIaCompleteSchedule_(body, auth) {
  var scheduleId = String((body && body.scheduleId) || '').trim();
  if (!scheduleId) throw trackerError_('VALIDATION_ERROR', 'scheduleId is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var schedSheet = null;
    var target = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupInterviewAutomationSheets_(candSs);
      var candSheet = candSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES);
      var rows = readIaScheduleRows_(candSheet);
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].scheduleId === scheduleId) {
          ss = candSs;
          schedSheet = candSheet;
          target = rows[i];
          break;
        }
      }
      if (target) break;
    }
    if (!target || !schedSheet) throw trackerError_('NOT_FOUND', 'Interview schedule not found.');
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, target.companyId, 'Interview schedule');
    }
    var isCompleteRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    if (isCompleteRecruiter && target.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only update interviews for your own candidates.');
    }

    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    target.scheduleStatus = 'Completed';
    target.updatedAt = now;
    target.updatedBy = actor;

    var rowNum = findIaRowById_(schedSheet, target.scheduleId);
    if (rowNum !== -1) {
      schedSheet.getRange(rowNum, 1, 1, IA_HEADERS.SCHEDULES.length).setValues([iaScheduleToRow_(target)]);
    }

    // Also update linked row in OffersOnboarding Interviews sheet if feedback/result provided
    if (typeof handleOoUpsertInterview_ === 'function') {
      try {
        var ooRes = handleOoUpsertInterview_({
          interviewId: target.linkedInterviewId || undefined,
          submissionId: target.submissionId,
          interviewRound: target.roundName,
          interviewDate: iaFormatDateKeyInTimeZone_(target.startTimeIso, target.timezone) || now.slice(0, 10),
          interviewer: target.interviewerName,
          interviewFeedback: iaCleanMultiline_(body.interviewFeedback, 2000),
          interviewResult: body.interviewResult || 'Pending',
          overallSelectionStatus: body.overallSelectionStatus || 'Pending',
        }, auth);
        if (ooRes && ooRes.interview && ooRes.interview.interviewId && !target.linkedInterviewId) {
          target.linkedInterviewId = ooRes.interview.interviewId;
          if (rowNum !== -1) {
            schedSheet.getRange(rowNum, 1, 1, IA_HEADERS.SCHEDULES.length).setValues([iaScheduleToRow_(target)]);
          }
        }
      } catch (ooErr) {
        // Do not fail completion if OO sync encounters validation mismatch
      }
    }

    triggerInterviewAutomationStageHook_(
      ss,
      target.submissionId,
      'Interview Completion',
      target.scheduleId,
      actor,
      target
    );

    return { schedule: target };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*              Google Calendar, Microsoft Graph & Universal ICS              */
/* -------------------------------------------------------------------------- */

function iaExtractGoogleMeetUrl_(ev) {
  if (!ev || typeof ev !== 'object') return '';
  var hangout = iaSafeHttpUrl_(ev.hangoutLink);
  if (hangout) return hangout;
  if (ev.conferenceData && Array.isArray(ev.conferenceData.entryPoints)) {
    for (var i = 0; i < ev.conferenceData.entryPoints.length; i++) {
      var ep = ev.conferenceData.entryPoints[i];
      if (ep && ep.entryPointType === 'video' && ep.uri) {
        var safeEp = iaSafeHttpUrl_(ep.uri);
        if (safeEp) return safeEp;
      }
    }
  }
  return '';
}

function fetchGoogleCalendarEvent_(accessToken, eventId) {
  if (!eventId) return null;
  var resp = UrlFetchApp.fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events/' + encodeURIComponent(eventId) + '?conferenceDataVersion=1',
    {
      method: 'get',
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + accessToken },
    }
  );
  if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) {
    return null;
  }
  try {
    return JSON.parse(resp.getContentText());
  } catch (ignoreParse) {
    return null;
  }
}

/**
 * Generates (or checks/preserves) a real Google Meet link through the connected
 * master Google Calendar (or falls back to the caller's connected Google Calendar
 * if no master calendar is linked). Never invents fake Meet URLs.
 */
function handleIaGenerateMeetLink_(body, auth) {
  var scheduleId = String((body && body.scheduleId) || '').trim();
  var submissionId = String((body && body.submissionId) || '').trim();
  var pendingEventId = String((body && body.existingEventId) || '').trim();
  var roundName = String((body && body.roundName) || 'Interview').trim().slice(0, 120);
  var startTimeIso = String((body && body.startTimeIso) || '').trim();
  var endTimeIso = String((body && body.endTimeIso) || '').trim();
  var timezone = iaResolveTimeZone_((body && body.timezone) || 'Asia/Kolkata');

  if (!scheduleId && !submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'Select a candidate before generating a Google Meet link.');
  }

  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };

  var existing = null;
  var resolvedSs = masterSs;
  var resolvedProfile = null;

  if (scheduleId) {
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupInterviewAutomationSheets_(candSs);
      var candRows = readIaScheduleRows_(candSs.getSheetByName(IA_SHEET_NAMES.SCHEDULES));
      for (var i = 0; i < candRows.length; i++) {
        if (candRows[i].scheduleId === scheduleId) {
          existing = candRows[i];
          resolvedSs = candSs;
          break;
        }
      }
      if (existing) break;
    }
    if (!existing) {
      throw trackerError_('NOT_FOUND', 'Interview schedule not found: ' + scheduleId);
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, existing.companyId, 'Interview schedule');
    }
    var isRec = typeof isRecruiterRole_ === 'function' ? isRecruiterRole_(auth.role) : auth.role === 'RECRUITER';
    if (isRec && existing.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only manage Google Meet links for your own interviews.');
    }
    if (existing.scheduleStatus === 'Cancelled') {
      throw trackerError_('VALIDATION_ERROR', 'Cannot generate a Google Meet link for a cancelled interview.');
    }
    submissionId = existing.submissionId;
    var existProfSheet = ensureTrackerSheet_(resolvedSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var existProfs = readProfileSubmissionRows_(existProfSheet);
    var epIdx = findProfileIndexById_(existProfs, submissionId);
    if (epIdx !== -1) resolvedProfile = existProfs[epIdx];
  } else {
    for (var pi = 0; pi < scopeInfo.spreadsheets.length; pi++) {
      var pCandSs = scopeInfo.spreadsheets[pi];
      setupInterviewAutomationSheets_(pCandSs);
      var pSheet = ensureTrackerSheet_(pCandSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var pRows = readProfileSubmissionRows_(pSheet);
      var foundIdx = findProfileIndexById_(pRows, submissionId);
      if (foundIdx !== -1) {
        resolvedSs = pCandSs;
        resolvedProfile = pRows[foundIdx];
        break;
      }
    }
    if (!resolvedProfile) {
      throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
    }
    var profCid = String(resolvedProfile.companyId || '').trim() || iaLegacyCompanyFallback_();
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, profCid, 'Candidate profile');
    }
    var isSchedRec = typeof isRecruiterRole_ === 'function' ? isRecruiterRole_(auth.role) : auth.role === 'RECRUITER';
    if (isSchedRec && resolvedProfile.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only generate Google Meet links for your own candidates.');
    }
  }

  // If existing interview already has a valid Google Meet link, preserve and return it immediately
  var existingSafeMeetUrl = existing ? iaSafeHttpUrl_(existing.meetUrl) : '';
  if (
    existingSafeMeetUrl &&
    (existing.meetingProvider === 'google_meet' || iaIsGoogleMeetUrl_(existingSafeMeetUrl))
  ) {
    var existingOrgLabel = iaMaskEmailIfExternal_(auth, existing.companyId, existing.organizerEmail) || 'Connected Master Google Calendar';
    return {
      meetUrl: existingSafeMeetUrl,
      meetStatus: 'ready',
      meetError: '',
      externalEventId: existing.externalEventId || '',
      calendarEventLink: iaSafeHttpUrl_(existing.calendarEventLink),
      calendarProvider: existing.calendarProvider || 'google',
      organizerLabel: existingOrgLabel,
      usedMasterCalendar: false,
      preserved: true,
      schedule: existing,
    };
  }

  // Prefer the connected master Google Calendar; fall back to caller's Google Calendar or existing event owner
  var masterConn = iaGetMasterGoogleCalendarConnection_(masterSs);
  var personalConn = getUserActiveCalendarConnection_(masterSs, auth.userId);
  var targetConn = null;
  var usedMasterCalendar = false;

  if (existing && existing.externalEventId && existing.calendarProvider === 'google' && existing.organizerEmail) {
    var exOrg = normalizeEmail_(existing.organizerEmail);
    if (masterConn && normalizeEmail_(masterConn.accountEmail) === exOrg) {
      targetConn = masterConn;
      usedMasterCalendar = true;
    } else if (personalConn && personalConn.provider === 'google' && normalizeEmail_(personalConn.accountEmail) === exOrg) {
      targetConn = personalConn;
      usedMasterCalendar = false;
    }
  }
  if (!targetConn) {
    if (masterConn) {
      targetConn = masterConn;
      usedMasterCalendar = true;
    } else if (personalConn && personalConn.provider === 'google') {
      targetConn = personalConn;
      usedMasterCalendar = false;
    }
  }

  if (!targetConn) {
    return {
      meetUrl: '',
      meetStatus: 'failed',
      meetError: 'No master Google Calendar is connected. Connect Google Calendar first to generate a real Google Meet link.',
      externalEventId: '',
      calendarEventLink: '',
      calendarProvider: 'ics_email',
      organizerLabel: '',
      usedMasterCalendar: false,
      preserved: false,
    };
  }

  var organizerLabel = usedMasterCalendar
    ? (iaMaskEmailIfExternal_(auth, targetConn.companyId, targetConn.accountEmail) || 'Connected Master Google Calendar')
    : (targetConn.accountEmail || auth.email);

  var tokens;
  try {
    tokens = ensureValidCalendarAccessToken_(targetConn.userId);
  } catch (tokErr) {
    var tokMsg = tokErr && tokErr.message
      ? String(tokErr.message)
      : 'Google Calendar authorization expired. Reconnect Google Calendar to generate a Google Meet link.';
    return {
      meetUrl: '',
      meetStatus: 'failed',
      meetError: tokMsg,
      externalEventId: existing ? (existing.externalEventId || '') : '',
      calendarEventLink: existing ? iaSafeHttpUrl_(existing.calendarEventLink) : '',
      calendarProvider: 'google',
      organizerLabel: organizerLabel,
      usedMasterCalendar: usedMasterCalendar,
      preserved: false,
    };
  }

  if (!tokens || !tokens.accessToken) {
    return {
      meetUrl: '',
      meetStatus: 'failed',
      meetError: 'Google Calendar access token is unavailable. Reconnect Google Calendar and retry.',
      externalEventId: '',
      calendarEventLink: '',
      calendarProvider: 'google',
      organizerLabel: organizerLabel,
      usedMasterCalendar: usedMasterCalendar,
      preserved: false,
    };
  }

  var sameExistingGoogleEvent = Boolean(
    existing &&
      existing.externalEventId &&
      existing.calendarProvider === 'google' &&
      normalizeEmail_(existing.organizerEmail) === normalizeEmail_(targetConn.accountEmail)
  );
  var eventIdToReuse = sameExistingGoogleEvent ? existing.externalEventId : pendingEventId;

  // If retrying a pending Meet generation on the same draft event, poll Google Calendar first
  if (eventIdToReuse) {
    var checkedEv = fetchGoogleCalendarEvent_(tokens.accessToken, eventIdToReuse);
    if (checkedEv) {
      var checkedMeetUrl = iaExtractGoogleMeetUrl_(checkedEv);
      var checkedCode =
        checkedEv.conferenceData &&
        checkedEv.conferenceData.createStatus &&
        checkedEv.conferenceData.createStatus.statusCode
          ? String(checkedEv.conferenceData.createStatus.statusCode).toLowerCase()
          : '';
      if (checkedMeetUrl) {
        var readyUpdated = existing
          ? persistGeneratedMeetToSchedule_(resolvedSs, existing, {
              meetUrl: checkedMeetUrl,
              meetStatus: 'ready',
              meetError: '',
              meetingProvider: 'google_meet',
              externalEventId: checkedEv.id || eventIdToReuse,
              calendarEventLink: iaSafeHttpUrl_(checkedEv.htmlLink) || iaSafeHttpUrl_(existing.calendarEventLink),
              calendarProvider: 'google',
              organizerEmail: targetConn.accountEmail || existing.organizerEmail,
            }, auth)
          : null;
        return {
          meetUrl: checkedMeetUrl,
          meetStatus: 'ready',
          meetError: '',
          externalEventId: checkedEv.id || eventIdToReuse,
          calendarEventLink: iaSafeHttpUrl_(checkedEv.htmlLink),
          calendarProvider: 'google',
          organizerLabel: organizerLabel,
          usedMasterCalendar: usedMasterCalendar,
          preserved: false,
          schedule: readyUpdated || undefined,
        };
      }
      if (checkedCode === 'pending') {
        return {
          meetUrl: '',
          meetStatus: 'pending',
          meetError: 'Google Meet link generation is still pending in Google Calendar. Click Generate Google Meet Link again shortly to check status.',
          externalEventId: checkedEv.id || eventIdToReuse,
          calendarEventLink: iaSafeHttpUrl_(checkedEv.htmlLink),
          calendarProvider: 'google',
          organizerLabel: organizerLabel,
          usedMasterCalendar: usedMasterCalendar,
          preserved: false,
        };
      }
    }
  }

  var hasValidStart = Boolean(startTimeIso && !isNaN(Date.parse(startTimeIso)));
  var existingHasValidStart = Boolean(existing && existing.startTimeIso && !isNaN(Date.parse(existing.startTimeIso)));
  var safeStart = hasValidStart
    ? startTimeIso
    : (existingHasValidStart
        ? existing.startTimeIso
        : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
  var safeStartMs = Date.parse(safeStart);
  var hasValidEnd = Boolean(endTimeIso && !isNaN(Date.parse(endTimeIso)) && Date.parse(endTimeIso) > safeStartMs);
  var existingHasValidEnd = Boolean(existing && existing.endTimeIso && !isNaN(Date.parse(existing.endTimeIso)) && Date.parse(existing.endTimeIso) > safeStartMs);
  var safeEnd = hasValidEnd
    ? endTimeIso
    : (existingHasValidEnd
        ? existing.endTimeIso
        : new Date(safeStartMs + 45 * 60 * 1000).toISOString());

  var candName = existing ? existing.candidateName : (resolvedProfile ? resolvedProfile.candidateName : 'Candidate');
  var summary = 'Interview: ' + candName + ' — ' + roundName;
  var requestId = 'ta360-gen-' + (scheduleId || submissionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) + '-' + String(Date.now());

  try {
    var gEvent = upsertGoogleCalendarEvent_(tokens.accessToken, eventIdToReuse || '', {
      summary: summary,
      description: 'Draft interview calendar event created to generate Google Meet link. Final details and invitations will be sent on Confirm & Notify.',
      startTimeIso: safeStart,
      endTimeIso: safeEnd,
      timezone: timezone,
      attendees: [],
      requestId: requestId,
      hasMeet: false,
      requestConference: true,
      sendUpdates: 'none',
    });

    var updatedSchedule = null;
    if (existing) {
      updatedSchedule = persistGeneratedMeetToSchedule_(resolvedSs, existing, {
        meetUrl: gEvent.meetUrl || '',
        meetStatus: gEvent.meetStatus,
        meetError: gEvent.meetError || '',
        meetingProvider: gEvent.meetUrl
          ? 'google_meet'
          : gEvent.meetStatus === 'pending'
            ? 'google_meet_pending'
            : 'google_meet_failed',
        externalEventId: gEvent.eventId || eventIdToReuse || '',
        calendarEventLink: iaSafeHttpUrl_(gEvent.htmlLink) || iaSafeHttpUrl_(existing.calendarEventLink),
        calendarProvider: 'google',
        organizerEmail: targetConn.accountEmail || existing.organizerEmail,
      }, auth);
    }

    return {
      meetUrl: gEvent.meetUrl || '',
      meetStatus: gEvent.meetStatus,
      meetError: gEvent.meetError || '',
      externalEventId: gEvent.eventId || eventIdToReuse || '',
      calendarEventLink: iaSafeHttpUrl_(gEvent.htmlLink),
      calendarProvider: 'google',
      organizerLabel: organizerLabel,
      usedMasterCalendar: usedMasterCalendar,
      preserved: false,
      schedule: updatedSchedule || undefined,
    };
  } catch (genErr) {
    var errMsg = genErr && genErr.message
      ? String(genErr.message)
      : 'Google Calendar API failed while generating the Google Meet link.';
    if (existing) {
      persistGeneratedMeetToSchedule_(resolvedSs, existing, {
        meetUrl: '',
        meetStatus: 'failed',
        meetError: errMsg,
        meetingProvider: 'google_meet_failed',
        externalEventId: existing.externalEventId || '',
        calendarEventLink: iaSafeHttpUrl_(existing.calendarEventLink),
        calendarProvider: existing.calendarProvider || 'google',
        organizerEmail: existing.organizerEmail || '',
      }, auth);
    }
    return {
      meetUrl: '',
      meetStatus: 'failed',
      meetError: errMsg,
      externalEventId: eventIdToReuse || '',
      calendarEventLink: '',
      calendarProvider: 'google',
      organizerLabel: organizerLabel,
      usedMasterCalendar: usedMasterCalendar,
      preserved: false,
    };
  }
}

function persistGeneratedMeetToSchedule_(ss, existing, patch, auth) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var schedSheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.SCHEDULES, IA_HEADERS.SCHEDULES);
    var now = new Date().toISOString();
    var updated = {
      scheduleId: existing.scheduleId,
      submissionId: existing.submissionId,
      requirementId: existing.requirementId,
      recruiterId: existing.recruiterId,
      candidateName: existing.candidateName,
      candidateEmail: existing.candidateEmail,
      candidatePhone: existing.candidatePhone,
      roundName: existing.roundName,
      roundNumber: existing.roundNumber,
      startTimeIso: existing.startTimeIso,
      endTimeIso: existing.endTimeIso,
      timezone: existing.timezone,
      calendarProvider: patch.calendarProvider || existing.calendarProvider,
      organizerEmail: patch.organizerEmail || existing.organizerEmail,
      interviewerName: existing.interviewerName,
      interviewerEmail: existing.interviewerEmail,
      attendeeEmails: existing.attendeeEmails,
      externalEventId: patch.externalEventId !== undefined ? patch.externalEventId : existing.externalEventId,
      calendarEventLink: patch.calendarEventLink !== undefined ? patch.calendarEventLink : existing.calendarEventLink,
      meetingProvider: patch.meetingProvider || existing.meetingProvider,
      meetUrl: patch.meetUrl !== undefined ? patch.meetUrl : existing.meetUrl,
      meetStatus: patch.meetStatus || existing.meetStatus,
      meetError: patch.meetError !== undefined ? patch.meetError : existing.meetError,
      scheduleStatus: existing.scheduleStatus,
      inviteSentAt: existing.inviteSentAt,
      icsUid: existing.icsUid,
      icsSequence: existing.icsSequence,
      notes: existing.notes,
      linkedInterviewId: existing.linkedInterviewId,
      createdAt: existing.createdAt,
      updatedAt: now,
      updatedBy: formatActorLabel_(auth),
      companyId: existing.companyId,
    };
    var rowNum = findIaRowById_(schedSheet, existing.scheduleId);
    if (rowNum !== -1) {
      schedSheet.getRange(rowNum, 1, 1, IA_HEADERS.SCHEDULES.length).setValues([iaScheduleToRow_(updated)]);
    }
    return updated;
  } finally {
    lock.releaseLock();
  }
}

function upsertGoogleCalendarEvent_(accessToken, existingEventId, details) {
  var isPatch = Boolean(existingEventId);
  var sendUpdates = details && details.sendUpdates ? String(details.sendUpdates) : 'all';
  if (sendUpdates !== 'none' && sendUpdates !== 'externalOnly' && sendUpdates !== 'all') {
    sendUpdates = 'all';
  }
  var url = isPatch
    ? 'https://www.googleapis.com/calendar/v3/calendars/primary/events/' + encodeURIComponent(existingEventId) + '?conferenceDataVersion=1&sendUpdates=' + sendUpdates
    : 'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=' + sendUpdates;

  var tz = iaResolveTimeZone_(details.timezone);
  var payload = {
    summary: details.summary,
    description: details.description,
    start: { dateTime: iaFormatWallClockDateTime_(details.startTimeIso, tz), timeZone: tz },
    end: { dateTime: iaFormatWallClockDateTime_(details.endTimeIso, tz), timeZone: tz },
    attendees: (details.attendees || []).map(function (email) {
      return { email: email };
    }),
  };

  if (!isPatch || details.requestConference || !details.hasMeet) {
    payload.conferenceData = {
      createRequest: {
        requestId: details.requestId || ('req-' + Date.now()),
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  var resp = UrlFetchApp.fetch(url, {
    method: isPatch ? 'patch' : 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + accessToken },
    payload: JSON.stringify(payload),
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText();
  if (code < 200 || code >= 300) {
    var apiErrMsg = '';
    try {
      var parsedErr = JSON.parse(text);
      apiErrMsg = String((parsedErr && parsedErr.error && parsedErr.error.message) || '').trim();
    } catch (ignoreApiErr) {}
    if (code === 401) {
      throw trackerError_(
        'OAUTH_RECONNECT_REQUIRED',
        'Google Calendar authorization expired or was revoked (HTTP 401). Reconnect Google Calendar to generate Google Meet links.'
      );
    }
    if (code === 403) {
      throw trackerError_(
        'CALENDAR_PERMISSION_DENIED',
        'Google Calendar denied access (HTTP 403' + (apiErrMsg ? ': ' + apiErrMsg : '') + '). Verify Calendar Events scope and Google Meet availability on the connected account.'
      );
    }
    throw trackerError_(
      'CALENDAR_API_ERROR',
      'Google Calendar API failed (' + code + '): ' + (apiErrMsg || text).slice(0, 200)
    );
  }

  var ev = JSON.parse(text);
  var eventId = ev.id || existingEventId;
  var meetUrl = iaExtractGoogleMeetUrl_(ev);
  var createStatusCode =
    ev.conferenceData &&
    ev.conferenceData.createStatus &&
    ev.conferenceData.createStatus.statusCode
      ? String(ev.conferenceData.createStatus.statusCode).toLowerCase()
      : '';

  // Poll when conference creation is pending OR when PATCH omitted the existing Meet link
  if (!meetUrl && eventId && (createStatusCode === 'pending' || (isPatch && details.hasMeet))) {
    var maxPolls = createStatusCode === 'pending' ? 2 : 1;
    for (var pollIdx = 0; pollIdx < maxPolls && !meetUrl; pollIdx++) {
      if (pollIdx > 0 && typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function') {
        try {
          Utilities.sleep(350);
        } catch (ignoreSleep) {}
      }
      var refreshed = fetchGoogleCalendarEvent_(accessToken, eventId);
      if (refreshed) {
        ev = refreshed;
        meetUrl = iaExtractGoogleMeetUrl_(ev);
        createStatusCode =
          ev.conferenceData &&
          ev.conferenceData.createStatus &&
          ev.conferenceData.createStatus.statusCode
            ? String(ev.conferenceData.createStatus.statusCode).toLowerCase()
            : createStatusCode;
      }
      if (createStatusCode && createStatusCode !== 'pending') break;
    }
  }

  if (!meetUrl && isPatch && details.hasMeet && details.existingMeetUrl) {
    meetUrl = iaSafeHttpUrl_(details.existingMeetUrl);
  }

  var meetStatus = 'ready';
  var meetError = '';
  if (!meetUrl) {
    if (createStatusCode === 'pending') {
      meetStatus = 'pending';
      meetError = 'Google Meet link generation is still pending in Google Calendar. Refresh or reschedule shortly.';
    } else if (createStatusCode === 'failure') {
      meetStatus = 'failed';
      meetError = 'Google Calendar failed to create a Google Meet link for this event.';
    } else {
      meetStatus = 'failed';
      meetError = 'Google Calendar created the event without returning a Google Meet link.';
    }
  }

  return {
    eventId: eventId,
    htmlLink: iaSafeHttpUrl_(ev.htmlLink),
    meetUrl: meetUrl,
    meetStatus: meetStatus,
    meetError: meetError,
  };
}

function deleteGoogleCalendarEvent_(accessToken, eventId) {
  UrlFetchApp.fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events/' + encodeURIComponent(eventId) + '?sendUpdates=all',
    {
      method: 'delete',
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + accessToken },
    }
  );
}

function upsertMicrosoftCalendarEvent_(accessToken, existingEventId, details) {
  var isPatch = Boolean(existingEventId);
  var url = isPatch
    ? 'https://graph.microsoft.com/v1.0/me/events/' + encodeURIComponent(existingEventId)
    : 'https://graph.microsoft.com/v1.0/me/events';

  var tz = iaResolveTimeZone_(details.timezone);
  var payload = {
    subject: details.subject,
    body: {
      contentType: 'Text',
      content: details.bodyText,
    },
    start: {
      dateTime: iaFormatWallClockDateTime_(details.startTimeIso, tz),
      timeZone: tz,
    },
    end: {
      dateTime: iaFormatWallClockDateTime_(details.endTimeIso, tz),
      timeZone: tz,
    },
    attendees: details.attendees.map(function (email) {
      return { emailAddress: { address: email }, type: 'required' };
    }),
    isOnlineMeeting: true,
    onlineMeetingProvider: 'teamsForBusiness',
  };

  var resp = UrlFetchApp.fetch(url, {
    method: isPatch ? 'patch' : 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + accessToken },
    payload: JSON.stringify(payload),
  });

  var code = resp.getResponseCode();
  var text = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw trackerError_('CALENDAR_API_ERROR', 'Microsoft Outlook Calendar API failed (' + code + '): ' + text.slice(0, 200));
  }

  var ev = JSON.parse(text);
  return {
    eventId: ev.id || existingEventId,
    webLink: ev.webLink || '',
    meetUrl: (ev.onlineMeeting && ev.onlineMeeting.joinUrl) || ev.onlineMeetingUrl || '',
  };
}

function deleteMicrosoftCalendarEvent_(accessToken, eventId) {
  UrlFetchApp.fetch(
    'https://graph.microsoft.com/v1.0/me/events/' + encodeURIComponent(eventId),
    {
      method: 'delete',
      muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + accessToken },
    }
  );
}

function syncScheduleToOoInterviews_(ss, profile, scheduleRecord, auth) {
  if (typeof setupOffersOnboardingSheets_ !== 'function' || typeof OO_SHEET_NAMES === 'undefined') {
    return '';
  }
  try {
    setupOffersOnboardingSheets_(ss);
    var ooSheet = ss.getSheetByName(OO_SHEET_NAMES.INTERVIEWS);
    if (!ooSheet) return '';
    var rows = readOoInterviewRows_(ooSheet);
    var existing = null;
    if (scheduleRecord.linkedInterviewId) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].interviewId === scheduleRecord.linkedInterviewId) {
          existing = rows[i];
          break;
        }
      }
    }
    var now = new Date().toISOString();
    var rec = {
      interviewId: existing ? existing.interviewId : generateTrackerId_('INT'),
      submissionId: profile.submissionId,
      requirementId: profile.requirementId,
      recruiterId: profile.recruiterId,
      interviewRound: scheduleRecord.roundName,
      interviewDate: iaFormatDateKeyInTimeZone_(scheduleRecord.startTimeIso, scheduleRecord.timezone) || now.slice(0, 10),
      interviewer: scheduleRecord.interviewerName,
      interviewFeedback: existing ? existing.interviewFeedback : '',
      interviewResult: existing ? existing.interviewResult : 'Pending',
      overallSelectionStatus: existing ? existing.overallSelectionStatus : 'Pending',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      updatedBy: formatActorLabel_(auth),
      companyId: scheduleRecord.companyId || profile.companyId || '',
    };
    if (existing) {
      var rowNum = findOoRowNumberById_(ooSheet, rec.interviewId);
      if (rowNum !== -1) {
        ooSheet.getRange(rowNum, 1, 1, OO_HEADERS.INTERVIEWS.length).setValues([ooInterviewToRow_(rec)]);
      }
    } else {
      ooSheet.appendRow(ooInterviewToRow_(rec));
    }
    return rec.interviewId;
  } catch (err) {
    return '';
  }
}

function formatIcsUtcStamp_(isoStr) {
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) d = new Date();
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

function escapeIcsText_(val) {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function buildIcsCalendarContent_(schedule, jobTitle, companyName, attendees, method, cancelReason) {
  var isCancel = method === 'CANCEL';
  var safeMeetUrl = iaSafeHttpUrl_(schedule.meetUrl);
  var lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Credence TA360//Interview Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:' + (isCancel ? 'CANCEL' : 'REQUEST'),
    'BEGIN:VEVENT',
    'UID:' + schedule.icsUid,
    'SEQUENCE:' + String(schedule.icsSequence || 0),
    'DTSTAMP:' + formatIcsUtcStamp_(new Date().toISOString()),
    'DTSTART:' + formatIcsUtcStamp_(schedule.startTimeIso),
    'DTEND:' + formatIcsUtcStamp_(schedule.endTimeIso),
    'SUMMARY:' + escapeIcsText_((isCancel ? 'Cancelled: ' : '') + 'Interview — ' + schedule.candidateName + ' (' + schedule.roundName + ' · ' + jobTitle + ')'),
    'ORGANIZER;CN=' + escapeIcsText_(companyName + ' Recruiting') + ':mailto:' + schedule.organizerEmail,
    'STATUS:' + (isCancel ? 'CANCELLED' : 'CONFIRMED'),
    'LOCATION:' + escapeIcsText_(safeMeetUrl || 'Online / Video Interview'),
    'DESCRIPTION:' + escapeIcsText_([
      isCancel ? 'CANCELLED: ' + (cancelReason || 'Interview cancelled.') : '',
      'Role: ' + jobTitle + ' (' + companyName + ')',
      'Round: ' + schedule.roundName,
      'Candidate: ' + schedule.candidateName,
      'Interviewer: ' + schedule.interviewerName + ' (' + schedule.interviewerEmail + ')',
      safeMeetUrl ? 'Join Meeting: ' + safeMeetUrl : '',
      schedule.notes ? 'Notes: ' + schedule.notes : '',
    ].filter(Boolean).join('\n')),
  ];

  for (var i = 0; i < attendees.length; i++) {
    lines.push('ATTENDEE;RSVP=TRUE:mailto:' + attendees[i]);
  }
  lines.push('END:VEVENT');
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function iaIsGoogleMeetUrl_(url) {
  return /^https:\/\/meet\.google\.com\//i.test(String(url || '').trim());
}

function iaMeetingProviderLabel_(provider, meetUrl) {
  if (provider === 'google_meet' || iaIsGoogleMeetUrl_(meetUrl)) return 'Google Meet';
  if (provider === 'google_meet_pending') return 'Google Meet (Pending)';
  if (provider === 'google_meet_failed') return 'Google Meet (Unavailable)';
  if (provider === 'microsoft_teams') return 'Microsoft Teams';
  return 'Meeting Link';
}

function sendUniversalIcsInvitationEmail_(schedule, jobTitle, companyName, attendees, method, cancelReason) {
  var isCancel = method === 'CANCEL';
  var normalizedMethod = isCancel ? 'CANCEL' : 'REQUEST';
  var validRecipients = dedupeEmails_(attendees || []).filter(function (em) {
    return isValidEmail_(em);
  });

  if (validRecipients.length === 0) {
    return {
      sent: false,
      recipients: [],
      providerUsed: 'none',
      remainingQuota: null,
      method: normalizedMethod,
      error: 'No valid recipient email addresses found for candidate or interviewer.',
    };
  }

  var remainingQuota = null;
  if (typeof MailApp !== 'undefined' && MailApp && typeof MailApp.getRemainingDailyQuota === 'function') {
    try {
      remainingQuota = Number(MailApp.getRemainingDailyQuota());
      if (isFinite(remainingQuota) && remainingQuota < 1) {
        return {
          sent: false,
          recipients: validRecipients,
          providerUsed: 'none',
          remainingQuota: remainingQuota,
          method: normalizedMethod,
          error: 'Apps Script daily email quota exhausted (0 emails remaining today). Retry after daily quota resets.',
        };
      }
    } catch (quotaErr) {
      // Continue to send attempt; sendEmail will report authorization or service errors accurately
    }
  }

  var prefix = isCancel ? 'Cancelled: ' : (schedule.icsSequence > 0 ? 'Rescheduled: ' : 'Invitation: ');
  var subject = prefix + schedule.roundName + ' Interview — ' + jobTitle + ' (' + schedule.candidateName + ')';
  var readableWhen = iaFormatReadableDateTimeRange_(schedule.startTimeIso, schedule.endTimeIso, schedule.timezone);
  var safeMeetUrl = iaSafeHttpUrl_(schedule.meetUrl);
  var meetLabel = iaMeetingProviderLabel_(schedule.meetingProvider, safeMeetUrl);
  var pendingNotice =
    !isCancel && !safeMeetUrl && schedule.meetingProvider === 'google_meet_pending'
      ? 'Google Meet link generation is pending. An updated link will be shared once ready.'
      : '';
  var failedNotice =
    !isCancel && !safeMeetUrl && schedule.meetingProvider === 'google_meet_failed'
      ? 'Google Meet link could not be generated automatically. The organizer will share the meeting link separately.'
      : '';
  var statusNotice = pendingNotice || failedNotice;
  var branding = resolveIaCompanyEmailBranding_(schedule.companyId, companyName);
  var brandingHeaderHtml = buildIaEmailBrandingHeaderHtml_(branding);
  var inlineImages = branding.logoBlob ? { companyLogo: branding.logoBlob } : null;

  var plainBody = [
    branding.isInternal ? 'Credence TA360' : branding.brandName,
    isCancel ? 'INTERVIEW CANCELLED' : (schedule.icsSequence > 0 ? 'INTERVIEW RESCHEDULED' : 'INTERVIEW INVITATION'),
    '',
    'Role: ' + jobTitle + ' — ' + companyName,
    'Candidate: ' + schedule.candidateName,
    'Round: ' + schedule.roundName,
    'When: ' + readableWhen,
    'Interviewer: ' + schedule.interviewerName + ' (' + schedule.interviewerEmail + ')',
    safeMeetUrl && !isCancel ? meetLabel + ': ' + safeMeetUrl : null,
    statusNotice ? 'Video Link Status: ' + statusNotice : null,
    isCancel && cancelReason ? 'Reason: ' + cancelReason : null,
    schedule.notes ? 'Notes: ' + schedule.notes : null,
    '',
    'A standard calendar (.ics) file is attached and compatible with Outlook, GoDaddy Workspace, Yahoo Mail, Gmail, and Apple Calendar.',
  ].filter(function (l) { return l !== null; }).join('\n');

  var htmlBody = [
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#0f172a;line-height:1.5">',
    brandingHeaderHtml,
    '<h2 style="margin:0 0 8px 0;font-size:18px;color:' + (isCancel ? '#b91c1c' : '#0f172a') + '">',
    iaEscapeHtml_(isCancel ? 'Interview Cancelled' : (schedule.icsSequence > 0 ? 'Interview Rescheduled' : 'Interview Invitation')),
    '</h2>',
    '<p style="margin:0 0 14px 0;color:#475569;font-size:13px">',
    iaEscapeHtml_(jobTitle + ' · ' + companyName),
    '</p>',
    '<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px">',
    '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc;width:32%"><strong>Candidate</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0">' + iaEscapeHtml_(schedule.candidateName) + '</td></tr>',
    '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc"><strong>Round</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0">' + iaEscapeHtml_(schedule.roundName) + '</td></tr>',
    '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc"><strong>Date &amp; Time</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0">' + iaEscapeHtml_(readableWhen) + '</td></tr>',
    '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc"><strong>Interviewer</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0">' + iaEscapeHtml_(schedule.interviewerName + ' (' + schedule.interviewerEmail + ')') + '</td></tr>',
    (safeMeetUrl && !isCancel ? '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc"><strong>' + iaEscapeHtml_(meetLabel) + '</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0"><a href="' + iaEscapeHtml_(safeMeetUrl) + '">' + iaEscapeHtml_(safeMeetUrl) + '</a></td></tr>' : ''),
    (statusNotice ? '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#fffbeb"><strong>Video Link</strong></td><td style="padding:6px 10px;border:1px solid #e2e8f0;color:#92400e">' + iaEscapeHtml_(statusNotice) + '</td></tr>' : ''),
    '</table>',
    (safeMeetUrl && !isCancel
      ? '<p style="margin:14px 0"><a href="' + iaEscapeHtml_(safeMeetUrl) + '" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600;font-size:13px">Join ' + iaEscapeHtml_(meetLabel) + '</a></p>'
      : ''),
    (isCancel && cancelReason ? '<p style="color:#991b1b;font-size:13px"><strong>Reason:</strong> ' + iaEscapeHtml_(cancelReason) + '</p>' : ''),
    '<p style="color:#64748b;font-size:11px;margin-top:18px">Attached calendar invite (.ics) works with any email or calendar provider.</p>',
    '</div>',
  ].join('');

  var icsContent = buildIcsCalendarContent_(schedule, jobTitle, companyName, validRecipients, normalizedMethod, cancelReason);
  var icsBlob = Utilities.newBlob(icsContent, 'text/calendar; charset=utf-8; method=' + normalizedMethod, 'interview-invite.ics');
  var recipientHeader = validRecipients.join(',');

  var mailAppError = '';
  if (typeof MailApp !== 'undefined' && MailApp && typeof MailApp.sendEmail === 'function') {
    try {
      var mailAppPayload = {
        to: recipientHeader,
        subject: subject,
        body: plainBody,
        htmlBody: htmlBody,
        attachments: [icsBlob],
      };
      if (inlineImages) {
        mailAppPayload.inlineImages = inlineImages;
      }
      MailApp.sendEmail(mailAppPayload);
      return {
        sent: true,
        recipients: validRecipients,
        providerUsed: 'MailApp',
        remainingQuota: remainingQuota !== null ? Math.max(0, remainingQuota - 1) : null,
        method: normalizedMethod,
        error: '',
      };
    } catch (err) {
      mailAppError = err && err.message ? String(err.message) : 'MailApp dispatch failed.';
    }
  } else {
    mailAppError = 'MailApp service is unavailable in this Apps Script environment.';
  }

  var isQuotaFailure = /quota|limit exceeded|too many times/i.test(mailAppError);
  if (!isQuotaFailure && typeof GmailApp !== 'undefined' && GmailApp && typeof GmailApp.sendEmail === 'function') {
    try {
      var gmailOpts = {
        htmlBody: htmlBody,
        attachments: [icsBlob],
      };
      if (inlineImages) {
        gmailOpts.inlineImages = inlineImages;
      }
      GmailApp.sendEmail(recipientHeader, subject, plainBody, gmailOpts);
      return {
        sent: true,
        recipients: validRecipients,
        providerUsed: 'GmailApp',
        remainingQuota: remainingQuota,
        method: normalizedMethod,
        error: '',
      };
    } catch (gmailErr) {
      var gmailMsg = gmailErr && gmailErr.message ? String(gmailErr.message) : 'GmailApp dispatch failed.';
      mailAppError = mailAppError + ' | GmailApp fallback failed: ' + gmailMsg;
    }
  }

  var isAuthFailure = /permission|authorization|not authorized|scope|script\.send_mail/i.test(mailAppError);
  var formattedError = isAuthFailure
    ? 'Email permission is not authorized in Google Apps Script. Run any setup function in the Apps Script editor to grant MailApp/GmailApp permissions, then redeploy. (' + mailAppError + ')'
    : mailAppError;

  return {
    sent: false,
    recipients: validRecipients,
    providerUsed: 'none',
    remainingQuota: remainingQuota,
    method: normalizedMethod,
    error: formattedError,
  };
}

function logInterviewInviteDelivery_(ss, profile, schedule, deliveryResult, method, actorLabel) {
  try {
    var conv = ensureConversationForProfile_(ss, profile, 'Interview Scheduling');
    var label = method === 'CANCEL' ? 'Interview Cancellation (.ics)' : (schedule.icsSequence > 0 ? 'Interview Reschedule (.ics)' : 'Interview Invitation (.ics)');
    appendCommLog_(ss, {
      conversationId: conv.conversationId,
      submissionId: profile.submissionId,
      stage: 'Interview Scheduling',
      triggerKey: schedule.scheduleId + '-invite-' + method + '-v' + String(schedule.icsSequence || 0),
      direction: 'outbound',
      channel: 'email',
      senderType: 'system',
      senderLabel: actorLabel || 'TA360 Scheduler',
      recipientAddress: (deliveryResult.recipients || []).join(', '),
      subject: label + ' — ' + schedule.roundName + ' (' + (deliveryResult.providerUsed || 'none') + ')',
      body: 'When: ' + iaFormatReadableDateTimeRange_(schedule.startTimeIso, schedule.endTimeIso, schedule.timezone) + (schedule.meetUrl ? ' | Meeting: ' + schedule.meetUrl : ''),
      deliveryStatus: deliveryResult.sent ? 'sent' : 'failed',
      externalMessageId: schedule.externalEventId || '',
      errorMessage: deliveryResult.error || '',
      createdAt: new Date().toISOString(),
      companyId: (schedule && schedule.companyId) || profile.companyId || iaLegacyCompanyFallback_(),
    });
  } catch (err) {
    // Non-blocking audit log write
  }
}

/* -------------------------------------------------------------------------- */
/*                  Follow-up Automation & Candidate Consent                  */
/* -------------------------------------------------------------------------- */

function handleIaFollowupOverview_(body, auth) {
  var masterSs = getTrackerSpreadsheet_();
  var companyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, body && body.companyId)
      : '';
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, companyScope, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };

  var rules = [];
  var consents = [];
  var conversations = [];
  var logs = [];
  var profiles = [];

  var isOverviewRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  var needsProfilesForFilter = Boolean(companyScope || isOverviewRecruiter);

  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var tenantSs = scopeInfo.spreadsheets[si];
    rules = rules.concat(readIaFollowupRulesRows_(tenantSs.getSheetByName(IA_SHEET_NAMES.FOLLOWUP_RULES)));
    consents = consents.concat(readIaConsentRows_(tenantSs.getSheetByName(IA_SHEET_NAMES.CONSENTS)));
    conversations = conversations.concat(readIaConversationRows_(tenantSs.getSheetByName(IA_SHEET_NAMES.CONVERSATIONS)));
    logs = logs.concat(readIaCommLogRows_(tenantSs.getSheetByName(IA_SHEET_NAMES.COMM_LOGS)));
    if (needsProfilesForFilter) {
      var pSheet = tenantSs.getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS);
      if (pSheet) {
        profiles = profiles.concat(readProfileSubmissionRows_(pSheet));
      }
    }
  }

  if (companyScope) {
    rules = rules.filter(function (r) {
      return (r.companyId || iaLegacyCompanyFallback_()) === companyScope;
    });
  }

  if (companyScope || isOverviewRecruiter) {
    var allowedSubIds = {};
    for (var i = 0; i < profiles.length; i++) {
      var pComp = profiles[i].companyId || iaLegacyCompanyFallback_();
      if (companyScope && pComp !== companyScope) continue;
      if (isOverviewRecruiter && profiles[i].recruiterId !== auth.userId) continue;
      allowedSubIds[profiles[i].submissionId] = true;
    }
    conversations = conversations.filter(function (c) { return Boolean(allowedSubIds[c.submissionId]); });
    consents = consents.filter(function (c) { return Boolean(allowedSubIds[c.submissionId]); });
    logs = logs.filter(function (l) { return Boolean(allowedSubIds[l.submissionId]); });
  }

  var submissionFilter = String((body && body.submissionId) || '').trim();
  if (submissionFilter) {
    conversations = conversations.filter(function (c) { return c.submissionId === submissionFilter; });
    logs = logs.filter(function (l) { return l.submissionId === submissionFilter; });
  }

  logs.sort(function (a, b) {
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  conversations.sort(function (a, b) {
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  return {
    rules: rules,
    consents: consents,
    conversations: conversations,
    logs: logs.slice(0, 300),
    capabilities: getCalendarOAuthCapabilities_(),
  };
}

function handleIaUpdateFollowupRule_(body, auth) {
  var ruleId = String((body && body.ruleId) || '').trim();
  if (!ruleId) throw trackerError_('VALIDATION_ERROR', 'ruleId is required.');

  var requestedCompanyId = String((body && body.companyId) || '').trim();
  var companyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, requestedCompanyId)
      : '';
  var isPlatform =
    typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss =
      companyScope && companyScope !== 'ALL' && typeof getTenantSpreadsheetForCompany_ === 'function'
        ? getTenantSpreadsheetForCompany_(companyScope, getTrackerSpreadsheet_())
        : getTrackerSpreadsheet_();
    setupInterviewAutomationSheets_(ss);
    var sheet = ss.getSheetByName(IA_SHEET_NAMES.FOLLOWUP_RULES);
    var rawValues = sheet.getDataRange().getValues();
    var matchedRows = [];
    for (var r = 1; r < rawValues.length; r++) {
      var rowRuleId = String(rawValues[r][0] || '').trim();
      if (rowRuleId !== ruleId) continue;
      var rawRowComp = rawValues[r].length > 9 ? String(rawValues[r][9] || '').trim() : '';
      var rowCompanyId = rawRowComp || iaLegacyCompanyFallback_();
      matchedRows.push({
        rowNum: r + 1,
        row: rawValues[r],
        companyId: rowCompanyId,
      });
    }

    if (matchedRows.length === 0) {
      throw trackerError_('NOT_FOUND', 'Follow-up rule not found: ' + ruleId);
    }

    var selected = null;
    if (companyScope) {
      for (var m = 0; m < matchedRows.length; m++) {
        if (matchedRows[m].companyId === companyScope) {
          selected = matchedRows[m];
          break;
        }
      }
      if (!selected) {
        if (!isPlatform) {
          throw trackerError_('FORBIDDEN', 'Forbidden: follow-up rule belongs to another organization.');
        }
        throw trackerError_(
          'NOT_FOUND',
          'Follow-up rule ' + ruleId + ' not found for organization ' + companyScope + '.'
        );
      }
    } else if (matchedRows.length > 1) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'companyId is required when updating a follow-up rule that exists in multiple organizations.'
      );
    } else {
      selected = matchedRows[0];
    }

    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, selected.companyId, 'Follow-up rule');
    }

    var target = {
      ruleId: String(selected.row[0] || '').trim(),
      stage: String(selected.row[1] || '').trim(),
      delayMinutes: Math.max(0, parseInt(selected.row[2], 10) || 0),
      channel: String(selected.row[3] || 'email').trim(),
      enabled: String(selected.row[4]).toLowerCase() === 'true' || selected.row[4] === true,
      subjectTemplate: unescapeCell_(selected.row[5]),
      templateText: unescapeCell_(selected.row[6]),
      updatedAt: normalizeTimestamp_(selected.row[7]),
      updatedBy: unescapeCell_(selected.row[8]),
      companyId: selected.companyId,
    };

    var channel = String(body.channel || target.channel).trim().toLowerCase();
    if (channel !== 'email' && channel !== 'whatsapp' && channel !== 'both') {
      throw trackerError_('VALIDATION_ERROR', 'Channel must be email, whatsapp, or both.');
    }

    target.delayMinutes = Math.max(0, Math.min(43200, parseInt(body.delayMinutes != null ? body.delayMinutes : target.delayMinutes, 10) || 0));
    target.channel = channel;
    target.enabled = body.enabled !== undefined ? Boolean(body.enabled) : target.enabled;
    if (body.subjectTemplate !== undefined) {
      target.subjectTemplate = iaCleanText_(body.subjectTemplate, 200) || target.subjectTemplate;
    }
    if (body.templateText !== undefined) {
      target.templateText = iaCleanMultiline_(body.templateText, 2000) || target.templateText;
    }
    target.updatedAt = new Date().toISOString();
    target.updatedBy = formatActorLabel_(auth);

    sheet.getRange(selected.rowNum, 1, 1, IA_HEADERS.FOLLOWUP_RULES.length).setValues([iaRuleToRow_(target)]);

    return { rule: target };
  } finally {
    lock.releaseLock();
  }
}

function handleIaSetConsent_(body, auth) {
  var submissionId = String((body && body.submissionId) || '').trim();
  if (!submissionId) throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var profile = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupInterviewAutomationSheets_(candSs);
      try {
        profile = findAuthorizedProfile_(candSs, submissionId, auth);
        ss = candSs;
        break;
      } catch (errFind) {
        if (errFind && errFind.trackerCode === 'FORBIDDEN') throw errFind;
      }
    }
    if (!profile) {
      throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
    }

    var sheet = ss.getSheetByName(IA_SHEET_NAMES.CONSENTS);
    var rows = readIaConsentRows_(sheet);
    var existing = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].submissionId === submissionId) {
        existing = rows[i];
        break;
      }
    }

    var now = new Date().toISOString();
    var emailConsent = body.emailConsent !== undefined ? Boolean(body.emailConsent) : (existing ? existing.emailConsent : true);
    var whatsappConsent = body.whatsappConsent !== undefined ? Boolean(body.whatsappConsent) : (existing ? existing.whatsappConsent : false);
    var optedOutAt = !emailConsent && !whatsappConsent ? now : '';

    var record = {
      submissionId: profile.submissionId,
      candidateEmail: normalizeEmail_(profile.email),
      candidatePhone: profile.mobile,
      emailConsent: emailConsent,
      whatsappConsent: whatsappConsent,
      optedOutAt: optedOutAt,
      optOutReason: iaCleanText_(body.optOutReason, 300),
      source: iaCleanText_(body.source, 100) || formatActorLabel_(auth),
      updatedAt: now,
      companyId: profile.companyId || iaLegacyCompanyFallback_(),
    };

    if (existing) {
      var rowNum = findIaRowById_(sheet, record.submissionId);
      if (rowNum !== -1) {
        sheet.getRange(rowNum, 1, 1, IA_HEADERS.CONSENTS.length).setValues([iaConsentToRow_(record)]);
      }
    } else {
      sheet.appendRow(iaConsentToRow_(record));
    }

    return { consent: record };
  } finally {
    lock.releaseLock();
  }
}

function handleIaSendManualFollowup_(body, auth) {
  var submissionId = String((body && body.submissionId) || '').trim();
  var channel = String((body && body.channel) || 'email').trim().toLowerCase();
  var messageText = iaCleanMultiline_(body && body.message, 2500);
  var subject = iaCleanText_(body && body.subject, 200) || 'Recruitment Update — Credence TA360';
  var stage = iaCleanText_(body && body.stage, 60) || 'General';

  if (!submissionId) throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  if (!messageText) throw trackerError_('VALIDATION_ERROR', 'Message text is required.');
  if (channel !== 'email' && channel !== 'whatsapp') {
    throw trackerError_('VALIDATION_ERROR', 'Channel must be email or whatsapp.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, body && body.companyId ? String(body.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var profile = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupInterviewAutomationSheets_(candSs);
      try {
        profile = findAuthorizedProfile_(candSs, submissionId, auth);
        ss = candSs;
        break;
      } catch (errFind) {
        if (errFind && errFind.trackerCode === 'FORBIDDEN') throw errFind;
      }
    }
    if (!profile) {
      throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
    }
    var consent = getOrDefaultConsent_(ss, profile);

    if (channel === 'email' && !consent.emailConsent) {
      throw trackerError_('CONSENT_REQUIRED', 'Candidate has opted out of Email follow-ups.');
    }
    if (channel === 'whatsapp' && !consent.whatsappConsent) {
      throw trackerError_('CONSENT_REQUIRED', 'Candidate WhatsApp opt-in consent is not enabled.');
    }

    var conv = ensureConversationForProfile_(ss, profile, stage);
    var triggerKey = 'MANUAL::' + submissionId + '::' + generateTrackerId_('MSG');
    var dispatchRes = dispatchOutboundFollowupMessage_(ss, profile, conv, {
      stage: stage,
      triggerKey: triggerKey,
      channel: channel,
      senderType: 'recruiter',
      senderLabel: formatActorLabel_(auth),
      subject: subject,
      body: messageText,
    });

    return { log: dispatchRes, conversation: conv };
  } finally {
    lock.releaseLock();
  }
}

function buildCandidateGroundedContext_(ss, profile) {
  var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  var reqs = readRequirementsRows_(reqSheet);
  var reqObj = findRequirementById_(reqs, profile.requirementId);
  var jobTitle = reqObj ? reqObj.jobTitle : profile.requirementId;
  var companyName = (reqObj && reqObj.companyName) || getIaCompanyName_(ss, profile.companyId);

  var schedSheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.SCHEDULES, IA_HEADERS.SCHEDULES);
  var schedules = readIaScheduleRows_(schedSheet).filter(function (s) {
    return s.submissionId === profile.submissionId;
  });
  schedules.sort(function (a, b) {
    return String(a.startTimeIso || '').localeCompare(String(b.startTimeIso || ''));
  });

  var latestOffer = null;
  var onboarding = null;
  if (typeof OO_SHEET_NAMES !== 'undefined') {
    var offerSheet = ss.getSheetByName(OO_SHEET_NAMES.OFFERS);
    if (offerSheet) {
      var offers = readOoOfferRows_(offerSheet).filter(function (o) {
        return o.submissionId === profile.submissionId;
      });
      if (offers.length > 0) {
        latestOffer = offers[offers.length - 1];
      }
    }
    var onbSheet = ss.getSheetByName(OO_SHEET_NAMES.ONBOARDING);
    if (onbSheet) {
      var onbs = readOoOnboardingRows_(onbSheet).filter(function (o) {
        return o.submissionId === profile.submissionId;
      });
      if (onbs.length > 0) {
        onboarding = onbs[onbs.length - 1];
      }
    }
  }

  // Only surface offer state when Sent / Accepted / Rejected (never reveal internal Draft/Pending Approval)
  var publicOfferStatus = 'None';
  var joiningDate = profile.doj || '';
  if (latestOffer) {
    if (latestOffer.offerStatus === 'Sent' || latestOffer.offerStatus === 'Accepted' || latestOffer.offerStatus === 'Rejected') {
      publicOfferStatus = latestOffer.offerStatus;
      joiningDate = onboarding && onboarding.actualJoiningDate ? onboarding.actualJoiningDate : (latestOffer.joiningDate || joiningDate);
    } else {
      publicOfferStatus = 'In Review';
    }
  }

  var currentStage = 'Profile Submission';
  if (onboarding && onboarding.onboardingStatus === 'Joined') {
    currentStage = 'Joining';
  } else if (publicOfferStatus === 'Sent' || publicOfferStatus === 'Accepted') {
    currentStage = 'Offer';
  } else if (schedules.some(function (s) { return s.scheduleStatus === 'Completed'; })) {
    currentStage = 'Interview Completion';
  } else if (schedules.some(function (s) { return s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled'; })) {
    currentStage = 'Interview Scheduling';
  }

  return {
    submissionId: profile.submissionId,
    candidateName: profile.candidateName,
    candidateEmail: profile.email,
    jobTitle: jobTitle,
    companyName: companyName,
    location: profile.location || (reqObj ? reqObj.location : ''),
    shortlistStatus: profile.shortlistStatus,
    interviewStatus: profile.interviewStatus,
    selectionStatus: profile.selectionStatus,
    publicOfferStatus: publicOfferStatus,
    onboardingStatus: onboarding ? onboarding.onboardingStatus : 'Pending',
    joiningDate: joiningDate,
    currentStage: currentStage,
    upcomingSchedules: schedules
      .filter(function (s) { return s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled'; })
      .map(function (s) {
        return {
          roundName: s.roundName,
          startTimeIso: s.startTimeIso,
          endTimeIso: s.endTimeIso,
          timezone: s.timezone,
          meetUrl: s.meetUrl,
          scheduleStatus: s.scheduleStatus,
        };
      }),
    completedRoundsCount: schedules.filter(function (s) { return s.scheduleStatus === 'Completed'; }).length,
  };
}

/* -------------------------------------------------------------------------- */
/*                  Automated Stage Hooks & Time-Driven Runner                */
/* -------------------------------------------------------------------------- */

/**
 * Non-blocking hook called on stage events (`Profile Submission`, `Interview Scheduling`,
 * `Interview Completion`, `Offer`, `Joining`). Enforces rule enabled flag, delay === 0
 * immediate send (delayed ones picked up by `runScheduledFollowUps_`), consent & deduplication.
 */
function triggerInterviewAutomationStageHook_(optSpreadsheet, submissionId, stage, anchorId, actorLabel, extraSchedule) {
  if (!submissionId || !stage) return;
  try {
    var ss = optSpreadsheet || getTrackerSpreadsheet_();
    setupInterviewAutomationSheets_(ss);

    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var profiles = readProfileSubmissionRows_(profileSheet);
    var pIdx = findProfileIndexById_(profiles, submissionId);
    if (pIdx === -1) return;
    var targetCompanyId = String(profiles[pIdx].companyId || '').trim() || iaLegacyCompanyFallback_();
    if (!targetCompanyId) return;

    var rules = readIaFollowupRulesRows_(ss.getSheetByName(IA_SHEET_NAMES.FOLLOWUP_RULES));
    var rule = null;
    for (var i = 0; i < rules.length; i++) {
      if (rules[i].stage !== stage) continue;
      var ruleCompanyId = String(rules[i].companyId || '').trim() || iaLegacyCompanyFallback_();
      if (ruleCompanyId && ruleCompanyId === targetCompanyId) {
        rule = rules[i];
        break;
      }
    }
    if (!rule || !rule.enabled || Number(rule.delayMinutes || 0) > 0) {
      return;
    }

    dispatchFollowupForRule_(ss, profiles[pIdx], rule, anchorId || 'STAGE', actorLabel || 'TA360 Automation', extraSchedule || null);
  } catch (err) {
    // Non-blocking: never fail primary TA360 record save if follow-up notification encounters a transient issue
  }
}

/**
 * Install this function as a 15-minute or hourly Apps Script Time-Driven trigger
 * to execute delayed follow-ups across all active pipeline candidates without duplicates.
 */
function runScheduledFollowUps() {
  return runScheduledFollowUpsInternal_('Scheduled Trigger');
}

function runScheduledFollowUpsInternal_(actorLabel, optAuth, optRequestedCompanyId) {
  var masterSs = getTrackerSpreadsheet_();
  var companyScope =
    optAuth && typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(optAuth, optRequestedCompanyId)
      : '';
  var spreadsheets = [masterSs];

  if (optAuth && typeof getTenantSpreadsheetsForScope_ === 'function') {
    var scopeInfo = getTenantSpreadsheetsForScope_(optAuth, companyScope, masterSs);
    spreadsheets = scopeInfo && Array.isArray(scopeInfo.spreadsheets) ? scopeInfo.spreadsheets : [masterSs];
  } else {
    var seenIds = {};
    if (masterSs && typeof masterSs.getId === 'function') {
      seenIds[String(masterSs.getId())] = true;
    }

    if (typeof readClientWorkspacesMap_ === 'function' && typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.openById === 'function') {
      try {
        var wsMap = readClientWorkspacesMap_(masterSs);
        for (var compKey in wsMap) {
          if (!Object.prototype.hasOwnProperty.call(wsMap, compKey)) continue;
          var ws = wsMap[compKey];
          if (!ws || !ws.spreadsheetId || String(ws.status || '').toLowerCase() === 'inactive') continue;
          var sid = String(ws.spreadsheetId).trim();
          if (!sid || seenIds[sid]) continue;
          seenIds[sid] = true;
          try {
            var clientSs = SpreadsheetApp.openById(sid);
            if (clientSs) spreadsheets.push(clientSs);
          } catch (_openErr) {
            // Skip inaccessible tenant spreadsheet during scheduled batch.
          }
        }
      } catch (_wsErr) {
        // Fall back to master spreadsheet only if workspace map is unavailable.
      }
    }
  }

  var processedCount = 0;
  var sentCount = 0;
  var nowMs = Date.now();

  for (var t = 0; t < spreadsheets.length; t++) {
    var ss = spreadsheets[t];
    setupInterviewAutomationSheets_(ss);

    var rules = readIaFollowupRulesRows_(ss.getSheetByName(IA_SHEET_NAMES.FOLLOWUP_RULES));
    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var profiles = readProfileSubmissionRows_(profileSheet);
    var schedRows = readIaScheduleRows_(ss.getSheetByName(IA_SHEET_NAMES.SCHEDULES));

    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (!rule.enabled) continue;
      var ruleComp = String(rule.companyId || '').trim() || iaLegacyCompanyFallback_();
      if (!ruleComp) continue;
      if (companyScope && ruleComp !== companyScope) continue;
      var delayMs = Math.max(0, Number(rule.delayMinutes || 0)) * 60000;

      for (var j = 0; j < profiles.length; j++) {
        var profComp = String(profiles[j].companyId || '').trim() || iaLegacyCompanyFallback_();
        if (!profComp || profComp !== ruleComp) {
          continue;
        }
        var p = profiles[j];
        var anchorId = '';
        var anchorMs = 0;
        var matchedSchedule = null;

        if (rule.stage === 'Profile Submission') {
          anchorId = p.submissionId;
          anchorMs = Date.parse(p.createdAt || '');
        } else if (rule.stage === 'Interview Scheduling') {
          for (var k = schedRows.length - 1; k >= 0; k--) {
            if (schedRows[k].submissionId === p.submissionId && (schedRows[k].scheduleStatus === 'Scheduled' || schedRows[k].scheduleStatus === 'Rescheduled')) {
              matchedSchedule = schedRows[k];
              anchorId = matchedSchedule.scheduleId + '-v' + String(matchedSchedule.icsSequence || 0);
              anchorMs = Date.parse(matchedSchedule.updatedAt || matchedSchedule.createdAt || '');
              break;
            }
          }
        } else if (rule.stage === 'Interview Completion') {
          for (var m = schedRows.length - 1; m >= 0; m--) {
            if (schedRows[m].submissionId === p.submissionId && schedRows[m].scheduleStatus === 'Completed') {
              matchedSchedule = schedRows[m];
              anchorId = matchedSchedule.scheduleId;
              anchorMs = Date.parse(matchedSchedule.updatedAt || '');
              break;
            }
          }
        } else if (rule.stage === 'Offer' && p.offerStatus === 'Offered') {
          anchorId = 'OFFER-' + p.submissionId;
          anchorMs = Date.parse(p.updatedAt || '');
        } else if (rule.stage === 'Joining' && p.doj) {
          anchorId = 'JOIN-' + p.submissionId + '-' + p.doj;
          anchorMs = Date.parse(p.updatedAt || '');
        }

        if (!anchorId || !isFinite(anchorMs)) continue;
        if (nowMs - anchorMs < delayMs) continue;

        processedCount += 1;
        var res = dispatchFollowupForRule_(ss, p, rule, anchorId, actorLabel, matchedSchedule);
        if (res && res.dispatchedCount > 0) {
          sentCount += res.dispatchedCount;
        }
      }
    }
  }

  return {
    evaluated: processedCount,
    dispatched: sentCount,
    executedAt: new Date(nowMs).toISOString(),
  };
}

function dispatchFollowupForRule_(ss, profile, rule, anchorId, actorLabel, extraSchedule) {
  var conv = ensureConversationForProfile_(ss, profile, rule.stage);
  if (conv.aiPaused || conv.takenOverBy) {
    return { dispatchedCount: 0, skippedReason: 'paused_or_taken_over' };
  }

  var consent = getOrDefaultConsent_(ss, profile);
  var channels = rule.channel === 'both' ? ['email', 'whatsapp'] : [rule.channel];
  var existingLogs = readIaCommLogRows_(ss.getSheetByName(IA_SHEET_NAMES.COMM_LOGS));
  var ctx = buildCandidateGroundedContext_(ss, profile);

  var vars = {
    candidateName: profile.candidateName,
    jobTitle: ctx.jobTitle,
    companyName: ctx.companyName,
    roundName: extraSchedule ? extraSchedule.roundName : (ctx.upcomingSchedules[0] ? ctx.upcomingSchedules[0].roundName : 'Interview'),
    interviewTime: extraSchedule
      ? iaFormatReadableDateTimeRange_(extraSchedule.startTimeIso, extraSchedule.endTimeIso, extraSchedule.timezone)
      : (ctx.upcomingSchedules[0]
        ? iaFormatReadableDateTimeRange_(ctx.upcomingSchedules[0].startTimeIso, ctx.upcomingSchedules[0].endTimeIso, ctx.upcomingSchedules[0].timezone)
        : ''),
    meetUrl: extraSchedule ? extraSchedule.meetUrl : (ctx.upcomingSchedules[0] ? ctx.upcomingSchedules[0].meetUrl : ''),
    joiningDate: ctx.joiningDate || 'TBD',
  };

  var subject = renderTemplate_(rule.subjectTemplate, vars);
  var bodyText = renderTemplate_(rule.templateText, vars);
  var dispatchedCount = 0;

  for (var i = 0; i < channels.length; i++) {
    var ch = channels[i];
    var triggerKey = profile.submissionId + '::' + rule.stage + '::' + rule.ruleId + '::' + anchorId + '::' + ch;
    if (hasTriggerKeyBeenSent_(existingLogs, triggerKey)) {
      continue;
    }

    if ((ch === 'email' && !consent.emailConsent) || (ch === 'whatsapp' && !consent.whatsappConsent)) {
      appendCommLog_(ss, {
        conversationId: conv.conversationId,
        submissionId: profile.submissionId,
        stage: rule.stage,
        triggerKey: triggerKey,
        direction: 'outbound',
        channel: ch,
        senderType: 'ai',
        senderLabel: actorLabel,
        recipientAddress: ch === 'email' ? profile.email : profile.mobile,
        subject: ch === 'email' ? subject : '',
        body: bodyText,
        deliveryStatus: 'skipped_no_consent',
        externalMessageId: '',
        errorMessage: ch === 'whatsapp' ? 'WhatsApp consent not enabled' : 'Email opted out',
        createdAt: new Date().toISOString(),
        companyId: profile.companyId || conv.companyId || iaLegacyCompanyFallback_(),
      });
      continue;
    }

    var resLog = dispatchOutboundFollowupMessage_(ss, profile, conv, {
      stage: rule.stage,
      triggerKey: triggerKey,
      channel: ch,
      senderType: 'ai',
      senderLabel: actorLabel,
      subject: subject,
      body: bodyText,
    });
    if (resLog.deliveryStatus === 'sent' || resLog.deliveryStatus === 'delivered') {
      dispatchedCount += 1;
    }
  }

  return { dispatchedCount: dispatchedCount };
}

function dispatchOutboundFollowupMessage_(ss, profile, conv, opts) {
  var now = new Date().toISOString();
  var status = 'failed';
  var externalId = '';
  var errorMsg = '';
  var recipient = opts.channel === 'email' ? normalizeEmail_(profile.email) : String(profile.mobile || '').trim();

  if (opts.channel === 'email') {
    if (!isValidEmail_(recipient)) {
      errorMsg = 'Invalid candidate email address.';
    } else {
      var remainingQuota = null;
      if (typeof MailApp !== 'undefined' && MailApp && typeof MailApp.getRemainingDailyQuota === 'function') {
        try {
          remainingQuota = Number(MailApp.getRemainingDailyQuota());
        } catch (quotaErr) {
          remainingQuota = null;
        }
      }
      if (remainingQuota !== null && isFinite(remainingQuota) && remainingQuota < 1) {
        errorMsg = 'Apps Script daily email quota exhausted (0 emails remaining today).';
      } else {
        var targetCompanyId = profile.companyId || conv.companyId || '';
        var compName = getIaCompanyName_(ss, targetCompanyId);
        var followupBranding = resolveIaCompanyEmailBranding_(targetCompanyId, compName);
        var defaultSubject = followupBranding.isInternal
          ? 'Recruitment Update — Credence TA360'
          : 'Recruitment Update — ' + followupBranding.brandName;
        var resolvedSubject = opts.subject || defaultSubject;
        var followupInlineImages = followupBranding.logoBlob ? { companyLogo: followupBranding.logoBlob } : null;
        var followupHtmlBody = buildIaNotificationHtmlBody_(followupBranding, opts.body);
        try {
          var followupMailPayload = {
            to: recipient,
            subject: resolvedSubject,
            body: opts.body,
            htmlBody: followupHtmlBody,
          };
          if (followupInlineImages) {
            followupMailPayload.inlineImages = followupInlineImages;
          }
          MailApp.sendEmail(followupMailPayload);
          status = 'sent';
        } catch (eErr) {
          errorMsg = eErr && eErr.message ? String(eErr.message) : 'MailApp send failed.';
          var isQuotaErr = /quota|limit exceeded|too many times/i.test(errorMsg);
          if (!isQuotaErr && typeof GmailApp !== 'undefined' && GmailApp && typeof GmailApp.sendEmail === 'function') {
            try {
              var followupGmailOpts = { htmlBody: followupHtmlBody };
              if (followupInlineImages) {
                followupGmailOpts.inlineImages = followupInlineImages;
              }
              GmailApp.sendEmail(recipient, resolvedSubject, opts.body, followupGmailOpts);
              status = 'sent';
              errorMsg = '';
            } catch (gErr) {
              errorMsg = errorMsg + ' | GmailApp fallback failed: ' + (gErr && gErr.message ? String(gErr.message) : 'Unknown error');
            }
          }
        }
      }
    }
  } else if (opts.channel === 'whatsapp') {
    var waRes = sendWhatsAppCloudMessage_(recipient, opts.body);
    if (waRes.sent) {
      status = 'sent';
      externalId = waRes.messageId || '';
    } else {
      errorMsg = waRes.error || 'WhatsApp Business API send failed.';
    }
  }

  var logEntry = appendCommLog_(ss, {
    conversationId: conv.conversationId,
    submissionId: profile.submissionId,
    stage: opts.stage,
    triggerKey: opts.triggerKey,
    direction: 'outbound',
    channel: opts.channel,
    senderType: opts.senderType,
    senderLabel: opts.senderLabel,
    recipientAddress: opts.channel === 'email' ? recipient : recipient,
    subject: opts.channel === 'email' ? opts.subject : '',
    body: opts.body,
    deliveryStatus: status,
    externalMessageId: externalId,
    errorMessage: errorMsg,
    createdAt: now,
    companyId: profile.companyId || conv.companyId || iaLegacyCompanyFallback_(),
  });

  conv.lastChannel = opts.channel;
  conv.lastOutboundAt = now;
  conv.currentStage = opts.stage || conv.currentStage;
  conv.updatedAt = now;
  saveConversationRecord_(ss, conv);

  return logEntry;
}

function sendWhatsAppCloudMessage_(rawPhone, messageText) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('WHATSAPP_ACCESS_TOKEN');
  var phoneNumberId = props.getProperty('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneNumberId) {
    return {
      sent: false,
      error: 'WhatsApp Business API credentials (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID) are not configured in Script Properties.',
    };
  }

  var digits = String(rawPhone || '').replace(/\D+/g, '');
  if (digits.length === 10) {
    digits = '91' + digits;
  }
  if (digits.length < 10) {
    return { sent: false, error: 'Candidate mobile number is invalid for WhatsApp.' };
  }

  try {
    var resp = UrlFetchApp.fetch(
      'https://graph.facebook.com/v21.0/' + encodeURIComponent(phoneNumberId) + '/messages',
      {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: { preview_url: false, body: String(messageText).slice(0, 4000) },
        }),
      }
    );
    var code = resp.getResponseCode();
    var text = resp.getContentText();
    if (code >= 200 && code < 300) {
      var parsed = JSON.parse(text);
      var msgId = parsed.messages && parsed.messages[0] ? parsed.messages[0].id : '';
      return { sent: true, messageId: msgId, error: '' };
    }
    return { sent: false, error: 'WhatsApp API HTTP ' + code + ': ' + text.slice(0, 180) };
  } catch (err) {
    return { sent: false, error: err && err.message ? err.message : 'WhatsApp network error.' };
  }
}

/* -------------------------------------------------------------------------- */
/*                       Persistence & Helper Functions                       */
/* -------------------------------------------------------------------------- */

function findAuthorizedProfile_(ss, submissionId, auth) {
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var profiles = readProfileSubmissionRows_(profileSheet);
  var idx = findProfileIndexById_(profiles, submissionId);
  if (idx === -1) {
    throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
  }
  var profile = profiles[idx];
  if (typeof enforceRecordCompanyAccess_ === 'function') {
    enforceRecordCompanyAccess_(auth, profile.companyId, 'Candidate profile');
  }
  var isAuthRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  if (isAuthRecruiter && profile.recruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'You can only manage records for your own submitted candidates.');
  }
  return profile;
}

function getOrDefaultConsent_(ss, profile) {
  var sheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.CONSENTS, IA_HEADERS.CONSENTS);
  var rows = readIaConsentRows_(sheet);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].submissionId === profile.submissionId) {
      return rows[i];
    }
  }
  return {
    submissionId: profile.submissionId,
    candidateEmail: normalizeEmail_(profile.email),
    candidatePhone: profile.mobile,
    emailConsent: true,
    whatsappConsent: false,
    optedOutAt: '',
    optOutReason: '',
    source: 'Default',
    updatedAt: '',
    companyId: profile.companyId || '',
  };
}

function ensureConversationForProfile_(ss, profile, stage) {
  var sheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.CONVERSATIONS, IA_HEADERS.CONVERSATIONS);
  var rows = readIaConversationRows_(sheet);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].submissionId === profile.submissionId) {
      if (stage && rows[i].currentStage !== stage) {
        rows[i].currentStage = stage;
        saveConversationRecord_(ss, rows[i]);
      }
      return rows[i];
    }
  }

  var now = new Date().toISOString();
  var conv = {
    conversationId: generateTrackerId_('CNV'),
    submissionId: profile.submissionId,
    requirementId: profile.requirementId,
    recruiterId: profile.recruiterId,
    candidateName: profile.candidateName,
    candidateEmail: normalizeEmail_(profile.email),
    candidatePhone: profile.mobile,
    currentStage: stage || 'Profile Submission',
    aiPaused: false,
    takenOverBy: '',
    escalated: false,
    escalationReason: '',
    lastChannel: 'email',
    lastInboundAt: '',
    lastOutboundAt: '',
    updatedAt: now,
    companyId: profile.companyId || iaLegacyCompanyFallback_(),
  };
  sheet.appendRow(iaConversationToRow_(conv));
  return conv;
}

function saveConversationRecord_(ss, conv) {
  var sheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.CONVERSATIONS, IA_HEADERS.CONVERSATIONS);
  var rowNum = findIaRowById_(sheet, conv.conversationId);
  if (rowNum !== -1) {
    sheet.getRange(rowNum, 1, 1, IA_HEADERS.CONVERSATIONS.length).setValues([iaConversationToRow_(conv)]);
  } else {
    sheet.appendRow(iaConversationToRow_(conv));
  }
}

function appendCommLog_(ss, entry) {
  var sheet = ensureTrackerSheet_(ss, IA_SHEET_NAMES.COMM_LOGS, IA_HEADERS.COMM_LOGS);
  var record = {
    messageId: generateTrackerId_('MSG'),
    conversationId: entry.conversationId,
    submissionId: entry.submissionId,
    stage: entry.stage || 'General',
    triggerKey: entry.triggerKey || '',
    direction: entry.direction,
    channel: entry.channel,
    senderType: entry.senderType,
    senderLabel: entry.senderLabel,
    recipientAddress: entry.recipientAddress,
    subject: entry.subject || '',
    body: entry.body || '',
    deliveryStatus: entry.deliveryStatus || 'sent',
    externalMessageId: entry.externalMessageId || '',
    errorMessage: entry.errorMessage || '',
    createdAt: entry.createdAt || new Date().toISOString(),
    companyId: entry.companyId || iaLegacyCompanyFallback_(),
  };
  sheet.appendRow(iaCommLogToRow_(record));
  return record;
}

function hasTriggerKeyBeenSent_(logs, triggerKey) {
  for (var i = 0; i < logs.length; i++) {
    if (
      logs[i].triggerKey === triggerKey &&
      (logs[i].deliveryStatus === 'sent' ||
        logs[i].deliveryStatus === 'delivered' ||
        logs[i].deliveryStatus === 'queued')
    ) {
      return true;
    }
  }
  return false;
}

function renderTemplate_(template, vars) {
  var str = String(template || '');
  // Simple optional section {{#meetUrl}}...{{/meetUrl}}
  str = str.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, function (_m, key, inner) {
    return vars[key] ? inner : '';
  });
  return str.replace(/\{\{(\w+)\}\}/g, function (_m, key) {
    return vars[key] != null ? String(vars[key]) : '';
  });
}

function readIaScheduleRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var scheduleId = String(values[r][0] || '').trim();
    if (!scheduleId) continue;
    out.push({
      scheduleId: scheduleId,
      submissionId: String(values[r][1] || '').trim(),
      requirementId: String(values[r][2] || '').trim(),
      recruiterId: String(values[r][3] || '').trim(),
      candidateName: unescapeCell_(values[r][4]),
      candidateEmail: unescapeCell_(values[r][5]),
      candidatePhone: unescapeCell_(values[r][6]),
      roundName: unescapeCell_(values[r][7]),
      roundNumber: Math.max(1, parseInt(values[r][8], 10) || 1),
      startTimeIso: normalizeTimestamp_(values[r][9]),
      endTimeIso: normalizeTimestamp_(values[r][10]),
      timezone: unescapeCell_(values[r][11]) || 'UTC',
      calendarProvider: String(values[r][12] || 'ics_email').trim(),
      organizerEmail: unescapeCell_(values[r][13]),
      interviewerName: unescapeCell_(values[r][14]),
      interviewerEmail: unescapeCell_(values[r][15]),
      attendeeEmails: unescapeCell_(values[r][16]),
      externalEventId: String(values[r][17] || '').trim(),
      calendarEventLink: iaSafeHttpUrl_(values[r][18]),
      meetingProvider: String(values[r][19] || 'none').trim(),
      meetUrl: iaSafeHttpUrl_(values[r][20]),
      meetStatus: iaSafeHttpUrl_(values[r][20])
        ? 'ready'
        : (values[r].length > 31 && String(values[r][31] || '').trim())
          ? String(values[r][31]).trim()
          : String(values[r][19] || '').trim() === 'google_meet_pending'
            ? 'pending'
            : String(values[r][19] || '').trim() === 'google_meet_failed'
              ? 'failed'
              : 'not_configured',
      meetError: values[r].length > 32 ? unescapeCell_(values[r][32]) : '',
      scheduleStatus: String(values[r][21] || 'Scheduled').trim(),
      inviteSentAt: normalizeTimestamp_(values[r][22]),
      icsUid: String(values[r][23] || '').trim(),
      icsSequence: Math.max(0, parseInt(values[r][24], 10) || 0),
      notes: unescapeCell_(values[r][25]),
      linkedInterviewId: String(values[r][26] || '').trim(),
      createdAt: normalizeTimestamp_(values[r][27]),
      updatedAt: normalizeTimestamp_(values[r][28]),
      updatedBy: unescapeCell_(values[r][29]),
      companyId:
        (values[r].length > 30 ? String(values[r][30] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function iaScheduleToRow_(s) {
  var safeMeet = iaSafeHttpUrl_(s.meetUrl);
  var persistedMeetStatus =
    s.meetStatus ||
    (safeMeet
      ? 'ready'
      : s.meetingProvider === 'google_meet_pending'
        ? 'pending'
        : s.meetingProvider === 'google_meet_failed'
          ? 'failed'
          : 'not_configured');
  return [
    s.scheduleId,
    s.submissionId,
    s.requirementId,
    s.recruiterId,
    sanitizeCell_(s.candidateName),
    sanitizeCell_(s.candidateEmail),
    sanitizeCell_(s.candidatePhone),
    sanitizeCell_(s.roundName),
    s.roundNumber,
    s.startTimeIso,
    s.endTimeIso,
    sanitizeCell_(s.timezone),
    s.calendarProvider,
    sanitizeCell_(s.organizerEmail),
    sanitizeCell_(s.interviewerName),
    sanitizeCell_(s.interviewerEmail),
    sanitizeCell_(s.attendeeEmails),
    s.externalEventId,
    s.calendarEventLink,
    s.meetingProvider,
    s.meetUrl,
    s.scheduleStatus,
    s.inviteSentAt,
    s.icsUid,
    s.icsSequence,
    sanitizeCell_(s.notes),
    s.linkedInterviewId,
    s.createdAt,
    s.updatedAt,
    sanitizeCell_(s.updatedBy),
    s.companyId || iaLegacyCompanyFallback_(),
    persistedMeetStatus,
    sanitizeCell_(s.meetError || ''),
  ];
}

function readIaFollowupRulesRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var ruleId = String(values[r][0] || '').trim();
    if (!ruleId) continue;
    out.push({
      ruleId: ruleId,
      stage: String(values[r][1] || '').trim(),
      delayMinutes: Math.max(0, parseInt(values[r][2], 10) || 0),
      channel: String(values[r][3] || 'email').trim(),
      enabled: String(values[r][4]).toLowerCase() === 'true' || values[r][4] === true,
      subjectTemplate: unescapeCell_(values[r][5]),
      templateText: unescapeCell_(values[r][6]),
      updatedAt: normalizeTimestamp_(values[r][7]),
      updatedBy: unescapeCell_(values[r][8]),
      companyId:
        (values[r].length > 9 ? String(values[r][9] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function iaRuleToRow_(r) {
  return [
    r.ruleId,
    r.stage,
    r.delayMinutes,
    r.channel,
    r.enabled ? 'true' : 'false',
    sanitizeCell_(r.subjectTemplate),
    sanitizeCell_(r.templateText),
    r.updatedAt,
    sanitizeCell_(r.updatedBy),
    r.companyId || iaLegacyCompanyFallback_(),
  ];
}

function readIaConsentRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var submissionId = String(values[r][0] || '').trim();
    if (!submissionId) continue;
    out.push({
      submissionId: submissionId,
      candidateEmail: unescapeCell_(values[r][1]),
      candidatePhone: unescapeCell_(values[r][2]),
      emailConsent: String(values[r][3]).toLowerCase() === 'true' || values[r][3] === true,
      whatsappConsent: String(values[r][4]).toLowerCase() === 'true' || values[r][4] === true,
      optedOutAt: normalizeTimestamp_(values[r][5]),
      optOutReason: unescapeCell_(values[r][6]),
      source: unescapeCell_(values[r][7]),
      updatedAt: normalizeTimestamp_(values[r][8]),
      companyId:
        (values[r].length > 9 ? String(values[r][9] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function iaConsentToRow_(c) {
  return [
    c.submissionId,
    sanitizeCell_(c.candidateEmail),
    sanitizeCell_(c.candidatePhone),
    c.emailConsent ? 'true' : 'false',
    c.whatsappConsent ? 'true' : 'false',
    c.optedOutAt,
    sanitizeCell_(c.optOutReason),
    sanitizeCell_(c.source),
    c.updatedAt,
    c.companyId || iaLegacyCompanyFallback_(),
  ];
}

function readIaConversationRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var conversationId = String(values[r][0] || '').trim();
    if (!conversationId) continue;
    out.push({
      conversationId: conversationId,
      submissionId: String(values[r][1] || '').trim(),
      requirementId: String(values[r][2] || '').trim(),
      recruiterId: String(values[r][3] || '').trim(),
      candidateName: unescapeCell_(values[r][4]),
      candidateEmail: unescapeCell_(values[r][5]),
      candidatePhone: unescapeCell_(values[r][6]),
      currentStage: String(values[r][7] || '').trim(),
      aiPaused: String(values[r][8]).toLowerCase() === 'true' || values[r][8] === true,
      takenOverBy: unescapeCell_(values[r][9]),
      escalated: String(values[r][10]).toLowerCase() === 'true' || values[r][10] === true,
      escalationReason: unescapeCell_(values[r][11]),
      lastChannel: String(values[r][12] || 'email').trim(),
      lastInboundAt: normalizeTimestamp_(values[r][13]),
      lastOutboundAt: normalizeTimestamp_(values[r][14]),
      updatedAt: normalizeTimestamp_(values[r][15]),
      companyId:
        (values[r].length > 16 ? String(values[r][16] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function iaConversationToRow_(c) {
  return [
    c.conversationId,
    c.submissionId,
    c.requirementId,
    c.recruiterId,
    sanitizeCell_(c.candidateName),
    sanitizeCell_(c.candidateEmail),
    sanitizeCell_(c.candidatePhone),
    c.currentStage,
    c.aiPaused ? 'true' : 'false',
    sanitizeCell_(c.takenOverBy),
    c.escalated ? 'true' : 'false',
    sanitizeCell_(c.escalationReason),
    c.lastChannel,
    c.lastInboundAt,
    c.lastOutboundAt,
    c.updatedAt,
    c.companyId || iaLegacyCompanyFallback_(),
  ];
}

function readIaCommLogRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var messageId = String(values[r][0] || '').trim();
    if (!messageId) continue;
    out.push({
      messageId: messageId,
      conversationId: String(values[r][1] || '').trim(),
      submissionId: String(values[r][2] || '').trim(),
      stage: String(values[r][3] || '').trim(),
      triggerKey: String(values[r][4] || '').trim(),
      direction: String(values[r][5] || 'outbound').trim(),
      channel: String(values[r][6] || 'email').trim(),
      senderType: String(values[r][7] || 'ai').trim(),
      senderLabel: unescapeCell_(values[r][8]),
      recipientAddress: unescapeCell_(values[r][9]),
      subject: unescapeCell_(values[r][10]),
      body: unescapeCell_(values[r][11]),
      deliveryStatus: String(values[r][12] || 'sent').trim(),
      externalMessageId: String(values[r][13] || '').trim(),
      errorMessage: unescapeCell_(values[r][14]),
      createdAt: normalizeTimestamp_(values[r][15]),
      companyId:
        (values[r].length > 16 ? String(values[r][16] || '').trim() : '') || iaLegacyCompanyFallback_(),
    });
  }
  return out;
}

function iaCommLogToRow_(l) {
  return [
    l.messageId,
    l.conversationId,
    l.submissionId,
    l.stage,
    l.triggerKey,
    l.direction,
    l.channel,
    l.senderType,
    sanitizeCell_(l.senderLabel),
    sanitizeCell_(l.recipientAddress),
    sanitizeCell_(l.subject),
    sanitizeCell_(l.body),
    l.deliveryStatus,
    l.externalMessageId,
    sanitizeCell_(l.errorMessage),
    l.createdAt,
    l.companyId || iaLegacyCompanyFallback_(),
  ];
}

function findIaRowById_(sheet, id) {
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0] || '').trim() === id) {
      return r + 1;
    }
  }
  return -1;
}

function parseEmailList_(raw) {
  var items = Array.isArray(raw) ? raw : String(raw || '').split(/[,;\n]+/);
  var valid = [];
  for (var i = 0; i < items.length; i++) {
    var em = normalizeEmail_(items[i]);
    if (isValidEmail_(em)) valid.push(em);
  }
  return dedupeEmails_(valid);
}

function dedupeEmails_(list) {
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var em = normalizeEmail_(list[i]);
    if (em && !seen[em]) {
      seen[em] = true;
      out.push(em);
    }
  }
  return out;
}

function iaCleanText_(val, maxLen) {
  return String(val == null ? '' : val).replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen || 200);
}

function iaCleanMultiline_(val, maxLen) {
  return String(val == null ? '' : val).trim().slice(0, maxLen || 2000);
}

function iaSafeHttpUrl_(val) {
  var s = String(val == null ? '' : val).trim();
  if (!s) return '';
  if (/^https?:\/\/\S+$/i.test(s)) return s.slice(0, 500);
  return '';
}

function iaCleanUrl_(val) {
  var s = String(val == null ? '' : val).trim();
  if (!s) return '';
  if (/^https?:\/\/\S+$/i.test(s)) return s.slice(0, 500);
  throw trackerError_('VALIDATION_ERROR', 'Meeting URL must start with https:// or http://.');
}

function iaResolveTimeZone_(rawTz) {
  var candidate = String(rawTz || 'Asia/Kolkata').trim() || 'UTC';
  try {
    if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    }
  } catch (e) {
    return 'UTC';
  }
  return candidate;
}

function iaGetWallClockParts_(isoStr, rawTz) {
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return null;
  var tz = iaResolveTimeZone_(rawTz);
  var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
    try {
      var dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      var parts = dtf.formatToParts(d);
      var map = {};
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type !== 'literal') map[parts[i].type] = Number(parts[i].value);
      }
      var hr = map.hour === 24 ? 0 : (map.hour || 0);
      return {
        year: map.year || d.getUTCFullYear(),
        month: map.month || (d.getUTCMonth() + 1),
        day: map.day || d.getUTCDate(),
        hour: hr,
        minute: map.minute || 0,
        second: map.second || 0,
        tz: tz,
      };
    } catch (e) {
      // Fallback below
    }
  }
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    tz: tz,
  };
}

function iaFormatWallClockDateTime_(isoStr, rawTz) {
  var p = iaGetWallClockParts_(isoStr, rawTz);
  if (!p) return String(isoStr || '').replace(/Z$/, '');
  var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  return p.year + '-' + pad2(p.month) + '-' + pad2(p.day) + 'T' + pad2(p.hour) + ':' + pad2(p.minute) + ':' + pad2(p.second);
}

function iaFormatDateKeyInTimeZone_(isoStr, rawTz) {
  var p = iaGetWallClockParts_(isoStr, rawTz);
  if (!p) return '';
  var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  return p.year + '-' + pad2(p.month) + '-' + pad2(p.day);
}

function iaFormatReadableDateTimeRange_(startIso, endIso, rawTz) {
  var tz = iaResolveTimeZone_(rawTz);
  var s = new Date(startIso);
  if (isNaN(s.getTime())) return String(startIso || '') + ' (' + tz + ')';
  if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
    try {
      var startStr = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(s);
      var e = new Date(endIso);
      var endStr = isNaN(e.getTime())
        ? ''
        : new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hour: 'numeric',
            minute: '2-digit',
          }).format(e);
      return startStr + (endStr ? ' – ' + endStr : '') + ' (' + tz + ')';
    } catch (e) {
      // Fallback below
    }
  }
  return iaFormatWallClockDateTime_(startIso, tz) + (endIso ? ' – ' + iaFormatWallClockDateTime_(endIso, tz) : '') + ' (' + tz + ')';
}

function iaGetTimeZoneOffsetMs_(utcMs, tz) {
  var p = iaGetWallClockParts_(new Date(utcMs).toISOString(), tz);
  if (!p) return 0;
  var asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  var wholeSecUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - wholeSecUtc;
}

function iaNormalizeScheduleDatetime_(val, rawTz) {
  var s = String(val == null ? '' : val).trim();
  if (!s) return '';
  // Zone-less wall-clock timestamp (e.g. "2026-12-29T08:00"): interpret strictly in rawTz
  var localMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (localMatch) {
    var tz = iaResolveTimeZone_(rawTz);
    var wallAsUtc = Date.UTC(
      Number(localMatch[1]),
      Number(localMatch[2]) - 1,
      Number(localMatch[3]),
      Number(localMatch[4]),
      Number(localMatch[5]),
      Number(localMatch[6] || '0')
    );
    var firstOff = iaGetTimeZoneOffsetMs_(wallAsUtc, tz);
    var guess = wallAsUtc - firstOff;
    var secondOff = iaGetTimeZoneOffsetMs_(guess, tz);
    return new Date(wallAsUtc - secondOff).toISOString();
  }
  return iaNormalizeIsoDatetime_(s);
}

function iaNormalizeIsoDatetime_(val) {
  var s = String(val == null ? '' : val).trim();
  if (!s) return '';
  var d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return d.toISOString();
}

function iaEscapeHtml_(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getIaCompanyName_(optSpreadsheet, optCompanyId) {
  var targetCompanyId = String(optCompanyId || '').trim();
  var platformCompId = typeof PLATFORM_COMPANY_ID !== 'undefined' ? PLATFORM_COMPANY_ID : 'PLATFORM';
  if (
    optSpreadsheet &&
    targetCompanyId &&
    targetCompanyId !== 'ALL' &&
    targetCompanyId !== platformCompId &&
    typeof readCompaniesRows_ === 'function' &&
    typeof TRACKER_SHEET_NAMES !== 'undefined' &&
    TRACKER_SHEET_NAMES.COMPANIES
  ) {
    try {
      var compSheet = optSpreadsheet.getSheetByName(TRACKER_SHEET_NAMES.COMPANIES);
      if (compSheet) {
        var companies = readCompaniesRows_(compSheet);
        for (var i = 0; i < companies.length; i++) {
          if (companies[i].companyId === targetCompanyId) {
            var resolved = String(companies[i].companyName || '').trim();
            if (resolved) return resolved;
          }
        }
      }
    } catch (ignore) {}
  }
  if (!targetCompanyId || targetCompanyId === DEFAULT_COMPANY_ID) {
    return PropertiesService.getScriptProperties().getProperty('COMPANY_NAME') || 'Credence Bright Labs';
  }
  return 'Credence TA360';
}

function isIaInternalCompanyId_(companyId, companyName) {
  var cid = String(companyId || '').trim();
  var cname = String(companyName || '').trim();
  var platformCompId = typeof PLATFORM_COMPANY_ID !== 'undefined' ? PLATFORM_COMPANY_ID : 'PLATFORM';
  var defaultCompId = typeof DEFAULT_COMPANY_ID !== 'undefined' ? DEFAULT_COMPANY_ID : 'COMP-DEFAULT';
  if (!cid || cid === 'ALL' || cid === platformCompId || cid === defaultCompId) {
    return true;
  }
  if (typeof isCredenceBrightLabsCompany_ === 'function') {
    return isCredenceBrightLabsCompany_(cid, cname, null);
  }
  return /^credence\s+bright\s+labs$/i.test(cname);
}

function resolveIaCompanyEmailBranding_(companyId, companyName) {
  var cid = String(companyId || '').trim();
  var cname = String(companyName || '').trim();

  if (isIaInternalCompanyId_(cid, cname)) {
    return {
      isInternal: true,
      companyId: cid || 'COMP-DEFAULT',
      brandName: 'Credence TA360',
      subtitle: cname && !/^credence\s+ta360$/i.test(cname) ? cname : 'Credence Internal',
      logoBlob: null,
      logoMimeType: '',
    };
  }

  var ws = null;
  if (typeof getCompanyWorkspaceRecord_ === 'function') {
    try {
      ws = getCompanyWorkspaceRecord_(cid);
    } catch (ignoreWsLookup) {
      ws = null;
    }
  }

  var displayBrand = String((ws && ws.companyName) || cname || cid || 'Client Organization').trim();
  var logoFileId = ws && ws.logoFileId ? String(ws.logoFileId).trim() : '';
  var logoMime =
    ws && ws.logoMimeType
      ? String(ws.logoMimeType).trim().toLowerCase()
      : '';
  var logoBlob = null;

  if (
    logoFileId &&
    typeof DriveApp !== 'undefined' &&
    DriveApp &&
    typeof DriveApp.getFileById === 'function'
  ) {
    try {
      var file = DriveApp.getFileById(logoFileId);
      if (file && (typeof file.isTrashed !== 'function' || !file.isTrashed())) {
        var rawBlob = file.getBlob();
        if (rawBlob) {
          var bytes = typeof rawBlob.getBytes === 'function' ? rawBlob.getBytes() : null;
          var detectedMime =
            logoMime ||
            (typeof rawBlob.getContentType === 'function' ? String(rawBlob.getContentType() || '').trim().toLowerCase() : '');
          if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
          if (
            bytes &&
            bytes.length > 0 &&
            (detectedMime === 'image/png' || detectedMime === 'image/jpeg' || detectedMime === 'image/webp')
          ) {
            var ext = detectedMime === 'image/jpeg' ? 'jpg' : detectedMime === 'image/webp' ? 'webp' : 'png';
            logoBlob =
              typeof Utilities !== 'undefined' && Utilities && typeof Utilities.newBlob === 'function'
                ? Utilities.newBlob(bytes, detectedMime, 'company-logo.' + ext)
                : rawBlob;
            logoMime = detectedMime;
          }
        }
      }
    } catch (ignoreLogoDriveErr) {
      logoBlob = null;
    }
  }

  return {
    isInternal: false,
    companyId: cid,
    brandName: displayBrand,
    subtitle: '',
    logoBlob: logoBlob,
    logoMimeType: logoMime,
  };
}

function buildIaEmailBrandingHeaderHtml_(branding) {
  if (!branding || branding.isInternal) {
    var internalSub = branding && branding.subtitle ? ' · ' + iaEscapeHtml_(branding.subtitle) : '';
    return [
      '<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:14px;border-bottom:1px solid #e2e8f0">',
      '<tr><td style="padding:0 0 10px 0">',
      '<span style="display:inline-block;background:#0f172a;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.06em;padding:4px 9px;border-radius:5px">CREDENCE TA360</span>',
      (internalSub ? '<span style="margin-left:8px;font-size:12px;color:#475569;font-weight:600">' + internalSub.replace(/^ · /, '') + '</span>' : ''),
      '</td></tr>',
      '</table>',
    ].join('');
  }

  if (branding.logoBlob) {
    return [
      '<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:14px;border-bottom:1px solid #e2e8f0">',
      '<tr>',
      '<td style="padding:0 12px 10px 0;width:1%;white-space:nowrap;vertical-align:middle">',
      '<img src="cid:companyLogo" alt="' + iaEscapeHtml_(branding.brandName) + ' logo" style="max-height:44px;max-width:160px;height:auto;width:auto;display:block;border-radius:4px" />',
      '</td>',
      '<td style="padding:0 0 10px 0;vertical-align:middle">',
      '<div style="font-size:14px;font-weight:700;color:#0f172a">' + iaEscapeHtml_(branding.brandName) + '</div>',
      '</td>',
      '</tr>',
      '</table>',
    ].join('');
  }

  return [
    '<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:14px;border-bottom:1px solid #e2e8f0">',
    '<tr><td style="padding:0 0 10px 0">',
    '<div style="font-size:14px;font-weight:700;color:#0f172a">' + iaEscapeHtml_(branding.brandName) + '</div>',
    '</td></tr>',
    '</table>',
  ].join('');
}

function buildIaNotificationHtmlBody_(branding, bodyText) {
  var safeLines = iaEscapeHtml_(String(bodyText || '')).replace(/\r\n/g, '\n').replace(/\n/g, '<br/>');
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#0f172a;line-height:1.5">',
    buildIaEmailBrandingHeaderHtml_(branding),
    '<div style="font-size:13px;color:#1e293b">' + safeLines + '</div>',
    '</div>',
  ].join('');
}

/* -------------------------------------------------------------------------- */
/*                     Phase 2 Multi-Tenant Migration                         */
/* -------------------------------------------------------------------------- */

function getIaPhase2Specs_() {
  return [
    { sheetName: IA_SHEET_NAMES.CALENDAR_META, headers: IA_HEADERS.CALENDAR_META },
    { sheetName: IA_SHEET_NAMES.SCHEDULES, headers: IA_HEADERS.SCHEDULES },
    { sheetName: IA_SHEET_NAMES.FOLLOWUP_RULES, headers: IA_HEADERS.FOLLOWUP_RULES },
    { sheetName: IA_SHEET_NAMES.CONSENTS, headers: IA_HEADERS.CONSENTS },
    { sheetName: IA_SHEET_NAMES.CONVERSATIONS, headers: IA_HEADERS.CONVERSATIONS },
    { sheetName: IA_SHEET_NAMES.COMM_LOGS, headers: IA_HEADERS.COMM_LOGS },
  ];
}

function appendIaLookupSignal_(signals, label, map, key) {
  if (!key || !map[key]) return;
  var entry = map[key];
  if (entry.ambiguous) {
    signals.push({
      source: label + '(' + key + ')',
      ambiguous: true,
      reason: label + ' ' + key + ' has conflicting or ambiguous companyId values',
      candidates: entry.candidates,
    });
  } else if (entry.companyId) {
    signals.push({ source: label + '(' + key + ')', companyId: entry.companyId });
  }
}

function buildIaPhase2Resolver_(spreadsheet) {
  var maps = readRawPhase2CompanyMaps_(spreadsheet);
  var ruleMetaById = {};
  var ruleSheet = spreadsheet.getSheetByName(IA_SHEET_NAMES.FOLLOWUP_RULES);
  if (ruleSheet && ruleSheet.getLastRow() > 1) {
    var ruleVals = ruleSheet.getDataRange().getValues();
    for (var rIdx = 1; rIdx < ruleVals.length; rIdx++) {
      var rRow = ruleVals[rIdx];
      var rId = String(rRow[0] || '').trim();
      if (!rId) continue;
      if (!ruleMetaById[rId]) {
        ruleMetaById[rId] = { count: 0, companyIds: [] };
      }
      ruleMetaById[rId].count += 1;
      var rComp = rRow.length > 9 ? String(rRow[9] || '').trim() : '';
      if (rComp && ruleMetaById[rId].companyIds.indexOf(rComp) === -1) {
        ruleMetaById[rId].companyIds.push(rComp);
      }
    }
  }

  var convById = {};
  var convSheet = spreadsheet.getSheetByName(IA_SHEET_NAMES.CONVERSATIONS);
  if (convSheet && convSheet.getLastRow() > 1) {
    var convVals = convSheet.getDataRange().getValues();
    for (var c = 1; c < convVals.length; c++) {
      var cRow = convVals[c];
      var convId = String(cRow[0] || '').trim();
      if (!convId) continue;
      var cSubId = String(cRow[1] || '').trim();
      var cReqId = String(cRow[2] || '').trim();
      var cRecId = String(cRow[3] || '').trim();
      var cOwnComp = cRow.length > 16 ? String(cRow[16] || '').trim() : '';
      var cSignals = [];
      if (cOwnComp) {
        cSignals.push({ source: 'Followup_Conversations.companyId', companyId: cOwnComp });
      }
      appendIaLookupSignal_(cSignals, 'Profile_Submissions', maps.subById, cSubId);
      appendIaLookupSignal_(cSignals, 'Requirements', maps.reqById, cReqId);
      if (cSignals.length > 0) {
        appendIaLookupSignal_(cSignals, 'Tracker_Users', maps.userById, cRecId);
      }
      var cRes = resolvePhase2CompanySignals_(
        cSignals,
        'Conversation ' + convId + ' has no linked submission or requirement with a verified companyId'
      );
      recordRawPhase2Lookup_(
        convById,
        convId,
        cRes.status === 'resolved' ? cRes.companyId : ''
      );
      if (cRes.status === 'ambiguous' && convById[convId]) {
        convById[convId].ambiguous = true;
        convById[convId].companyId = '';
        convById[convId].candidates = cRes.candidates || [];
      }
    }
  }

  return function (sheetName, row) {
    var signals = [];
    if (sheetName === IA_SHEET_NAMES.CALENDAR_META) {
      var uId = String(row[1] || '').trim();
      var uEmail = String(row[2] || '').trim().toLowerCase();
      appendIaLookupSignal_(signals, 'Tracker_Users(id)', maps.userById, uId);
      appendIaLookupSignal_(signals, 'Tracker_Users(email)', maps.userByEmail, uEmail);
      return resolvePhase2CompanySignals_(
        signals,
        'Calendar connection has no linked non-platform user with a verified companyId'
      );
    }
    if (sheetName === IA_SHEET_NAMES.SCHEDULES || sheetName === IA_SHEET_NAMES.CONVERSATIONS) {
      appendIaLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[1] || '').trim());
      appendIaLookupSignal_(signals, 'Requirements', maps.reqById, String(row[2] || '').trim());
      if (signals.length > 0) {
        appendIaLookupSignal_(signals, 'Tracker_Users', maps.userById, String(row[3] || '').trim());
      }
      return resolvePhase2CompanySignals_(
        signals,
        sheetName + ' row has no linked submission or requirement with a verified companyId'
      );
    }
    if (sheetName === IA_SHEET_NAMES.FOLLOWUP_RULES) {
      var ruleId = String(row[0] || '').trim();
      var meta = ruleId ? ruleMetaById[ruleId] : null;
      if (meta && (meta.count > 1 || meta.companyIds.length > 1)) {
        return {
          companyId: '',
          status: 'ambiguous',
          reason:
            'Follow-up rule ' +
            ruleId +
            ' appears in multiple rows or conflicting company scopes without an explicit verified companyId',
          candidates: meta.companyIds.slice(),
        };
      }
      return {
        companyId: '',
        status: 'unresolvable',
        reason:
          'Follow-up rule ' +
          (ruleId || '(blank)') +
          ' has no explicit verified companyId and cannot be guessed or defaulted to ' +
          DEFAULT_COMPANY_ID,
        candidates: [],
      };
    }
    if (sheetName === IA_SHEET_NAMES.CONSENTS) {
      appendIaLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[0] || '').trim());
      return resolvePhase2CompanySignals_(
        signals,
        'Consent row has no linked submission with a verified companyId'
      );
    }
    if (sheetName === IA_SHEET_NAMES.COMM_LOGS) {
      appendIaLookupSignal_(signals, 'Followup_Conversations', convById, String(row[1] || '').trim());
      appendIaLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[2] || '').trim());
      return resolvePhase2CompanySignals_(
        signals,
        'Communication log row has no linked conversation or submission with a verified companyId'
      );
    }
    return {
      companyId: '',
      status: 'unresolvable',
      reason: 'Unsupported sheet in Interview Automation Phase 2 migration: ' + sheetName,
      candidates: [],
    };
  };
}

function dryRunPhase2InterviewAutomation_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return inspectModuleCompanyIdTabs_(
    spreadsheet,
    getIaPhase2Specs_(),
    buildIaPhase2Resolver_(spreadsheet)
  );
}

function migratePhase2InterviewAutomation_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return backfillModuleCompanyIdTabs_(
    spreadsheet,
    getIaPhase2Specs_(),
    buildIaPhase2Resolver_(spreadsheet)
  );
}


