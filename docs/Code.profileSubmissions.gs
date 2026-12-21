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
 * 1. `Profile_Submissions` (A1:X1)
 * 2. `Profile_Stage_History` (A1:J1)
 *
 * Optional Script Properties:
 * - `PROFILE_RESUMES_DRIVE_FOLDER_ID` (or reuses existing `RESUME_FOLDER_ID` if present;
 *   otherwise creates a dedicated `Credence_TA360_Profile_Resumes` folder once and saves its ID).
 */

var PROFILE_SHEET_NAMES = {
  SUBMISSIONS: 'Profile_Submissions',
  STAGE_HISTORY: 'Profile_Stage_History',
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
    if (action === 'tracker.profile.create') {
      var createAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileCreate_(body.profile || body, createAuth),
      });
    }

    if (action === 'tracker.profile.update') {
      var updateAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileUpdate_(body.profile || body, updateAuth),
      });
    }

    if (action === 'tracker.profile.list') {
      var listAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileList_(body.filters || body, listAuth),
      });
    }

    if (action === 'tracker.profile.getById') {
      var getAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetById_(body.submissionId || body, getAuth),
      });
    }

    if (action === 'tracker.profile.listByRequirement') {
      var reqAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileListByRequirement_(body.requirementId || body, reqAuth),
      });
    }

    if (action === 'tracker.profile.updateStage') {
      var stageAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileUpdateStage_(body.stageUpdate || body, stageAuth),
      });
    }

    if (action === 'tracker.profile.getStageHistory') {
      var histAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetStageHistory_(body.submissionId || body, histAuth),
      });
    }

    if (action === 'tracker.profile.getSummary') {
      var sumAuth = authorizeTracker_(body, ['Admin', 'Recruiter']);
      return trackerJsonResponse_({
        success: true,
        data: handleProfileGetSummary_(body.filters || body, sumAuth),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported profile submission action: ' + action,
    });
  } catch (err) {
    return trackerJsonResponse_({
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'PROFILE_SUBMISSION_ERROR',
      message: err && err.message ? err.message : 'Unexpected profile submission error.',
    });
  }
}

/**
 * Idempotently creates `Profile_Submissions` and `Profile_Stage_History` sheets.
 * Called automatically from `setupTrackerSheets()`.
 */
