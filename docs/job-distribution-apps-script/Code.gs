/**
 * Credence TA360 — Independent Job Distribution Backend
 * File: Code.gs
 *
 * Completely standalone Google Apps Script Web App.
 * Deploy this in a NEW Apps Script project — do NOT copy into the existing
 * TA360 Apps Script project.
 *
 * Endpoints:
 * - GET  ?action=health                         -> Service status JSON
 * - GET  ?action=job.listPublic                 -> Public active Published jobs (minimal SEO fields)
 * - GET  ?action=job.getPublic&slug=<slug>      -> Public Published job JSON
 * - POST { action: "job.listPublic" }           -> Public active Published jobs (minimal SEO fields)
 * - POST { action: "job.getPublic", slug }      -> Public Published job JSON
 * - POST { action: "job.apply", application }   -> Public direct application (Published jobs only)
 * - POST { action: "job.list", token }          -> Admin only (includes applicationCounts)
 * - POST { action: "job.listApplications", token, jobId? } -> Admin only
 * - POST { action: "job.create", token, job }   -> Admin only
 * - POST { action: "job.update", token, job }   -> Admin only
 * - POST { action: "job.setStatus", token, jobId, status } -> Admin only
 * - POST { action: "job.delete", token, jobId } -> Admin only
 */

function doGet(e) {
  try {
    var params = e && e.parameter ? e.parameter : {};
    var action = String(params.action || 'health').trim();

    if (action === 'health') {
      return jobDistJsonResponse_({
        success: true,
        service: 'Credence TA360 - Job Distribution',
        status: 'ok',
      });
    }

    if (action === 'job.listPublic') {
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistListPublic_(),
      });
    }

    if (action === 'job.getPublic') {
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistGetPublic_(params),
      });
    }

    return jobDistJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported GET action: ' + action,
    });
  } catch (err) {
    return jobDistJsonResponse_({
      success: false,
      code: err && err.jobDistCode ? err.jobDistCode : 'JOB_DISTRIBUTION_ERROR',
      message: err && err.message ? err.message : 'Unexpected error.',
    });
  }
}

function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (!rawBody) {
      throw jobDistError_('INVALID_REQUEST', 'Request body is required.');
    }

    var body;
    try {
      body = JSON.parse(rawBody);
    } catch (err) {
      throw jobDistError_('INVALID_JSON', 'Request body must be valid JSON.');
    }

    var action = body && body.action ? String(body.action).trim() : '';

    if (action === 'job.listPublic') {
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistListPublic_(),
      });
    }

    if (action === 'job.getPublic') {
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistGetPublic_(body),
      });
    }

    if (action === 'job.apply') {
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistApply_(body),
      });
    }

    if (action === 'job.list') {
      verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistList_(),
      });
    }

    if (action === 'job.listApplications') {
      verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistListApplications_(body),
      });
    }

    if (action === 'job.create') {
      var createAuth = verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistCreate_(body.job || body, createAuth),
      });
    }

    if (action === 'job.update') {
      var updateAuth = verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistUpdate_(body.job || body, updateAuth),
      });
    }

    if (action === 'job.setStatus') {
      var statusAuth = verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistSetStatus_(body, statusAuth),
      });
    }

    if (action === 'job.delete') {
      verifyJobDistAdmin_(body);
      return jobDistJsonResponse_({
        success: true,
        data: handleJobDistDelete_(body),
      });
    }

    return jobDistJsonResponse_({
      success: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported action: ' + action,
    });
  } catch (err) {
    return jobDistJsonResponse_({
      success: false,
      code: err && err.jobDistCode ? err.jobDistCode : 'JOB_DISTRIBUTION_ERROR',
      message: err && err.message ? err.message : 'Unexpected job distribution error.',
    });
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Handlers                                   */
/* -------------------------------------------------------------------------- */

function handleJobDistList_() {
  var ss = getJobDistributionSpreadsheet_(false);
  var sheet = ensureJobDistSheet_(ss);
  var rows = readJobDistRows_(sheet);
  var applicationCounts = getJobDistApplicationCounts_(ss);
  rows.sort(function (a, b) {
    var ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    var tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tb - ta;
  });
  return { jobs: rows, applicationCounts: applicationCounts };
}

function handleJobDistListPublic_() {
  var ss = getJobDistributionSpreadsheet_(false);
  var sheet = ensureJobDistSheet_(ss);
  var rows = readJobDistRows_(sheet);
  var publicJobs = [];

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row || row.status !== 'Published') {
      continue;
    }
    var slug = cleanJobDistSlug_(row.slug);
    if (!slug) {
      continue;
    }
    if (isJobDistExpired_(row.validThrough)) {
      continue;
    }
    publicJobs.push({
      slug: slug,
      status: 'Published',
      publishedAt: row.publishedAt || '',
      updatedAt: row.updatedAt || '',
      validThrough: row.validThrough || '',
    });
  }

  publicJobs.sort(function (a, b) {
    var ta = Date.parse(a.updatedAt || a.publishedAt || '') || 0;
    var tb = Date.parse(b.updatedAt || b.publishedAt || '') || 0;
    return tb - ta;
  });

  return { jobs: publicJobs };
}

