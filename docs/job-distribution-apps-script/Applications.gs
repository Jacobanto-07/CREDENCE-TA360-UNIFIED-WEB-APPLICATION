/**
 * Credence TA360 — Independent Job Distribution Backend
 * File: Applications.gs
 *
 * Manages direct job applications submitted from public `/jobs/:slug` pages:
 * - Stores records strictly in the `Job_Applications` tab of the separate
 *   "Credence TA360 - Job Distribution" spreadsheet.
 * - Stores resume uploads strictly in the dedicated Google Drive folder
 *   "Credence TA360 - Job Distribution Resumes" (`JOB_DISTRIBUTION_RESUME_FOLDER_ID`).
 * - Never writes to the existing TA360 recruitment tracker, Profile Submissions,
 *   or candidate registration sheets/folders.
 */

var JOB_DIST_MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB

var JOB_DIST_ALLOWED_RESUME_TYPES = {
  pdf: {
    mimeType: 'application/pdf',
    acceptedMimes: ['application/pdf', 'application/x-pdf', ''],
  },
  doc: {
    mimeType: 'application/msword',
    acceptedMimes: [
      'application/msword',
      'application/vnd.ms-office',
      'application/octet-stream',
      '',
    ],
  },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    acceptedMimes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/octet-stream',
      '',
    ],
  },
};

