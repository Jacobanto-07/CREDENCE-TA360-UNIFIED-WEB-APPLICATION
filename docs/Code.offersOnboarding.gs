/**
 * Credence TA360 — Offer Management & Employee Onboarding Module (Google Apps Script)
 *
 * Save this file as `OffersOnboarding.gs` in your existing TA360 Google Apps Script project
 * alongside `Code.gs`, `Tracker.gs`, and `ProfileSubmissions.gs`.
 *
 * Zero changes to existing candidate registration, Job Distribution, OTP auth, Daily_Targets,
 * Monthly_Targets, Daily_Submissions, or Profile_Submissions schemas.
 *
 * Dedicated Google Sheets tabs (created idempotently by `setupTrackerSheets()` / `setupOffersOnboardingSheets_()`):
 * 1. `Interviews` (A1:M1)
 * 2. `Offers` (A1:AC1)
 * 3. `Offer_Audit_History` (A1:J1)
 * 4. `Onboarding_Documents` (A1:Q1)
 * 5. `Employee_Onboarding` (A1:P1)
 *
 * Dedicated Google Drive folders (IDs stored in Script Properties):
 * - `OFFER_LETTERS_DRIVE_FOLDER_ID` -> `Credence_TA360_Offer_Letters`
 * - `ONBOARDING_DOCS_DRIVE_FOLDER_ID` -> `Credence_TA360_Onboarding_Documents`
 */

var OO_SHEET_NAMES = {
  INTERVIEWS: 'Interviews',
  OFFERS: 'Offers',
  OFFER_AUDIT: 'Offer_Audit_History',
  DOCUMENTS: 'Onboarding_Documents',
  ONBOARDING: 'Employee_Onboarding',
};

var OO_HEADERS = {
  INTERVIEWS: [
    'interviewId',
    'submissionId',
    'requirementId',
    'recruiterId',
    'interviewRound',
    'interviewDate',
    'interviewer',
    'interviewFeedback',
    'interviewResult',
    'overallSelectionStatus',
    'createdAt',
    'updatedAt',
    'updatedBy',
    'companyId',
  ],
  OFFERS: [
    'offerId',
    'offerNumber',
    'submissionId',
    'requirementId',
    'recruiterId',
    'offerVersion',
    'candidateName',
    'candidateEmail',
    'candidatePhone',
    'appliedPosition',
    'designation',
    'department',
    'employmentType',
    'offeredCtc',
    'salaryStructure',
    'joiningDate',
    'offerStatus',
    'candidateResponse',
    'approvalNotes',
    'approvedBy',
    'approvedAt',
    'sentAt',
    'responseAt',
    'pdfFileName',
    'pdfFileId',
    'pdfUrl',
    'createdAt',
    'updatedAt',
    'updatedBy',
    'companyId',
  ],
  OFFER_AUDIT: [
    'historyId',
    'offerId',
    'submissionId',
    'offerVersion',
    'field',
    'previousValue',
    'newValue',
    'changedAt',
    'changedBy',
    'notes',
    'companyId',
  ],
  DOCUMENTS: [
    'documentId',
    'offerId',
    'submissionId',
    'recruiterId',
    'documentType',
    'documentLabel',
    'status',
    'fileName',
    'fileId',
    'fileUrl',
    'mimeType',
    'notes',
    'verifiedBy',
    'verifiedAt',
    'uploadedAt',
    'updatedAt',
    'updatedBy',
    'companyId',
  ],
  ONBOARDING: [
    'onboardingId',
    'offerId',
    'submissionId',
    'recruiterId',
    'employeeName',
    'employeeId',
    'designation',
    'department',
    'reportingManager',
    'joiningDate',
    'actualJoiningDate',
    'onboardingStatus',
    'notes',
    'createdAt',
    'updatedAt',
    'updatedBy',
    'companyId',
  ],
};

var OO_ENUMS = {
  interviewResult: ['Pending', 'Pass', 'Fail', 'On Hold'],
  overallSelectionStatus: ['Pending', 'Selected', 'Not Selected'],
  employmentType: ['Full-Time', 'Part-Time', 'Contract', 'Internship'],
  offerStatus: ['Draft', 'Pending Approval', 'Approved', 'Sent', 'Accepted', 'Rejected'],
  candidateResponse: ['Awaiting Response', 'Accepted', 'Rejected'],
  documentType: [
    'Government ID proof',
    'Address proof',
    'Education certificates',
    'Previous employment documents',
    'Passport-size photograph',
    'Other required documents',
  ],
  documentStatus: ['Pending', 'Submitted', 'Verified', 'Rejected'],
  onboardingStatus: ['Pending', 'In Progress', 'Completed', 'Joined', 'Not Joined'],
};

var OO_DOC_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Dispatcher called from `dispatchTrackerAction_` in `Tracker.gs`.
 * Handles `tracker.offer.*`, `tracker.interview.*`, `tracker.doc.*`, `tracker.onboarding.*`.
 */
function dispatchOffersOnboardingAction_(action, body) {
  if (
    !action ||
    (action.indexOf('tracker.offer.') !== 0 &&
      action.indexOf('tracker.interview.') !== 0 &&
      action.indexOf('tracker.doc.') !== 0 &&
      action.indexOf('tracker.onboarding.') !== 0)
  ) {
    return null;
  }

  try {
    var ooAuth =
      typeof enforcePhase1UnmigratedModuleGate_ === 'function'
        ? authorizeTracker_(body)
        : authorizeTracker_(body, ['SUPER_ADMIN', 'Admin', 'Manager', 'MANAGER', 'Recruiter', 'RECRUITER']);
    if (typeof enforcePhase1UnmigratedModuleGate_ === 'function') {
      enforcePhase1UnmigratedModuleGate_(ooAuth, 'Offers & Onboarding');
    }
    var ooAllowed =
      typeof isPlatformAdminRole_ === 'function'
        ? isPlatformAdminRole_(ooAuth.role) ||
          isCompanyAdminRole_(ooAuth.role) ||
          isRecruiterRole_(ooAuth.role)
        : ooAuth.role === 'SUPER_ADMIN' ||
          ooAuth.role === 'Admin' ||
          ooAuth.role === 'Manager' ||
          ooAuth.role === 'Recruiter';
    if (!ooAllowed) {
      throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
    }

    function requireOoAdmin_() {
      var isOoAdmin =
        typeof isPlatformAdminRole_ === 'function'
          ? isPlatformAdminRole_(ooAuth.role) || isCompanyAdminRole_(ooAuth.role)
          : ooAuth.role === 'SUPER_ADMIN' ||
            ooAuth.role === 'Admin' ||
            ooAuth.role === 'Manager';
      if (!ooAuth || !isOoAdmin) {
        throw trackerError_('FORBIDDEN', 'You do not have permission to perform this action.');
      }
      return ooAuth;
    }

    // Workspace read (SUPER_ADMIN: all companies + optional companyId filter; Admin/Manager: own company; Recruiter: own candidates with salary redacted)
    if (action === 'tracker.offer.getWorkspace') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoGetWorkspace_(ooAuth, body && body.companyId),
      });
    }

    // Interview tracking (Admin: all; Recruiter: own candidates)
    if (action === 'tracker.interview.upsert') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoUpsertInterview_(body.interview || body, ooAuth),
      });
    }

    // Offer management (Admin only — confidential salary & approval controls)
    if (action === 'tracker.offer.save') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoSaveOffer_(body.offer || body, requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.submitForApproval') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoSubmitOfferForApproval_(body, requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.approve') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoDecideOffer_(body, 'Approved', requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.reject') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoDecideOffer_(body, 'Rejected', requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.generatePdf') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoGenerateOfferPdf_(body, requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.markSent') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoMarkOfferSent_(body, requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.recordResponse') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoRecordCandidateResponse_(body, requireOoAdmin_()),
      });
    }

    if (action === 'tracker.offer.getAuditHistory') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoGetOfferAuditHistory_(body, requireOoAdmin_()),
      });
    }

    // Document collection (Admin: all + verify/reject; Recruiter: own accepted candidates, upload & submit)
    if (action === 'tracker.doc.upsert') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoUpsertDocument_(body.document || body, ooAuth),
      });
    }

    // Employee onboarding (Admin only)
    if (action === 'tracker.onboarding.upsert') {
      return trackerJsonResponse_({
        success: true,
        data: handleOoUpsertOnboarding_(body.onboarding || body, requireOoAdmin_()),
      });
    }

    return trackerJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported offers/onboarding action: ' + action,
    });
  } catch (err) {
    return trackerJsonResponse_({
      success: false,
      code: err && err.trackerCode ? err.trackerCode : 'OFFERS_ONBOARDING_ERROR',
      message: err && err.message ? err.message : 'Unexpected offers & onboarding error.',
    });
  }
}

/**
 * Idempotently creates the 5 Offers & Onboarding tabs in the existing TA360 spreadsheet.
 * Called automatically from `setupTrackerSheets()`.
 */
function setupOffersOnboardingSheets_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  ensureTrackerSheet_(spreadsheet, OO_SHEET_NAMES.INTERVIEWS, OO_HEADERS.INTERVIEWS);
  ensureTrackerSheet_(spreadsheet, OO_SHEET_NAMES.OFFERS, OO_HEADERS.OFFERS);
  ensureTrackerSheet_(spreadsheet, OO_SHEET_NAMES.OFFER_AUDIT, OO_HEADERS.OFFER_AUDIT);
  ensureTrackerSheet_(spreadsheet, OO_SHEET_NAMES.DOCUMENTS, OO_HEADERS.DOCUMENTS);
  ensureTrackerSheet_(spreadsheet, OO_SHEET_NAMES.ONBOARDING, OO_HEADERS.ONBOARDING);
}

/* -------------------------------------------------------------------------- */
/*                               Workspace Loader                             */
/* -------------------------------------------------------------------------- */

