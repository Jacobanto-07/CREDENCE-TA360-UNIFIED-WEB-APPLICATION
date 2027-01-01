/**
 * Credence TA360 — Profile Submission Management Module (Google Apps Script)
 *
 * Save this file as `ProfileSubmissions.gs` in your existing Google Apps Script project
 * alongside `Code.gs` and `Tracker.gs`.
 *
 * Preserves all existing candidate registration sheets, Drive folders, Daily_Targets,
 * Monthly_Targets, Daily_Submissions, and OTP authentication handlers untouched.
 *
 * New Google Sheets tabs (created idempotently by `setupTrackerSheets()` / `setupProfileSubmissionSheets_()`):
 * 1. `Profile_Submissions` (A1:Y1 — column Y `location` added as optional trailing column)
 * 2. `Profile_Stage_History` (A1:J1)
 * 3. `Resume_Text_Cache` (A1:I1 — caches extracted PDF/DOCX resume text keyed by Drive file ID)
 *
 * Optional Script Properties:
 * - `PROFILE_RESUMES_DRIVE_FOLDER_ID` (or reuses existing `RESUME_FOLDER_ID` if present;
 *   otherwise creates a dedicated `Credence_TA360_Profile_Resumes` folder once and saves its ID).
 * - `GEMINI_API_KEY` (required for `tracker.profile.matchCandidates` and `tracker.profile.parseResume`).
 * - `GEMINI_MODEL` (optional; defaults to `gemini-2.5-flash`).
 */

var PROFILE_SHEET_NAMES = {
  SUBMISSIONS: 'Profile_Submissions',
  STAGE_HISTORY: 'Profile_Stage_History',
  RESUME_TEXT_CACHE: 'Resume_Text_Cache',
};

var PROFILE_HEADERS = {
  SUBMISSIONS: [
    'submissionId',
    'requirementId',
    'recruiterId',
    'candidateName',
    'mobile',
    'email',
    'totalExperience',
    'currentCompany',
    'currentCtc',
    'expectedCtc',
    'noticePeriod',
    'resumeFileName',
    'resumeFileId',
    'resumeUrl',
    'remarks',
    'shortlistStatus',
    'interviewStatus',
    'selectionStatus',
    'offerStatus',
    'doj',
    'sourceRegistrationId',
    'createdAt',
    'updatedAt',
    'updatedBy',
    'location',
    'companyId',
  ],
  STAGE_HISTORY: [
    'historyId',
    'submissionId',
    'requirementId',
    'recruiterId',
    'field',
    'previousValue',
    'newValue',
    'changedAt',
    'changedBy',
    'notes',
    'companyId',
  ],
  RESUME_TEXT_CACHE: [
    'resumeFileId',
    'resumeFileName',
    'mimeType',
    'fileUpdatedAt',
    'fileSizeBytes',
    'extractedText',
    'extractionStatus',
    'extractionMessage',
    'extractedAt',
    'companyId',
  ],
};

var PROFILE_STAGE_ENUMS = {
  shortlistStatus: ['Pending', 'Shortlisted', 'Rejected'],
  interviewStatus: ['Pending', 'Interviewed', 'Not Interviewed'],
  selectionStatus: ['Pending', 'Selected', 'Not Selected'],
  offerStatus: ['Pending', 'Offered', 'Not Offered'],
};

var PROFILE_RESUME_MAX_BYTES = 1 * 1024 * 1024; // 1 MB (matches public registration rule)

/**
 * Called by `dispatchTrackerAction_` in `Tracker.gs`.
 * Returns ContentService TextOutput when `action` starts with `tracker.profile.`,
 * or null otherwise.
 */
function dispatchProfileSubmissionAction_(action, body) {
  if (!action || action.indexOf('tracker.profile.') !== 0) {
    return null;
  }

  try {
    var profileAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER', 'RECRUITER']);
    var psAllowed =
      typeof isPlatformAdminRole_ === 'function'
        ? isPlatformAdminRole_(profileAuth.role) ||
          isCompanyAdminRole_(profileAuth.role) ||
          isRecruiterRole_(profileAuth.role)
        : profileAuth.role === 'SUPER_ADMIN' ||
          profileAuth.role === 'ADMIN_MANAGER' ||
          profileAuth.role === 'RECRUITER';
    if (!psAllowed) {
      throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
    }

    if (action === 'tracker.profile.create') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileCreate_(body.profile || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.update') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileUpdate_(body.profile || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.list') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileList_(body.filters || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.getById') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetById_(body.submissionId || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.listByRequirement') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileListByRequirement_(body.requirementId || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.updateStage') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileUpdateStage_(body.stageUpdate || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.getStageHistory') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetStageHistory_(body.submissionId || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.getSummary') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetSummary_(body.filters || body, profileAuth),
      });
    }

    if (action === 'tracker.profile.getResumeCorpus') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetResumeCorpus_(body, profileAuth),
      });
    }

    if (action === 'tracker.profile.matchCandidates') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileMatchCandidates_(body, profileAuth),
      });
    }

    if (action === 'tracker.profile.parseResume') {
      return trackerJsonResponse_({
        success: true,
        data: handleProfileParseResume_(body.resume || body, profileAuth),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported profile submission action: ' + action,
    });
  } catch (err) {
    var psErrResp = {
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'PROFILE_SUBMISSION_ERROR',
      message: err && err.message ? err.message : 'Unexpected profile submission error.',
    };
    if (err && err.trackerData) {
      psErrResp.data = err.trackerData;
    }
    return trackerJsonResponse_(psErrResp);
  }
}

/**
 * Idempotently creates `Profile_Submissions`, `Profile_Stage_History`, and `Resume_Text_Cache` sheets.
 * Called automatically from `setupTrackerSheets()`.
 */
function setupProfileSubmissionSheets_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  ensureTrackerSheet_(spreadsheet, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  ensureTrackerSheet_(spreadsheet, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
  ensureTrackerSheet_(spreadsheet, PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE, PROFILE_HEADERS.RESUME_TEXT_CACHE);
}

/* -------------------------------------------------------------------------- */
/*                               Action Handlers                              */
/* -------------------------------------------------------------------------- */

function handleProfileCreate_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Candidate profile payload is required.');
  }

  var ss = null;
  var record = null;
  var updatedBy = '';

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var users = readUsersRows_(usersSheet);

    var requirementId = String(input.requirementId || '').trim();
    if (!requirementId) {
      throw trackerError_('VALIDATION_ERROR', 'Requirement ID is required.');
    }

    var reqLookupSs = masterSs;
    var reqHintCompany = input.companyId ? String(input.companyId).trim() : '';
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, reqHintCompany, masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var requirement = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var candReqSheet = ensureTrackerSheet_(candSs, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
      var foundReq = findRequirementById_(readRequirementsRows_(candReqSheet), requirementId);
      if (foundReq) {
        requirement = foundReq;
        reqLookupSs = candSs;
        break;
      }
    }
    if (!requirement) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + requirementId);
    }

    ss = reqLookupSs;
    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);

    var reqCompanyId = String(requirement.companyId || '').trim() || profileLegacyCompanyFallback_();
    if (isProfilePhase2Active_() && !reqCompanyId) {
      throw trackerError_(
        'VALIDATION_ERROR',
        'Requirement ' + requirementId + ' is missing a verified companyId.'
      );
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, reqCompanyId, 'Requirement ' + requirementId);
    }

    var isRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';

    // Determine recruiterId strictly from authenticated session for Recruiters
    var recruiterId = isRecruiter
      ? auth.userId
      : String(input.recruiterId || auth.userId).trim();

    if (isRecruiter) {
      if (input.recruiterId && String(input.recruiterId).trim() !== auth.userId) {
        throw trackerError_(
          'FORBIDDEN',
          'Recruiters can only submit candidate profiles under their own account.'
        );
      }
      if (requirement.assignedRecruiterIds.indexOf(auth.userId) === -1) {
        throw trackerError_(
          'FORBIDDEN',
          'You are not assigned to requirement ' + requirementId + '.'
        );
      }
      if (requirement.status !== 'Open') {
        throw trackerError_(
          'VALIDATION_ERROR',
          'Cannot submit profiles for a requirement that is ' + requirement.status + '.'
        );
      }
    } else {
      var recruiterObj = findUserById_(users, recruiterId);
      if (!recruiterObj) {
        throw trackerError_('VALIDATION_ERROR', 'Selected recruiter account not found.');
      }
      var recruiterCompanyId =
        String(recruiterObj.companyId || '').trim() || profileLegacyCompanyFallback_();
      if (
        !(typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth.role)) &&
        (!recruiterCompanyId || recruiterCompanyId !== reqCompanyId)
      ) {
        throw trackerError_(
          'FORBIDDEN',
          'Selected recruiter belongs to another organization.'
        );
      }
    }

    var fields = validateProfileFields_(input, true);
    var existing = readProfileSubmissionRows_(profileSheet);

    assertNoDuplicateProfile_(existing, requirementId, fields.email, fields.mobile, null);

    // Check centralised Candidate_Pool BEFORE uploading any resume to Drive.
    var poolCandidate = null;
    var resolvedCandidateId = String(input.candidateId || '').trim();
    if (resolvedCandidateId) {
      poolCandidate = findPoolCandidateById_(masterSs, resolvedCandidateId);
      if (!poolCandidate) {
        throw trackerError_('NOT_FOUND', 'Selected candidate was not found in the central pool.');
      }
      if (!isPoolCandidateSelectableBy_(poolCandidate, auth)) {
        throw trackerError_(
          'CONSENT_REQUIRED',
          'This candidate is not currently available for selection from the shared hiring pool.'
        );
      }
    } else if (input.resume && typeof input.resume === 'object' && input.resume.base64Content) {
      var dupInPool = findPoolCandidateByContact_(masterSs, fields.email, fields.mobile);
      if (dupInPool) {
        appendPoolAccessLog_(
          masterSs,
          dupInPool.candidateId,
          'DUPLICATE_BLOCKED',
          auth,
          'Duplicate resume upload blocked on requirement ' + requirementId
        );
        if (isPoolCandidateSelectableBy_(dupInPool, auth)) {
          var dupErr = trackerError_(
            'DUPLICATE_IN_POOL',
            'This candidate already exists in the central hiring pool. Please use Select Existing Candidate instead of uploading a duplicate resume.'
          );
          dupErr.trackerData = {
            candidateId: dupInPool.candidateId,
            canSelectExisting: true,
          };
          throw dupErr;
        }
        throw trackerError_(
          'DUPLICATE_IN_POOL_RESTRICTED',
          'A candidate matching these details already exists in the central pool and is not currently available for selection.'
        );
      }
    }

    var resumeMeta = { resumeFileName: '', resumeFileId: '', resumeUrl: '' };
    if (poolCandidate) {
      // Reuse canonical central resume reference with zero duplicate Drive upload.
      resumeMeta = {
        resumeFileName: poolCandidate.resumeFileName || '',
        resumeFileId: poolCandidate.resumeFileId || '',
        resumeUrl: poolCandidate.resumeUrl || '',
      };
    } else if (input.resume && typeof input.resume === 'object' && input.resume.base64Content) {
      resumeMeta = saveCentralPoolResumeToDrive_(input.resume, fields.candidateName, requirementId);
    }

    var now = new Date().toISOString();
    var submissionId = generateTrackerId_('PRF');
    updatedBy = formatActorLabel_(auth);
    var sourceRegistrationId = String(input.sourceRegistrationId || '').trim();

    if (!resolvedCandidateId) {
      // Register new candidate in central Candidate_Pool defaulting to Pending / Restricted.
      var existingMatch = findPoolCandidateByContact_(masterSs, fields.email, fields.mobile);
      if (existingMatch) {
        resolvedCandidateId = existingMatch.candidateId;
      } else {
        var createdPool = createCentralPoolCandidate_(masterSs, {
          fullName: fields.candidateName,
          email: fields.email,
          mobile: fields.mobile,
          totalExperience: fields.totalExperience,
          currentCompany: fields.currentCompany,
          currentDesignation: '',
          location: fields.location,
          resumeFileName: resumeMeta.resumeFileName,
          resumeFileId: resumeMeta.resumeFileId,
          resumeUrl: resumeMeta.resumeUrl,
          poolVisibility: 'Restricted',
          poolConsentStatus: 'Pending',
          consentSource: 'Recruiter Upload (Unverified)',
          sourceType: 'Recruiter Upload',
          sourceCompanyId: reqCompanyId,
          updatedBy: updatedBy,
        });
        resolvedCandidateId = createdPool.candidateId;
      }
    } else {
      appendPoolAccessLog_(
        masterSs,
        resolvedCandidateId,
        'LINK_TO_REQ',
        auth,
        'Linked to requirement ' + requirementId
      );
    }

    record = {
      submissionId: submissionId,
      requirementId: requirementId,
      recruiterId: recruiterId,
      candidateName: poolCandidate ? poolCandidate.fullName || fields.candidateName : fields.candidateName,
      mobile: poolCandidate ? poolCandidate.mobile || fields.mobile : fields.mobile,
      email: poolCandidate ? poolCandidate.email || fields.email : fields.email,
      totalExperience: poolCandidate ? poolCandidate.totalExperience || fields.totalExperience : fields.totalExperience,
      currentCompany: poolCandidate ? poolCandidate.currentCompany || fields.currentCompany : fields.currentCompany,
      currentCtc: fields.currentCtc,
      expectedCtc: fields.expectedCtc,
      noticePeriod: fields.noticePeriod,
      resumeFileName: resumeMeta.resumeFileName,
      resumeFileId: resumeMeta.resumeFileId,
      resumeUrl: poolCandidate ? '' : resumeMeta.resumeUrl,
      remarks: fields.remarks,
      shortlistStatus: 'Pending',
      interviewStatus: 'Pending',
      selectionStatus: 'Pending',
      offerStatus: 'Pending',
      doj: '',
      sourceRegistrationId: sourceRegistrationId,
      createdAt: now,
      updatedAt: now,
      updatedBy: updatedBy,
      location: fields.location,
      companyId: reqCompanyId,
      candidateId: resolvedCandidateId,
    };

    profileSheet.appendRow(profileRecordToRow_(record));
  } finally {
    lock.releaseLock();
  }

  // Run non-blocking automation hook strictly after releasing the script lock
  if (typeof triggerInterviewAutomationStageHook_ === 'function') {
    triggerInterviewAutomationStageHook_(ss, record.submissionId, 'Profile Submission', record.submissionId, updatedBy);
  }
  return { profile: record };
}