function ensureJobDistAppsSheet_(ss) {
  var sheet = ss.getSheetByName(JOB_DIST_APPS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(JOB_DIST_APPS_SHEET_NAME);
    sheet.getRange(1, 1, 1, JOB_DIST_APP_HEADERS.length).setValues([JOB_DIST_APP_HEADERS]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, JOB_DIST_APP_HEADERS.length).setValues([JOB_DIST_APP_HEADERS]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  var existingCols = sheet.getLastColumn();
  if (existingCols < JOB_DIST_APP_HEADERS.length) {
    var missingHeaders = JOB_DIST_APP_HEADERS.slice(existingCols);
    sheet
      .getRange(1, existingCols + 1, 1, missingHeaders.length)
      .setValues([missingHeaders]);
  }
  return sheet;
}

function getOrCreateJobDistResumeFolder_(alreadyLocked) {
  var props = PropertiesService.getScriptProperties();
  var configuredId = String(props.getProperty(JOB_DIST_RESUME_FOLDER_PROP) || '').trim();

  if (configuredId) {
    try {
      var existing = DriveApp.getFolderById(configuredId);
      if (existing && !existing.isTrashed()) {
        return existing;
      }
    } catch (err) {
      // Fall through to lookup/create below if old folder ID was trashed or revoked
    }
  }

  var lock = null;
  if (!alreadyLocked) {
    lock = LockService.getScriptLock();
    lock.waitLock(15000);
  }
  try {
    var recheckId = String(props.getProperty(JOB_DIST_RESUME_FOLDER_PROP) || '').trim();
    if (recheckId) {
      try {
        var rechecked = DriveApp.getFolderById(recheckId);
        if (rechecked && !rechecked.isTrashed()) {
          return rechecked;
        }
      } catch (err) {
        // Proceed to search/create
      }
    }

    var folders = DriveApp.getFoldersByName(JOB_DIST_RESUME_FOLDER_NAME);
    while (folders.hasNext()) {
      var folder = folders.next();
      if (folder.isTrashed()) continue;
      props.setProperty(JOB_DIST_RESUME_FOLDER_PROP, folder.getId());
      return folder;
    }

    var created = DriveApp.createFolder(JOB_DIST_RESUME_FOLDER_NAME);
    props.setProperty(JOB_DIST_RESUME_FOLDER_PROP, created.getId());
    return created;
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function handleJobDistApply_(body) {
  var input = body && body.application && typeof body.application === 'object'
    ? body.application
    : body || {};

  var validated = validateJobDistApplicationInput_(input);

  // Verify resume payload before acquiring script lock so base64 decoding doesn't hold the lock
  var resumePayload = null;
  if (input.resume) {
    resumePayload = validateAndDecodeJobDistResume_(input.resume);
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getJobDistributionSpreadsheet_(true);
    var jobsSheet = ensureJobDistSheet_(ss);
    var jobs = readJobDistRows_(jobsSheet);

    var job = null;
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i].jobId === validated.jobId) {
        job = jobs[i];
        break;
      }
    }

    if (!job || job.status !== 'Published') {
      throw jobDistError_(
        'JOB_UNAVAILABLE',
        'This job listing is no longer accepting applications.'
      );
    }

    var appsSheet = ensureJobDistAppsSheet_(ss);
    var existingApps = readJobDistApplications_(appsSheet);

    // Idempotency check: prevent duplicate submission on retry or accidental double-click
    if (validated.clientRequestId) {
      for (var j = 0; j < existingApps.length; j++) {
        if (
          existingApps[j].clientRequestId &&
          existingApps[j].clientRequestId === validated.clientRequestId
        ) {
          return {
            applicationId: existingApps[j].applicationId,
            jobId: existingApps[j].jobId,
            jobTitle: existingApps[j].jobTitle,
            appliedAt: existingApps[j].appliedAt,
            duplicate: true,
          };
        }
      }
    }

    var applicationId = generateJobApplicationId_();
    var now = new Date().toISOString();

    var storedResume = {
      resumeFileName: '',
      resumeFileId: '',
      resumeUrl: '',
    };

    if (resumePayload) {
      try {
        storedResume = saveJobDistResumeFile_(applicationId, job.jobId, resumePayload);
      } catch (err) {
        throw jobDistError_(
          'UPLOAD_FAILED',
          'Unable to upload your resume right now. Please try again in a moment.'
        );
      }
    }

    // Always copy jobTitle, companyId, and companyName authoritatively from Job_Distribution
    var record = {
      applicationId: applicationId,
      jobId: job.jobId,
      jobTitle: job.jobTitle,
      companyId: job.companyId || validated.companyId || '',
      companyName: job.companyName,
      fullName: validated.fullName,
      email: validated.email,
      mobile: validated.mobile,
      currentLocation: validated.currentLocation,
      totalExperience: validated.totalExperience,
      currentCtc: validated.currentCtc,
      expectedCtc: validated.expectedCtc,
      noticePeriod: validated.noticePeriod,
      resumeFileName: storedResume.resumeFileName,
      resumeFileId: storedResume.resumeFileId,
      resumeUrl: storedResume.resumeUrl,
      appliedAt: now,
      clientRequestId: validated.clientRequestId,
    };

    try {
      appsSheet.appendRow(jobDistApplicationToRow_(record));
    } catch (sheetErr) {
      // Avoid orphaned Drive file if sheet append fails
      if (storedResume.resumeFileId) {
        try {
          DriveApp.getFileById(storedResume.resumeFileId).setTrashed(true);
        } catch (cleanupErr) {
          // Ignore cleanup errors
        }
      }
      throw sheetErr;
    }

    return {
      applicationId: record.applicationId,
      jobId: record.jobId,
      jobTitle: record.jobTitle,
      appliedAt: record.appliedAt,
    };
  } finally {
    lock.releaseLock();
  }
}

function handleJobDistListApplications_(body) {
  var jobIdFilter = cleanJobDistText_(body && body.jobId, 60);
  var ss = getJobDistributionSpreadsheet_(false);
  var appsSheet = ensureJobDistAppsSheet_(ss);
  var allApps = readJobDistApplications_(appsSheet);

  var filtered = [];
  for (var i = 0; i < allApps.length; i++) {
    var item = allApps[i];
    if (jobIdFilter && item.jobId !== jobIdFilter) continue;
    filtered.push({
      applicationId: item.applicationId,
      jobId: item.jobId,
      jobTitle: item.jobTitle,
      companyId: item.companyId,
      companyName: item.companyName,
      fullName: item.fullName,
      email: item.email,
      mobile: item.mobile,
      currentLocation: item.currentLocation,
      totalExperience: item.totalExperience,
      currentCtc: item.currentCtc,
      expectedCtc: item.expectedCtc,
      noticePeriod: item.noticePeriod,
      resumeFileName: item.resumeFileName,
      resumeFileId: item.resumeFileId,
      resumeUrl: item.resumeUrl,
      appliedAt: item.appliedAt,
    });
  }

  filtered.sort(function (a, b) {
    var ta = Date.parse(a.appliedAt || '') || 0;
    var tb = Date.parse(b.appliedAt || '') || 0;
    return tb - ta;
  });

  return { applications: filtered };
}

function getJobDistApplicationCounts_(ss) {
  var sheet = ss.getSheetByName(JOB_DIST_APPS_SHEET_NAME);
  if (!sheet || sheet.getLastRow() <= 1) return {};
  var rows = readJobDistApplications_(sheet);
  var counts = {};
  for (var i = 0; i < rows.length; i++) {
    var jid = rows[i].jobId;
    if (!jid) continue;
    counts[jid] = (counts[jid] || 0) + 1;
  }
  return counts;
}

function readJobDistApplications_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, JOB_DIST_APP_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var applicationId = unescapeJobCell_(row[0]);
    if (!applicationId) continue;
    out.push({
      applicationId: applicationId,
      jobId: unescapeJobCell_(row[1]),
      jobTitle: unescapeJobCell_(row[2]),
      companyId: unescapeJobCell_(row[3]),
      companyName: unescapeJobCell_(row[4]),
      fullName: unescapeJobCell_(row[5]),
      email: unescapeJobCell_(row[6]),
      mobile: unescapeJobCell_(row[7]),
      currentLocation: unescapeJobCell_(row[8]),
      totalExperience: unescapeJobCell_(row[9]),
      currentCtc: unescapeJobCell_(row[10]),
      expectedCtc: unescapeJobCell_(row[11]),
      noticePeriod: unescapeJobCell_(row[12]),
      resumeFileName: unescapeJobCell_(row[13]),
      resumeFileId: unescapeJobCell_(row[14]),
      resumeUrl: unescapeJobCell_(row[15]),
      appliedAt: row[16] ? normalizeJobTimestamp_(row[16]) : '',
      clientRequestId: unescapeJobCell_(row[17]),
    });
  }
  return out;
}