function handleOoGetWorkspace_(auth, requestedCompanyId) {
  var masterSs = getTrackerSpreadsheet_();
  setupOffersOnboardingSheets_(masterSs);

  var isAdmin =
    typeof isPlatformAdminRole_ === 'function'
      ? isPlatformAdminRole_(auth.role) || isCompanyAdminRole_(auth.role)
      : auth.role === 'SUPER_ADMIN' || auth.role === 'Admin' || auth.role === 'Manager';
  var companyScope =
    typeof resolveEffectiveCompanyScope_ === 'function'
      ? resolveEffectiveCompanyScope_(auth, requestedCompanyId)
      : '';

  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, companyScope, masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };

  var userSheet = ensureTrackerSheet_(masterSs, TRACKER_SHEET_NAMES.USERS, TRACKER_HEADERS.USERS);
  var allProfilesRaw = [];
  var allRequirementsRaw = [];
  var allInterviewsRaw = [];
  var allOffersRaw = [];
  var allDocumentsRaw = [];
  var allOnboardingRaw = [];
  var allAuditRaw = [];

  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var tenantSs = scopeInfo.spreadsheets[si];
    setupOffersOnboardingSheets_(tenantSs);
    var profileSheet = ensureTrackerSheet_(tenantSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var reqSheet = ensureTrackerSheet_(tenantSs, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
    allProfilesRaw = allProfilesRaw.concat(readProfileSubmissionRows_(profileSheet));
    allRequirementsRaw = allRequirementsRaw.concat(readRequirementsRows_(reqSheet));
    allInterviewsRaw = allInterviewsRaw.concat(readOoInterviewRows_(tenantSs.getSheetByName(OO_SHEET_NAMES.INTERVIEWS)));
    allOffersRaw = allOffersRaw.concat(readOoOfferRows_(tenantSs.getSheetByName(OO_SHEET_NAMES.OFFERS)));
    allDocumentsRaw = allDocumentsRaw.concat(readOoDocumentRows_(tenantSs.getSheetByName(OO_SHEET_NAMES.DOCUMENTS)));
    allOnboardingRaw = allOnboardingRaw.concat(readOoOnboardingRows_(tenantSs.getSheetByName(OO_SHEET_NAMES.ONBOARDING)));
    allAuditRaw = allAuditRaw.concat(readOoAuditRows_(tenantSs.getSheetByName(OO_SHEET_NAMES.OFFER_AUDIT)));
  }

  var ss = masterSs;
  var allProfiles = allProfilesRaw.filter(function (p) {
    return !companyScope || (p.companyId || ooLegacyCompanyFallback_()) === companyScope;
  });
  var requirements = allRequirementsRaw.filter(function (r) {
    return !companyScope || (r.companyId || ooLegacyCompanyFallback_()) === companyScope;
  });
  var users = readUsersRows_(userSheet).filter(function (u) {
    return !companyScope || u.companyId === companyScope;
  });

  var scopedProfiles = isAdmin
    ? allProfiles
    : allProfiles.filter(function (p) { return p.recruiterId === auth.userId; });

  var allowedSubmissionIds = {};
  for (var i = 0; i < scopedProfiles.length; i++) {
    allowedSubmissionIds[scopedProfiles[i].submissionId] = true;
  }

  var interviews = allInterviewsRaw.filter(function (item) {
    if (companyScope && (item.companyId || ooLegacyCompanyFallback_()) !== companyScope) return false;
    return isAdmin || Boolean(allowedSubmissionIds[item.submissionId]);
  });

  var rawOffers = allOffersRaw.filter(function (item) {
    if (companyScope && (item.companyId || ooLegacyCompanyFallback_()) !== companyScope) return false;
    return isAdmin || Boolean(allowedSubmissionIds[item.submissionId]);
  });

  // Strictly redact confidential salary & offer PDF fields for Recruiters
  var offers = isAdmin
    ? rawOffers
    : rawOffers.map(function (offer) {
        return {
          offerId: offer.offerId,
          offerNumber: offer.offerNumber,
          submissionId: offer.submissionId,
          requirementId: offer.requirementId,
          recruiterId: offer.recruiterId,
          offerVersion: offer.offerVersion,
          candidateName: offer.candidateName,
          candidateEmail: offer.candidateEmail,
          candidatePhone: offer.candidatePhone,
          appliedPosition: offer.appliedPosition,
          designation: offer.designation,
          department: offer.department,
          employmentType: offer.employmentType,
          offeredCtc: '',
          salaryStructure: '',
          joiningDate: offer.joiningDate,
          offerStatus: offer.offerStatus,
          candidateResponse: offer.candidateResponse,
          approvalNotes: '',
          approvedBy: '',
          approvedAt: '',
          sentAt: offer.sentAt,
          responseAt: offer.responseAt,
          pdfFileName: '',
          pdfFileId: '',
          pdfUrl: '',
          createdAt: offer.createdAt,
          updatedAt: offer.updatedAt,
          updatedBy: '',
          companyId: offer.companyId || ooLegacyCompanyFallback_(),
        };
      });

  var documents = allDocumentsRaw.filter(function (doc) {
    if (companyScope && (doc.companyId || ooLegacyCompanyFallback_()) !== companyScope) return false;
    return isAdmin || Boolean(allowedSubmissionIds[doc.submissionId]);
  });

  var onboarding = isAdmin
    ? allOnboardingRaw.filter(function (row) {
        return !companyScope || (row.companyId || ooLegacyCompanyFallback_()) === companyScope;
      })
    : [];

  var auditHistory = isAdmin
    ? allAuditRaw.filter(function (row) {
        return !companyScope || (row.companyId || ooLegacyCompanyFallback_()) === companyScope;
      })
    : [];

  // Recruiters only receive non-sensitive candidate fields
  var candidates = scopedProfiles.map(function (p) {
    if (isAdmin) return p;
    return {
      submissionId: p.submissionId,
      requirementId: p.requirementId,
      recruiterId: p.recruiterId,
      candidateName: p.candidateName,
      mobile: p.mobile,
      email: p.email,
      totalExperience: p.totalExperience,
      currentCompany: p.currentCompany,
      currentCtc: '',
      expectedCtc: '',
      noticePeriod: p.noticePeriod,
      resumeFileName: p.resumeFileName,
      resumeFileId: p.resumeFileId,
      resumeUrl: p.resumeUrl,
      remarks: p.remarks,
      shortlistStatus: p.shortlistStatus,
      interviewStatus: p.interviewStatus,
      selectionStatus: p.selectionStatus,
      offerStatus: p.offerStatus,
      doj: p.doj,
      sourceRegistrationId: p.sourceRegistrationId,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      updatedBy: p.updatedBy,
      location: p.location || '',
      companyId: p.companyId || ooLegacyCompanyFallback_(),
    };
  });

  var recruiterDirectory = users.map(function (u) {
    return { userId: u.userId, name: u.name, role: u.role, status: u.status, companyId: u.companyId };
  });

  var companyInfo = getOoCompanyBranding_(ss, companyScope);

  return {
    candidates: candidates,
    requirements: requirements,
    users: recruiterDirectory,
    interviews: interviews,
    offers: offers,
    documents: documents,
    onboarding: onboarding,
    auditHistory: auditHistory,
    companyBranding: companyInfo,
    activeCompanyId: companyScope || 'ALL',
  };
}

/* -------------------------------------------------------------------------- */
/*                             Interview Handlers                             */
/* -------------------------------------------------------------------------- */

function handleOoUpsertInterview_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Interview payload is required.');
  }

  var submissionId = String(input.submissionId || '').trim();
  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'Candidate submissionId is required.');
  }

  var interviewRound = ooCleanText_(input.interviewRound, 80);
  var interviewDate = ooCleanIsoDate_(input.interviewDate);
  var interviewer = ooCleanText_(input.interviewer, 120);
  var interviewFeedback = ooCleanMultiline_(input.interviewFeedback, 2000);
  var interviewResult = ooCleanEnum_(input.interviewResult, OO_ENUMS.interviewResult, 'Pending');
  var overallSelectionStatus = ooCleanEnum_(
    input.overallSelectionStatus,
    OO_ENUMS.overallSelectionStatus,
    'Pending'
  );

  if (!interviewRound) {
    throw trackerError_('VALIDATION_ERROR', 'Interview round is required.');
  }
  if (!interviewDate) {
    throw trackerError_('VALIDATION_ERROR', 'Interview date (YYYY-MM-DD) is required.');
  }
  if (!interviewer) {
    throw trackerError_('VALIDATION_ERROR', 'Interviewer name is required.');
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
    var profile = null;
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupOffersOnboardingSheets_(candSs);
      var candProfileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var candProfiles = readProfileSubmissionRows_(candProfileSheet);
      var pIdx = findProfileIndexById_(candProfiles, submissionId);
      if (pIdx !== -1) {
        ss = candSs;
        profile = candProfiles[pIdx];
        break;
      }
    }
    if (!profile) {
      throw trackerError_('NOT_FOUND', 'Candidate profile not found: ' + submissionId);
    }
    var profileCompanyId = String(profile.companyId || '').trim() || ooLegacyCompanyFallback_();
    if (isOoPhase2Active_() && !profileCompanyId) {
      throw trackerError_('VALIDATION_ERROR', 'Candidate profile is missing a verified companyId.');
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, profileCompanyId, 'Candidate profile');
    }
    var isRecruiter =
      typeof isRecruiterRole_ === 'function'
        ? isRecruiterRole_(auth.role)
        : auth.role === 'Recruiter';
    if (isRecruiter && profile.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only record interviews for your own submitted candidates.');
    }

    var sheet = ss.getSheetByName(OO_SHEET_NAMES.INTERVIEWS);
    var rows = readOoInterviewRows_(sheet);
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    var interviewId = String(input.interviewId || '').trim();
    var existing = null;

    if (interviewId) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].interviewId === interviewId) {
          existing = rows[i];
          break;
        }
      }
      if (!existing) {
        throw trackerError_('NOT_FOUND', 'Interview record not found: ' + interviewId);
      }
      if (typeof enforceRecordCompanyAccess_ === 'function') {
        enforceRecordCompanyAccess_(auth, existing.companyId, 'Interview record');
      }
      if (isRecruiter && existing.recruiterId !== auth.userId) {
        throw trackerError_('FORBIDDEN', 'You can only edit interviews for your own candidates.');
      }
    }

    var record = {
      interviewId: existing ? existing.interviewId : generateTrackerId_('INT'),
      submissionId: profile.submissionId,
      requirementId: profile.requirementId,
      recruiterId: profile.recruiterId,
      interviewRound: interviewRound,
      interviewDate: interviewDate,
      interviewer: interviewer,
      interviewFeedback: interviewFeedback,
      interviewResult: interviewResult,
      overallSelectionStatus: overallSelectionStatus,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      updatedBy: actor,
      companyId: existing ? existing.companyId || profileCompanyId : profileCompanyId,
    };

    if (existing) {
      var rowNum = findOoRowNumberById_(sheet, record.interviewId);
      if (rowNum === -1) throw trackerError_('NOT_FOUND', 'Interview row missing.');
      sheet.getRange(rowNum, 1, 1, OO_HEADERS.INTERVIEWS.length).setValues([ooInterviewToRow_(record)]);
    } else {
      sheet.appendRow(ooInterviewToRow_(record));
    }

    // Keep existing Profile_Submissions interviewStatus / selectionStatus in sync cleanly
    syncProfileStageFromWorkflow_(ss, profile, {
      interviewStatus: 'Interviewed',
      selectionStatus: overallSelectionStatus !== 'Pending' ? overallSelectionStatus : undefined,
      notes: 'Synced from Interview (' + interviewRound + ')',
    }, auth);

    if (typeof triggerInterviewAutomationStageHook_ === 'function') {
      triggerInterviewAutomationStageHook_(ss, profile.submissionId, 'Interview Completion', record.interviewId, actor);
    }

    return { interview: record };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                               Offer Handlers                               */