function handleProfileUpdate_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Candidate profile payload is required.');
  }

  var submissionId = String(input.submissionId || '').trim();
  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, input.companyId ? String(input.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var profileSheet = null;
    var existing = [];
    var matchIdx = -1;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var candSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var candRows = readProfileSubmissionRows_(candSheet);
      var candIdx = findProfileIndexById_(candRows, submissionId);
      if (candIdx !== -1) {
        ss = candSs;
        profileSheet = candSheet;
        existing = candRows;
        matchIdx = candIdx;
        break;
      }
    }
    if (matchIdx === -1 || !profileSheet) {
      throw trackerError_('NOT_FOUND', 'Profile submission not found: ' + submissionId);
    }

    var current = existing[matchIdx];
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, current.companyId, 'Profile submission');
    }
    var isRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    if (isRecruiter && current.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only edit your own submitted profiles.');
    }

    // Merge only permitted candidate fields (preserve submissionId, requirementId, recruiterId, createdAt, stages)
    var merged = {
      candidateName: input.candidateName !== undefined ? input.candidateName : current.candidateName,
      mobile: input.mobile !== undefined ? input.mobile : current.mobile,
      email: input.email !== undefined ? input.email : current.email,
      totalExperience: input.totalExperience !== undefined ? input.totalExperience : current.totalExperience,
      currentCompany: input.currentCompany !== undefined ? input.currentCompany : current.currentCompany,
      currentCtc: input.currentCtc !== undefined ? input.currentCtc : current.currentCtc,
      expectedCtc: input.expectedCtc !== undefined ? input.expectedCtc : current.expectedCtc,
      noticePeriod: input.noticePeriod !== undefined ? input.noticePeriod : current.noticePeriod,
      remarks: input.remarks !== undefined ? input.remarks : current.remarks,
      location: input.location !== undefined ? input.location : current.location,
    };

    var fields = validateProfileFields_(merged, true);
    assertNoDuplicateProfile_(existing, current.requirementId, fields.email, fields.mobile, current.submissionId);

    var resumeMeta = {
      resumeFileName: current.resumeFileName,
      resumeFileId: current.resumeFileId,
      resumeUrl: current.resumeUrl,
    };
    if (input.resume && typeof input.resume === 'object' && input.resume.base64Content) {
      resumeMeta = saveProfileResumeToDrive_(input.resume, fields.candidateName, current.requirementId, current.companyId);
    }

    var now = new Date().toISOString();
    var updated = {
      submissionId: current.submissionId,
      requirementId: current.requirementId,
      recruiterId: current.recruiterId,
      candidateName: fields.candidateName,
      mobile: fields.mobile,
      email: fields.email,
      totalExperience: fields.totalExperience,
      currentCompany: fields.currentCompany,
      currentCtc: fields.currentCtc,
      expectedCtc: fields.expectedCtc,
      noticePeriod: fields.noticePeriod,
      resumeFileName: resumeMeta.resumeFileName,
      resumeFileId: resumeMeta.resumeFileId,
      resumeUrl: resumeMeta.resumeUrl,
      remarks: fields.remarks,
      shortlistStatus: current.shortlistStatus,
      interviewStatus: current.interviewStatus,
      selectionStatus: current.selectionStatus,
      offerStatus: current.offerStatus,
      doj: current.doj,
      sourceRegistrationId: current.sourceRegistrationId,
      createdAt: current.createdAt,
      updatedAt: now,
      updatedBy: formatActorLabel_(auth),
      location: fields.location,
      companyId: current.companyId || '',
      candidateId: current.candidateId || '',
    };

    var rowNumber = findProfileSheetRowNumber_(profileSheet, current.submissionId);
    if (rowNumber === -1) {
      throw trackerError_('NOT_FOUND', 'Unable to locate row for ' + submissionId);
    }
    profileSheet
      .getRange(rowNumber, 1, 1, PROFILE_HEADERS.SUBMISSIONS.length)
      .setValues([profileRecordToRow_(updated)]);

    return { profile: updated };
  } finally {
    lock.releaseLock();
  }
}

function handleProfileList_(filters, auth) {
  var masterSs = getTrackerSpreadsheet_();
  var reqRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';
  var reqRequirementId = filters && filters.requirementId ? String(filters.requirementId).trim() : '';
  var reqCompanyId = filters && filters.companyId ? String(filters.companyId).trim() : '';
  if (typeof resolveEffectiveCompanyScope_ === 'function') {
    resolveEffectiveCompanyScope_(auth, reqCompanyId);
  }
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';

  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, reqCompanyId, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };

  var allProfiles = [];
  var allRequirements = [];
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var tenantSs = scopeInfo.spreadsheets[si];
    var profileSheet = tenantSs.getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS);
    var reqSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.REQUIREMENTS);
    if (profileSheet) {
      allProfiles = allProfiles.concat(readProfileSubmissionRows_(profileSheet));
    }
    if (reqSheet) {
      allRequirements = allRequirements.concat(readRequirementsRows_(reqSheet));
    }
  }

  if (reqRequirementId) {
    var reqObj = findRequirementById_(allRequirements, reqRequirementId);
    if (reqObj && typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, reqObj.companyId, 'Requirement ' + reqRequirementId);
    }
    if (isRecruiter) {
      if (!reqObj || reqObj.assignedRecruiterIds.indexOf(auth.userId) === -1) {
        throw trackerError_('FORBIDDEN', 'You are not assigned to requirement ' + reqRequirementId + '.');
      }
    }
  }

  if (isRecruiter && reqRecruiterId && reqRecruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'Recruiters can only access their own submitted profiles.');
  }

  var filtered = filterProfiles_(allProfiles, filters || {}, auth);
  filtered.sort(function (a, b) {
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return { profiles: filtered };
}

function handleProfileGetById_(rawInput, auth) {
  var submissionId = typeof rawInput === 'string'
    ? rawInput.trim()
    : String((rawInput && rawInput.submissionId) || '').trim();

  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  }

  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, rawInput && rawInput.companyId ? String(rawInput.companyId).trim() : '', masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  var ss = masterSs;
  var historySheet = null;
  var allProfiles = [];
  var idx = -1;
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var candSs = scopeInfo.spreadsheets[si];
    var candProfileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var candProfiles = readProfileSubmissionRows_(candProfileSheet);
    var candIdx = findProfileIndexById_(candProfiles, submissionId);
    if (candIdx !== -1) {
      ss = candSs;
      historySheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
      allProfiles = candProfiles;
      idx = candIdx;
      break;
    }
  }
  if (idx === -1 || !historySheet) {
    throw trackerError_('NOT_FOUND', 'Profile submission not found.');
  }

  var profile = allProfiles[idx];
  if (typeof enforceRecordCompanyAccess_ === 'function') {
    enforceRecordCompanyAccess_(auth, profile.companyId, 'Candidate profile');
  }
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  if (isRecruiter && profile.recruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'You are not authorized to view this candidate profile.');
  }

  var history = readStageHistoryRows_(historySheet).filter(function (h) {
    return h.submissionId === submissionId;
  });
  history.sort(function (a, b) {
    return String(b.changedAt || '').localeCompare(String(a.changedAt || ''));
  });

  return { profile: profile, history: history };
}

function handleProfileListByRequirement_(rawInput, auth) {
  var requirementId = typeof rawInput === 'string'
    ? rawInput.trim()
    : String((rawInput && rawInput.requirementId) || '').trim();

  if (!requirementId) {
    throw trackerError_('VALIDATION_ERROR', 'requirementId is required.');
  }

  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, rawInput && rawInput.companyId ? String(rawInput.companyId).trim() : '', masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  var ss = masterSs;
  var profileSheet = null;
  var requirement = null;
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var candSs = scopeInfo.spreadsheets[si];
    var candReqSheet = ensureTrackerSheet_(candSs, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
    var foundReq = findRequirementById_(readRequirementsRows_(candReqSheet), requirementId);
    if (foundReq) {
      ss = candSs;
      profileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      requirement = foundReq;
      break;
    }
  }
  if (!requirement || !profileSheet) {
    throw trackerError_('NOT_FOUND', 'Requirement not found: ' + requirementId);
  }

  if (typeof enforceRecordCompanyAccess_ === 'function') {
    enforceRecordCompanyAccess_(auth, requirement.companyId, 'Requirement ' + requirementId);
  }
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  if (isRecruiter && requirement.assignedRecruiterIds.indexOf(auth.userId) === -1) {
    throw trackerError_('FORBIDDEN', 'You are not assigned to requirement ' + requirementId + '.');
  }

  var reqCompanyId = String(requirement.companyId || '').trim() || profileLegacyCompanyFallback_();
  var profiles = readProfileSubmissionRows_(profileSheet).filter(function (p) {
    if (p.requirementId !== requirementId) return false;
    var profCompanyId = String(p.companyId || '').trim() || profileLegacyCompanyFallback_();
    if (reqCompanyId && profCompanyId !== reqCompanyId) return false;
    if (isRecruiter && p.recruiterId !== auth.userId) return false;
    return true;
  });

  profiles.sort(function (a, b) {
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return {
    requirementId: requirementId,
    counts: computeStageCounts_(profiles),
    profiles: profiles,
  };
}

function handleProfileUpdateStage_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Stage update payload is required.');
  }

  var submissionId = String(input.submissionId || '').trim();
  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  }

  var ss = null;
  var actor = '';
  var updated = null;
  var changedEntries = [];
  var fullHistory = [];

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, input.companyId ? String(input.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var profileSheet = null;
    var historySheet = null;
    var existing = [];
    var idx = -1;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var candProfileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var candProfiles = readProfileSubmissionRows_(candProfileSheet);
      var candIdx = findProfileIndexById_(candProfiles, submissionId);
      if (candIdx !== -1) {
        ss = candSs;
        profileSheet = candProfileSheet;
        historySheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
        existing = candProfiles;
        idx = candIdx;
        break;
      }
    }
    if (idx === -1 || !profileSheet || !historySheet) {
      throw trackerError_('NOT_FOUND', 'Profile submission not found: ' + submissionId);
    }

    var current = existing[idx];
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, current.companyId, 'Profile submission');
    }
    var isRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    if (isRecruiter && current.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only update stages on your own submitted profiles.');
    }

    var notes = String(input.notes || '').trim();
    var now = new Date().toISOString();
    actor = formatActorLabel_(auth);
    changedEntries = [];

    updated = {
      submissionId: current.submissionId,
      requirementId: current.requirementId,
      recruiterId: current.recruiterId,
      candidateName: current.candidateName,
      mobile: current.mobile,
      email: current.email,
      totalExperience: current.totalExperience,
      currentCompany: current.currentCompany,
      currentCtc: current.currentCtc,
      expectedCtc: current.expectedCtc,
      noticePeriod: current.noticePeriod,
      resumeFileName: current.resumeFileName,
      resumeFileId: current.resumeFileId,
      resumeUrl: current.resumeUrl,
      remarks: current.remarks,
      shortlistStatus: current.shortlistStatus,
      interviewStatus: current.interviewStatus,
      selectionStatus: current.selectionStatus,
      offerStatus: current.offerStatus,
      doj: current.doj,
      sourceRegistrationId: current.sourceRegistrationId,
      createdAt: current.createdAt,
      updatedAt: now,
      updatedBy: actor,
      location: current.location,
      companyId: current.companyId || '',
    };

    var stageKeys = ['shortlistStatus', 'interviewStatus', 'selectionStatus', 'offerStatus'];
    for (var i = 0; i < stageKeys.length; i++) {
      var key = stageKeys[i];
      if (input[key] !== undefined && input[key] !== null && String(input[key]).trim() !== '') {
        var nextVal = String(input[key]).trim();
        var allowed = PROFILE_STAGE_ENUMS[key];
        if (allowed.indexOf(nextVal) === -1) {
          throw trackerError_(
            'VALIDATION_ERROR',
            'Invalid value "' + nextVal + '" for ' + key + '. Allowed: ' + allowed.join(', ')
          );
        }
        if (nextVal !== current[key]) {
          changedEntries.push({
            historyId: generateTrackerId_('HST'),
            submissionId: current.submissionId,
            requirementId: current.requirementId,
            recruiterId: current.recruiterId,
            field: key,
            previousValue: current[key],
            newValue: nextVal,
            changedAt: now,
            changedBy: actor,
            notes: notes,
          });
          updated[key] = nextVal;
        }
      }
    }

    if (input.doj !== undefined) {
      var rawDoj = String(input.doj == null ? '' : input.doj).trim();
      var normalizedDoj = '';
      if (rawDoj !== '') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDoj)) {
          throw trackerError_('VALIDATION_ERROR', 'DOJ must be formatted as YYYY-MM-DD.');
        }
        normalizedDoj = rawDoj;
      }
      if (normalizedDoj !== current.doj) {
        changedEntries.push({
          historyId: generateTrackerId_('HST'),
          submissionId: current.submissionId,
          requirementId: current.requirementId,
          recruiterId: current.recruiterId,
          field: 'doj',
          previousValue: current.doj,
          newValue: normalizedDoj,
          changedAt: now,
          changedBy: actor,
          notes: notes,
        });
        updated.doj = normalizedDoj;
      }
    }

    if (changedEntries.length === 0) {
      var unchangedHistory = readStageHistoryRows_(historySheet).filter(function (h) {
        return h.submissionId === submissionId;
      });
      unchangedHistory.sort(function (a, b) {
        return String(b.changedAt || '').localeCompare(String(a.changedAt || ''));
      });
      return { profile: current, history: unchangedHistory, changedCount: 0 };
    }

    var rowNumber = findProfileSheetRowNumber_(profileSheet, current.submissionId);
    if (rowNumber === -1) {
      throw trackerError_('NOT_FOUND', 'Unable to locate row for ' + submissionId);
    }
    profileSheet
      .getRange(rowNumber, 1, 1, PROFILE_HEADERS.SUBMISSIONS.length)
      .setValues([profileRecordToRow_(updated)]);

    if (changedEntries.length > 0) {
      var batchRows = [];
      for (var j = 0; j < changedEntries.length; j++) {
        var entry = changedEntries[j];
        batchRows.push([
          entry.historyId,
          entry.submissionId,
          entry.requirementId,
          entry.recruiterId,
          entry.field,
          sanitizeCell_(entry.previousValue),
          sanitizeCell_(entry.newValue),
          entry.changedAt,
          sanitizeCell_(entry.changedBy),
          sanitizeCell_(entry.notes),
          updated.companyId || '',
        ]);
      }
      var startHistoryRow = Math.max(2, historySheet.getLastRow() + 1);
      historySheet
        .getRange(startHistoryRow, 1, batchRows.length, PROFILE_HEADERS.STAGE_HISTORY.length)
        .setValues(batchRows);
    }

    fullHistory = readStageHistoryRows_(historySheet).filter(function (h) {
      return h.submissionId === submissionId;
    });
    fullHistory.sort(function (a, b) {
      return String(b.changedAt || '').localeCompare(String(a.changedAt || ''));
    });
  } finally {
    lock.releaseLock();
  }

  // Run non-blocking automation hooks strictly after releasing the script lock
  if (typeof triggerInterviewAutomationStageHook_ === 'function') {
    for (var k = 0; k < changedEntries.length; k++) {
      var ch = changedEntries[k];
      if (ch.field === 'interviewStatus' && ch.newValue === 'Interviewed') {
        triggerInterviewAutomationStageHook_(ss, updated.submissionId, 'Interview Completion', ch.historyId, actor);
      } else if (ch.field === 'offerStatus' && ch.newValue === 'Offered') {
        triggerInterviewAutomationStageHook_(ss, updated.submissionId, 'Offer', 'OFFER-' + updated.submissionId, actor);
      } else if (ch.field === 'doj' && ch.newValue) {
        triggerInterviewAutomationStageHook_(ss, updated.submissionId, 'Joining', 'JOIN-' + updated.submissionId + '-' + ch.newValue, actor);
      }
    }
  }

  return {
    profile: updated,
    history: fullHistory,
    changedCount: changedEntries.length,
  };
}

function handleProfileGetStageHistory_(rawInput, auth) {
  var submissionId = typeof rawInput === 'string'
    ? rawInput.trim()
    : String((rawInput && rawInput.submissionId) || '').trim();

  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  }

  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, rawInput && rawInput.companyId ? String(rawInput.companyId).trim() : '', masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  var historySheet = null;
  var allProfiles = [];
  var idx = -1;
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var candSs = scopeInfo.spreadsheets[si];
    var candProfileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var candProfiles = readProfileSubmissionRows_(candProfileSheet);
    var candIdx = findProfileIndexById_(candProfiles, submissionId);
    if (candIdx !== -1) {
      historySheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
      allProfiles = candProfiles;
      idx = candIdx;
      break;
    }
  }
  if (idx === -1 || !historySheet) {
    throw trackerError_('NOT_FOUND', 'Profile submission not found.');
  }

  if (typeof enforceRecordCompanyAccess_ === 'function') {
    enforceRecordCompanyAccess_(auth, allProfiles[idx].companyId, 'Profile submission');
  }
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  if (isRecruiter && allProfiles[idx].recruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'You are not authorized to view stage history for this profile.');
  }

  var history = readStageHistoryRows_(historySheet).filter(function (h) {
    return h.submissionId === submissionId;
  });
  history.sort(function (a, b) {
    return String(b.changedAt || '').localeCompare(String(a.changedAt || ''));
  });

  return { submissionId: submissionId, history: history };
}