function jobDistApplicationToRow_(record) {
  return [
    sanitizeJobCell_(record.applicationId),
    sanitizeJobCell_(record.jobId),
    sanitizeJobCell_(record.jobTitle),
    sanitizeJobCell_(record.companyId),
    sanitizeJobCell_(record.companyName),
    sanitizeJobCell_(record.fullName),
    sanitizeJobCell_(record.email),
    sanitizeJobCell_(record.mobile),
    sanitizeJobCell_(record.currentLocation),
    sanitizeJobCell_(record.totalExperience),
    sanitizeJobCell_(record.currentCtc),
    sanitizeJobCell_(record.expectedCtc),
    sanitizeJobCell_(record.noticePeriod),
    sanitizeJobCell_(record.resumeFileName),
    sanitizeJobCell_(record.resumeFileId),
    sanitizeJobCell_(record.resumeUrl),
    sanitizeJobCell_(record.appliedAt),
    sanitizeJobCell_(record.clientRequestId),
  ];
}

function validateJobDistApplicationInput_(input) {
  var src = input && typeof input === 'object' ? input : {};
  var jobId = cleanJobDistText_(src.jobId, 60);
  var companyId = cleanJobDistText_(src.companyId, 120);
  var fullName = cleanJobDistText_(src.fullName, 120);
  var email = cleanJobDistText_(src.email, 160).toLowerCase();
  var mobile = cleanJobDistText_(src.mobile, 30);
  var currentLocation = cleanJobDistText_(src.currentLocation, 140);
  var totalExperience = cleanJobDistText_(src.totalExperience, 60);
  var currentCtc = cleanJobDistText_(src.currentCtc, 60);
  var expectedCtc = cleanJobDistText_(src.expectedCtc, 60);
  var noticePeriod = cleanJobDistText_(src.noticePeriod, 60);
  var clientRequestId = cleanJobDistText_(src.clientRequestId, 80).replace(
    /[^A-Za-z0-9_-]/g,
    ''
  );

  if (!jobId) {
    throw jobDistError_('VALIDATION_ERROR', 'Job ID is required.');
  }
  if (!fullName || fullName.length < 2) {
    throw jobDistError_('VALIDATION_ERROR', 'Enter your full name.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw jobDistError_('VALIDATION_ERROR', 'Enter a valid email address.');
  }
  var digitsOnly = mobile.replace(/\D/g, '');
  if (
    !/^[+\d][\d\s()-]{6,24}$/.test(mobile) ||
    digitsOnly.length < 10 ||
    digitsOnly.length > 15
  ) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Enter a valid mobile number containing 10 to 15 digits.'
    );
  }

  return {
    jobId: jobId,
    companyId: companyId,
    fullName: fullName,
    email: email,
    mobile: mobile,
    currentLocation: currentLocation,
    totalExperience: totalExperience,
    currentCtc: currentCtc,
    expectedCtc: expectedCtc,
    noticePeriod: noticePeriod,
    clientRequestId: clientRequestId,
  };
}