/* -------------------------------------------------------------------------- */

function handleOoSaveOffer_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Offer payload is required.');
  }

  var submissionId = String(input.submissionId || '').trim();
  if (!submissionId) {
    throw trackerError_('VALIDATION_ERROR', 'Please select a candidate from Profile Submissions.');
  }

  var designation = ooCleanText_(input.designation, 120);
  var department = ooCleanText_(input.department, 120);
  var employmentType = ooCleanEnum_(input.employmentType, OO_ENUMS.employmentType, 'Full-Time');
  var offeredCtc = ooCleanText_(input.offeredCtc, 80);
  var salaryStructure = ooCleanMultiline_(input.salaryStructure, 4000);
  var joiningDate = ooCleanIsoDate_(input.joiningDate);
  var submitForApproval = Boolean(input.submitForApproval);
  var approvalNotes = ooCleanMultiline_(input.approvalNotes, 1000);
  var rawVersion = Number(input.offerVersion);
  var offerVersion = isFinite(rawVersion) && rawVersion >= 1 ? Math.floor(rawVersion) : 1;

  if (!designation) throw trackerError_('VALIDATION_ERROR', 'Designation is required.');
  if (!department) throw trackerError_('VALIDATION_ERROR', 'Department is required.');
  if (!offeredCtc) throw trackerError_('VALIDATION_ERROR', 'Offered CTC is required.');
  if (!joiningDate) throw trackerError_('VALIDATION_ERROR', 'Joining date (YYYY-MM-DD) is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var masterSs = getTrackerSpreadsheet_();
    var scopeInfo =
      typeof getTenantSpreadsheetsForScope_ === 'function'
        ? getTenantSpreadsheetsForScope_(auth, input.companyId ? String(input.companyId).trim() : '', masterSs)
        : { masterSs: masterSs, spreadsheets: [masterSs] };
    var ss = masterSs;
    var profile = null;
    var requirements = [];
    for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
      var candSs = scopeInfo.spreadsheets[si];
      setupOffersOnboardingSheets_(candSs);
      var candProfileSheet = ensureTrackerSheet_(candSs, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var candProfiles = readProfileSubmissionRows_(candProfileSheet);
      var pIdx = findProfileIndexById_(candProfiles, submissionId);
      if (pIdx !== -1) {
        ss = candSs;
        profile = candProfiles[pIdx];
        var reqSheet = ensureTrackerSheet_(candSs, TRACKER_SHEET_NAMES.REQUIREMENTS, TRACKER_HEADERS.REQUIREMENTS);
        requirements = readRequirementsRows_(reqSheet);
        break;
      }
    }
    if (!profile) {
      throw trackerError_('NOT_FOUND', 'Candidate not found in Profile Submissions: ' + submissionId);
    }
    var profileCompanyId = String(profile.companyId || '').trim() || ooLegacyCompanyFallback_();
    if (isOoPhase2Active_() && !profileCompanyId) {
      throw trackerError_('VALIDATION_ERROR', 'Candidate profile is missing a verified companyId.');
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, profileCompanyId, 'Candidate profile');
    }
    var req = findRequirementById_(requirements, profile.requirementId);
    var appliedPosition = req && req.jobTitle ? req.jobTitle : profile.requirementId;

    var sheet = ss.getSheetByName(OO_SHEET_NAMES.OFFERS);
    var existingOffers = readOoOfferRows_(sheet);
    var offerId = String(input.offerId || '').trim();
    var current = null;

    if (offerId) {
      for (var i = 0; i < existingOffers.length; i++) {
        if (existingOffers[i].offerId === offerId) {
          current = existingOffers[i];
          break;
        }
      }
      if (!current) {
        throw trackerError_('NOT_FOUND', 'Offer record not found: ' + offerId);
      }
      if (typeof enforceRecordCompanyAccess_ === 'function') {
        enforceRecordCompanyAccess_(auth, current.companyId, 'Offer');
      }
      if (current.offerStatus === 'Accepted') {
        throw trackerError_('VALIDATION_ERROR', 'Accepted offers cannot be overwritten. Create a new offer version instead.');
      }
    }

    // Prevent duplicate offer creation for the same candidate and offer version
    for (var j = 0; j < existingOffers.length; j++) {
      var o = existingOffers[j];
      if (current && o.offerId === current.offerId) continue;
      if (o.submissionId === submissionId && Number(o.offerVersion) === offerVersion) {
        throw trackerError_(
          'DUPLICATE_OFFER',
          'An offer (Version ' + offerVersion + ') already exists for this candidate. Edit the existing offer or increment the offer version.'
        );
      }
    }

    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    var nextStatus = submitForApproval
      ? 'Pending Approval'
      : current
        ? current.offerStatus
        : 'Draft';

    // If an already Approved/Sent offer's compensation or role changes materially, reset to Pending Approval so Admin re-approves
    if (
      current &&
      (current.offerStatus === 'Approved' || current.offerStatus === 'Sent') &&
      (current.offeredCtc !== offeredCtc ||
        current.salaryStructure !== salaryStructure ||
        current.designation !== designation ||
        current.joiningDate !== joiningDate)
    ) {
      nextStatus = submitForApproval ? 'Pending Approval' : 'Draft';
    }

    var record = {
      offerId: current ? current.offerId : generateTrackerId_('OFR'),
      offerNumber: current ? current.offerNumber : generateOfferNumber_(existingOffers, profileCompanyId),
      submissionId: profile.submissionId,
      requirementId: profile.requirementId,
      recruiterId: profile.recruiterId,
      offerVersion: offerVersion,
      candidateName: profile.candidateName,
      candidateEmail: profile.email,
      candidatePhone: profile.mobile,
      appliedPosition: appliedPosition,
      designation: designation,
      department: department,
      employmentType: employmentType,
      offeredCtc: offeredCtc,
      salaryStructure: salaryStructure,
      joiningDate: joiningDate,
      offerStatus: nextStatus,
      candidateResponse: current ? current.candidateResponse : 'Awaiting Response',
      approvalNotes: approvalNotes || (current ? current.approvalNotes : ''),
      approvedBy: nextStatus === 'Approved' || nextStatus === 'Sent' ? (current ? current.approvedBy : '') : '',
      approvedAt: nextStatus === 'Approved' || nextStatus === 'Sent' ? (current ? current.approvedAt : '') : '',
      sentAt: nextStatus === 'Sent' ? (current ? current.sentAt : '') : '',
      responseAt: current ? current.responseAt : '',
      pdfFileName: current ? current.pdfFileName : '',
      pdfFileId: current ? current.pdfFileId : '',
      pdfUrl: current ? current.pdfUrl : '',
      createdAt: current ? current.createdAt : now,
      updatedAt: now,
      updatedBy: actor,
      companyId: current ? current.companyId || profileCompanyId : profileCompanyId,
    };

    if (current) {
      var rowNum = findOoRowNumberById_(sheet, record.offerId);
      if (rowNum === -1) throw trackerError_('NOT_FOUND', 'Offer row missing.');
      sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(record)]);

      if (current.offerStatus !== record.offerStatus) {
        appendOoAudit_(ss, record, 'offerStatus', current.offerStatus, record.offerStatus, actor, approvalNotes || 'Offer updated');
      } else {
        appendOoAudit_(ss, record, 'offerUpdated', 'v' + current.offerVersion, 'v' + record.offerVersion, actor, 'Offer details updated');
      }
    } else {
      sheet.appendRow(ooOfferToRow_(record));
      appendOoAudit_(ss, record, 'offerCreated', '', record.offerStatus, actor, 'Offer Version ' + record.offerVersion + ' created');
    }

    return {
      offer: record,
      auditHistory: readOoAuditRowsForOffer_(ss, record.offerId),
    };
  } finally {
    lock.releaseLock();
  }
}

function handleOoSubmitOfferForApproval_(body, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
    var ss = foundOfferCtx.ss;
    var sheet = foundOfferCtx.sheet;
    var offer = foundOfferCtx.offer;
    if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    if (offer.offerStatus !== 'Draft' && offer.offerStatus !== 'Rejected') {
      throw trackerError_('VALIDATION_ERROR', 'Only Draft or Rejected offers can be submitted for approval.');
    }

    var prevStatus = offer.offerStatus;
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    offer.offerStatus = 'Pending Approval';
    offer.updatedAt = now;
    offer.updatedBy = actor;

    var rowNum = findOoRowNumberById_(sheet, offerId);
    sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(offer)]);
    appendOoAudit_(ss, offer, 'offerStatus', prevStatus, 'Pending Approval', actor, ooCleanText_(body.notes, 500));

    return { offer: offer, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
  } finally {
    lock.releaseLock();
  }
}

function handleOoDecideOffer_(body, decision, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  var notes = ooCleanMultiline_(body && body.notes, 1000);
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');
  if (decision === 'Rejected' && !notes) {
    throw trackerError_('VALIDATION_ERROR', 'Please provide a reason when rejecting an offer.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
    var ss = foundOfferCtx.ss;
    var sheet = foundOfferCtx.sheet;
    var offer = foundOfferCtx.offer;
    if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    if (offer.offerStatus !== 'Draft' && offer.offerStatus !== 'Pending Approval') {
      throw trackerError_('VALIDATION_ERROR', 'Offer is already ' + offer.offerStatus + ' and cannot be approved/rejected again.');
    }

    var prevStatus = offer.offerStatus;
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    offer.offerStatus = decision;
    offer.approvalNotes = notes;
    offer.approvedBy = actor;
    offer.approvedAt = now;
    offer.updatedAt = now;
    offer.updatedBy = actor;

    var rowNum = findOoRowNumberById_(sheet, offerId);
    sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(offer)]);
    appendOoAudit_(ss, offer, 'offerStatus', prevStatus, decision, actor, notes || (decision === 'Approved' ? 'Approved by Admin' : 'Rejected by Admin'));

    return { offer: offer, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
  } finally {
    lock.releaseLock();
  }
}