function handleProfileGetSummary_(filters, auth) {
  var masterSs = getTrackerSpreadsheet_();
  var reqRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';

  var reqCompanyId = filters && filters.companyId ? String(filters.companyId).trim() : '';
  if (typeof resolveEffectiveCompanyScope_ === 'function') {
    resolveEffectiveCompanyScope_(auth, reqCompanyId);
  }
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  if (isRecruiter && reqRecruiterId && reqRecruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'Recruiters can only view their own submission summary.');
  }

  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, reqCompanyId, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  var allProfiles = [];
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var profileSheet = scopeInfo.spreadsheets[si].getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS);
    if (profileSheet) {
      allProfiles = allProfiles.concat(readProfileSubmissionRows_(profileSheet));
    }
  }
  var filtered = filterProfiles_(allProfiles, filters || {}, auth);

  var byRecruiterMap = {};
  var byRequirementMap = {};
  var trackingMap = {};

  for (var i = 0; i < filtered.length; i++) {
    var p = filtered[i];

    if (!byRecruiterMap[p.recruiterId]) {
      byRecruiterMap[p.recruiterId] = [];
    }
    byRecruiterMap[p.recruiterId].push(p);

    if (!byRequirementMap[p.requirementId]) {
      byRequirementMap[p.requirementId] = [];
    }
    byRequirementMap[p.requirementId].push(p);

    var dateOnly = String(p.createdAt || '').slice(0, 10) || 'Unknown';
    var trackKey = dateOnly + '::' + p.recruiterId;
    if (!trackingMap[trackKey]) {
      trackingMap[trackKey] = {
        date: dateOnly,
        recruiterId: p.recruiterId,
        latestTimestamp: p.createdAt,
        profiles: [],
      };
    }
    trackingMap[trackKey].profiles.push(p);
    if (String(p.createdAt || '') > String(trackingMap[trackKey].latestTimestamp || '')) {
      trackingMap[trackKey].latestTimestamp = p.createdAt;
    }
  }

  var byRecruiter = Object.keys(byRecruiterMap).map(function (rid) {
    var counts = computeStageCounts_(byRecruiterMap[rid]);
    counts.recruiterId = rid;
    return counts;
  });

  var byRequirement = Object.keys(byRequirementMap).map(function (reqId) {
    var counts = computeStageCounts_(byRequirementMap[reqId]);
    counts.requirementId = reqId;
    return counts;
  });

  var trackingRows = Object.keys(trackingMap)
    .map(function (key) {
      var bucket = trackingMap[key];
      var counts = computeStageCounts_(bucket.profiles);
      return {
        date: bucket.date,
        latestSubmissionAt: bucket.latestTimestamp,
        recruiterId: bucket.recruiterId,
        totalSubmitted: counts.totalSubmitted,
        shortlisted: counts.shortlisted,
        rejected: counts.rejected,
        interviewed: counts.interviewed,
        selected: counts.selected,
        offered: counts.offered,
        joined: counts.joined,
      };
    })
    .sort(function (a, b) {
      return String(b.latestSubmissionAt || '').localeCompare(String(a.latestSubmissionAt || ''));
    });

  return {
    totals: computeStageCounts_(filtered),
    byRecruiter: byRecruiter,
    byRequirement: byRequirement,
    trackingRows: trackingRows,
  };
}

/* -------------------------------------------------------------------------- */
/*                       Validation & Drive Storage Helpers                   */
/* -------------------------------------------------------------------------- */

function validateProfileFields_(input, requireAll) {
  var candidateName = String(input.candidateName || '').trim();
  var mobile = String(input.mobile || '').trim();
  var email = normalizeEmail_(input.email);
  var totalExperience = String(input.totalExperience == null ? '' : input.totalExperience).trim();
  var currentCompany = String(input.currentCompany || '').trim();
  var currentCtc = String(input.currentCtc || '').trim();
  var expectedCtc = String(input.expectedCtc || '').trim();
  var noticePeriod = String(input.noticePeriod || '').trim();
  var remarks = String(input.remarks || '').trim();
  var location = String(input.location || '').trim();

  if (requireAll) {
    if (!candidateName || candidateName.length < 2) {
      throw trackerError_('VALIDATION_ERROR', 'Candidate Name is required (minimum 2 characters).');
    }
    var digits = mobile.replace(/\D/g, '');
    if (!mobile || digits.length < 10 || digits.length > 15) {
      throw trackerError_('VALIDATION_ERROR', 'Enter a valid Mobile Number with 10 to 15 digits.');
    }
    if (!isValidEmail_(email)) {
      throw trackerError_('VALIDATION_ERROR', 'Enter a valid Email Address.');
    }
    var expNum = Number(totalExperience);
    if (totalExperience === '' || !isFinite(expNum) || expNum < 0 || expNum > 50) {
      throw trackerError_('VALIDATION_ERROR', 'Enter a valid Total Experience between 0 and 50 years.');
    }
    if (!currentCompany) {
      throw trackerError_('VALIDATION_ERROR', 'Current Company is required.');
    }
    if (!currentCtc) {
      throw trackerError_('VALIDATION_ERROR', 'Current CTC is required.');
    }
    if (!expectedCtc) {
      throw trackerError_('VALIDATION_ERROR', 'Expected CTC is required.');
    }
    if (!noticePeriod) {
      throw trackerError_('VALIDATION_ERROR', 'Notice Period is required.');
    }
  }

  return {
    candidateName: candidateName.slice(0, 120),
    mobile: mobile.slice(0, 24),
    email: email.slice(0, 160),
    totalExperience: totalExperience.slice(0, 20),
    currentCompany: currentCompany.slice(0, 120),
    currentCtc: currentCtc.slice(0, 60),
    expectedCtc: expectedCtc.slice(0, 60),
    noticePeriod: noticePeriod.slice(0, 60),
    remarks: remarks.slice(0, 1000),
    location: location.slice(0, 120),
  };
}

function assertNoDuplicateProfile_(existingProfiles, requirementId, email, mobile, excludeSubmissionId) {
  var normEmail = normalizeEmail_(email);
  var normPhone = normalizePhoneDigits_(mobile);

  for (var i = 0; i < existingProfiles.length; i++) {
    var p = existingProfiles[i];
    if (p.requirementId !== requirementId) continue;
    if (excludeSubmissionId && p.submissionId === excludeSubmissionId) continue;

    if (normEmail && normalizeEmail_(p.email) === normEmail) {
      throw trackerError_(
        'DUPLICATE_PROFILE',
        'A candidate profile with email ' + normEmail + ' has already been submitted for requirement ' + requirementId + '.'
      );
    }
    if (normPhone && normPhone.length >= 10 && normalizePhoneDigits_(p.mobile) === normPhone) {
      throw trackerError_(
        'DUPLICATE_PROFILE',
        'A candidate profile with mobile number ' + mobile + ' has already been submitted for requirement ' + requirementId + '.'
      );
    }
  }
}

function saveProfileResumeToDrive_(resumeObj, candidateName, requirementId, optCompanyId) {
  var rawName = String(resumeObj.fileName || 'resume.pdf').trim();
  var lowerName = rawName.toLowerCase();
  var isPdf = /\.pdf$/i.test(lowerName);
  var isDocx = /\.docx$/i.test(lowerName);
  var isDoc = /\.doc$/i.test(lowerName) && !isDocx;

  if (!isPdf && !isDocx && !isDoc) {
    throw trackerError_('VALIDATION_ERROR', 'Only PDF, DOC, or DOCX resumes are accepted.');
  }

  var mimeType = String(resumeObj.mimeType || '').trim().toLowerCase();
  var allowedMimes = [
    'application/pdf',
    'application/msword',
    'application/x-msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ];
  if (mimeType && mimeType !== 'application/octet-stream' && allowedMimes.indexOf(mimeType) === -1) {
    throw trackerError_('VALIDATION_ERROR', 'Invalid resume MIME type. Only PDF, DOC, or DOCX documents are accepted.');
  }

  var base64 = String(resumeObj.base64Content || '').trim();
  if (!base64) {
    throw trackerError_('VALIDATION_ERROR', 'Resume file content is empty.');
  }

  var decodedBytes = Utilities.base64Decode(base64);
  if (!decodedBytes || decodedBytes.length === 0) {
    throw trackerError_('VALIDATION_ERROR', 'Resume file appears to be empty or corrupted.');
  }
  if (decodedBytes.length > PROFILE_RESUME_MAX_BYTES) {
    throw trackerError_('VALIDATION_ERROR', 'Resume file exceeds the 1 MB limit.');
  }

  var targetMime = 'application/pdf';
  if (isPdf) {
    // Verify PDF magic header (%PDF-)
    if (
      decodedBytes.length < 5 ||
      (decodedBytes[0] & 0xff) !== 37 || // %
      (decodedBytes[1] & 0xff) !== 80 || // P
      (decodedBytes[2] & 0xff) !== 68 || // D
      (decodedBytes[3] & 0xff) !== 70 || // F
      (decodedBytes[4] & 0xff) !== 45    // -
    ) {
      throw trackerError_('VALIDATION_ERROR', 'Uploaded file is not a valid PDF document.');
    }
    targetMime = 'application/pdf';
  } else if (isDocx) {
    // Verify ZIP/DOCX magic header (PK\x03\x04)
    if (
      decodedBytes.length < 4 ||
      (decodedBytes[0] & 0xff) !== 80 || // P
      (decodedBytes[1] & 0xff) !== 75 || // K
      (decodedBytes[2] & 0xff) !== 3 ||
      (decodedBytes[3] & 0xff) !== 4
    ) {
      throw trackerError_('VALIDATION_ERROR', 'Uploaded file is not a valid DOCX document.');
    }
    targetMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else {
    // Verify legacy DOC (OLE2 D0 CF 11 E0), RTF ({\rtf), or XML/HTML Word export
    var isOle2 =
      decodedBytes.length >= 4 &&
      (decodedBytes[0] & 0xff) === 0xd0 &&
      (decodedBytes[1] & 0xff) === 0xcf &&
      (decodedBytes[2] & 0xff) === 0x11 &&
      (decodedBytes[3] & 0xff) === 0xe0;
    var isRtf =
      decodedBytes.length >= 5 &&
      (decodedBytes[0] & 0xff) === 123 && // {
      (decodedBytes[1] & 0xff) === 92 &&  // \
      (decodedBytes[2] & 0xff) === 114 && // r
      (decodedBytes[3] & 0xff) === 116 && // t
      (decodedBytes[4] & 0xff) === 102;   // f
    var isLt = decodedBytes.length >= 4 && (decodedBytes[0] & 0xff) === 60; // <
    if (!isOle2 && !isRtf && !isLt) {
      throw trackerError_('VALIDATION_ERROR', 'Uploaded file is not a valid DOC document.');
    }
    targetMime = 'application/msword';
  }

  var safeFileName = (
    requirementId +
    '_' +
    candidateName.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) +
    '_' +
    rawName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-60)
  );

  var folder = getOrCreateProfileResumesFolder_(optCompanyId);
  var blob = Utilities.newBlob(decodedBytes, targetMime, safeFileName);
  var file = folder.createFile(blob);

  return {
    resumeFileName: rawName.slice(0, 160),
    resumeFileId: file.getId(),
    resumeUrl: file.getUrl(),
  };
}

function getOrCreateProfileResumesFolder_(optCompanyId) {
  if (optCompanyId && typeof getCompanyDriveFolder_ === 'function') {
    var tenantFolder = getCompanyDriveFolder_(optCompanyId, 'resumes');
    if (tenantFolder) {
      return tenantFolder;
    }
  }
  var props = PropertiesService.getScriptProperties();
  var existingId =
    props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
    props.getProperty('RESUME_FOLDER_ID') ||
    props.getProperty('RESUMES_DRIVE_FOLDER_ID');

  if (existingId && String(existingId).trim()) {
    try {
      return DriveApp.getFolderById(String(existingId).trim());
    } catch (err) {
      // Fall through to check workspace parent if ID is inaccessible
    }
  }

  // Check configured workspace parent folder if RESUME_FOLDER_ID is not set
  var parentId = props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID');
  if (parentId && String(parentId).trim()) {
    try {
      var parent = DriveApp.getFolderById(String(parentId).trim());
      var subMatches = parent.getFoldersByName('Resumes');
      var folder = subMatches.hasNext() ? subMatches.next() : parent.createFolder('Resumes');
      props.setProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID', folder.getId());
      return folder;
    } catch (e) {
      // Fall through
    }
  }

  var created = DriveApp.createFolder('Credence_TA360_Profile_Resumes');
  props.setProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID', created.getId());
  return created;
}

/* -------------------------------------------------------------------------- */
/*                           Sheet Read / Write Helpers                       */
/* -------------------------------------------------------------------------- */

function isProfilePhase2Active_() {
  return typeof isPhase2MigrationComplete_ === 'function' && isPhase2MigrationComplete_();
}

function profileLegacyCompanyFallback_() {
  return isProfilePhase2Active_() ? '' : DEFAULT_COMPANY_ID;
}

function readProfileSubmissionRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var masterSs = null;
  try { masterSs = getTrackerSpreadsheet_(); } catch (e) {}
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var submissionId = String(row[0] || '').trim();
    if (!submissionId) continue;
    var mobile = unescapeCell_(row[4]);
    var email = unescapeCell_(row[5]).toLowerCase();
    var poolCand = masterSs ? findPoolCandidateByContact_(masterSs, email, mobile) : null;
    out.push({
      submissionId: submissionId,
      requirementId: String(row[1] || '').trim(),
      recruiterId: String(row[2] || '').trim(),
      candidateName: unescapeCell_(row[3]),
      mobile: mobile,
      email: email,
      totalExperience: unescapeCell_(row[6]),
      currentCompany: unescapeCell_(row[7]),
      currentCtc: unescapeCell_(row[8]),
      expectedCtc: unescapeCell_(row[9]),
      noticePeriod: unescapeCell_(row[10]),
      resumeFileName: unescapeCell_(row[11]),
      resumeFileId: String(row[12] || '').trim(),
      resumeUrl: unescapeCell_(row[13]),
      remarks: unescapeCell_(row[14]),
      shortlistStatus: normalizeStageValue_('shortlistStatus', row[15]),
      interviewStatus: normalizeStageValue_('interviewStatus', row[16]),
      selectionStatus: normalizeStageValue_('selectionStatus', row[17]),
      offerStatus: normalizeStageValue_('offerStatus', row[18]),
      doj: row[19] ? normalizeIsoDate_(row[19]) : '',
      sourceRegistrationId: String(row[20] || '').trim(),
      createdAt: normalizeTimestamp_(row[21]),
      updatedAt: normalizeTimestamp_(row[22]),
      updatedBy: unescapeCell_(row[23]),
      location: row.length > 24 ? unescapeCell_(row[24]) : '',
      companyId:
        (row.length > 25 ? String(row[25] || '').trim() : '') || profileLegacyCompanyFallback_(),
      candidateId: poolCand ? poolCand.candidateId : (row.length > 26 ? String(row[26] || '').trim() : ''),
    });
  }
  return out;
}

function readStageHistoryRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var historyId = String(row[0] || '').trim();
    if (!historyId) continue;
    out.push({
      historyId: historyId,
      submissionId: String(row[1] || '').trim(),
      requirementId: String(row[2] || '').trim(),
      recruiterId: String(row[3] || '').trim(),
      field: String(row[4] || '').trim(),
      previousValue: unescapeCell_(row[5]),
      newValue: unescapeCell_(row[6]),
      changedAt: normalizeTimestamp_(row[7]),
      changedBy: unescapeCell_(row[8]),
      notes: unescapeCell_(row[9]),
      companyId:
        (row.length > 10 ? String(row[10] || '').trim() : '') || profileLegacyCompanyFallback_(),
    });
  }
  return out;
}