function setupProfileSubmissionSheets_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  ensureTrackerSheet_(spreadsheet, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  ensureTrackerSheet_(spreadsheet, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
}

/* -------------------------------------------------------------------------- */
/*                               Action Handlers                              */
/* -------------------------------------------------------------------------- */

function handleProfileCreate_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Candidate profile payload is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var usersSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
    var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);

    var users = readUsersRows_(usersSheet);
    var requirements = readRequirementsRows_(reqSheet);

    var requirementId = String(input.requirementId || '').trim();
    if (!requirementId) {
      throw trackerError_('VALIDATION_ERROR', 'Requirement ID is required.');
    }

    var requirement = findRequirementById_(requirements, requirementId);
    if (!requirement) {
      throw trackerError_('NOT_FOUND', 'Requirement not found: ' + requirementId);
    }

    // Determine recruiterId strictly from authenticated session for Recruiters
    var recruiterId = auth.role === 'Recruiter'
      ? auth.userId
      : String(input.recruiterId || auth.userId).trim();

    if (auth.role === 'Recruiter') {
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
    }

    var fields = validateProfileFields_(input, true);
    var existing = readProfileSubmissionRows_(profileSheet);

    assertNoDuplicateProfile_(existing, requirementId, fields.email, fields.mobile, null);

    var resumeMeta = { resumeFileName: '', resumeFileId: '', resumeUrl: '' };
    if (input.resume && typeof input.resume === 'object' && input.resume.base64Content) {
      resumeMeta = saveProfileResumeToDrive_(input.resume, fields.candidateName, requirementId);
    }

    var now = new Date().toISOString();
    var submissionId = generateTrackerId_('PRF');
    var updatedBy = formatActorLabel_(auth);
    var sourceRegistrationId = String(input.sourceRegistrationId || '').trim();

    var record = {
      submissionId: submissionId,
      requirementId: requirementId,
      recruiterId: recruiterId,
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
      shortlistStatus: 'Pending',
      interviewStatus: 'Pending',
      selectionStatus: 'Pending',
      offerStatus: 'Pending',
      doj: '',
      sourceRegistrationId: sourceRegistrationId,
      createdAt: now,
      updatedAt: now,
      updatedBy: updatedBy,
    };

    profileSheet.appendRow(profileRecordToRow_(record));
    return { profile: record };
  } finally {
    lock.releaseLock();
  }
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
    var ss = getTrackerSpreadsheet_();
    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var existing = readProfileSubmissionRows_(profileSheet);

    var matchIdx = findProfileIndexById_(existing, submissionId);
    if (matchIdx === -1) {
      throw trackerError_('NOT_FOUND', 'Profile submission not found: ' + submissionId);
    }

    var current = existing[matchIdx];
    if (auth.role === 'Recruiter' && current.recruiterId !== auth.userId) {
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
    };

    var fields = validateProfileFields_(merged, true);
    assertNoDuplicateProfile_(existing, current.requirementId, fields.email, fields.mobile, current.submissionId);

    var resumeMeta = {
      resumeFileName: current.resumeFileName,
      resumeFileId: current.resumeFileId,
      resumeUrl: current.resumeUrl,
    };
    if (input.resume && typeof input.resume === 'object' && input.resume.base64Content) {
      resumeMeta = saveProfileResumeToDrive_(input.resume, fields.candidateName, current.requirementId);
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
  var ss = getTrackerSpreadsheet_();
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  var allProfiles = readProfileSubmissionRows_(profileSheet);

  var reqRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';
  var reqRequirementId = filters && filters.requirementId ? String(filters.requirementId).trim() : '';

  if (auth.role === 'Recruiter') {
    if (reqRecruiterId && reqRecruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'Recruiters can only access their own submitted profiles.');
    }
    if (reqRequirementId) {
      var requirements = readRequirementsRows_(reqSheet);
      var reqObj = findRequirementById_(requirements, reqRequirementId);
      if (!reqObj || reqObj.assignedRecruiterIds.indexOf(auth.userId) === -1) {
        throw trackerError_('FORBIDDEN', 'You are not assigned to requirement ' + reqRequirementId + '.');
      }
    }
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

  var ss = getTrackerSpreadsheet_();
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var historySheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);

  var allProfiles = readProfileSubmissionRows_(profileSheet);
  var idx = findProfileIndexById_(allProfiles, submissionId);
  if (idx === -1) {
    throw trackerError_('NOT_FOUND', 'Profile submission not found.');
  }

  var profile = allProfiles[idx];
  if (auth.role === 'Recruiter' && profile.recruiterId !== auth.userId) {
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

  var ss = getTrackerSpreadsheet_();
  var reqSheet = ensureTrackerSheet_(ss, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);

  var requirements = readRequirementsRows_(reqSheet);
  var requirement = findRequirementById_(requirements, requirementId);
  if (!requirement) {
    throw trackerError_('NOT_FOUND', 'Requirement not found: ' + requirementId);
  }

  if (auth.role === 'Recruiter' && requirement.assignedRecruiterIds.indexOf(auth.userId) === -1) {
    throw trackerError_('FORBIDDEN', 'You are not assigned to requirement ' + requirementId + '.');
  }

  var profiles = readProfileSubmissionRows_(profileSheet).filter(function (p) {
    if (p.requirementId !== requirementId) return false;
    if (auth.role === 'Recruiter' && p.recruiterId !== auth.userId) return false;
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

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getTrackerSpreadsheet_();
    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var historySheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);

    var existing = readProfileSubmissionRows_(profileSheet);
    var idx = findProfileIndexById_(existing, submissionId);
    if (idx === -1) {
      throw trackerError_('NOT_FOUND', 'Profile submission not found: ' + submissionId);
    }

    var current = existing[idx];
    if (auth.role === 'Recruiter' && current.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only update stages on your own submitted profiles.');
    }

    var notes = String(input.notes || '').trim();
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    var changedEntries = [];

    var updated = {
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

    for (var j = 0; j < changedEntries.length; j++) {
      var entry = changedEntries[j];
      historySheet.appendRow([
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
      ]);
    }

    var fullHistory = readStageHistoryRows_(historySheet).filter(function (h) {
      return h.submissionId === submissionId;
    });
    fullHistory.sort(function (a, b) {
      return String(b.changedAt || '').localeCompare(String(a.changedAt || ''));
    });

    return {
      profile: updated,
      history: fullHistory,
      changedCount: changedEntries.length,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleProfileGetStageHistory_(rawInput, auth) {
  var submissionId = typeof rawInput === 'string'
    ? rawInput.trim()
    : String((rawInput && rawInput.submissionId) || '').trim();

  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  }

  var ss = getTrackerSpreadsheet_();
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var historySheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);

  var allProfiles = readProfileSubmissionRows_(profileSheet);
  var idx = findProfileIndexById_(allProfiles, submissionId);
  if (idx === -1) {
    throw trackerError_('NOT_FOUND', 'Profile submission not found.');
  }

  if (auth.role === 'Recruiter' && allProfiles[idx].recruiterId !== auth.userId) {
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
  var ss = getTrackerSpreadsheet_();
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var reqRecruiterId = filters && filters.recruiterId ? String(filters.recruiterId).trim() : '';

  if (auth.role === 'Recruiter' && reqRecruiterId && reqRecruiterId !== auth.userId) {
    throw trackerError_('FORBIDDEN', 'Recruiters can only view their own submission summary.');
  }

  var allProfiles = readProfileSubmissionRows_(profileSheet);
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

function saveProfileResumeToDrive_(resumeObj, candidateName, requirementId) {
  var rawName = String(resumeObj.fileName || 'resume.pdf').trim();
  if (!/\.pdf$/i.test(rawName)) {
    throw trackerError_('VALIDATION_ERROR', 'Only PDF resumes (.pdf) are accepted.');
  }

  var mimeType = String(resumeObj.mimeType || 'application/pdf').trim().toLowerCase();
  if (mimeType && mimeType !== 'application/octet-stream' && mimeType !== 'application/pdf') {
    throw trackerError_('VALIDATION_ERROR', 'Invalid resume MIME type. Only PDF documents are accepted.');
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

  // Verify PDF magic header (%PDF-)
  if (
    decodedBytes.length < 5 ||
    decodedBytes[0] !== 37 || // %
    decodedBytes[1] !== 80 || // P
    decodedBytes[2] !== 68 || // D
    decodedBytes[3] !== 70 || // F
    decodedBytes[4] !== 45    // -
  ) {
    throw trackerError_('VALIDATION_ERROR', 'Uploaded file is not a valid PDF document.');
  }

  var safeFileName = (
    requirementId +
    '_' +
    candidateName.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) +
    '_' +
    rawName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-60)
  );

  var folder = getOrCreateProfileResumesFolder_();
  var blob = Utilities.newBlob(decodedBytes, 'application/pdf', safeFileName);
  var file = folder.createFile(blob);

  return {
    resumeFileName: rawName.slice(0, 160),
    resumeFileId: file.getId(),
    resumeUrl: file.getUrl(),
  };
}

function getOrCreateProfileResumesFolder_() {
  var props = PropertiesService.getScriptProperties();
  var existingId =
    props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
    props.getProperty('RESUME_FOLDER_ID');

  if (existingId && String(existingId).trim()) {
    try {
      return DriveApp.getFolderById(String(existingId).trim());
    } catch (err) {
      // Fall through to create dedicated folder if ID is inaccessible
    }
  }

  var folderName = 'Credence_TA360_Profile_Resumes';
  var matches = DriveApp.getFoldersByName(folderName);
  var folder = matches.hasNext() ? matches.next() : DriveApp.createFolder(folderName);
  props.setProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID', folder.getId());
  return folder;
}

/* -------------------------------------------------------------------------- */
/*                           Sheet Read / Write Helpers                       */
/* -------------------------------------------------------------------------- */

function readProfileSubmissionRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var submissionId = String(row[0] || '').trim();
    if (!submissionId) continue;
    out.push({
      submissionId: submissionId,
      requirementId: String(row[1] || '').trim(),
      recruiterId: String(row[2] || '').trim(),
      candidateName: unescapeCell_(row[3]),
      mobile: unescapeCell_(row[4]),
      email: unescapeCell_(row[5]).toLowerCase(),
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
    });
  }
  return out;
}

function readStageHistoryRows_(sheet) {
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
  ];
}

function filterProfiles_(profiles, filters, auth) {
  var recruiterFilter = auth.role === 'Recruiter'
    ? auth.userId
    : String((filters && filters.recruiterId) || '').trim();
  var reqFilter = String((filters && filters.requirementId) || '').trim();
  var dateFrom = String((filters && filters.dateFrom) || '').trim();
  var dateTo = String((filters && filters.dateTo) || '').trim();
  var stageField = String((filters && filters.stageField) || '').trim();
  var stageValue = String((filters && filters.stageValue) || '').trim();
  var search = String((filters && filters.search) || '').trim().toLowerCase();

  return profiles.filter(function (p) {
    if (recruiterFilter && p.recruiterId !== recruiterFilter) return false;
    if (reqFilter && p.requirementId !== reqFilter) return false;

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
      var hay = [p.candidateName, p.email, p.mobile, p.submissionId, p.currentCompany]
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

function findUserById_(users, userId) {
  for (var i = 0; i < users.length; i++) {
    if (users[i].userId === userId) return users[i];
  }
  return null;
}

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