function handleOoGenerateOfferPdf_(body, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
    var ss = foundOfferCtx.ss;
    var sheet = foundOfferCtx.sheet;
    var offer = foundOfferCtx.offer;
    if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    // Enforce Admin Approval Gate before PDF generation
    if (
      offer.offerStatus !== 'Approved' &&
      offer.offerStatus !== 'Sent' &&
      offer.offerStatus !== 'Accepted'
    ) {
      throw trackerError_(
        'APPROVAL_REQUIRED',
        'Offer must be approved by an Admin before generating the Offer Letter PDF.'
      );
    }

    var branding = getOoCompanyBranding_(getTrackerSpreadsheet_(), offer.companyId);
    var html = buildOfferLetterHtml_(offer, branding);
    var safeCandidate = String(offer.candidateName || 'Candidate').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40);
    var fileName = 'Offer_Letter_' + safeCandidate + '_v' + offer.offerVersion + '.pdf';

    var pdfBlob = Utilities.newBlob(html, 'text/html', fileName.replace(/\.pdf$/i, '.html'))
      .getAs('application/pdf')
      .setName(fileName);

    var folder = getOrCreateOoDriveFolder_('OFFER_LETTERS_DRIVE_FOLDER_ID', 'Credence_TA360_Offer_Letters', offer.companyId);
    var file = folder.createFile(pdfBlob);

    var prevPdf = offer.pdfFileName || '';
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    offer.pdfFileName = fileName;
    offer.pdfFileId = file.getId();
    offer.pdfUrl = file.getUrl();
    offer.updatedAt = now;
    offer.updatedBy = actor;

    var rowNum = findOoRowNumberById_(sheet, offerId);
    sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(offer)]);
    appendOoAudit_(ss, offer, 'pdfGenerated', prevPdf, fileName, actor, 'Company-branded Offer Letter PDF generated in Google Drive');

    return { offer: offer, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
  } finally {
    lock.releaseLock();
  }
}

function handleOoMarkOfferSent_(body, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
    var ss = foundOfferCtx.ss;
    var sheet = foundOfferCtx.sheet;
    var offer = foundOfferCtx.offer;
    if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    // Enforce Admin Approval Gate before sending
    if (offer.offerStatus !== 'Approved' && offer.offerStatus !== 'Sent') {
      throw trackerError_(
        'APPROVAL_REQUIRED',
        'Offer must be approved by an Admin before marking it as Sent.'
      );
    }
    if (!offer.pdfFileId && !offer.pdfUrl) {
      throw trackerError_(
        'PDF_REQUIRED',
        'Generate the Offer Letter PDF before marking the offer as Sent.'
      );
    }

    var prevStatus = offer.offerStatus;
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    offer.offerStatus = 'Sent';
    offer.sentAt = now;
    offer.updatedAt = now;
    offer.updatedBy = actor;

    var rowNum = findOoRowNumberById_(sheet, offerId);
    sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(offer)]);
    appendOoAudit_(ss, offer, 'offerStatus', prevStatus, 'Sent', actor, ooCleanText_(body.notes, 500) || 'Offer marked as sent to candidate');

    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var profiles = readProfileSubmissionRows_(profileSheet);
    var pIdx = findProfileIndexById_(profiles, offer.submissionId);
    if (pIdx !== -1) {
      syncProfileStageFromWorkflow_(ss, profiles[pIdx], {
        offerStatus: 'Offered',
        notes: 'Offer sent (' + offer.offerNumber + ')',
      }, auth);
      if (typeof triggerInterviewAutomationStageHook_ === 'function') {
        triggerInterviewAutomationStageHook_(ss, offer.submissionId, 'Offer', 'OFFER-' + offer.submissionId, actor);
      }
    }

    return { offer: offer, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
  } finally {
    lock.releaseLock();
  }
}

function handleOoRecordCandidateResponse_(body, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  var response = ooCleanEnum_(body && body.candidateResponse, OO_ENUMS.candidateResponse, '');
  var notes = ooCleanMultiline_(body && body.notes, 1000);
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');
  if (!response) throw trackerError_('VALIDATION_ERROR', 'Valid candidate response is required (Accepted, Rejected, or Awaiting Response).');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
    var ss = foundOfferCtx.ss;
    var sheet = foundOfferCtx.sheet;
    var offer = foundOfferCtx.offer;
    if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    if (
      offer.offerStatus !== 'Approved' &&
      offer.offerStatus !== 'Sent' &&
      offer.offerStatus !== 'Accepted' &&
      offer.offerStatus !== 'Rejected'
    ) {
      throw trackerError_('VALIDATION_ERROR', 'Cannot record candidate response before offer is approved and sent.');
    }

    var prevResp = offer.candidateResponse;
    var prevStatus = offer.offerStatus;
    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);

    offer.candidateResponse = response;
    offer.responseAt = response === 'Awaiting Response' ? '' : now;
    if (response === 'Accepted') {
      offer.offerStatus = 'Accepted';
    } else if (response === 'Rejected') {
      offer.offerStatus = 'Rejected';
    } else if (offer.sentAt) {
      offer.offerStatus = 'Sent';
    }
    offer.updatedAt = now;
    offer.updatedBy = actor;

    var rowNum = findOoRowNumberById_(sheet, offerId);
    sheet.getRange(rowNum, 1, 1, OO_HEADERS.OFFERS.length).setValues([ooOfferToRow_(offer)]);
    appendOoAudit_(ss, offer, 'candidateResponse', prevResp, response, actor, notes || 'Candidate response recorded');
    if (prevStatus !== offer.offerStatus) {
      appendOoAudit_(ss, offer, 'offerStatus', prevStatus, offer.offerStatus, actor, notes || 'Updated from candidate response');
    }

    var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
    var profiles = readProfileSubmissionRows_(profileSheet);
    var pIdx = findProfileIndexById_(profiles, offer.submissionId);
    if (pIdx !== -1 && response === 'Rejected') {
      syncProfileStageFromWorkflow_(ss, profiles[pIdx], {
        offerStatus: 'Not Offered',
        notes: 'Offer declined by candidate',
      }, auth);
    } else if (pIdx !== -1 && response === 'Accepted') {
      syncProfileStageFromWorkflow_(ss, profiles[pIdx], {
        offerStatus: 'Offered',
        notes: 'Offer accepted by candidate (' + offer.offerNumber + ')',
      }, auth);
    }

    return { offer: offer, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
  } finally {
    lock.releaseLock();
  }
}

function handleOoGetOfferAuditHistory_(body, auth) {
  var offerId = String((body && body.offerId) || '').trim();
  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');
  var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, body && body.companyId);
  var ss = foundOfferCtx.ss;
  var offer = foundOfferCtx.offer;
  if (!offer) throw trackerError_('NOT_FOUND', 'Offer not found: ' + offerId);
  if (typeof enforceRecordCompanyAccess_ === 'function') {
    enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
  }
  return { offerId: offerId, auditHistory: readOoAuditRowsForOffer_(ss, offerId) };
}

/* -------------------------------------------------------------------------- */
/*                         Document Collection Handlers                       */
/* -------------------------------------------------------------------------- */