function profileRecordToRow_(record) {
  return [
    record.submissionId,
    record.requirementId,
    record.recruiterId,
    sanitizeCell_(record.candidateName),
    sanitizeCell_(record.mobile),
    sanitizeCell_(record.email),
    sanitizeCell_(record.totalExperience),
    sanitizeCell_(record.currentCompany),
    sanitizeCell_(record.currentCtc),
    sanitizeCell_(record.expectedCtc),
    sanitizeCell_(record.noticePeriod),
    sanitizeCell_(record.resumeFileName),
    record.resumeFileId,
    sanitizeCell_(record.resumeUrl),
    sanitizeCell_(record.remarks),
    record.shortlistStatus,
    record.interviewStatus,
    record.selectionStatus,
    record.offerStatus,
    record.doj,
    record.sourceRegistrationId,
    record.createdAt,
    record.updatedAt,
    sanitizeCell_(record.updatedBy),
    sanitizeCell_(record.location || ''),
    record.companyId || profileLegacyCompanyFallback_(),
  ];
}

function filterProfiles_(profiles, filters, auth) {
  var isRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'RECRUITER';
  var companyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, filters && filters.companyId)
      : '';
  var recruiterFilter = isRecruiter
    ? auth.userId
    : String((filters && filters.recruiterId) || '').trim();
  var reqFilter = String((filters && filters.requirementId) || '').trim();
  var dateFrom = String((filters && filters.dateFrom) || '').trim();
  var dateTo = String((filters && filters.dateTo) || '').trim();
  var locationFilter = String((filters && filters.location) || '').trim().toLowerCase();
  var stageField = String((filters && filters.stageField) || '').trim();
  var stageValue = String((filters && filters.stageValue) || '').trim();
  var search = String((filters && filters.search) || '').trim().toLowerCase();

  return profiles.filter(function (p) {
    if (companyScope && (p.companyId || profileLegacyCompanyFallback_()) !== companyScope) return false;
    if (recruiterFilter && p.recruiterId !== recruiterFilter) return false;
    if (reqFilter && p.requirementId !== reqFilter) return false;
    if (locationFilter && String(p.location || '').toLowerCase().indexOf(locationFilter) === -1) {
      return false;
    }

    var createdDate = String(p.createdAt || '').slice(0, 10);
    if (dateFrom && (!createdDate || createdDate < dateFrom)) return false;
    if (dateTo && (!createdDate || createdDate > dateTo)) return false;

    if (stageField && stageValue) {
      if (stageField === 'doj') {
        if (stageValue === 'Joined' && !p.doj) return false;
        if (stageValue === 'Pending' && p.doj) return false;
      } else if (PROFILE_STAGE_ENUMS[stageField]) {
        if (p[stageField] !== stageValue) return false;
      }
    }

    if (search) {
      var hay = [p.candidateName, p.email, p.mobile, p.submissionId, p.currentCompany, p.location || '']
        .join(' ')
        .toLowerCase();
      if (hay.indexOf(search) === -1) return false;
    }

    return true;
  });
}

function computeStageCounts_(profiles) {
  var counts = {
    totalSubmitted: profiles.length,
    shortlisted: 0,
    rejected: 0,
    interviewed: 0,
    selected: 0,
    offered: 0,
    joined: 0,
  };

  for (var i = 0; i < profiles.length; i++) {
    var p = profiles[i];
    if (p.shortlistStatus === 'Shortlisted') counts.shortlisted += 1;
    if (p.shortlistStatus === 'Rejected') counts.rejected += 1;
    if (p.interviewStatus === 'Interviewed') counts.interviewed += 1;
    if (p.selectionStatus === 'Selected') counts.selected += 1;
    if (p.offerStatus === 'Offered') counts.offered += 1;
    if (p.doj && String(p.doj).trim() !== '') counts.joined += 1;
  }

  return counts;
}

function normalizeStageValue_(field, raw) {
  var val = String(raw || '').trim();
  var allowed = PROFILE_STAGE_ENUMS[field];
  if (allowed && allowed.indexOf(val) !== -1) {
    return val;
  }
  return 'Pending';
}

function normalizePhoneDigits_(val) {
  return String(val == null ? '' : val).replace(/\D/g, '');
}

function formatActorLabel_(auth) {
  if (!auth) return 'System';
  return String(auth.name || auth.email || auth.userId || 'System').trim();
}

function findRequirementById_(requirements, requirementId) {
  for (var i = 0; i < requirements.length; i++) {
    if (requirements[i].requirementId === requirementId) return requirements[i];
  }
  return null;
}

// Note: findUserById_ is defined canonically in Code.tracker.gs to avoid global-scope conflicts.

function findProfileIndexById_(profiles, submissionId) {
  for (var i = 0; i < profiles.length; i++) {
    if (profiles[i].submissionId === submissionId) return i;
  }
  return -1;
}

function findProfileSheetRowNumber_(sheet, submissionId) {
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0] || '').trim() === submissionId) {
      return r + 1;
    }
  }
  return -1;
}

/* -------------------------------------------------------------------------- */
/*          Admin-Only Resume Text Extraction, Cache & AI Matching            */
/* -------------------------------------------------------------------------- */

var RESUME_TEXT_MAX_CHARS = 12000;
var RESUME_CORPUS_MAX_CANDIDATES = 120;

function handleProfileGetResumeCorpus_(body, auth) {
  var masterSs = getTrackerSpreadsheet_();
  var corpusCompanyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, body && body.companyId)
      : '';
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, corpusCompanyScope, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };

  var isCorpusRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth && auth.role)
      : Boolean(auth && (auth.role === 'RECRUITER'));
  var filterReqId = body && body.requirementId ? String(body.requirementId).trim() : '';
  var refreshCache = Boolean(body && body.refreshCache);

  var reqTitleMap = {};
  var scopedEntries = [];

  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var tenantSs = scopeInfo.spreadsheets[si];
    var profileSheet = tenantSs.getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS);
    if (!profileSheet) continue;
    var cacheSheet = tenantSs.getSheetByName(PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE);
    var reqSheet = tenantSs.getSheetByName(TRACKER_SHEET_NAMES.REQUIREMENTS);

    var requirements = reqSheet ? readRequirementsRows_(reqSheet) : [];
    for (var ri = 0; ri < requirements.length; ri++) {
      reqTitleMap[requirements[ri].requirementId] = requirements[ri].jobTitle || requirements[ri].requirementId;
    }

    var tenantCacheBucket = {
      tenantSs: tenantSs,
      cacheSheet: cacheSheet,
      cacheState: cacheSheet ? readResumeTextCache_(cacheSheet) : { byFileId: {} },
      dirtyRows: [],
      appendRows: [],
    };

    var tenantProfiles = readProfileSubmissionRows_(profileSheet);
    for (var pi = 0; pi < tenantProfiles.length; pi++) {
      var prof = tenantProfiles[pi];
      if (corpusCompanyScope && (prof.companyId || profileLegacyCompanyFallback_()) !== corpusCompanyScope) continue;
      if (isCorpusRecruiter && prof.recruiterId !== auth.userId) continue;
      if (filterReqId && prof.requirementId !== filterReqId) continue;
      scopedEntries.push({
        profile: prof,
        cacheBucket: tenantCacheBucket,
      });
    }
  }

  scopedEntries.sort(function (a, b) {
    return String(b.profile.createdAt || '').localeCompare(String(a.profile.createdAt || ''));
  });

  var summary = {
    totalCandidates: scopedEntries.length,
    extractedOk: 0,
    cachedHits: 0,
    reprocessed: 0,
    missingResume: 0,
    unreadable: 0,
    unsupported: 0,
    needsDriveApi: 0,
  };

  var candidates = [];
  var touchedBuckets = [];

  for (var i = 0; i < scopedEntries.length; i++) {
    var entry = scopedEntries[i];
    var p = entry.profile;
    var bucket = entry.cacheBucket;
    var extraction = extractAndCacheResumeText_(p, bucket.cacheState, refreshCache);

    if (extraction.cacheHit) summary.cachedHits += 1;
    if (extraction.reprocessed) summary.reprocessed += 1;

    if (extraction.status === 'ok') summary.extractedOk += 1;
    else if (extraction.status === 'missing') summary.missingResume += 1;
    else if (extraction.status === 'unsupported') summary.unsupported += 1;
    else if (extraction.status === 'needs_drive_api') summary.needsDriveApi += 1;
    else summary.unreadable += 1;

    if (extraction.shouldPersist && extraction.cacheRecord) {
      if (touchedBuckets.indexOf(bucket) === -1) {
        touchedBuckets.push(bucket);
      }
      if (extraction.existingRowNumber > 0) {
        bucket.dirtyRows.push({
          rowNumber: extraction.existingRowNumber,
          record: extraction.cacheRecord,
        });
      } else {
        bucket.appendRows.push(extraction.cacheRecord);
      }
      // Update in-memory map so duplicate references to same Drive file reuse result
      bucket.cacheState.byFileId[extraction.cacheRecord.resumeFileId] = {
        rowNumber: extraction.existingRowNumber,
        record: extraction.cacheRecord,
      };
    }

    candidates.push({
      submissionId: p.submissionId,
      requirementId: p.requirementId,
      requirementTitle: reqTitleMap[p.requirementId] || p.requirementId,
      recruiterId: p.recruiterId,
      candidateName: p.candidateName,
      email: p.email,
      mobile: p.mobile,
      location: p.location || '',
      totalExperience: p.totalExperience,
      currentCompany: p.currentCompany,
      currentCtc: p.currentCtc,
      expectedCtc: p.expectedCtc,
      noticePeriod: p.noticePeriod,
      remarks: p.remarks || '',
      resumeFileName: p.resumeFileName || '',
      resumeFileId: p.resumeFileId || '',
      resumeUrl: p.resumeUrl || '',
      createdAt: p.createdAt,
      shortlistStatus: p.shortlistStatus,
      interviewStatus: p.interviewStatus,
      selectionStatus: p.selectionStatus,
      offerStatus: p.offerStatus,
      doj: p.doj,
      resumeText: extraction.text,
      extractionStatus: extraction.status,
      extractionMessage: extraction.message,
    });
  }

  // Persist cache changes in batched range writes without touching existing candidate records
  for (var b = 0; b < touchedBuckets.length; b++) {
    var bkt = touchedBuckets[b];
    if (!bkt.dirtyRows.length && !bkt.appendRows.length) continue;
    var writeCacheSheet =
      bkt.cacheSheet ||
      ensureTrackerSheet_(
        bkt.tenantSs,
        PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE,
        PROFILE_HEADERS.RESUME_TEXT_CACHE
      );
    var numCols = PROFILE_HEADERS.RESUME_TEXT_CACHE.length;
    if (bkt.dirtyRows.length > 0) {
      bkt.dirtyRows.sort(function (x, y) {
        return x.rowNumber - y.rowNumber;
      });
      var groupStart = bkt.dirtyRows[0].rowNumber;
      var groupValues = [resumeCacheRecordToRow_(bkt.dirtyRows[0].record)];
      for (var u = 1; u < bkt.dirtyRows.length; u++) {
        var rowItem = bkt.dirtyRows[u];
        if (rowItem.rowNumber === groupStart + groupValues.length) {
          groupValues.push(resumeCacheRecordToRow_(rowItem.record));
        } else {
          writeCacheSheet.getRange(groupStart, 1, groupValues.length, numCols).setValues(groupValues);
          groupStart = rowItem.rowNumber;
          groupValues = [resumeCacheRecordToRow_(rowItem.record)];
        }
      }
      writeCacheSheet.getRange(groupStart, 1, groupValues.length, numCols).setValues(groupValues);
    }
    if (bkt.appendRows.length > 0) {
      var batchAppend = [];
      for (var a = 0; a < bkt.appendRows.length; a++) {
        batchAppend.push(resumeCacheRecordToRow_(bkt.appendRows[a]));
      }
      var startAppendRow = Math.max(2, writeCacheSheet.getLastRow() + 1);
      writeCacheSheet.getRange(startAppendRow, 1, batchAppend.length, numCols).setValues(batchAppend);
    }
  }

  return {
    candidates: candidates,
    extractionSummary: summary,
  };
}

function readResumeTextCache_(sheet) {
  if (!sheet) return { byFileId: {} };
  var values = sheet.getDataRange().getValues();
  var byFileId = {};
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var fileId = String(row[0] || '').trim();
    if (!fileId) continue;
    byFileId[fileId] = {
      rowNumber: r + 1,
      record: {
        resumeFileId: fileId,
        resumeFileName: unescapeCell_(row[1]),
        mimeType: String(row[2] || '').trim(),
        fileUpdatedAt: normalizeTimestamp_(row[3]),
        fileSizeBytes: String(row[4] || '').trim(),
        extractedText: String(row[5] == null ? '' : row[5]),
        extractionStatus: String(row[6] || '').trim(),
        extractionMessage: unescapeCell_(row[7]),
        extractedAt: normalizeTimestamp_(row[8]),
        companyId: row.length > 9 ? String(row[9] || '').trim() : '',
      },
    };
  }
  return { byFileId: byFileId };
}

function resumeCacheRecordToRow_(rec) {
  return [
    rec.resumeFileId,
    sanitizeCell_(rec.resumeFileName),
    rec.mimeType,
    rec.fileUpdatedAt,
    String(rec.fileSizeBytes || ''),
    sanitizeResumeCacheText_(rec.extractedText),
    rec.extractionStatus,
    sanitizeCell_(rec.extractionMessage),
    rec.extractedAt,
    String(rec.companyId || '').trim(),
  ];
}

function sanitizeResumeCacheText_(raw) {
  var text = String(raw || '').slice(0, RESUME_TEXT_MAX_CHARS);
  if (/^[=+\-@\t\r]/.test(text)) {
    return "'" + text;
  }
  return text;
}