function handleJobDistGetPublic_(body) {
  var slug = cleanJobDistSlug_(body && body.slug);
  var jobId = cleanJobDistText_(body && body.jobId, 60);

  if (!slug && !jobId) {
    throw jobDistError_('VALIDATION_ERROR', 'Job slug or jobId is required.');
  }

  var ss = getJobDistributionSpreadsheet_(false);
  var sheet = ensureJobDistSheet_(ss);
  var rows = readJobDistRows_(sheet);

  var match = null;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (slug && row.slug.toLowerCase() === slug.toLowerCase()) {
      match = row;
      break;
    }
    if (!slug && jobId && row.jobId === jobId) {
      match = row;
      break;
    }
  }

  if (!match || match.status !== 'Published') {
    throw jobDistError_(
      'NOT_FOUND',
      'This job listing is not available or is no longer accepting applications.'
    );
  }

  // Strip internal audit metadata before returning publicly
  return {
    job: {
      jobId: match.jobId,
      slug: match.slug,
      companyName: match.companyName,
      jobTitle: match.jobTitle,
      location: match.location,
      workMode: match.workMode,
      employmentType: match.employmentType,
      experience: match.experience,
      salary: match.salary,
      skills: match.skills,
      jobDescription: match.jobDescription,
      companyWebsite: match.companyWebsite,
      companyId: match.companyId,
      validThrough: match.validThrough,
      publishedAt: match.publishedAt,
      updatedAt: match.updatedAt,
    },
  };
}

function handleJobDistCreate_(input, auth) {
  var validated = validateJobDistInput_(input, false);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getJobDistributionSpreadsheet_(true);
    var sheet = ensureJobDistSheet_(ss);
    var existing = readJobDistRows_(sheet);

    var jobId = generateJobId_();
    var slug = generateUniqueJobSlug_(validated.jobTitle, validated.companyName, existing);
    var now = new Date().toISOString();
    var status = validated.status || 'Draft';
    var publishedAt = status === 'Published' ? now : '';
    var updatedBy = auth && auth.user && auth.user.email ? auth.user.email : '';

    var record = {
      jobId: jobId,
      slug: slug,
      companyName: validated.companyName,
      jobTitle: validated.jobTitle,
      location: validated.location,
      workMode: validated.workMode,
      employmentType: validated.employmentType,
      experience: validated.experience,
      salary: validated.salary,
      skills: validated.skills,
      jobDescription: validated.jobDescription,
      companyWebsite: validated.companyWebsite,
      companyId: validated.companyId,
      validThrough: validated.validThrough,
      status: status,
      publishedAt: publishedAt,
      createdAt: now,
      updatedAt: now,
      updatedBy: updatedBy,
    };

    sheet.appendRow(jobDistRecordToRow_(record));
    return { job: record };
  } finally {
    lock.releaseLock();
  }
}

function handleJobDistUpdate_(input, auth) {
  var validated = validateJobDistInput_(input, true);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getJobDistributionSpreadsheet_(true);
    var sheet = ensureJobDistSheet_(ss);
    var rows = readJobDistRowsWithIndex_(sheet);

    var found = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].record.jobId === validated.jobId) {
        found = rows[i];
        break;
      }
    }
    if (!found) {
      throw jobDistError_('NOT_FOUND', 'Job listing not found.');
    }

    var current = found.record;
    var now = new Date().toISOString();
    var nextStatus = validated.status || current.status;
    var publishedAt = current.publishedAt;
    if (nextStatus === 'Published' && current.status !== 'Published') {
      publishedAt = now;
    }

    var allRecords = rows.map(function (item) {
      return item.record;
    });
    var nextSlug =
      current.slug ||
      generateUniqueJobSlug_(validated.jobTitle, validated.companyName, allRecords);

    var updated = {
      jobId: current.jobId,
      slug: nextSlug,
      companyName: validated.companyName,
      jobTitle: validated.jobTitle,
      location: validated.location,
      workMode: validated.workMode,
      employmentType: validated.employmentType,
      experience: validated.experience,
      salary: validated.salary,
      skills: validated.skills,
      jobDescription: validated.jobDescription,
      companyWebsite: validated.companyWebsite,
      companyId: validated.companyId,
      validThrough: validated.validThrough,
      status: nextStatus,
      publishedAt: publishedAt,
      createdAt: current.createdAt || now,
      updatedAt: now,
      updatedBy:
        auth && auth.user && auth.user.email ? auth.user.email : current.updatedBy,
    };

    sheet
      .getRange(found.rowNumber, 1, 1, JOB_DIST_HEADERS.length)
      .setValues([jobDistRecordToRow_(updated)]);

    return { job: updated };
  } finally {
    lock.releaseLock();
  }
}