function handleOoUpsertDocument_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Document payload is required.');
  }

  var offerId = String(input.offerId || '').trim();
  var submissionId = String(input.submissionId || '').trim();
  var documentType = ooCleanEnum_(input.documentType, OO_ENUMS.documentType, '');
  var documentLabel = ooCleanText_(input.documentLabel, 120);
  var requestedStatus = ooCleanEnum_(input.status, OO_ENUMS.documentStatus, 'Pending');
  var notes = ooCleanMultiline_(input.notes, 1000);

  if (!offerId) throw trackerError_('VALIDATION_ERROR', 'offerId is required.');
  if (!submissionId) throw trackerError_('VALIDATION_ERROR', 'submissionId is required.');
  if (!documentType) throw trackerError_('VALIDATION_ERROR', 'Select a valid document type.');

  var isDocRecruiter =
    typeof isRecruiterRole_ === 'function'
      ? isRecruiterRole_(auth.role)
      : auth.role === 'Recruiter';
  // Only Admin/Manager/SUPER_ADMIN can verify or reject documents; Recruiters can collect/submit documents on their own accepted candidates
  if (isDocRecruiter && (requestedStatus === 'Verified' || requestedStatus === 'Rejected')) {
    throw trackerError_('FORBIDDEN', 'Only Admins can mark documents as Verified or Rejected.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, input.companyId);
    var ss = foundOfferCtx.ss;
    var offer = foundOfferCtx.offer;
    if (!offer || offer.submissionId !== submissionId) {
      throw trackerError_('NOT_FOUND', 'Accepted offer not found for this candidate.');
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }

    if (isDocRecruiter && offer.recruiterId !== auth.userId) {
      throw trackerError_('FORBIDDEN', 'You can only manage documents for your own submitted candidates.');
    }

    if (offer.offerStatus !== 'Accepted' && offer.candidateResponse !== 'Accepted') {
      throw trackerError_(
        'OFFER_NOT_ACCEPTED',
        'Document collection begins only after the candidate accepts the offer.'
      );
    }

    var docSheet = ss.getSheetByName(OO_SHEET_NAMES.DOCUMENTS);
    var docs = readOoDocumentRows_(docSheet);
    var documentId = String(input.documentId || '').trim();
    var existing = null;

    if (documentId) {
      for (var i = 0; i < docs.length; i++) {
        if (docs[i].documentId === documentId) {
          existing = docs[i];
          break;
        }
      }
      if (!existing) {
        throw trackerError_('NOT_FOUND', 'Document record not found: ' + documentId);
      }
      if (typeof enforceRecordCompanyAccess_ === 'function') {
        enforceRecordCompanyAccess_(auth, existing.companyId, 'Document');
      }
      if (isDocRecruiter && existing.recruiterId !== auth.userId) {
        throw trackerError_('FORBIDDEN', 'You are not authorized to modify this document.');
      }
    }

    var fileMeta = {
      fileName: existing ? existing.fileName : '',
      fileId: existing ? existing.fileId : '',
      fileUrl: existing ? existing.fileUrl : '',
      mimeType: existing ? existing.mimeType : '',
      uploadedAt: existing ? existing.uploadedAt : '',
    };

    var now = new Date().toISOString();
    if (input.file && typeof input.file === 'object' && input.file.base64Content) {
      var savedFile = saveOoDocumentToDrive_(input.file, offer.candidateName, offer.offerId, documentType, offer.companyId);
      fileMeta = {
        fileName: savedFile.fileName,
        fileId: savedFile.fileId,
        fileUrl: savedFile.fileUrl,
        mimeType: savedFile.mimeType,
        uploadedAt: now,
      };
      if (requestedStatus === 'Pending') {
        requestedStatus = 'Submitted';
      }
    }

    var actor = formatActorLabel_(auth);
    var isVerificationChange = requestedStatus === 'Verified' || requestedStatus === 'Rejected';

    var record = {
      documentId: existing ? existing.documentId : generateTrackerId_('DOC'),
      offerId: offer.offerId,
      submissionId: offer.submissionId,
      recruiterId: offer.recruiterId,
      documentType: documentType,
      documentLabel: documentLabel,
      status: requestedStatus,
      fileName: fileMeta.fileName,
      fileId: fileMeta.fileId,
      fileUrl: fileMeta.fileUrl,
      mimeType: fileMeta.mimeType,
      notes: notes,
      verifiedBy: isVerificationChange ? actor : (existing ? existing.verifiedBy : ''),
      verifiedAt: isVerificationChange ? now : (existing ? existing.verifiedAt : ''),
      uploadedAt: fileMeta.uploadedAt,
      updatedAt: now,
      updatedBy: actor,
      companyId: offer.companyId || ooLegacyCompanyFallback_(),
    };

    if (existing) {
      var rowNum = findOoRowNumberById_(docSheet, record.documentId);
      if (rowNum === -1) throw trackerError_('NOT_FOUND', 'Document row missing.');
      docSheet.getRange(rowNum, 1, 1, OO_HEADERS.DOCUMENTS.length).setValues([ooDocumentToRow_(record)]);
    } else {
      docSheet.appendRow(ooDocumentToRow_(record));
    }

    return { document: record };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                         Employee Onboarding Handlers                       */
/* -------------------------------------------------------------------------- */

function handleOoUpsertOnboarding_(input, auth) {
  if (!input || typeof input !== 'object') {
    throw trackerError_('VALIDATION_ERROR', 'Onboarding payload is required.');
  }

  var offerId = String(input.offerId || '').trim();
  var submissionId = String(input.submissionId || '').trim();
  var employeeName = ooCleanText_(input.employeeName, 120);
  var employeeId = ooCleanText_(input.employeeId, 60);
  var designation = ooCleanText_(input.designation, 120);
  var department = ooCleanText_(input.department, 120);
  var reportingManager = ooCleanText_(input.reportingManager, 120);
  var joiningDate = ooCleanIsoDate_(input.joiningDate);
  var actualJoiningDate = input.actualJoiningDate ? ooCleanIsoDate_(input.actualJoiningDate) : '';
  var onboardingStatus = ooCleanEnum_(input.onboardingStatus, OO_ENUMS.onboardingStatus, 'Pending');
  var notes = ooCleanMultiline_(input.notes, 1000);

  if (!offerId || !submissionId) throw trackerError_('VALIDATION_ERROR', 'Offer and candidate references are required.');
  if (!employeeName) throw trackerError_('VALIDATION_ERROR', 'Employee name is required.');
  if (!designation) throw trackerError_('VALIDATION_ERROR', 'Designation is required.');
  if (!department) throw trackerError_('VALIDATION_ERROR', 'Department is required.');
  if (!joiningDate) throw trackerError_('VALIDATION_ERROR', 'Expected joining date (YYYY-MM-DD) is required.');
  if (input.actualJoiningDate && String(input.actualJoiningDate).trim() && !actualJoiningDate) {
    throw trackerError_('VALIDATION_ERROR', 'Actual joining date must use YYYY-MM-DD format.');
  }
  if (onboardingStatus === 'Joined' && !actualJoiningDate) {
    actualJoiningDate = joiningDate;
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var foundOfferCtx = findOoOfferAcrossScope_(offerId, auth, input.companyId);
    var ss = foundOfferCtx.ss;
    var offer = foundOfferCtx.offer;
    if (!offer || offer.submissionId !== submissionId) {
      throw trackerError_('NOT_FOUND', 'Offer not found for this candidate.');
    }
    if (typeof enforceRecordCompanyAccess_ === 'function') {
      enforceRecordCompanyAccess_(auth, offer.companyId, 'Offer');
    }
    if (offer.offerStatus !== 'Accepted' && offer.candidateResponse !== 'Accepted') {
      throw trackerError_('OFFER_NOT_ACCEPTED', 'Onboarding can only be started after the candidate accepts the offer.');
    }

    var sheet = ss.getSheetByName(OO_SHEET_NAMES.ONBOARDING);
    var rows = readOoOnboardingRows_(sheet);
    var existing = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].offerId === offerId || rows[i].submissionId === submissionId) {
        existing = rows[i];
        break;
      }
    }

    if (employeeId) {
      var targetCompanyScope = String(offer.companyId || '').trim() || ooLegacyCompanyFallback_();
      for (var j = 0; j < rows.length; j++) {
        if (existing && rows[j].onboardingId === existing.onboardingId) continue;
        var rowCompanyScope = String(rows[j].companyId || '').trim() || ooLegacyCompanyFallback_();
        if (!targetCompanyScope || !rowCompanyScope || rowCompanyScope !== targetCompanyScope) continue;
        if (rows[j].employeeId && rows[j].employeeId.toLowerCase() === employeeId.toLowerCase()) {
          throw trackerError_('DUPLICATE_EMPLOYEE_ID', 'Employee ID "' + employeeId + '" is already assigned to another employee.');
        }
      }
    }

    var now = new Date().toISOString();
    var actor = formatActorLabel_(auth);
    var record = {
      onboardingId: existing ? existing.onboardingId : generateTrackerId_('ONB'),
      offerId: offer.offerId,
      submissionId: offer.submissionId,
      recruiterId: offer.recruiterId,
      employeeName: employeeName,
      employeeId: employeeId,
      designation: designation,
      department: department,
      reportingManager: reportingManager,
      joiningDate: joiningDate,
      actualJoiningDate: actualJoiningDate,
      onboardingStatus: onboardingStatus,
      notes: notes,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      updatedBy: actor,
      companyId: offer.companyId || ooLegacyCompanyFallback_(),
    };

    if (existing) {
      var rowNum = findOoRowNumberById_(sheet, record.onboardingId);
      if (rowNum === -1) throw trackerError_('NOT_FOUND', 'Onboarding row missing.');
      sheet.getRange(rowNum, 1, 1, OO_HEADERS.ONBOARDING.length).setValues([ooOnboardingToRow_(record)]);
    } else {
      sheet.appendRow(ooOnboardingToRow_(record));
    }

    // Sync actual DOJ back to Profile_Submissions when employee joins
    if (onboardingStatus === 'Joined' && actualJoiningDate) {
      var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
      var profiles = readProfileSubmissionRows_(profileSheet);
      var pIdx = findProfileIndexById_(profiles, submissionId);
      if (pIdx !== -1) {
        syncProfileStageFromWorkflow_(ss, profiles[pIdx], {
          doj: actualJoiningDate,
          notes: 'Employee joined (' + (employeeId || record.onboardingId) + ')',
        }, auth);
      }
      if (typeof triggerInterviewAutomationStageHook_ === 'function') {
        triggerInterviewAutomationStageHook_(ss, submissionId, 'Joining', 'JOIN-' + submissionId + '-' + actualJoiningDate, actor);
      }
    }

    return { onboarding: record };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                       Offer Letter HTML / PDF Builder                      */
/* -------------------------------------------------------------------------- */

function getOoCompanyBranding_(optSpreadsheet, optCompanyId) {
  var props = PropertiesService.getScriptProperties();
  var targetCompanyId = String(optCompanyId || '').trim();
  var platformCompId = typeof PLATFORM_COMPANY_ID !== 'undefined' ? PLATFORM_COMPANY_ID : 'PLATFORM';
  var resolvedCompanyName = '';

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
            resolvedCompanyName = String(companies[i].companyName || '').trim();
            break;
          }
        }
      }
    } catch (ignore) {}
  }

  var isDefaultTenant = !targetCompanyId || targetCompanyId === DEFAULT_COMPANY_ID;
  if (!isDefaultTenant) {
    return {
      companyName: resolvedCompanyName || 'Credence TA360',
      companyAddress: '',
      companyEmail: '',
      signatoryName: 'Talent Acquisition & HR',
      signatoryTitle: 'Human Resources',
    };
  }

  return {
    companyName: resolvedCompanyName || props.getProperty('COMPANY_NAME') || 'Credence Bright Labs',
    companyAddress: props.getProperty('COMPANY_ADDRESS') || '',
    companyEmail: props.getProperty('COMPANY_EMAIL') || '',
    signatoryName: props.getProperty('OFFER_SIGNATORY_NAME') || 'Talent Acquisition & HR',
    signatoryTitle: props.getProperty('OFFER_SIGNATORY_TITLE') || 'Human Resources',
  };
}