function extractAndCacheResumeText_(profile, cacheState, refreshCache) {
  var fileId = String(profile.resumeFileId || '').trim();
  if (!fileId) {
    return {
      text: '',
      status: 'missing',
      message: 'No resume file attached to this submission.',
      cacheHit: false,
      reprocessed: false,
      shouldPersist: false,
      existingRowNumber: -1,
      cacheRecord: null,
    };
  }

  var cachedEntry = cacheState.byFileId[fileId] || null;

  // Fast path: serve valid cached extraction immediately without hitting Google Drive APIs.
  if (
    !refreshCache &&
    cachedEntry &&
    cachedEntry.record &&
    cachedEntry.record.extractionStatus === 'ok' &&
    cachedEntry.record.extractedText
  ) {
    var fastCompanyId = String(profile.companyId || '').trim();
    var fastNeedsCompanyBackfill = !cachedEntry.record.companyId && Boolean(fastCompanyId);
    var fastHitRecord = fastNeedsCompanyBackfill
      ? {
          resumeFileId: cachedEntry.record.resumeFileId,
          resumeFileName: cachedEntry.record.resumeFileName,
          mimeType: cachedEntry.record.mimeType,
          fileUpdatedAt: cachedEntry.record.fileUpdatedAt,
          fileSizeBytes: cachedEntry.record.fileSizeBytes,
          extractedText: cachedEntry.record.extractedText,
          extractionStatus: cachedEntry.record.extractionStatus,
          extractionMessage: cachedEntry.record.extractionMessage,
          extractedAt: cachedEntry.record.extractedAt,
          companyId: fastCompanyId,
        }
      : null;
    return {
      text: cachedEntry.record.extractedText,
      status: 'ok',
      message: cachedEntry.record.extractionMessage || '',
      cacheHit: true,
      reprocessed: false,
      shouldPersist: fastNeedsCompanyBackfill,
      existingRowNumber: cachedEntry.rowNumber,
      cacheRecord: fastHitRecord,
    };
  }

  var file = null;
  var fileUpdatedAt = '';
  var fileSizeBytes = '';
  var mimeType = '';
  var fileName = profile.resumeFileName || '';

  try {
    file = DriveApp.getFileById(fileId);
    fileUpdatedAt = file.getLastUpdated().toISOString();
    fileSizeBytes = String(file.getSize());
    mimeType = String(file.getMimeType() || '').trim().toLowerCase();
    fileName = file.getName() || fileName;
  } catch (err) {
    // If file metadata cannot be fetched, reuse existing cache text if present
    if (cachedEntry && cachedEntry.record && cachedEntry.record.extractedText) {
      return {
        text: cachedEntry.record.extractedText,
        status: 'ok',
        message: 'Served from cache (Drive file temporarily inaccessible).',
        cacheHit: true,
        reprocessed: false,
        shouldPersist: false,
        existingRowNumber: cachedEntry.rowNumber,
        cacheRecord: null,
      };
    }
    return {
      text: '',
      status: 'unreadable',
      message: 'Resume file could not be accessed in Google Drive.',
      cacheHit: false,
      reprocessed: false,
      shouldPersist: false,
      existingRowNumber: cachedEntry ? cachedEntry.rowNumber : -1,
      cacheRecord: null,
    };
  }

  // Secondary cache hit when refreshCache was requested or cached text was empty but file is unchanged
  if (
    !refreshCache &&
    cachedEntry &&
    cachedEntry.record &&
    cachedEntry.record.fileUpdatedAt === fileUpdatedAt &&
    cachedEntry.record.fileSizeBytes === fileSizeBytes &&
    cachedEntry.record.extractionStatus === 'ok'
  ) {
    var profileCompanyId = String(profile.companyId || '').trim();
    var needsCompanyBackfill = !cachedEntry.record.companyId && Boolean(profileCompanyId);
    var hitRecord = needsCompanyBackfill
      ? {
          resumeFileId: cachedEntry.record.resumeFileId,
          resumeFileName: cachedEntry.record.resumeFileName,
          mimeType: cachedEntry.record.mimeType,
          fileUpdatedAt: cachedEntry.record.fileUpdatedAt,
          fileSizeBytes: cachedEntry.record.fileSizeBytes,
          extractedText: cachedEntry.record.extractedText,
          extractionStatus: cachedEntry.record.extractionStatus,
          extractionMessage: cachedEntry.record.extractionMessage,
          extractedAt: cachedEntry.record.extractedAt,
          companyId: profileCompanyId,
        }
      : null;
    return {
      text: cachedEntry.record.extractedText,
      status: 'ok',
      message: cachedEntry.record.extractionMessage || '',
      cacheHit: true,
      reprocessed: false,
      shouldPersist: needsCompanyBackfill,
      existingRowNumber: cachedEntry.rowNumber,
      cacheRecord: hitRecord,
    };
  }

  var blob = null;
  try {
    blob = file.getBlob();
  } catch (blobErr) {
    return {
      text: '',
      status: 'unreadable',
      message: 'Unable to read resume file content from Google Drive.',
      cacheHit: false,
      reprocessed: true,
      shouldPersist: false,
      existingRowNumber: cachedEntry ? cachedEntry.rowNumber : -1,
      cacheRecord: null,
    };
  }

  var lowerName = String(fileName || '').toLowerCase();
  var isDocx =
    lowerName.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  var isDoc =
    (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx')) ||
    mimeType === 'application/msword';
  var isPdf = lowerName.endsWith('.pdf') || mimeType === 'application/pdf';
  var isGoogleDoc = mimeType === 'application/vnd.google-apps.document';
  var isPlainText = lowerName.endsWith('.txt') || mimeType === 'text/plain';

  var result;
  if (isDocx) {
    result = extractDocxTextFromBlob_(blob);
  } else if (isPdf || isDoc) {
    result = extractPdfTextFromFile_(file, blob);
  } else if (isGoogleDoc) {
    result = extractGoogleDocText_(fileId);
  } else if (isPlainText) {
    var txt = String(blob.getDataAsString('UTF-8') || '').trim().slice(0, RESUME_TEXT_MAX_CHARS);
    result = txt
      ? { text: txt, status: 'ok', message: '' }
      : { text: '', status: 'unreadable', message: 'Text resume file is empty.' };
  } else {
    result = {
      text: '',
      status: 'unsupported',
      message: 'Unsupported resume format (' + (mimeType || lowerName || 'unknown') + '). Supported: PDF, DOC, DOCX.',
    };
  }

  var cacheRecord = {
    resumeFileId: fileId,
    resumeFileName: String(fileName || '').slice(0, 180),
    mimeType: mimeType.slice(0, 120),
    fileUpdatedAt: fileUpdatedAt,
    fileSizeBytes: fileSizeBytes,
    extractedText: String(result.text || '').slice(0, RESUME_TEXT_MAX_CHARS),
    extractionStatus: result.status,
    extractionMessage: String(result.message || '').slice(0, 240),
    extractedAt: new Date().toISOString(),
    companyId: String(profile.companyId || '').trim(),
  };

  return {
    text: cacheRecord.extractedText,
    status: cacheRecord.extractionStatus,
    message: cacheRecord.extractionMessage,
    cacheHit: false,
    reprocessed: true,
    shouldPersist: result.status !== 'needs_drive_api',
    existingRowNumber: cachedEntry ? cachedEntry.rowNumber : -1,
    cacheRecord: cacheRecord,
  };
}

function extractDocxTextFromBlob_(blob) {
  try {
    var zipBlob = blob.copyBlob().setContentType('application/zip');
    var entries = Utilities.unzip(zipBlob);
    var headerParts = [];
    var docPart = '';
    var footerParts = [];
    for (var i = 0; i < entries.length; i++) {
      var entryName = String(entries[i].getName() || '').replace(/\\/g, '/').toLowerCase();
      if (entryName === 'word/document.xml') {
        docPart = entries[i].getDataAsString('UTF-8');
      } else if (/^word\/header\d*\.xml$/.test(entryName)) {
        headerParts.push(entries[i].getDataAsString('UTF-8'));
      } else if (/^word\/footer\d*\.xml$/.test(entryName)) {
        footerParts.push(entries[i].getDataAsString('UTF-8'));
      }
    }
    var xmlParts = headerParts.concat(docPart ? [docPart] : [], footerParts);
    if (xmlParts.length === 0) {
      return { text: '', status: 'unreadable', message: 'DOCX file is missing word/document.xml.' };
    }
    var plain = xmlParts
      .map(function (xmlContent) {
        return xmlContent
          .replace(/<\/w:p>/gi, '\n')
          .replace(/<w:tab[^>]*\/?>/gi, ' ')
          .replace(/<w:br[^>]*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&#(\d+);/g, function (_m, dec) {
            return String.fromCharCode(Number(dec));
          });
      })
      .join('\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
      .slice(0, RESUME_TEXT_MAX_CHARS);

    if (!plain) {
      return { text: '', status: 'unreadable', message: 'No readable text found inside DOCX resume.' };
    }
    return { text: plain, status: 'ok', message: '' };
  } catch (err) {
    return {
      text: '',
      status: 'unreadable',
      message: 'Unable to parse DOCX resume: ' + (err && err.message ? err.message : 'invalid archive'),
    };
  }
}

function extractGoogleDocText_(fileId) {
  try {
    var doc = DocumentApp.openById(fileId);
    var text = String(doc.getBody().getText() || '').trim().slice(0, RESUME_TEXT_MAX_CHARS);
    if (!text) {
      return { text: '', status: 'unreadable', message: 'Google Doc resume contains no readable text.' };
    }
    return { text: text, status: 'ok', message: '' };
  } catch (err) {
    return {
      text: '',
      status: 'unreadable',
      message: 'Unable to read Google Doc resume content.',
    };
  }
}

function extractPdfTextFromFile_(file, blob) {
  if (typeof Drive === 'undefined' || !Drive.Files) {
    return {
      text: '',
      status: 'needs_drive_api',
      message: 'Enable Google Drive API (Advanced Service) in Apps Script to extract text from PDF resumes.',
    };
  }

  var tempDocId = '';
  try {
    var resourceName = 'ta360_tmp_resume_' + Date.now();
    var created = null;
    if (typeof Drive.Files.create === 'function') {
      // Drive API v3
      created = Drive.Files.create(
        { name: resourceName, mimeType: 'application/vnd.google-apps.document' },
        blob,
        { fields: 'id' }
      );
    } else if (typeof Drive.Files.insert === 'function') {
      // Drive API v2
      created = Drive.Files.insert(
        { title: resourceName, mimeType: 'application/vnd.google-apps.document' },
        blob,
        { ocr: true, ocrLanguage: 'en' }
      );
    } else {
      return {
        text: '',
        status: 'needs_drive_api',
        message: 'Drive Advanced Service is missing create/insert support for PDF text extraction.',
      };
    }

    tempDocId = created && created.id ? String(created.id) : '';
    if (!tempDocId) {
      return { text: '', status: 'unreadable', message: 'PDF conversion returned no temporary document ID.' };
    }

    var doc = DocumentApp.openById(tempDocId);
    var extracted = String(doc.getBody().getText() || '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, RESUME_TEXT_MAX_CHARS);

    if (!extracted) {
      return {
        text: '',
        status: 'unreadable',
        message: 'PDF appears to be image-only or contains no extractable text.',
      };
    }
    return { text: extracted, status: 'ok', message: '' };
  } catch (err) {
    return {
      text: '',
      status: 'unreadable',
      message: 'Unable to extract text from PDF: ' + (err && err.message ? err.message : 'conversion failed'),
    };
  } finally {
    if (tempDocId) {
      try {
        if (typeof Drive.Files.remove === 'function') {
          Drive.Files.remove(tempDocId);
        } else {
          DriveApp.getFileById(tempDocId).setTrashed(true);
        }
      } catch (cleanupErr) {
        // Ignore cleanup failure for temporary conversion doc
      }
    }
  }
}

function handleProfileMatchCandidates_(body, auth) {
  var mode = body && body.mode === 'jd' ? 'jd' : 'keyword';
  var query = String((body && body.query) || '').trim().slice(0, 6000);
  var requirementId = String((body && body.requirementId) || '').trim();
  var refreshCache = Boolean(body && body.refreshCache);

  if (!query) {
    throw trackerError_(
      'VALIDATION_ERROR',
      mode === 'jd' ? 'Paste a Job Description to search matching candidates.' : 'Enter keywords or skills to search candidates.'
    );
  }

  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey || !String(apiKey).trim()) {
    throw trackerError_(
      'GEMINI_NOT_CONFIGURED',
      'AI Resume Search is not configured. Add GEMINI_API_KEY in Google Apps Script Script Properties.'
    );
  }

  var isMatchRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth && auth.role)
      : Boolean(auth && (auth.role === 'RECRUITER'));
  var scope = isMatchRecruiter ? 'recruiter' : 'all';
  var corpus = handleProfileGetResumeCorpus_(
    { refreshCache: refreshCache, companyId: body && body.companyId },
    auth
  );
  var allCandidates = corpus.candidates || [];
  if (allCandidates.length === 0) {
    return {
      mode: mode,
      query: query,
      requirementId: requirementId || null,
      matches: [],
      extractionSummary: corpus.extractionSummary,
      totalEvaluated: 0,
      disclaimer: 'Match percentages are indicative AI estimates based only on available profile and resume evidence.',
      scope: scope,
    };
  }

  var evaluated = allCandidates.slice(0, RESUME_CORPUS_MAX_CANDIDATES);
  var bySubId = {};
  var compactPayload = [];
  for (var i = 0; i < evaluated.length; i++) {
    var c = evaluated[i];
    bySubId[c.submissionId] = c;
    compactPayload.push({
      submissionId: c.submissionId,
      candidateName: c.candidateName,
      totalExperience: c.totalExperience || null,
      location: c.location || null,
      currentCompany: c.currentCompany || null,
      noticePeriod: c.noticePeriod || null,
      remarks: c.remarks || null,
      resumeStatus: c.extractionStatus,
      resumeExcerpt: c.resumeText ? c.resumeText.slice(0, 3200) : '',
    });
  }

  var systemInstruction =
    'You are an objective recruitment matching assistant for Credence TA360. ' +
    'Evaluate candidates ONLY against the provided natural-language query or Job Description using strictly the supplied candidate fields and resumeExcerpt (extracted from Google Drive PDF/DOC/DOCX resumes). ' +
    'Evaluate ALL five dimensions whenever relevant: skills, experience, education, location, and current/previous companies. ' +
    'CRITICAL RULES: ' +
    '1) Never invent, guess, or hallucinate skills, experience, education, locations, employers, or evidence. ' +
    '2) If a field or skill is absent or unreadable in the resume, list it in missingOrUnverifiedSkills rather than rejecting the candidate or inventing a negative claim. ' +
    '3) Populate matchedEducation (string), matchedLocation (string), and matchedCompanies (string array) ONLY from facts present in resumeExcerpt or profile fields. ' +
    '4) Quote or closely cite short supportingEvidence snippets verbatim from resumeExcerpt/remarks when present; if no resume text is available, state clearly that evaluation used profile metadata only. ' +
    '5) Return valid JSON matching {"matches":[{"submissionId":"string","matchScore":0-100,"matchingSkills":["string"],"missingOrUnverifiedSkills":["string"],"matchedEducation":"string","matchedLocation":"string","matchedCompanies":["string"],"explanation":"concise 1-2 sentences","supportingEvidence":["short quote from resume or profile"]}]} sorted highest matchScore first. Include only relevant candidates with matchScore >= 20.';

  var userPrompt =
    'Search Mode: ' + (mode === 'jd' ? 'Job Description Match' : 'Natural-Language Resume Search') + '\n' +
    'Criteria:\n' + query + '\n\n' +
    'Candidate Corpus JSON:\n' + JSON.stringify(compactPayload);

  var model = String(props.getProperty('GEMINI_MODEL') || 'gemini-2.5-flash').trim();
  var response = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': String(apiKey).trim() },
      payload: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      muteHttpExceptions: true,
    }
  );

  var statusCode = response.getResponseCode();
  var rawText = response.getContentText();
  var parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    throw trackerError_('AI_MATCH_FAILED', 'Unexpected response from Gemini API.');
  }

  if (statusCode < 200 || statusCode >= 300) {
    var apiErrMsg =
      parsed && parsed.error && parsed.error.message
        ? parsed.error.message
        : 'Gemini API request failed (HTTP ' + statusCode + ').';
    throw trackerError_('AI_MATCH_FAILED', apiErrMsg);
  }

  var textOut = '';
  if (
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts &&
    parsed.candidates[0].content.parts[0]
  ) {
    textOut = String(parsed.candidates[0].content.parts[0].text || '').trim();
  }

  var jsonOut;
  try {
    jsonOut = JSON.parse(textOut);
  } catch (parseErr) {
    throw trackerError_('AI_MATCH_FAILED', 'Gemini returned invalid JSON for candidate matches.');
  }

  var rawMatches = jsonOut && Array.isArray(jsonOut.matches) ? jsonOut.matches : [];
  var verifiedMatches = [];
  var seen = {};
  for (var m = 0; m < rawMatches.length; m++) {
    var item = rawMatches[m];
    if (!item || !item.submissionId) continue;
    var subId = String(item.submissionId).trim();
    var author = bySubId[subId];
    if (!author || seen[subId]) continue;
    seen[subId] = true;

    var rawScore = Number(item.matchScore);
    var score = isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;

    var matchedEducation = String(item.matchedEducation || '').trim().slice(0, 180);
    var matchedLocation = String(item.matchedLocation || '').trim().slice(0, 120) || (author.location || '');
    var matchedCompanies = normalizeStringArray_(item.matchedCompanies, 8);

    var matchRec = {
      submissionId: author.submissionId,
      requirementId: author.requirementId,
      requirementTitle: author.requirementTitle,
      candidateName: author.candidateName,
      email: author.email,
      mobile: author.mobile,
      location: author.location || '',
      totalExperience: author.totalExperience || '',
      currentCompany: author.currentCompany || '',
      currentCtc: author.currentCtc || '',
      expectedCtc: author.expectedCtc || '',
      noticePeriod: author.noticePeriod || '',
      resumeFileName: author.resumeFileName || '',
      resumeFileId: author.resumeFileId || '',
      resumeUrl: author.resumeUrl || '',
      extractionStatus: author.extractionStatus,
      matchScore: score,
      matchingSkills: normalizeStringArray_(item.matchingSkills, 15),
      missingOrUnverifiedSkills: normalizeStringArray_(item.missingOrUnverifiedSkills, 15),
      explanation: String(item.explanation || '').trim().slice(0, 500),
      supportingEvidence: normalizeStringArray_(item.supportingEvidence, 6),
    };
    if (matchedEducation) matchRec.matchedEducation = matchedEducation;
    if (matchedLocation) matchRec.matchedLocation = matchedLocation;
    if (matchedCompanies.length > 0) matchRec.matchedCompanies = matchedCompanies;

    verifiedMatches.push(matchRec);
  }

  verifiedMatches.sort(function (a, b) {
    return b.matchScore - a.matchScore;
  });

  return {
    mode: mode,
    query: query,
    requirementId: requirementId || null,
    matches: verifiedMatches,
    extractionSummary: corpus.extractionSummary,
    totalEvaluated: evaluated.length,
    disclaimer: 'Match percentages are indicative AI estimates based only on available profile and resume evidence. Missing details are marked unverified and never treated as automatic rejections.',
    scope: scope,
  };
}