function handleJobDistSetStatus_(body, auth) {
  var jobId = cleanJobDistText_(body && body.jobId, 60);
  var status = cleanJobDistText_(body && body.status, 30);

  if (!jobId) {
    throw jobDistError_('VALIDATION_ERROR', 'jobId is required.');
  }
  if (JOB_DIST_STATUSES.indexOf(status) === -1) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Invalid job status. Use Draft, Published, or Unpublished.'
    );
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getJobDistributionSpreadsheet_(true);
    var sheet = ensureJobDistSheet_(ss);
    var rows = readJobDistRowsWithIndex_(sheet);

    var found = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].record.jobId === jobId) {
        found = rows[i];
        break;
      }
    }
    if (!found) {
      throw jobDistError_('NOT_FOUND', 'Job listing not found.');
    }

    var current = found.record;
    var now = new Date().toISOString();
    var publishedAt = status === 'Published' ? now : current.publishedAt;

    var updated = {
      jobId: current.jobId,
      slug: current.slug,
      companyName: current.companyName,
      jobTitle: current.jobTitle,
      location: current.location,
      workMode: current.workMode,
      employmentType: current.employmentType,
      experience: current.experience,
      salary: current.salary,
      skills: current.skills,
      jobDescription: current.jobDescription,
      companyWebsite: current.companyWebsite,
      companyId: current.companyId,
      validThrough: current.validThrough,
      status: status,
      publishedAt: publishedAt,
      createdAt: current.createdAt || now,
      updatedAt: now,
      updatedBy:
        auth && auth.user && auth.user.email ? auth.user.email : current.updatedBy,
    };

    sheet
      .getRange(found.rowNumber, 1, 1, JOB_DIST_HEADERS.length)
      .setValues([jobDistRecordToRow_(updated)]);

    return { job: updated };
  } finally {
    lock.releaseLock();
  }
}

function handleJobDistDelete_(body) {
  var jobId = cleanJobDistText_(body && body.jobId, 60);
  if (!jobId) {
    throw jobDistError_('VALIDATION_ERROR', 'jobId is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getJobDistributionSpreadsheet_(true);
    var sheet = ensureJobDistSheet_(ss);
    var rows = readJobDistRowsWithIndex_(sheet);

    var found = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].record.jobId === jobId) {
        found = rows[i];
        break;
      }
    }
    if (!found) {
      throw jobDistError_('NOT_FOUND', 'Job listing not found.');
    }

    if (found.rowNumber < 2) {
      throw jobDistError_('NOT_FOUND', 'Job listing not found.');
    }

    sheet.deleteRow(found.rowNumber);
    if (
      typeof SpreadsheetApp !== 'undefined' &&
      SpreadsheetApp &&
      typeof SpreadsheetApp.flush === 'function'
    ) {
      SpreadsheetApp.flush();
    }
    return { deleted: true, jobId: jobId };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Validation                                 */
/* -------------------------------------------------------------------------- */