function buildOfferLetterHtml_(offer, branding) {
  var companyName = ooEscapeHtml_(branding.companyName || 'Credence Bright Labs');
  var companyAddress = ooEscapeHtml_(branding.companyAddress || '');
  var companyEmail = ooEscapeHtml_(branding.companyEmail || '');
  var signatoryName = ooEscapeHtml_(branding.signatoryName || 'Talent Acquisition & HR');
  var signatoryTitle = ooEscapeHtml_(branding.signatoryTitle || 'Human Resources');

  var issuedDate = ooEscapeHtml_(
    offer.approvedAt ? String(offer.approvedAt).slice(0, 10) : new Date().toISOString().slice(0, 10)
  );
  var candidateName = ooEscapeHtml_(offer.candidateName);
  var candidateEmail = ooEscapeHtml_(offer.candidateEmail);
  var candidatePhone = ooEscapeHtml_(offer.candidatePhone);
  var offerNumber = ooEscapeHtml_(offer.offerNumber);
  var designation = ooEscapeHtml_(offer.designation);
  var department = ooEscapeHtml_(offer.department);
  var employmentType = ooEscapeHtml_(offer.employmentType);
  var offeredCtc = ooEscapeHtml_(offer.offeredCtc);
  var joiningDate = ooEscapeHtml_(offer.joiningDate);
  var salaryHtml = ooEscapeHtml_(offer.salaryStructure || 'As mutually discussed and agreed during the interview process.')
    .replace(/\n/g, '<br/>');

  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8" />',
    '<style>',
    'body{font-family:Arial,Helvetica,sans-serif;color:#1e293b;margin:0;padding:36px 44px;font-size:13px;line-height:1.6;}',
    '.header{border-bottom:2px solid #0f172a;padding-bottom:14px;margin-bottom:24px;}',
    '.brand{font-size:20px;font-weight:700;color:#0f172a;letter-spacing:-0.3px;}',
    '.meta{font-size:11px;color:#475569;margin-top:4px;}',
    '.ref-row{width:100%;border-collapse:collapse;margin-bottom:18px;font-size:12px;}',
    '.title{font-size:15px;font-weight:700;color:#0f172a;text-align:center;margin:18px 0;text-transform:uppercase;letter-spacing:0.6px;}',
    '.summary{width:100%;border-collapse:collapse;margin:16px 0 22px 0;font-size:12px;}',
    '.summary th,.summary td{border:1px solid #cbd5e1;padding:8px 12px;text-align:left;vertical-align:top;}',
    '.summary th{background:#f1f5f9;color:#334155;width:36%;font-weight:600;}',
    '.sig{margin-top:34px;width:100%;border-collapse:collapse;}',
    '.sig td{width:50%;vertical-align:top;padding-top:16px;}',
    '.line{border-top:1px solid #64748b;width:200px;margin-top:34px;margin-bottom:6px;}',
    '.footer{margin-top:36px;border-top:1px solid #e2e8f0;padding-top:10px;font-size:10px;color:#64748b;text-align:center;}',
    '</style></head><body>',
    '<div class="header">',
    '<div class="brand">' + companyName + '</div>',
    (companyAddress || companyEmail ? '<div class="meta">' + [companyAddress, companyEmail].filter(Boolean).join(' · ') + '</div>' : ''),
    '</div>',
    '<table class="ref-row"><tr>',
    '<td><strong>Ref:</strong> ' + offerNumber + ' (v' + ooEscapeHtml_(String(offer.offerVersion)) + ')</td>',
    '<td style="text-align:right;"><strong>Date:</strong> ' + issuedDate + '</td>',
    '</tr></table>',
    '<p><strong>To,</strong><br/>' + candidateName + '<br/>' + candidateEmail + (candidatePhone ? '<br/>' + candidatePhone : '') + '</p>',
    '<div class="title">Offer of Employment</div>',
    '<p>Dear <strong>' + candidateName + '</strong>,</p>',
    '<p>We are pleased to extend an offer of employment with <strong>' + companyName + '</strong> for the position of <strong>' + designation + '</strong> in the <strong>' + department + '</strong> department. Based on your interviews and background, we believe you will be a valuable addition to our team.</p>',
    '<table class="summary">',
    '<tr><th>Designation</th><td>' + designation + '</td></tr>',
    '<tr><th>Department</th><td>' + department + '</td></tr>',
    '<tr><th>Employment Type</th><td>' + employmentType + '</td></tr>',
    '<tr><th>Offered CTC</th><td><strong>' + offeredCtc + '</strong></td></tr>',
    '<tr><th>Expected Joining Date</th><td>' + joiningDate + '</td></tr>',
    '<tr><th>Salary Structure / Breakup</th><td>' + salaryHtml + '</td></tr>',
    '</table>',
    '<p>This offer is contingent upon satisfactory completion of document verification and onboarding formalities. Please confirm your acceptance by replying to our HR team with a signed copy of this letter and the requested onboarding documents prior to your joining date.</p>',
    '<p>We look forward to welcoming you aboard.</p>',
    '<table class="sig"><tr>',
    '<td>For <strong>' + companyName + '</strong><div class="line"></div><strong>' + signatoryName + '</strong><br/>' + signatoryTitle + '</td>',
    '<td>Accepted By Candidate<div class="line"></div><strong>' + candidateName + '</strong><br/>Signature &amp; Date</td>',
    '</tr></table>',
    '<div class="footer">Confidential — Issued by ' + companyName + ' · Credence TA360</div>',
    '</body></html>',
  ].join('');
}

/* -------------------------------------------------------------------------- */
/*                         Drive Upload & Validation                          */
/* -------------------------------------------------------------------------- */

function saveOoDocumentToDrive_(fileObj, candidateName, offerId, documentType, optCompanyId) {
  var rawName = String(fileObj.fileName || 'document.pdf').trim();
  var extMatch = rawName.match(/\.(pdf|png|jpe?g|doc|docx)$/i);
  if (!extMatch) {
    throw trackerError_('VALIDATION_ERROR', 'Allowed document formats: PDF, PNG, JPG, JPEG, DOC, DOCX.');
  }
  var ext = extMatch[1].toLowerCase();
  var base64 = String(fileObj.base64Content || '').trim();
  if (!base64) throw trackerError_('VALIDATION_ERROR', 'Document file content is empty.');

  var decodedBytes = Utilities.base64Decode(base64);
  if (!decodedBytes || decodedBytes.length === 0) {
    throw trackerError_('VALIDATION_ERROR', 'Uploaded document appears empty or corrupted.');
  }
  if (decodedBytes.length > OO_DOC_MAX_BYTES) {
    throw trackerError_('VALIDATION_ERROR', 'Document file exceeds the 2 MB limit.');
  }

  var mimeMap = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  var resolvedMime = mimeMap[ext];

  // Magic-byte verification for common document formats
  if (ext === 'pdf') {
    if (decodedBytes.length < 5 || decodedBytes[0] !== 37 || decodedBytes[1] !== 80 || decodedBytes[2] !== 68 || decodedBytes[3] !== 70 || decodedBytes[4] !== 45) {
      throw trackerError_('VALIDATION_ERROR', 'File is not a valid PDF document.');
    }
  } else if (ext === 'png') {
    if (decodedBytes.length < 4 || (decodedBytes[0] & 0xff) !== 0x89 || (decodedBytes[1] & 0xff) !== 0x50 || (decodedBytes[2] & 0xff) !== 0x4e || (decodedBytes[3] & 0xff) !== 0x47) {
      throw trackerError_('VALIDATION_ERROR', 'File is not a valid PNG image.');
    }
  } else if (ext === 'jpg' || ext === 'jpeg') {
    if (decodedBytes.length < 3 || (decodedBytes[0] & 0xff) !== 0xff || (decodedBytes[1] & 0xff) !== 0xd8 || (decodedBytes[2] & 0xff) !== 0xff) {
      throw trackerError_('VALIDATION_ERROR', 'File is not a valid JPEG image.');
    }
  } else if (ext === 'docx') {
    if (decodedBytes.length < 2 || (decodedBytes[0] & 0xff) !== 0x50 || (decodedBytes[1] & 0xff) !== 0x4b) {
      throw trackerError_('VALIDATION_ERROR', 'File is not a valid DOCX document.');
    }
  }

  var safeName = (
    offerId +
    '_' +
    String(documentType).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 28) +
    '_' +
    String(candidateName || 'Candidate').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 28) +
    '_' +
    rawName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-48)
  );

  var folder = getOrCreateOoDriveFolder_('ONBOARDING_DOCS_DRIVE_FOLDER_ID', 'Credence_TA360_Onboarding_Documents', optCompanyId);
  var blob = Utilities.newBlob(decodedBytes, resolvedMime, safeName);
  var file = folder.createFile(blob);

  return {
    fileName: rawName.slice(0, 160),
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    mimeType: resolvedMime,
  };
}

function findOoOfferAcrossScope_(offerId, auth, optCompanyId) {
  var masterSs = getTrackerSpreadsheet_();
  var scopeInfo =
    typeof getTenantSpreadsheetsForScope_ === 'function'
      ? getTenantSpreadsheetsForScope_(auth, optCompanyId ? String(optCompanyId).trim() : '', masterSs)
      : { masterSs: masterSs, spreadsheets: [masterSs] };
  for (var si = 0; si < scopeInfo.spreadsheets.length; si++) {
    var candSs = scopeInfo.spreadsheets[si];
    setupOffersOnboardingSheets_(candSs);
    var candSheet = candSs.getSheetByName(OO_SHEET_NAMES.OFFERS);
    var found = findOoOfferById_(candSheet, offerId);
    if (found) {
      return { ss: candSs, sheet: candSheet, offer: found };
    }
  }
  return { ss: masterSs, sheet: masterSs.getSheetByName(OO_SHEET_NAMES.OFFERS), offer: null };
}

function getOrCreateOoDriveFolder_(propKey, folderName, optCompanyId) {
  var isOffers = propKey === 'OFFER_LETTERS_DRIVE_FOLDER_ID' || propKey === 'OFFERS_DRIVE_FOLDER_ID';
  if (optCompanyId && typeof getCompanyDriveFolder_ === 'function') {
    var tenantFolder = getCompanyDriveFolder_(optCompanyId, isOffers ? 'offers' : 'onboarding');
    if (tenantFolder) {
      return tenantFolder;
    }
  }
  var props = PropertiesService.getScriptProperties();
  var candidateKeys = [propKey];
  if (propKey === 'OFFER_LETTERS_DRIVE_FOLDER_ID') {
    candidateKeys.push('OFFERS_DRIVE_FOLDER_ID');
  } else if (propKey === 'ONBOARDING_DOCS_DRIVE_FOLDER_ID') {
    candidateKeys.push('ONBOARDING_DOCUMENTS_DRIVE_FOLDER_ID');
  }
  for (var k = 0; k < candidateKeys.length; k++) {
    var existingId = props.getProperty(candidateKeys[k]);
    if (existingId && String(existingId).trim()) {
      try {
        return DriveApp.getFolderById(String(existingId).trim());
      } catch (err) {
        // Recreate/locate folder below if inaccessible
      }
    }
  }
  // Check configured workspace parent folder if specific folder property is unset
  var parentId = props.getProperty('WORKSPACE_FOLDER_ID') || props.getProperty('PARENT_FOLDER_ID');
  if (parentId && String(parentId).trim()) {
    try {
      var parent = DriveApp.getFolderById(String(parentId).trim());
      var isOffers = propKey === 'OFFER_LETTERS_DRIVE_FOLDER_ID' || propKey === 'OFFERS_DRIVE_FOLDER_ID';
      var subName = isOffers ? 'Offers' : 'Onboarding_Documents';
      var subMatches = parent.getFoldersByName(subName);
      var folder = subMatches.hasNext() ? subMatches.next() : parent.createFolder(subName);
      props.setProperty(propKey, folder.getId());
      return folder;
    } catch (e) {
      // Fall through
    }
  }
  var created = DriveApp.createFolder(folderName);
  props.setProperty(propKey, created.getId());
  return created;
}