function validateAndDecodeJobDistResume_(resumeObj) {
  if (!resumeObj || typeof resumeObj !== 'object') {
    throw jobDistError_('VALIDATION_ERROR', 'Invalid resume upload payload.');
  }
  var rawName = cleanJobDistText_(resumeObj.fileName, 180);
  var rawMime = cleanJobDistText_(resumeObj.mimeType, 120).toLowerCase();
  var rawBase64 = String(resumeObj.base64Data || resumeObj.data || '').trim();

  if (!rawName || !rawBase64) {
    throw jobDistError_('VALIDATION_ERROR', 'Resume file data is missing.');
  }

  var extMatch = rawName.toLowerCase().match(/\.([a-z0-9]+)$/);
  var ext = extMatch ? extMatch[1] : '';
  var typeSpec = JOB_DIST_ALLOWED_RESUME_TYPES[ext];
  if (!typeSpec) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Only PDF, DOC, and DOCX resume files are allowed.'
    );
  }

  if (typeSpec.acceptedMimes.indexOf(rawMime) === -1) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Invalid resume MIME type. Upload a valid PDF, DOC, or DOCX file.'
    );
  }

  // Strip optional data URL prefix
  var commaIdx = rawBase64.indexOf(',');
  var cleanBase64 = commaIdx !== -1 && rawBase64.slice(0, commaIdx).indexOf('base64') !== -1
    ? rawBase64.slice(commaIdx + 1)
    : rawBase64;
  cleanBase64 = cleanBase64.replace(/\s+/g, '');

  // Quick encoded size guard before decoding
  if (cleanBase64.length > Math.ceil(JOB_DIST_MAX_RESUME_BYTES * 1.4)) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Resume file must be 5 MB or smaller.'
    );
  }

  var bytes;
  try {
    bytes = Utilities.base64Decode(cleanBase64);
  } catch (err) {
    throw jobDistError_('VALIDATION_ERROR', 'Resume file could not be decoded.');
  }

  if (!bytes || bytes.length === 0) {
    throw jobDistError_('VALIDATION_ERROR', 'Uploaded resume file is empty.');
  }
  if (bytes.length > JOB_DIST_MAX_RESUME_BYTES) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Resume file must be 5 MB or smaller.'
    );
  }

  if (!hasValidResumeMagicBytes_(ext, bytes)) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'The uploaded file does not appear to be a valid ' + ext.toUpperCase() + ' document.'
    );
  }

  return {
    originalName: rawName.slice(0, 160),
    safeExt: ext,
    mimeType: typeSpec.mimeType,
    bytes: bytes,
  };
}

function hasValidResumeMagicBytes_(ext, bytes) {
  function b(idx) {
    return (bytes[idx] + 256) % 256;
  }
  if (ext === 'pdf') {
    // %PDF-
    return bytes.length >= 5 && b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46 && b(4) === 0x2d;
  }
  if (ext === 'docx') {
    // PK\x03\x04 (ZIP container)
    return bytes.length >= 4 && b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04;
  }
  if (ext === 'doc') {
    // OLE2 Compound Binary File header: D0 CF 11 E0 A1 B1 1A E1
    return (
      bytes.length >= 8 &&
      b(0) === 0xd0 &&
      b(1) === 0xcf &&
      b(2) === 0x11 &&
      b(3) === 0xe0 &&
      b(4) === 0xa1 &&
      b(5) === 0xb1 &&
      b(6) === 0x1a &&
      b(7) === 0xe1
    );
  }
  return false;
}

function saveJobDistResumeFile_(applicationId, jobId, resumePayload) {
  var folder = getOrCreateJobDistResumeFolder_(true);
  var safeBaseName = resumePayload.originalName
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(-80);
  var storedName = jobId + '_' + applicationId + '_' + safeBaseName;
  var blob = Utilities.newBlob(resumePayload.bytes, resumePayload.mimeType, storedName);
  var file = folder.createFile(blob);

  return {
    resumeFileName: resumePayload.originalName,
    resumeFileId: file.getId(),
    resumeUrl: file.getUrl(),
  };
}

function generateJobApplicationId_() {
  return 'APP-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}