function validateJobDistInput_(input, requireJobId) {
  var src = input && typeof input === 'object' ? input : {};
  var jobId = cleanJobDistText_(src.jobId, 60);
  if (requireJobId && !jobId) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'jobId is required for updating a listing.'
    );
  }

  var companyName = cleanJobDistText_(src.companyName, 160);
  var jobTitle = cleanJobDistText_(src.jobTitle, 160);
  var location = cleanJobDistText_(src.location, 160);
  var experience = cleanJobDistText_(src.experience, 120);
  var salary = cleanJobDistText_(src.salary, 120);
  var skills = cleanJobDistText_(src.skills, 800);
  var jobDescription = cleanJobDistMultiline_(src.jobDescription, 12000);
  var workMode = cleanJobDistText_(src.workMode, 30);
  var employmentType = cleanJobDistText_(src.employmentType, 30) || 'FULL_TIME';
  var companyWebsite = normalizeJobDistHttpUrl_(src.companyWebsite);
  var companyId = cleanJobDistText_(src.companyId, 120);
  var validThrough = cleanJobDistDate_(src.validThrough);
  var status = cleanJobDistText_(src.status, 30);

  if (!companyName) throw jobDistError_('VALIDATION_ERROR', 'Company Name is required.');
  if (!jobTitle) throw jobDistError_('VALIDATION_ERROR', 'Job Title is required.');
  if (!location) throw jobDistError_('VALIDATION_ERROR', 'Location is required.');
  if (!experience) throw jobDistError_('VALIDATION_ERROR', 'Experience is required.');
  if (!skills) throw jobDistError_('VALIDATION_ERROR', 'Skills are required.');
  if (!jobDescription) {
    throw jobDistError_('VALIDATION_ERROR', 'Job Description is required.');
  }
  if (workMode && JOB_DIST_WORK_MODES.indexOf(workMode) === -1) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Work mode must be On-site, Hybrid, or Remote.'
    );
  }
  if (JOB_DIST_EMPLOYMENT_TYPES.indexOf(employmentType) === -1) {
    employmentType = 'FULL_TIME';
  }
  if (status && JOB_DIST_STATUSES.indexOf(status) === -1) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Status must be Draft, Published, or Unpublished.'
    );
  }
  if (src.companyWebsite && String(src.companyWebsite).trim() && !companyWebsite) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Company Website must be a valid http:// or https:// URL.'
    );
  }
  if (src.validThrough && String(src.validThrough).trim() && !validThrough) {
    throw jobDistError_(
      'VALIDATION_ERROR',
      'Valid Through must use YYYY-MM-DD format.'
    );
  }

  return {
    jobId: jobId,
    companyName: companyName,
    jobTitle: jobTitle,
    location: location,
    workMode: workMode || 'On-site',
    employmentType: employmentType,
    experience: experience,
    salary: salary,
    skills: skills,
    jobDescription: jobDescription,
    companyWebsite: companyWebsite,
    companyId: companyId,
    validThrough: validThrough,
    status: status,
  };
}

function generateUniqueJobSlug_(jobTitle, companyName, existingRecords) {
  var base = (String(jobTitle || '') + ' ' + String(companyName || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '');

  if (!base) base = 'job-opening';

  var existingMap = {};
  for (var i = 0; i < existingRecords.length; i++) {
    var existingSlug = String(existingRecords[i].slug || '').toLowerCase();
    if (existingSlug) existingMap[existingSlug] = true;
  }

  for (var attempt = 0; attempt < 10; attempt++) {
    var suffix = Utilities.getUuid().replace(/-/g, '').slice(0, 6).toLowerCase();
    var candidate = base + '-' + suffix;
    if (!existingMap[candidate]) return candidate;
  }

  return base + '-' + String(Date.now()).slice(-8);
}

function cleanJobDistSlug_(val) {
  var raw = String(val == null ? '' : val)
    .trim()
    .toLowerCase();
  if (!raw || raw.length > 140) return '';
  return raw.replace(/[^a-z0-9-]/g, '');
}

function cleanJobDistText_(val, maxLen) {
  return String(val == null ? '' : val)
    .replace(/\r?\n/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanJobDistMultiline_(val, maxLen) {
  return String(val == null ? '' : val)
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
}

function cleanJobDistDate_(val) {
  var str = String(val == null ? '' : val).trim();
  if (!str) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return '';
  var parts = str.split('-');
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = Number(parts[2]);
  var dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return str;
}

function getTodayIsoDateInIst_() {
  if (
    typeof Utilities !== 'undefined' &&
    Utilities &&
    typeof Utilities.formatDate === 'function'
  ) {
    return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  return new Date().toISOString().slice(0, 10);
}

function isJobDistExpired_(validThrough) {
  var cleaned = cleanJobDistDate_(validThrough);
  if (!cleaned) return false;
  return cleaned < getTodayIsoDateInIst_();
}

function normalizeJobDistHttpUrl_(val) {
  var raw = String(val == null ? '' : val).trim();
  if (!raw) return '';
  var withScheme = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(withScheme)) return '';
  if (/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(withScheme)) return '';
  return withScheme.slice(0, 300);
}