/* -------------------------------------------------------------------------- */
/*                       Profile Stage Sync & Audit Helpers                   */
/* -------------------------------------------------------------------------- */

function syncProfileStageFromWorkflow_(ss, profile, updates, auth) {
  if (!profile || !updates) return;
  var profileSheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.SUBMISSIONS, PROFILE_HEADERS.SUBMISSIONS);
  var historySheet = ensureTrackerSheet_(ss, PROFILE_SHEET_NAMES.STAGE_HISTORY, PROFILE_HEADERS.STAGE_HISTORY);
  var now = new Date().toISOString();
  var actor = formatActorLabel_(auth);
  var changed = [];
  var copy = {
    submissionId: profile.submissionId,
    requirementId: profile.requirementId,
    recruiterId: profile.recruiterId,
    candidateName: profile.candidateName,
    mobile: profile.mobile,
    email: profile.email,
    totalExperience: profile.totalExperience,
    currentCompany: profile.currentCompany,
    currentCtc: profile.currentCtc,
    expectedCtc: profile.expectedCtc,
    noticePeriod: profile.noticePeriod,
    resumeFileName: profile.resumeFileName,
    resumeFileId: profile.resumeFileId,
    resumeUrl: profile.resumeUrl,
    remarks: profile.remarks,
    shortlistStatus: profile.shortlistStatus,
    interviewStatus: profile.interviewStatus,
    selectionStatus: profile.selectionStatus,
    offerStatus: profile.offerStatus,
    doj: profile.doj,
    sourceRegistrationId: profile.sourceRegistrationId,
    createdAt: profile.createdAt,
    updatedAt: now,
    updatedBy: actor,
    location: profile.location || '',
    companyId: profile.companyId || '',
  };

  var fields = ['interviewStatus', 'selectionStatus', 'offerStatus', 'doj'];
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    if (updates[f] !== undefined && updates[f] !== profile[f]) {
      changed.push({ field: f, prev: profile[f] || '', next: updates[f] });
      copy[f] = updates[f];
    }
  }

  if (changed.length === 0) return;
  var rowNum = findProfileSheetRowNumber_(profileSheet, profile.submissionId);
  if (rowNum === -1) return;
  profileSheet.getRange(rowNum, 1, 1, PROFILE_HEADERS.SUBMISSIONS.length).setValues([profileRecordToRow_(copy)]);

  for (var j = 0; j < changed.length; j++) {
    historySheet.appendRow([
      generateTrackerId_('HST'),
      profile.submissionId,
      profile.requirementId,
      profile.recruiterId,
      changed[j].field,
      sanitizeCell_(changed[j].prev),
      sanitizeCell_(changed[j].next),
      now,
      sanitizeCell_(actor),
      sanitizeCell_(updates.notes || ''),
      profile.companyId || '',
    ]);
  }
}

function appendOoAudit_(ss, offer, field, prevVal, newVal, actor, notes) {
  var sheet = ss.getSheetByName(OO_SHEET_NAMES.OFFER_AUDIT);
  if (!sheet) return;
  sheet.appendRow([
    generateTrackerId_('OAH'),
    offer.offerId,
    offer.submissionId,
    offer.offerVersion,
    sanitizeCell_(field),
    sanitizeCell_(prevVal),
    sanitizeCell_(newVal),
    new Date().toISOString(),
    sanitizeCell_(actor),
    sanitizeCell_(notes || ''),
    offer.companyId || ooLegacyCompanyFallback_(),
  ]);
}

function readOoAuditRowsForOffer_(ss, offerId) {
  var sheet = ss.getSheetByName(OO_SHEET_NAMES.OFFER_AUDIT);
  if (!sheet) return [];
  return readOoAuditRows_(sheet)
    .filter(function (row) { return row.offerId === offerId; })
    .sort(function (a, b) { return String(b.changedAt || '').localeCompare(String(a.changedAt || '')); });
}

/* -------------------------------------------------------------------------- */
/*                         Sheet Serialization Helpers                        */
/* -------------------------------------------------------------------------- */

function isOoPhase2Active_() {
  return typeof isPhase2MigrationComplete_ === 'function' && isPhase2MigrationComplete_();
}

function ooLegacyCompanyFallback_() {
  return isOoPhase2Active_() ? '' : DEFAULT_COMPANY_ID;
}

function readOoInterviewRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    out.push({
      interviewId: id,
      submissionId: String(row[1] || '').trim(),
      requirementId: String(row[2] || '').trim(),
      recruiterId: String(row[3] || '').trim(),
      interviewRound: unescapeCell_(row[4]),
      interviewDate: row[5] ? normalizeIsoDate_(row[5]) : '',
      interviewer: unescapeCell_(row[6]),
      interviewFeedback: unescapeCell_(row[7]),
      interviewResult: ooCleanEnum_(row[8], OO_ENUMS.interviewResult, 'Pending'),
      overallSelectionStatus: ooCleanEnum_(row[9], OO_ENUMS.overallSelectionStatus, 'Pending'),
      createdAt: normalizeTimestamp_(row[10]),
      updatedAt: normalizeTimestamp_(row[11]),
      updatedBy: unescapeCell_(row[12]),
      companyId:
        (row.length > 13 ? String(row[13] || '').trim() : '') || ooLegacyCompanyFallback_(),
    });
  }
  return out;
}

function ooInterviewToRow_(rec) {
  return [
    rec.interviewId,
    rec.submissionId,
    rec.requirementId,
    rec.recruiterId,
    sanitizeCell_(rec.interviewRound),
    rec.interviewDate,
    sanitizeCell_(rec.interviewer),
    sanitizeCell_(rec.interviewFeedback),
    rec.interviewResult,
    rec.overallSelectionStatus,
    rec.createdAt,
    rec.updatedAt,
    sanitizeCell_(rec.updatedBy),
    rec.companyId || ooLegacyCompanyFallback_(),
  ];
}

function readOoOfferRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    out.push({
      offerId: id,
      offerNumber: unescapeCell_(row[1]),
      submissionId: String(row[2] || '').trim(),
      requirementId: String(row[3] || '').trim(),
      recruiterId: String(row[4] || '').trim(),
      offerVersion: Math.max(1, Number(row[5]) || 1),
      candidateName: unescapeCell_(row[6]),
      candidateEmail: unescapeCell_(row[7]),
      candidatePhone: unescapeCell_(row[8]),
      appliedPosition: unescapeCell_(row[9]),
      designation: unescapeCell_(row[10]),
      department: unescapeCell_(row[11]),
      employmentType: ooCleanEnum_(row[12], OO_ENUMS.employmentType, 'Full-Time'),
      offeredCtc: unescapeCell_(row[13]),
      salaryStructure: unescapeCell_(row[14]),
      joiningDate: row[15] ? normalizeIsoDate_(row[15]) : '',
      offerStatus: ooCleanEnum_(row[16], OO_ENUMS.offerStatus, 'Draft'),
      candidateResponse: ooCleanEnum_(row[17], OO_ENUMS.candidateResponse, 'Awaiting Response'),
      approvalNotes: unescapeCell_(row[18]),
      approvedBy: unescapeCell_(row[19]),
      approvedAt: normalizeTimestamp_(row[20]),
      sentAt: normalizeTimestamp_(row[21]),
      responseAt: normalizeTimestamp_(row[22]),
      pdfFileName: unescapeCell_(row[23]),
      pdfFileId: String(row[24] || '').trim(),
      pdfUrl: unescapeCell_(row[25]),
      createdAt: normalizeTimestamp_(row[26]),
      updatedAt: normalizeTimestamp_(row[27]),
      updatedBy: unescapeCell_(row[28]),
      companyId:
        (row.length > 29 ? String(row[29] || '').trim() : '') || ooLegacyCompanyFallback_(),
    });
  }
  return out;
}

function ooOfferToRow_(rec) {
  return [
    rec.offerId,
    sanitizeCell_(rec.offerNumber),
    rec.submissionId,
    rec.requirementId,
    rec.recruiterId,
    rec.offerVersion,
    sanitizeCell_(rec.candidateName),
    sanitizeCell_(rec.candidateEmail),
    sanitizeCell_(rec.candidatePhone),
    sanitizeCell_(rec.appliedPosition),
    sanitizeCell_(rec.designation),
    sanitizeCell_(rec.department),
    rec.employmentType,
    sanitizeCell_(rec.offeredCtc),
    sanitizeCell_(rec.salaryStructure),
    rec.joiningDate,
    rec.offerStatus,
    rec.candidateResponse,
    sanitizeCell_(rec.approvalNotes),
    sanitizeCell_(rec.approvedBy),
    rec.approvedAt,
    rec.sentAt,
    rec.responseAt,
    sanitizeCell_(rec.pdfFileName),
    rec.pdfFileId,
    sanitizeCell_(rec.pdfUrl),
    rec.createdAt,
    rec.updatedAt,
    sanitizeCell_(rec.updatedBy),
    rec.companyId || ooLegacyCompanyFallback_(),
  ];
}

function readOoAuditRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    out.push({
      historyId: id,
      offerId: String(row[1] || '').trim(),
      submissionId: String(row[2] || '').trim(),
      offerVersion: Math.max(1, Number(row[3]) || 1),
      field: unescapeCell_(row[4]),
      previousValue: unescapeCell_(row[5]),
      newValue: unescapeCell_(row[6]),
      changedAt: normalizeTimestamp_(row[7]),
      changedBy: unescapeCell_(row[8]),
      notes: unescapeCell_(row[9]),
      companyId:
        (row.length > 10 ? String(row[10] || '').trim() : '') || ooLegacyCompanyFallback_(),
    });
  }
  return out;
}

function readOoDocumentRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    out.push({
      documentId: id,
      offerId: String(row[1] || '').trim(),
      submissionId: String(row[2] || '').trim(),
      recruiterId: String(row[3] || '').trim(),
      documentType: ooCleanEnum_(row[4], OO_ENUMS.documentType, 'Other required documents'),
      documentLabel: unescapeCell_(row[5]),
      status: ooCleanEnum_(row[6], OO_ENUMS.documentStatus, 'Pending'),
      fileName: unescapeCell_(row[7]),
      fileId: String(row[8] || '').trim(),
      fileUrl: unescapeCell_(row[9]),
      mimeType: unescapeCell_(row[10]),
      notes: unescapeCell_(row[11]),
      verifiedBy: unescapeCell_(row[12]),
      verifiedAt: normalizeTimestamp_(row[13]),
      uploadedAt: normalizeTimestamp_(row[14]),
      updatedAt: normalizeTimestamp_(row[15]),
      updatedBy: unescapeCell_(row[16]),
      companyId:
        (row.length > 17 ? String(row[17] || '').trim() : '') || ooLegacyCompanyFallback_(),
    });
  }
  return out;
}