function normalizeStringArray_(val, maxLen) {
  if (!Array.isArray(val)) return [];
  var out = [];
  for (var i = 0; i < val.length && out.length < maxLen; i++) {
    var s = String(val[i] || '').trim().slice(0, 240);
    if (s) out.push(s);
  }
  return out;
}

function handleProfileParseResume_(resumeObj, _auth) {
  return parseResumeWithGeminiCore_(resumeObj);
}

function parseResumeWithGeminiCore_(resumeObj) {
  if (!resumeObj || typeof resumeObj !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'A resume file is required for automatic parsing.');
  }

  var fileName = String(resumeObj.fileName || '').trim().slice(0, 180);
  var mimeType = String(resumeObj.mimeType || '').trim().toLowerCase();
  var rawBase64 = String(resumeObj.base64Content || '').trim();
  var base64Content = (rawBase64.indexOf(',') >= 0 ? rawBase64.split(',').pop() : rawBase64).replace(/\s+/g, '');

  if (!fileName || !base64Content) {
    throw trackerError_('VALIDATION_ERROR', 'A resume file is required for automatic parsing.');
  }

  var lowerName = fileName.toLowerCase();
  var isPdf = /\.pdf$/i.test(lowerName) || mimeType === 'application/pdf';
  var isDocx =
    /\.docx$/i.test(lowerName) ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  var isDoc =
    (/\.doc$/i.test(lowerName) && !/\.docx$/i.test(lowerName)) ||
    mimeType === 'application/msword' ||
    mimeType === 'application/x-msword';

  if (!isPdf && !isDocx && !isDoc) {
    throw trackerError_('VALIDATION_ERROR', 'Only PDF, DOC, and DOCX resumes can be parsed automatically.');
  }

  if (
    mimeType &&
    mimeType !== 'application/octet-stream' &&
    mimeType !== 'application/pdf' &&
    mimeType !== 'application/msword' &&
    mimeType !== 'application/x-msword' &&
    mimeType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    throw trackerError_('VALIDATION_ERROR', 'Only PDF, DOC, and DOCX resumes can be parsed automatically.');
  }

  if (base64Content.length > Math.ceil(PROFILE_RESUME_MAX_BYTES * 1.4)) {
    throw trackerError_('VALIDATION_ERROR', 'Resume must be a non-empty file up to 1 MB.');
  }

  var decodedBytes;
  try {
    decodedBytes = Utilities.base64Decode(base64Content);
  } catch (decodeErr) {
    throw trackerError_('VALIDATION_ERROR', 'Unable to decode uploaded resume file.');
  }

  if (!decodedBytes || decodedBytes.length === 0 || decodedBytes.length > PROFILE_RESUME_MAX_BYTES) {
    throw trackerError_('VALIDATION_ERROR', 'Resume must be a non-empty file up to 1 MB.');
  }

  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey || !String(apiKey).trim()) {
    throw trackerError_(
      'GEMINI_NOT_CONFIGURED',
      'Automatic resume parsing is not configured. Add GEMINI_API_KEY in Apps Script Script Properties.'
    );
  }

  var systemInstruction =
    'You are an accurate resume parser for Credence TA360 candidate registration. ' +
    'Extract ONLY facts explicitly written in the uploaded resume. ' +
    'Return empty string "" for any field not clearly present—never guess or invent values. ' +
    'IMPORTANT: Do NOT extract, estimate, or output Current CTC, Expected CTC, salary, compensation, or Notice Period under any circumstances. ' +
    'For totalExperience, output numeric years as a plain number string (e.g. "4.5" or "0" if fresher). ' +
    'For currentDesignation, extract the most recent role/job title. ' +
    'For currentCompany, extract the most recent or current employer name. ' +
    'Return valid JSON matching {"fullName":"","phone":"","email":"","totalExperience":"","currentDesignation":"","currentCompany":"","location":"","education":"","skills":[],"previousCompanies":[]}.';

  var contentParts = [];
  if (isPdf) {
    contentParts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: base64Content,
      },
    });
    contentParts.push({
      text: 'Extract candidate details from this resume PDF. Never include Current CTC, Expected CTC, salary, or Notice Period.',
    });
  } else {
    var blobMime = isDocx
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/msword';
    var blob = Utilities.newBlob(decodedBytes, blobMime, fileName);
    var extractedText = '';

    if (isDocx) {
      var docxRes = extractDocxTextFromBlob_(blob);
      extractedText = docxRes && docxRes.text ? docxRes.text : '';
    } else {
      var docRes = extractPdfTextFromFile_(null, blob);
      if (docRes && docRes.status === 'ok' && docRes.text) {
        extractedText = docRes.text;
      } else {
        extractedText = extractDocTextFallbackFromBytes_(decodedBytes);
      }
    }

    if (!extractedText) {
      throw trackerError_(
        'UNREADABLE_RESUME',
        'Could not extract readable text from this document. Please fill in candidate details manually.'
      );
    }

    contentParts.push({
      text:
        'Extract candidate details from the resume text below. Never include Current CTC, Expected CTC, salary, or Notice Period.\n\n' +
        extractedText,
    });
  }

  var model = String(props.getProperty('GEMINI_MODEL') || 'gemini-2.5-flash').trim();
  var response = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': String(apiKey).trim() },
      payload: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: contentParts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      muteHttpExceptions: true,
    }
  );

  var statusCode = response.getResponseCode();
  var rawText = response.getContentText();
  var parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    throw trackerError_('AI_PARSE_FAILED', 'Unexpected response from Gemini API.');
  }

  if (statusCode < 200 || statusCode >= 300) {
    var apiErrMsg =
      parsed && parsed.error && parsed.error.message
        ? parsed.error.message
        : 'Gemini API request failed (HTTP ' + statusCode + ').';
    throw trackerError_('AI_PARSE_FAILED', apiErrMsg);
  }

  var textOut = '';
  if (
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts &&
    parsed.candidates[0].content.parts[0]
  ) {
    textOut = String(parsed.candidates[0].content.parts[0].text || '').trim();
  }

  var jsonOut;
  try {
    jsonOut = JSON.parse(textOut);
  } catch (parseErr) {
    throw trackerError_('AI_PARSE_FAILED', 'Gemini returned invalid JSON for parsed resume details.');
  }

  // Strict server-side allowlist guaranteeing Current CTC, Expected CTC, and Notice Period are never returned
  var safeFields = sanitizeParsedResumeFieldsGas_(jsonOut);
  var safeSummary = sanitizeParsedResumeSummaryGas_(jsonOut);

  return {
    fields: safeFields,
    summary: safeSummary,
  };
}

function extractDocTextFallbackFromBytes_(bytes) {
  var chars = [];
  for (var i = 0; i < bytes.length && chars.length < RESUME_TEXT_MAX_CHARS; i++) {
    var b = bytes[i] & 0xff;
    if ((b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13) {
      chars.push(String.fromCharCode(b));
    } else if (b === 0) {
      // Skip NUL byte from UTF-16LE Word 97-2003 text runs
      continue;
    } else {
      chars.push('\n');
    }
  }
  var joined = chars.join('');
  var matches = joined.match(/[A-Za-z0-9@._+\/:;,'"&()\- \t]{8,}/g) || [];
  return matches
    .map(function (c) {
      return c.replace(/\s+/g, ' ').trim();
    })
    .filter(function (c) {
      return /[A-Za-z]{3,}/.test(c) && !/^Microsoft Word|^Normal\.dotm|^Root Entry/i.test(c);
    })
    .join('\n')
    .trim()
    .slice(0, RESUME_TEXT_MAX_CHARS);
}

function sanitizeParsedResumeFieldsGas_(raw) {
  if (!raw || typeof raw !== 'object') return {};
  var allowed = [
    'fullName',
    'phone',
    'email',
    'totalExperience',
    'currentDesignation',
    'currentCompany',
  ];
  var forbiddenPattern = /(ctc|salary|compensation|remuneration|package|pay|expected|notice|availability|joining)/i;
  var out = {};
  for (var i = 0; i < allowed.length; i++) {
    var key = allowed[i];
    if (forbiddenPattern.test(key)) continue;
    var val = raw[key];
    if (val === null || val === undefined) continue;
    var cleaned = String(val).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned) {
      out[key] = cleaned.slice(0, key === 'email' ? 160 : 120);
    }
  }
  return out;
}

function sanitizeParsedResumeSummaryGas_(raw) {
  if (!raw || typeof raw !== 'object') return {};
  var out = {};
  var location = String(raw.location || '').trim().slice(0, 120);
  if (location) out.location = location;
  var education = String(raw.education || '').trim().slice(0, 180);
  if (education) out.education = education;
  var skills = normalizeStringArray_(raw.skills, 12);
  if (skills.length > 0) out.skills = skills;
  var previousCompanies = normalizeStringArray_(raw.previousCompanies, 6);
  if (previousCompanies.length > 0) out.previousCompanies = previousCompanies;
  return out;
}

/* -------------------------------------------------------------------------- */
/*                     Phase 2 Multi-Tenant Migration                         */
/* -------------------------------------------------------------------------- */

function getProfilePhase2Specs_() {
  return [
    { sheetName: PROFILE_SHEET_NAMES.SUBMISSIONS, headers: PROFILE_HEADERS.SUBMISSIONS },
    { sheetName: PROFILE_SHEET_NAMES.STAGE_HISTORY, headers: PROFILE_HEADERS.STAGE_HISTORY },
    { sheetName: PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE, headers: PROFILE_HEADERS.RESUME_TEXT_CACHE },
  ];
}

function buildProfilePhase2Resolver_(spreadsheet) {
  var maps = readRawPhase2CompanyMaps_(spreadsheet);
  return function (sheetName, row) {
    if (sheetName === PROFILE_SHEET_NAMES.SUBMISSIONS) {
      var reqId = String(row[1] || '').trim();
      var recId = String(row[2] || '').trim();
      return resolvePhase2SubmissionSignal_('', reqId, recId, maps.reqById, maps.userById);
    }
    if (sheetName === PROFILE_SHEET_NAMES.STAGE_HISTORY) {
      var hSubId = String(row[1] || '').trim();
      var hReqId = String(row[2] || '').trim();
      var hRecId = String(row[3] || '').trim();
      var hSignals = [];
      if (hSubId && maps.subById[hSubId]) {
        var subEntry = maps.subById[hSubId];
        if (subEntry.ambiguous) {
          hSignals.push({
            source: 'Profile_Submissions(' + hSubId + ')',
            ambiguous: true,
            reason: 'Linked submission ' + hSubId + ' has ambiguous company ownership',
            candidates: subEntry.candidates,
          });
        } else if (subEntry.companyId) {
          hSignals.push({
            source: 'Profile_Submissions(' + hSubId + ')',
            companyId: subEntry.companyId,
          });
        }
      }
      if (hReqId && maps.reqById[hReqId]) {
        var reqEntry = maps.reqById[hReqId];
        if (reqEntry.ambiguous) {
          hSignals.push({
            source: 'Requirements(' + hReqId + ')',
            ambiguous: true,
            reason: 'Linked requirement ' + hReqId + ' has ambiguous company ownership',
            candidates: reqEntry.candidates,
          });
        } else if (reqEntry.companyId) {
          hSignals.push({
            source: 'Requirements(' + hReqId + ')',
            companyId: reqEntry.companyId,
          });
        }
      }
      if (hSignals.length > 0 && hRecId && maps.userById[hRecId]) {
        var recEntry = maps.userById[hRecId];
        if (recEntry.ambiguous) {
          hSignals.push({
            source: 'Tracker_Users(' + hRecId + ')',
            ambiguous: true,
            reason: 'Linked recruiter ' + hRecId + ' has ambiguous company ownership',
            candidates: recEntry.candidates,
          });
        } else if (recEntry.companyId) {
          hSignals.push({
            source: 'Tracker_Users(' + hRecId + ')',
            companyId: recEntry.companyId,
          });
        }
      }
      return resolvePhase2CompanySignals_(
        hSignals,
        'Stage history row has no linked submission or requirement with a verified companyId'
      );
    }
    if (sheetName === PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE) {
      var fid = String(row[0] || '').trim();
      var fm = fid ? maps.fileCompanyMap[fid] : null;
      if (!fm) {
        return {
          companyId: '',
          status: 'unresolvable',
          reason: 'No Profile_Submissions record references resumeFileId ' + (fid || '(blank)'),
          candidates: [],
        };
      }
      if (fm.ambiguous || (fm.hasUnresolved && fm.companyId)) {
        return {
          companyId: '',
          status: 'ambiguous',
          reason:
            fm.ambiguous
              ? 'Multiple companies or conflicting submissions reference resumeFileId ' + fid
              : 'resumeFileId ' + fid + ' is shared with an unresolved submission record',
          candidates: fm.candidates || [],
        };
      }
      if (fm.companyId) {
        return {
          companyId: fm.companyId,
          status: 'resolved',
          reason: 'Profile_Submissions.resumeFileId=' + fid,
          candidates: [fm.companyId],
        };
      }
      return {
        companyId: '',
        status: 'unresolvable',
        reason: 'Submission(s) referencing resumeFileId ' + fid + ' have no verified companyId',
        candidates: [],
      };
    }
    return {
      companyId: '',
      status: 'unresolvable',
      reason: 'Unsupported sheet in Profile Submissions Phase 2 migration: ' + sheetName,
      candidates: [],
    };
  };
}

function dryRunPhase2ProfileSubmissions_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return inspectModuleCompanyIdTabs_(
    spreadsheet,
    getProfilePhase2Specs_(),
    buildProfilePhase2Resolver_(spreadsheet)
  );
}

function migratePhase2ProfileSubmissions_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return backfillModuleCompanyIdTabs_(
    spreadsheet,
    getProfilePhase2Specs_(),
    buildProfilePhase2Resolver_(spreadsheet)
  );
}

/* -------------------------------------------------------------------------- */
/*          Centralised Shared Hiring Pool (tracker.pool.* Endpoints)         */
/* -------------------------------------------------------------------------- */

var POOL_SHEET_NAMES = {
  CANDIDATES: 'Candidate_Pool',
  ACCESS_LOG: 'Candidate_Pool_Access_Log',
};

var POOL_HEADERS = {
  CANDIDATES: [
    'candidateId',
    'normalizedEmail',
    'normalizedPhone',
    'fullName',
    'email',
    'mobile',
    'totalExperience',
    'currentCompany',
    'currentDesignation',
    'location',
    'resumeFileName',
    'resumeFileId',
    'resumeUrl',
    'poolVisibility',
    'poolConsentStatus',
    'consentSource',
    'consentRecordedAt',
    'consentUpdatedAt',
    'sourceType',
    'sourceCompanyId',
    'createdAt',
    'updatedAt',
    'updatedBy',
  ],
  ACCESS_LOG: [
    'logId',
    'candidateId',
    'action',
    'actorUserId',
    'actorCompanyId',
    'actorRole',
    'details',
    'createdAt',
  ],
};

var POOL_ALLOWED_CONSENT = { Pending: true, Granted: true, Revoked: true };
var POOL_ALLOWED_VISIBILITY = { Restricted: true, Shared: true, Withdrawn: true };
var POOL_RATE_LIMITS = {
  search: { max: 20, windowSeconds: 60 },
  view: { max: 30, windowSeconds: 60 },
  download: { max: 10, windowSeconds: 60 },
};
var POOL_RESUME_MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
var POOL_SEARCH_MAX_RESULTS = 50;

function ensureCandidatePoolSheets_(masterSs) {
  var ss = masterSs || getTrackerSpreadsheet_();
  ensureTrackerSheet_(ss, POOL_SHEET_NAMES.CANDIDATES, POOL_HEADERS.CANDIDATES);
  ensureTrackerSheet_(ss, POOL_SHEET_NAMES.ACCESS_LOG, POOL_HEADERS.ACCESS_LOG);
  return ss;
}

function getOrCreateCentralPoolResumesFolder_() {
  var props = PropertiesService.getScriptProperties();
  var existingId =
    props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
    props.getProperty('RESUME_FOLDER_ID') ||
    props.getProperty('RESUMES_DRIVE_FOLDER_ID');
  if (existingId && String(existingId).trim()) {
    try {
      return DriveApp.getFolderById(String(existingId).trim());
    } catch (ignoreExisting) {}
  }
  var parentId = props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID');
  if (parentId && String(parentId).trim()) {
    try {
      var parent = DriveApp.getFolderById(String(parentId).trim());
      var sub = parent.getFoldersByName('Resumes');
      var folder = sub.hasNext() ? sub.next() : parent.createFolder('Resumes');
      props.setProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID', folder.getId());
      return folder;
    } catch (ignoreParent) {}
  }
  var created = DriveApp.createFolder('Credence_TA360_Profile_Resumes');
  props.setProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID', created.getId());
  return created;
}

function saveCentralPoolResumeToDrive_(resumeObj, candidateName, requirementId) {
  var rawName = String(resumeObj.fileName || 'resume.pdf').trim();
  var lowerName = rawName.toLowerCase();
  var extMatch = lowerName.match(/\.(pdf|doc|docx)$/);
  if (!extMatch) {
    throw trackerError_(
      'INVALID_FILE_TYPE',
      'Only PDF, DOC, and DOCX resumes are allowed (maximum 1 MB).'
    );
  }
  var ext = extMatch[1];
  var base64Raw = String(resumeObj.base64Content || '').trim();
  var commaIdx = base64Raw.indexOf(',');
  if (commaIdx !== -1 && base64Raw.slice(0, commaIdx).indexOf('base64') !== -1) {
    base64Raw = base64Raw.slice(commaIdx + 1);
  }
  var decodedBytes;
  try {
    decodedBytes = Utilities.base64Decode(base64Raw);
  } catch (err) {
    throw trackerError_('INVALID_FILE_DATA', 'Resume file payload could not be decoded.');
  }
  if (!decodedBytes || decodedBytes.length === 0) {
    throw trackerError_('INVALID_FILE_DATA', 'Uploaded resume file appears to be empty.');
  }
  if (decodedBytes.length > PROFILE_RESUME_MAX_BYTES) {
    throw trackerError_(
      'FILE_TOO_LARGE',
      'Resume file exceeds the 1 MB maximum size limit.'
    );
  }
  var mimeType =
    ext === 'pdf'
      ? 'application/pdf'
      : ext === 'doc'
        ? 'application/msword'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  var safeCandidate =
    String(candidateName || 'Candidate')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'Candidate';
  var safeReq =
    String(requirementId || 'POOL')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 32) || 'POOL';
  var targetFileName =
    safeCandidate + '_' + safeReq + '_' + Date.now() + '.' + ext;

  var folder = getOrCreateCentralPoolResumesFolder_();
  var blob = Utilities.newBlob(decodedBytes, mimeType, targetFileName);
  // Strictly private inside Credence's central Google Drive folder (never shared publicly).
  var file = folder.createFile(blob);
  return {
    resumeFileName: file.getName(),
    resumeFileId: file.getId(),
    resumeUrl: file.getUrl(),
  };
}

function normalizePoolConsentStatus_(raw) {
  var cleaned = String(raw || '').trim();
  if (cleaned === 'Granted' || cleaned === 'Pending' || cleaned === 'Revoked') return cleaned;
  return 'Pending';
}

function normalizePoolVisibility_(raw) {
  var cleaned = String(raw || '').trim();
  if (cleaned === 'Shared' || cleaned === 'Restricted' || cleaned === 'Withdrawn') return cleaned;
  return 'Restricted';
}

function isPoolCandidateConsented_(candidate) {
  return Boolean(
    candidate &&
      candidate.poolVisibility === 'Shared' &&
      candidate.poolConsentStatus === 'Granted'
  );
}

function isPoolCandidateSelectableBy_(candidate, auth) {
  if (!candidate) return false;
  if (typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role)) {
    return true;
  }
  return isPoolCandidateConsented_(candidate);
}

function readCandidatePoolRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var candidateId = String(row[0] || '').trim();
    if (!candidateId) continue;
    out.push({
      rowNumber: r + 1,
      candidateId: candidateId,
      normalizedEmail: String(row[1] || '').trim().toLowerCase(),
      normalizedPhone: String(row[2] || '').trim(),
      fullName: unescapeCell_(row[3]),
      email: unescapeCell_(row[4]).toLowerCase(),
      mobile: unescapeCell_(row[5]),
      totalExperience: unescapeCell_(row[6]),
      currentCompany: unescapeCell_(row[7]),
      currentDesignation: unescapeCell_(row[8]),
      location: unescapeCell_(row[9]),
      resumeFileName: unescapeCell_(row[10]),
      resumeFileId: String(row[11] || '').trim(),
      resumeUrl: unescapeCell_(row[12]),
      poolVisibility: normalizePoolVisibility_(row[13]),
      poolConsentStatus: normalizePoolConsentStatus_(row[14]),
      consentSource: unescapeCell_(row[15]),
      consentRecordedAt: normalizeTimestamp_(row[16]),
      consentUpdatedAt: normalizeTimestamp_(row[17]),
      sourceType: unescapeCell_(row[18]),
      sourceCompanyId: String(row[19] || '').trim(),
      createdAt: normalizeTimestamp_(row[20]),
      updatedAt: normalizeTimestamp_(row[21]),
      updatedBy: unescapeCell_(row[22]),
    });
  }
  return out;
}

function candidatePoolRecordToRow_(record) {
  return [
    record.candidateId,
    record.normalizedEmail || normalizeEmail_(record.email),
    record.normalizedPhone || normalizePhoneDigits_(record.mobile),
    sanitizeCell_(record.fullName || ''),
    sanitizeCell_(record.email || ''),
    sanitizeCell_(record.mobile || ''),
    sanitizeCell_(record.totalExperience || ''),
    sanitizeCell_(record.currentCompany || ''),
    sanitizeCell_(record.currentDesignation || ''),
    sanitizeCell_(record.location || ''),
    sanitizeCell_(record.resumeFileName || ''),
    String(record.resumeFileId || '').trim(),
    sanitizeCell_(record.resumeUrl || ''),
    normalizePoolVisibility_(record.poolVisibility),
    normalizePoolConsentStatus_(record.poolConsentStatus),
    sanitizeCell_(record.consentSource || ''),
    record.consentRecordedAt || '',
    record.consentUpdatedAt || '',
    sanitizeCell_(record.sourceType || ''),
    String(record.sourceCompanyId || '').trim(),
    record.createdAt || '',
    record.updatedAt || '',
    sanitizeCell_(record.updatedBy || ''),
  ];
}

function findPoolCandidateById_(masterSs, candidateId) {
  var target = String(candidateId || '').trim();
  if (!target) return null;
  var ss = ensureCandidatePoolSheets_(masterSs);
  var rows = readCandidatePoolRows_(ss.getSheetByName(POOL_SHEET_NAMES.CANDIDATES));
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].candidateId === target) return rows[i];
  }
  return null;
}

function findPoolCandidateByContact_(masterSs, email, mobile) {
  var normEmail = normalizeEmail_(email);
  var normPhone = normalizePhoneDigits_(mobile);
  var ss = ensureCandidatePoolSheets_(masterSs);
  var rows = readCandidatePoolRows_(ss.getSheetByName(POOL_SHEET_NAMES.CANDIDATES));
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (normEmail && row.normalizedEmail === normEmail) return row;
    if (normPhone && normPhone.length >= 7 && row.normalizedPhone === normPhone) return row;
  }
  return null;
}

function createCentralPoolCandidate_(masterSs, input) {
  var ss = ensureCandidatePoolSheets_(masterSs);
  var sheet = ss.getSheetByName(POOL_SHEET_NAMES.CANDIDATES);
  var now = new Date().toISOString();
  var candidateId = generateTrackerId_('CND');
  var consentStatus = normalizePoolConsentStatus_(input.poolConsentStatus || 'Pending');
  var visibility =
    consentStatus === 'Granted'
      ? normalizePoolVisibility_(input.poolVisibility || 'Shared')
      : normalizePoolVisibility_(input.poolVisibility === 'Withdrawn' ? 'Withdrawn' : 'Restricted');
  var record = {
    candidateId: candidateId,
    normalizedEmail: normalizeEmail_(input.email),
    normalizedPhone: normalizePhoneDigits_(input.mobile),
    fullName: String(input.fullName || '').trim(),
    email: normalizeEmail_(input.email),
    mobile: String(input.mobile || '').trim(),
    totalExperience: String(input.totalExperience || '').trim(),
    currentCompany: String(input.currentCompany || '').trim(),
    currentDesignation: String(input.currentDesignation || '').trim(),
    location: String(input.location || '').trim(),
    resumeFileName: String(input.resumeFileName || '').trim(),
    resumeFileId: String(input.resumeFileId || '').trim(),
    resumeUrl: String(input.resumeUrl || '').trim(),
    poolVisibility: visibility,
    poolConsentStatus: consentStatus,
    consentSource: String(input.consentSource || '').trim(),
    consentRecordedAt: consentStatus === 'Granted' ? now : '',
    consentUpdatedAt: now,
    sourceType: String(input.sourceType || 'Recruiter Upload').trim(),
    sourceCompanyId: String(input.sourceCompanyId || '').trim(),
    createdAt: now,
    updatedAt: now,
    updatedBy: String(input.updatedBy || 'System').trim(),
  };
  sheet.appendRow(candidatePoolRecordToRow_(record));
  return record;
}

function appendPoolAccessLog_(masterSs, candidateId, action, auth, details) {
  try {
    var ss = ensureCandidatePoolSheets_(masterSs);
    var logSheet = ss.getSheetByName(POOL_SHEET_NAMES.ACCESS_LOG);
    if (!logSheet) return;
    logSheet.appendRow([
      generateTrackerId_('CPL'),
      String(candidateId || '').trim(),
      String(action || '').trim(),
      String((auth && auth.userId) || 'SYSTEM').trim(),
      String((auth && auth.companyId) || '').trim(),
      String((auth && auth.role) || '').trim(),
      sanitizeCell_(String(details || '').slice(0, 300)),
      new Date().toISOString(),
    ]);
  } catch (ignoreLogErr) {
    // Non-blocking safeguard so transient logging failures do not leak internals
  }
}

function enforcePoolRateLimit_(auth, bucket) {
  var cfg = POOL_RATE_LIMITS[bucket];
  if (!cfg) return;
  var cache = CacheService.getScriptCache();
  var actorId = String((auth && auth.userId) || 'anon').trim();
  var key = 'pool_rl_' + bucket + '_' + actorId.replace(/[^a-zA-Z0-9_-]/g, '_');
  var current = parseInt(cache.get(key), 10) || 0;
  if (current >= cfg.max) {
    throw trackerError_(
      'RATE_LIMITED',
      'Too many shared pool ' + bucket + ' requests. Please wait a minute and try again.'
    );
  }
  cache.put(key, String(current + 1), cfg.windowSeconds);
}

/**
 * Strictly sanitized projection returned to callers.
 * NEVER exposes sourceCompanyId, raw private Drive URL to non-Super Admin callers,
 * or any other company's submissions, remarks, CTC notes, interviews, or offers.
 */
function projectSharedPoolCandidate_(record, auth, alreadySubmitted) {
  var isSuperAdmin =
    typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role);
  var out = {
    candidateId: record.candidateId,
    fullName: record.fullName,
    email: record.email,
    mobile: record.mobile,
    totalExperience: record.totalExperience,
    currentCompany: record.currentCompany,
    currentDesignation: record.currentDesignation,
    location: record.location,
    resumeFileName: record.resumeFileName,
    hasResume: Boolean(record.resumeFileId),
    poolVisibility: record.poolVisibility,
    poolConsentStatus: record.poolConsentStatus,
    alreadySubmittedByYourCompany: Boolean(alreadySubmitted),
    updatedAt: record.updatedAt,
  };
  if (isSuperAdmin) {
    out.consentSource = record.consentSource;
    out.consentRecordedAt = record.consentRecordedAt;
    out.consentUpdatedAt = record.consentUpdatedAt;
    out.sourceType = record.sourceType;
    out.createdAt = record.createdAt;
  }
  return out;
}

function getCallerSubmittedCandidateIdsSet_(auth, masterSs) {
  var submitted = {};
  if (!auth) return submitted;
  var callerCompanyId = String(auth.companyId || '').trim();
  if (!callerCompanyId || callerCompanyId === 'PLATFORM') return submitted;
  var tenantSs =
    typeof getTenantSpreadsheetForCompany_ === 'function'
      ? getTenantSpreadsheetForCompany_(callerCompanyId, masterSs)
      : masterSs;
  var profileSheet = tenantSs.getSheetByName(PROFILE_SHEET_NAMES.SUBMISSIONS);
  if (!profileSheet) return submitted;
  var rows = readProfileSubmissionRows_(profileSheet);
  for (var i = 0; i < rows.length; i++) {
    var rowComp = String(rows[i].companyId || '').trim();
    if (rowComp && rowComp !== callerCompanyId) continue;
    if (rows[i].candidateId) submitted[rows[i].candidateId] = true;
  }
  return submitted;
}