function ooDocumentToRow_(rec) {
  return [
    rec.documentId,
    rec.offerId,
    rec.submissionId,
    rec.recruiterId,
    rec.documentType,
    sanitizeCell_(rec.documentLabel),
    rec.status,
    sanitizeCell_(rec.fileName),
    rec.fileId,
    sanitizeCell_(rec.fileUrl),
    sanitizeCell_(rec.mimeType),
    sanitizeCell_(rec.notes),
    sanitizeCell_(rec.verifiedBy),
    rec.verifiedAt,
    rec.uploadedAt,
    rec.updatedAt,
    sanitizeCell_(rec.updatedBy),
    rec.companyId || ooLegacyCompanyFallback_(),
  ];
}

function readOoOnboardingRows_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = String(row[0] || '').trim();
    if (!id) continue;
    out.push({
      onboardingId: id,
      offerId: String(row[1] || '').trim(),
      submissionId: String(row[2] || '').trim(),
      recruiterId: String(row[3] || '').trim(),
      employeeName: unescapeCell_(row[4]),
      employeeId: unescapeCell_(row[5]),
      designation: unescapeCell_(row[6]),
      department: unescapeCell_(row[7]),
      reportingManager: unescapeCell_(row[8]),
      joiningDate: row[9] ? normalizeIsoDate_(row[9]) : '',
      actualJoiningDate: row[10] ? normalizeIsoDate_(row[10]) : '',
      onboardingStatus: ooCleanEnum_(row[11], OO_ENUMS.onboardingStatus, 'Pending'),
      notes: unescapeCell_(row[12]),
      createdAt: normalizeTimestamp_(row[13]),
      updatedAt: normalizeTimestamp_(row[14]),
      updatedBy: unescapeCell_(row[15]),
      companyId:
        (row.length > 16 ? String(row[16] || '').trim() : '') || ooLegacyCompanyFallback_(),
    });
  }
  return out;
}

function ooOnboardingToRow_(rec) {
  return [
    rec.onboardingId,
    rec.offerId,
    rec.submissionId,
    rec.recruiterId,
    sanitizeCell_(rec.employeeName),
    sanitizeCell_(rec.employeeId),
    sanitizeCell_(rec.designation),
    sanitizeCell_(rec.department),
    sanitizeCell_(rec.reportingManager),
    rec.joiningDate,
    rec.actualJoiningDate,
    rec.onboardingStatus,
    sanitizeCell_(rec.notes),
    rec.createdAt,
    rec.updatedAt,
    sanitizeCell_(rec.updatedBy),
    rec.companyId || ooLegacyCompanyFallback_(),
  ];
}

function findOoOfferById_(sheet, offerId) {
  var rows = readOoOfferRows_(sheet);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].offerId === offerId) return rows[i];
  }
  return null;
}

function findOoRowNumberById_(sheet, idValue) {
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0] || '').trim() === idValue) return r + 1;
  }
  return -1;
}

function generateOfferNumber_(existingOffers, optCompanyId) {
  var year = new Date().getFullYear();
  var targetCompanyId = String(optCompanyId || '').trim();
  var scopedOffers = (existingOffers || []).filter(function (o) {
    if (!targetCompanyId) return true;
    return (String(o.companyId || '').trim() || ooLegacyCompanyFallback_()) === targetCompanyId;
  });
  var maxSuffix = 0;
  var yearPrefix = 'CT360/OFR/' + year + '/';
  for (var i = 0; i < scopedOffers.length; i++) {
    var numStr = String(scopedOffers[i].offerNumber || '').trim();
    if (numStr.indexOf(yearPrefix) === 0) {
      var parsed = parseInt(numStr.slice(yearPrefix.length), 10);
      if (isFinite(parsed) && parsed > maxSuffix) {
        maxSuffix = parsed;
      }
    }
  }
  var seq = Math.max(scopedOffers.length, maxSuffix) + 1;
  var padded = ('000' + seq).slice(-3);
  return yearPrefix + padded;
}

function ooCleanText_(val, maxLen) {
  return String(val == null ? '' : val).replace(/\r?\n/g, ' ').trim().slice(0, maxLen);
}

function ooCleanMultiline_(val, maxLen) {
  return String(val == null ? '' : val).replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function ooCleanIsoDate_(val) {
  var str = String(val == null ? '' : val).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return '';
  var parts = str.split('-');
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = Number(parts[2]);
  var dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return '';
  }
  return str;
}

function ooCleanEnum_(val, allowed, fallback) {
  var str = String(val == null ? '' : val).trim();
  if (allowed.indexOf(str) !== -1) return str;
  return fallback;
}

function ooEscapeHtml_(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* -------------------------------------------------------------------------- */
/*                     Phase 2 Multi-Tenant Migration                         */
/* -------------------------------------------------------------------------- */

function getOoPhase2Specs_() {
  return [
    { sheetName: OO_SHEET_NAMES.INTERVIEWS, headers: OO_HEADERS.INTERVIEWS },
    { sheetName: OO_SHEET_NAMES.OFFERS, headers: OO_HEADERS.OFFERS },
    { sheetName: OO_SHEET_NAMES.OFFER_AUDIT, headers: OO_HEADERS.OFFER_AUDIT },
    { sheetName: OO_SHEET_NAMES.DOCUMENTS, headers: OO_HEADERS.DOCUMENTS },
    { sheetName: OO_SHEET_NAMES.ONBOARDING, headers: OO_HEADERS.ONBOARDING },
  ];
}

function appendOoLookupSignal_(signals, label, map, key) {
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

function buildOoPhase2Resolver_(spreadsheet) {
  var maps = readRawPhase2CompanyMaps_(spreadsheet);
  var offerById = {};
  var offerSheet = spreadsheet.getSheetByName(OO_SHEET_NAMES.OFFERS);
  if (offerSheet && offerSheet.getLastRow() > 1) {
    var offerVals = offerSheet.getDataRange().getValues();
    for (var o = 1; o < offerVals.length; o++) {
      var oRow = offerVals[o];
      var oId = String(oRow[0] || '').trim();
      if (!oId) continue;
      var oSubId = String(oRow[2] || '').trim();
      var oReqId = String(oRow[3] || '').trim();
      var oRecId = String(oRow[4] || '').trim();
      var oOwnComp = oRow.length > 29 ? String(oRow[29] || '').trim() : '';
      var oSignals = [];
      if (oOwnComp) {
        oSignals.push({ source: 'Offers.companyId', companyId: oOwnComp });
      }
      appendOoLookupSignal_(oSignals, 'Profile_Submissions', maps.subById, oSubId);
      appendOoLookupSignal_(oSignals, 'Requirements', maps.reqById, oReqId);
      if (oSignals.length > 0) {
        appendOoLookupSignal_(oSignals, 'Tracker_Users', maps.userById, oRecId);
      }
      var oRes = resolvePhase2CompanySignals_(
        oSignals,
        'Offer ' + oId + ' has no linked submission or requirement with a verified companyId'
      );
      recordRawPhase2Lookup_(
        offerById,
        oId,
        oRes.status === 'resolved' ? oRes.companyId : ''
      );
      if (oRes.status === 'ambiguous' && offerById[oId]) {
        offerById[oId].ambiguous = true;
        offerById[oId].companyId = '';
        offerById[oId].candidates = oRes.candidates || [];
      }
    }
  }

  return function (sheetName, row) {
    var signals = [];
    if (sheetName === OO_SHEET_NAMES.INTERVIEWS) {
      appendOoLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[1] || '').trim());
      appendOoLookupSignal_(signals, 'Requirements', maps.reqById, String(row[2] || '').trim());
      if (signals.length > 0) {
        appendOoLookupSignal_(signals, 'Tracker_Users', maps.userById, String(row[3] || '').trim());
      }
      return resolvePhase2CompanySignals_(
        signals,
        'Interview row has no linked submission or requirement with a verified companyId'
      );
    }
    if (sheetName === OO_SHEET_NAMES.OFFERS) {
      appendOoLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[2] || '').trim());
      appendOoLookupSignal_(signals, 'Requirements', maps.reqById, String(row[3] || '').trim());
      if (signals.length > 0) {
        appendOoLookupSignal_(signals, 'Tracker_Users', maps.userById, String(row[4] || '').trim());
      }
      return resolvePhase2CompanySignals_(
        signals,
        'Offer row has no linked submission or requirement with a verified companyId'
      );
    }
    if (sheetName === OO_SHEET_NAMES.OFFER_AUDIT) {
      appendOoLookupSignal_(signals, 'Offers', offerById, String(row[1] || '').trim());
      appendOoLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[2] || '').trim());
      return resolvePhase2CompanySignals_(
        signals,
        'Offer audit row has no linked offer or submission with a verified companyId'
      );
    }
    if (sheetName === OO_SHEET_NAMES.DOCUMENTS || sheetName === OO_SHEET_NAMES.ONBOARDING) {
      appendOoLookupSignal_(signals, 'Offers', offerById, String(row[1] || '').trim());
      appendOoLookupSignal_(signals, 'Profile_Submissions', maps.subById, String(row[2] || '').trim());
      if (signals.length > 0) {
        appendOoLookupSignal_(signals, 'Tracker_Users', maps.userById, String(row[3] || '').trim());
      }
      return resolvePhase2CompanySignals_(
        signals,
        sheetName + ' row has no linked offer or submission with a verified companyId'
      );
    }
    return {
      companyId: '',
      status: 'unresolvable',
      reason: 'Unsupported sheet in Offers & Onboarding Phase 2 migration: ' + sheetName,
      candidates: [],
    };
  };
}

function dryRunPhase2OffersOnboarding_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return inspectModuleCompanyIdTabs_(
    spreadsheet,
    getOoPhase2Specs_(),
    buildOoPhase2Resolver_(spreadsheet)
  );
}

function migratePhase2OffersOnboarding_(ss) {
  var spreadsheet = ss || getTrackerSpreadsheet_();
  return backfillModuleCompanyIdTabs_(
    spreadsheet,
    getOoPhase2Specs_(),
    buildOoPhase2Resolver_(spreadsheet)
  );
}