function handlePoolSearch_(body, auth) {
  enforcePoolRateLimit_(auth, 'search');
  var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
  var poolRows = readCandidatePoolRows_(masterSs.getSheetByName(POOL_SHEET_NAMES.CANDIDATES));
  var isSuperAdmin =
    typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role);

  var query = String((body && body.query) || '').trim().toLowerCase();
  var locationFilter = String((body && body.location) || '').trim().toLowerCase();
  var consentFilter = isSuperAdmin ? String((body && body.consentStatus) || '').trim() : '';
  var visibilityFilter = isSuperAdmin ? String((body && body.visibility) || '').trim() : '';

  // Load central resume text cache once (only master sheet, never tenant sheets) for keyword matching
  var cacheTextByFileId = {};
  if (query) {
    var cacheSheet = masterSs.getSheetByName(PROFILE_SHEET_NAMES.RESUME_TEXT_CACHE);
    if (cacheSheet) {
      var cacheVals = cacheSheet.getDataRange().getValues();
      for (var cr = 1; cr < cacheVals.length; cr++) {
        var fid = String(cacheVals[cr][0] || '').trim();
        if (fid) {
          cacheTextByFileId[fid] = String(cacheVals[cr][5] || '').toLowerCase();
        }
      }
    }
  }

  var callerSubmittedSet = getCallerSubmittedCandidateIdsSet_(auth, masterSs);
  var matches = [];
  for (var i = 0; i < poolRows.length; i++) {
    var rec = poolRows[i];
    // Backend consent enforcement: non-Super Admin callers NEVER see Pending, Revoked, Restricted, or Withdrawn candidates
    if (!isSuperAdmin && !isPoolCandidateConsented_(rec)) {
      continue;
    }
    if (consentFilter && rec.poolConsentStatus !== consentFilter) continue;
    if (visibilityFilter && rec.poolVisibility !== visibilityFilter) continue;
    if (locationFilter && String(rec.location || '').toLowerCase().indexOf(locationFilter) === -1) {
      continue;
    }
    if (query) {
      var haystack = [
        rec.candidateId,
        rec.fullName,
        rec.email,
        rec.currentCompany,
        rec.currentDesignation,
        rec.location,
        rec.totalExperience,
        rec.resumeFileName,
        rec.resumeFileId ? cacheTextByFileId[rec.resumeFileId] || '' : '',
      ]
        .join(' ')
        .toLowerCase();
      var tokens = query.split(/\s+/).filter(Boolean);
      var allTokensMatch = true;
      for (var t = 0; t < tokens.length; t++) {
        if (haystack.indexOf(tokens[t]) === -1) {
          allTokensMatch = false;
          break;
        }
      }
      if (!allTokensMatch) continue;
    }
    matches.push(
      projectSharedPoolCandidate_(rec, auth, Boolean(callerSubmittedSet[rec.candidateId]))
    );
  }

  matches.sort(function (a, b) {
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
  var total = matches.length;
  var sliced = matches.slice(0, POOL_SEARCH_MAX_RESULTS);

  if (sliced.length > 0) {
    var previewIds = sliced
      .slice(0, 10)
      .map(function (c) { return c.candidateId; })
      .join(',');
    appendPoolAccessLog_(
      masterSs,
      sliced.length === 1 ? sliced[0].candidateId : 'BATCH',
      'SEARCH_HIT',
      auth,
      'Matched ' + total + ' candidate(s); sample=' + previewIds
    );
  }

  return {
    candidates: sliced,
    total: total,
    truncated: total > sliced.length,
  };
}

function handlePoolGetCandidate_(body, auth) {
  enforcePoolRateLimit_(auth, 'view');
  var candidateId = String((body && body.candidateId) || '').trim();
  if (!candidateId) {
    throw trackerError_('VALIDATION_ERROR', 'candidateId is required.');
  }
  var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
  var rec = findPoolCandidateById_(masterSs, candidateId);
  if (!rec || !isPoolCandidateSelectableBy_(rec, auth)) {
    throw trackerError_('NOT_FOUND', 'Candidate not found or not available in the shared pool.');
  }
  var callerSubmittedSet = getCallerSubmittedCandidateIdsSet_(auth, masterSs);
  appendPoolAccessLog_(masterSs, rec.candidateId, 'VIEW_PROFILE', auth, 'Viewed shared pool profile');
  return {
    candidate: projectSharedPoolCandidate_(rec, auth, Boolean(callerSubmittedSet[rec.candidateId])),
  };
}

function handlePoolGetResumeContent_(body, auth) {
  enforcePoolRateLimit_(auth, 'download');
  var candidateId = String((body && body.candidateId) || '').trim();
  if (!candidateId) {
    throw trackerError_('VALIDATION_ERROR', 'candidateId is required.');
  }
  var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
  var rec = findPoolCandidateById_(masterSs, candidateId);
  if (!rec || !isPoolCandidateSelectableBy_(rec, auth)) {
    throw trackerError_('NOT_FOUND', 'Resume not found or not available in the shared pool.');
  }
  if (!rec.resumeFileId) {
    throw trackerError_('NOT_FOUND', 'No resume file is stored for this candidate.');
  }
  var file;
  try {
    file = DriveApp.getFileById(rec.resumeFileId);
  } catch (err) {
    throw trackerError_('NOT_FOUND', 'Stored resume file is currently unavailable.');
  }
  var blob = file.getBlob();
  var bytes = blob.getBytes();
  if (bytes && bytes.length > POOL_RESUME_MAX_DOWNLOAD_BYTES) {
    throw trackerError_('FILE_TOO_LARGE', 'Resume file exceeds download size limit.');
  }
  var mimeType = blob.getContentType() || 'application/octet-stream';
  var fileName = rec.resumeFileName || file.getName() || 'resume.pdf';
  appendPoolAccessLog_(
    masterSs,
    rec.candidateId,
    'DOWNLOAD_RESUME',
    auth,
    'Downloaded resume ' + fileName
  );
  return {
    candidateId: rec.candidateId,
    fileName: fileName,
    mimeType: mimeType,
    sizeBytes: bytes ? bytes.length : 0,
    base64Content: Utilities.base64Encode(bytes || []),
  };
}

function handlePoolSelectForRequirement_(body, auth) {
  var candidateId = String((body && body.candidateId) || '').trim();
  var requirementId = String((body && body.requirementId) || '').trim();
  if (!candidateId || !requirementId) {
    throw trackerError_('VALIDATION_ERROR', 'candidateId and requirementId are required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var ss;
  var record;
  var updatedBy;
  try {
    var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
    var poolCandidate = findPoolCandidateById_(masterSs, candidateId);
    if (!poolCandidate) {
      throw trackerError_('NOT_FOUND', 'Candidate not found in the central hiring pool.');
    }
    if (!isPoolCandidateSelectableBy_(poolCandidate, auth)) {
      throw trackerError_(
        'CONSENT_REQUIRED',
        'This candidate has not granted active shared-pool consent or has been withdrawn.'
      );
    }

    var reqHintCompany = body && body.companyId ? String(body.companyId).trim() : '';
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, reqHintCompany, masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var requirement = null;
    var reqSs = masterSs;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      var reqSheet = ensureTrackerSheet_(
        candSs,
        TRACKER_SHEET_NAMES.REQUIREMENTS,
        TRACKER_HEADERS.REQUIREMENTS
      );
      var foundReq = findRequirementById_(readRequirementsRows_(reqSheet), requirementId);
      if (foundReq) {
        requirement = foundReq;
        reqSs = candSs;
        break;
      }
    }
    if (!requirement) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + requirementId);
    }

    var reqCompanyId = String(requirement.companyId || '').trim() || profileLegacyCompanyFallback_();
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, reqCompanyId, 'Requirement ' + requirementId);
    }

    var isRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'RECRUITER';
    var recruiterId = isRecruiter
      ? auth.userId
      : String((body && body.recruiterId) || auth.userId).trim();

    if (isRecruiter) {
      if (requirement.assignedRecruiterIds.indexOf(auth.userId) === -1) {
        throw trackerError_(
          'FORBIDDEN',
          'You are not assigned to requirement ' + requirementId + '.'
        );
      }
      if (requirement.status !== 'Open') {
        throw trackerError_(
          'VALIDATION_ERROR',
          'Cannot submit profiles for a requirement that is ' + requirement.status + '.'
        );
      }
    } else {
      var usersSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
      var recruiterObj = findUserById_(readUsersRows_(usersSheet), recruiterId);
      if (!recruiterObj) {
        throw trackerError_('VALIDATION_ERROR', 'Selected recruiter account not found.');
      }
      var recComp = String(recruiterObj.companyId || '').trim() || profileLegacyCompanyFallback_();
      if (
        !(typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth.role)) &&
        recComp !== reqCompanyId
      ) {
        throw trackerError_('FORBIDDEN', 'Selected recruiter belongs to another organization.');
      }
    }

    ss = reqSs;
    var profileSheet = ensureTrackerSheet_(
      ss,
      PROFILE_SHEET_NAMES.SUBMISSIONS,
      PROFILE_HEADERS.SUBMISSIONS
    );
    var existing = readProfileSubmissionRows_(profileSheet);
    for (var ei = 0; ei < existing.length; ei++) {
      if (
        existing[ei].requirementId === requirementId &&
        existing[ei].candidateId === poolCandidate.candidateId
      ) {
        throw trackerError_(
          'DUPLICATE_PROFILE',
          'This candidate has already been submitted for requirement ' + requirementId + '.'
        );
      }
    }
    assertNoDuplicateProfile_(
      existing,
      requirementId,
      poolCandidate.email,
      poolCandidate.mobile,
      null
    );

    var now = new Date().toISOString();
    var submissionId = generateTrackerId_('PRF');
    updatedBy = formatActorLabel_(auth);
    record = {
      submissionId: submissionId,
      requirementId: requirementId,
      recruiterId: recruiterId,
      candidateName: poolCandidate.fullName,
      mobile: poolCandidate.mobile,
      email: poolCandidate.email,
      totalExperience: poolCandidate.totalExperience,
      currentCompany: poolCandidate.currentCompany,
      currentCtc: String((body && body.currentCtc) || '').trim(),
      expectedCtc: String((body && body.expectedCtc) || '').trim(),
      noticePeriod: String((body && body.noticePeriod) || '').trim(),
      resumeFileName: poolCandidate.resumeFileName,
      resumeFileId: poolCandidate.resumeFileId,
      // Do NOT expose raw private Drive URL to client submissions; always use authenticated pool resume endpoint
      resumeUrl: '',
      remarks: String((body && body.remarks) || '').trim(),
      shortlistStatus: 'Pending',
      interviewStatus: 'Pending',
      selectionStatus: 'Pending',
      offerStatus: 'Pending',
      doj: '',
      sourceRegistrationId: '',
      createdAt: now,
      updatedAt: now,
      updatedBy: updatedBy,
      location: String((body && body.location) || poolCandidate.location || '').trim(),
      companyId: reqCompanyId,
      candidateId: poolCandidate.candidateId,
    };

    profileSheet.appendRow(profileRecordToRow_(record));
    appendPoolAccessLog_(
      masterSs,
      poolCandidate.candidateId,
      'LINK_TO_REQ',
      auth,
      'Selected for requirement ' + requirementId + ' (submission ' + submissionId + ')'
    );
  } finally {
    lock.releaseLock();
  }

  return { profile: record };
}

function handlePoolSetConsent_(body, auth) {
  var isSuperAdmin =
    typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role);
  if (!isSuperAdmin) {
    throw trackerError_(
      'FORBIDDEN',
      'Only Platform Super Admin can update candidate pool consent and visibility.'
    );
  }
  var candidateId = String((body && body.candidateId) || '').trim();
  if (!candidateId) {
    throw trackerError_('VALIDATION_ERROR', 'candidateId is required.');
  }
  var nextConsent = body && body.poolConsentStatus ? String(body.poolConsentStatus).trim() : '';
  if (!POOL_ALLOWED_CONSENT[nextConsent]) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'poolConsentStatus must be Pending, Granted, or Revoked.'
    );
  }
  var requestedVis = body && body.poolVisibility ? String(body.poolVisibility).trim() : '';
  if (requestedVis && !POOL_ALLOWED_VISIBILITY[requestedVis]) {
    throw trackerError_(
      'VALIDATION_ERROR',
      'poolVisibility must be Restricted, Shared, or Withdrawn.'
    );
  }
  var nextVisibility = requestedVis;
  if (nextConsent === 'Revoked') {
    nextVisibility = 'Withdrawn';
  } else if (nextConsent === 'Pending') {
    nextVisibility = 'Restricted';
  } else if (!nextVisibility) {
    nextVisibility = 'Shared';
  }
  var consentSource = String((body && body.consentSource) || 'Super Admin Review').trim().slice(0, 120);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
    var sheet = masterSs.getSheetByName(POOL_SHEET_NAMES.CANDIDATES);
    var rec = findPoolCandidateById_(masterSs, candidateId);
    if (!rec) {
      throw trackerError_('NOT_FOUND', 'Candidate not found: ' + candidateId);
    }
    var now = new Date().toISOString();
    var prevSummary = rec.poolConsentStatus + '/' + rec.poolVisibility;
    rec.poolConsentStatus = nextConsent;
    rec.poolVisibility = nextVisibility;
    rec.consentSource = consentSource;
    if (nextConsent === 'Granted' && !rec.consentRecordedAt) {
      rec.consentRecordedAt = now;
    }
    rec.consentUpdatedAt = now;
    rec.updatedAt = now;
    rec.updatedBy = formatActorLabel_(auth);
    sheet.getRange(rec.rowNumber, 1, 1, POOL_HEADERS.CANDIDATES.length).setValues([
      candidatePoolRecordToRow_(rec),
    ]);
    appendPoolAccessLog_(
      masterSs,
      rec.candidateId,
      'CONSENT_CHANGE',
      auth,
      prevSummary + ' -> ' + nextConsent + '/' + nextVisibility + ' (' + consentSource + ')'
    );
    return { candidate: projectSharedPoolCandidate_(rec, auth, false) };
  } finally {
    lock.releaseLock();
  }
}

function handlePoolListAuditLog_(body, auth) {
  var isSuperAdmin =
    typeof isPlatformAdminRole_ === 'function' && isPlatformAdminRole_(auth && auth.role);
  if (!isSuperAdmin) {
    throw trackerError_(
      'FORBIDDEN',
      'Only Platform Super Admin can view shared pool audit logs.'
    );
  }
  var masterSs = ensureCandidatePoolSheets_(getTrackerSpreadsheet_());
  var logSheet = masterSs.getSheetByName(POOL_SHEET_NAMES.ACCESS_LOG);
  if (!logSheet) return { logs: [] };
  var candidateFilter = String((body && body.candidateId) || '').trim();
  var limit = Math.min(200, Math.max(1, parseInt(body && body.limit, 10) || 100));
  var values = logSheet.getDataRange().getValues();
  var logs = [];
  for (var r = values.length - 1; r >= 1; r--) {
    var row = values[r];
    var logId = String(row[0] || '').trim();
    if (!logId) continue;
    var cid = String(row[1] || '').trim();
    if (candidateFilter && cid !== candidateFilter) continue;
    logs.push({
      logId: logId,
      candidateId: cid,
      action: String(row[2] || '').trim(),
      actorUserId: String(row[3] || '').trim(),
      actorCompanyId: String(row[4] || '').trim(),
      actorRole: String(row[5] || '').trim(),
      details: unescapeCell_(row[6]),
      createdAt: normalizeTimestamp_(row[7]),
    });
    if (logs.length >= limit) break;
  }
  return { logs: logs };
}

function dispatchCandidatePoolAction_(action, body) {
  if (!action || action.indexOf('tracker.pool.') !== 0) {
    return null;
  }
  try {
    // Dedicated shared-pool authentication: verifies Active user + Active company status.
    // Preserves strict RBAC, consent checks, and company-scoped isolation across all modules.
    var poolAuth = authorizeTracker_(body, ['SUPER_ADMIN', 'ADMIN_MANAGER', 'RECRUITER']);

    if (action === 'tracker.pool.search') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolSearch_(body, poolAuth),
      });
    }
    if (action === 'tracker.pool.getCandidate') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolGetCandidate_(body, poolAuth),
      });
    }
    if (action === 'tracker.pool.getResumeContent') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolGetResumeContent_(body, poolAuth),
      });
    }
    if (action === 'tracker.pool.selectForRequirement') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolSelectForRequirement_(body, poolAuth),
      });
    }
    if (action === 'tracker.pool.setConsent') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolSetConsent_(body, poolAuth),
      });
    }
    if (action === 'tracker.pool.listAuditLog') {
      return trackerJsonResponse_({
        success: true,
        data: handlePoolListAuditLog_(body, poolAuth),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported shared pool action: ' + action,
    });
  } catch (err) {
    return trackerJsonResponse_({
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'SHARED_POOL_ERROR',
      message: err && err.message ? err.message : 'Unexpected shared pool error.',
    });
  }
}

