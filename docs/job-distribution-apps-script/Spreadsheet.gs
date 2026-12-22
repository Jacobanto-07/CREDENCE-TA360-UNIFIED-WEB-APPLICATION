/**
 * Credence TA360 — Independent Job Distribution Backend
 * File: Spreadsheet.gs
 *
 * Manages ONLY the dedicated spreadsheet file named:
 *   "Credence TA360 - Job Distribution"
 *
 * Script Property:
 * - `JOB_DISTRIBUTION_SHEET_ID`: Spreadsheet ID stored automatically by
 *   `setupJobDistributionSpreadsheet()`, or configured manually.
 *
 * Safety:
 * - Never accesses or creates any tab inside the existing TA360 tracker spreadsheet.
 * - Searches Google Drive by exact name + Google Sheets MIME type before creating
 *   a new file so duplicate spreadsheets are avoided.
 * - Sanitizes cells against spreadsheet formula injection.
 */

var JOB_DIST_SPREADSHEET_PROP = 'JOB_DISTRIBUTION_SHEET_ID';
var JOB_DIST_SPREADSHEET_NAME = 'Credence TA360 - Job Distribution';
var JOB_DIST_SHEET_NAME = 'Job_Distribution';
var JOB_DIST_APPS_SHEET_NAME = 'Job_Applications';
var JOB_DIST_RESUME_FOLDER_PROP = 'JOB_DISTRIBUTION_RESUME_FOLDER_ID';
var JOB_DIST_RESUME_FOLDER_NAME = 'Credence TA360 - Job Distribution Resumes';

var JOB_DIST_HEADERS = [
  'jobId',
  'slug',
  'companyName',
  'jobTitle',
  'location',
  'workMode',
  'employmentType',
  'experience',
  'salary',
  'skills',
  'jobDescription',
  'companyWebsite',
  'companyId',
  'validThrough',
  'status',
  'publishedAt',
  'createdAt',
  'updatedAt',
  'updatedBy',
];

var JOB_DIST_APP_HEADERS = [
  'applicationId',
  'jobId',
  'jobTitle',
  'companyId',
  'companyName',
  'fullName',
  'email',
  'mobile',
  'currentLocation',
  'totalExperience',
  'currentCtc',
  'expectedCtc',
  'noticePeriod',
  'resumeFileName',
  'resumeFileId',
  'resumeUrl',
  'appliedAt',
  'clientRequestId',
];

var JOB_DIST_STATUSES = ['Draft', 'Published', 'Unpublished'];
var JOB_DIST_WORK_MODES = ['On-site', 'Hybrid', 'Remote'];
var JOB_DIST_EMPLOYMENT_TYPES = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACTOR',
  'TEMPORARY',
  'INTERN',
  'OTHER',
];

/**
 * One-time manual setup function. Run from the Apps Script editor to:
 * 1. Reuse an existing "Credence TA360 - Job Distribution" Google Sheet (or create it once).
 * 2. Store its ID in Script Property `JOB_DISTRIBUTION_SHEET_ID`.
 * 3. Create/verify the `Job_Distribution` (A1:S1) and `Job_Applications` (A1:R1) tabs with frozen header rows.
 * 4. Reuse or create the dedicated "Credence TA360 - Job Distribution Resumes" Drive folder
 *    and store its ID in `JOB_DISTRIBUTION_RESUME_FOLDER_ID`.
 * 5. Trigger Google Drive & Spreadsheet authorization prompts.
 */
function setupJobDistributionSpreadsheet() {
  var ss = getJobDistributionSpreadsheet_(false);
  ensureJobDistSheet_(ss);
  ensureJobDistAppsSheet_(ss);
  var folder = getOrCreateJobDistResumeFolder_(false);
  var info = {
    name: ss.getName(),
    spreadsheetId: ss.getId(),
    url: ss.getUrl(),
    resumeFolderName: folder.getName(),
    resumeFolderId: folder.getId(),
    resumeFolderUrl: folder.getUrl(),
  };
  Logger.log(
    'Job Distribution spreadsheet ready: ' +
      info.name +
      ' (ID: ' +
      info.spreadsheetId +
      ') — ' +
      info.url +
      ' | Resume folder: ' +
      info.resumeFolderName +
      ' (ID: ' +
      info.resumeFolderId +
      ')'
  );
  return info;
}

var JOB_DIST_FORBIDDEN_TRACKER_TABS = [
  'Tracker_Users',
  'Requirements',
  'Daily_Targets',
  'Monthly_Targets',
  'Daily_Submissions',
  'Profile_Submissions',
  'Profile_Stage_History',
  'Resume_Text_Cache',
];

function assertNotTrackerSpreadsheet_(ss) {
  for (var i = 0; i < JOB_DIST_FORBIDDEN_TRACKER_TABS.length; i++) {
    var tabName = JOB_DIST_FORBIDDEN_TRACKER_TABS[i];
    if (ss.getSheetByName(tabName)) {
      throw jobDistError_(
        'CONFIG_ERROR',
        JOB_DIST_SPREADSHEET_PROP +
          ' cannot point to the existing TA360 recruitment tracker spreadsheet (found tab "' +
          tabName +
          '"). Use the dedicated "' +
          JOB_DIST_SPREADSHEET_NAME +
          '" spreadsheet.'
      );
    }
  }
  return ss;
}

function getJobDistributionSpreadsheet_(alreadyLocked) {
  var props = PropertiesService.getScriptProperties();
  var configuredId = String(props.getProperty(JOB_DIST_SPREADSHEET_PROP) || '').trim();

  if (configuredId) {
    try {
      var configuredSs = SpreadsheetApp.openById(configuredId);
      return assertNotTrackerSpreadsheet_(configuredSs);
    } catch (err) {
      if (err && err.jobDistCode === 'CONFIG_ERROR') {
        throw err;
      }
      throw jobDistError_(
        'CONFIG_ERROR',
        'Unable to open Job Distribution spreadsheet (' +
          JOB_DIST_SPREADSHEET_PROP +
          '). Verify the spreadsheet exists and this Apps Script account has access.'
      );
    }
  }

  var lock = null;
  if (!alreadyLocked) {
    lock = LockService.getScriptLock();
    lock.waitLock(15000);
  }
  try {
    var recheckId = String(props.getProperty(JOB_DIST_SPREADSHEET_PROP) || '').trim();
    if (recheckId) {
      var recheckedSs = SpreadsheetApp.openById(recheckId);
      return assertNotTrackerSpreadsheet_(recheckedSs);
    }

    var existingFile = findExistingJobDistFile_();
    if (existingFile) {
      var foundId = existingFile.getId();
      var reusedSs = assertNotTrackerSpreadsheet_(SpreadsheetApp.openById(foundId));
      props.setProperty(JOB_DIST_SPREADSHEET_PROP, foundId);
      ensureJobDistSheet_(reusedSs);
      return reusedSs;
    }

    var newSs = SpreadsheetApp.create(JOB_DIST_SPREADSHEET_NAME);
    ensureJobDistSheet_(newSs);
    props.setProperty(JOB_DIST_SPREADSHEET_PROP, newSs.getId());
    return newSs;
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function findExistingJobDistFile_() {
  var files = DriveApp.getFilesByName(JOB_DIST_SPREADSHEET_NAME);
  while (files.hasNext()) {
    var file = files.next();
    if (file.isTrashed()) continue;
    if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) continue;
    return file;
  }
  return null;
}

function ensureJobDistSheet_(ss) {
  var sheet = ss.getSheetByName(JOB_DIST_SHEET_NAME);
  if (!sheet) {
    var allSheets = ss.getSheets();
    if (allSheets.length === 1 && allSheets[0].getLastRow() === 0) {
      sheet = allSheets[0];
      sheet.setName(JOB_DIST_SHEET_NAME);
      sheet.getRange(1, 1, 1, JOB_DIST_HEADERS.length).setValues([JOB_DIST_HEADERS]);
      sheet.setFrozenRows(1);
      return sheet;
    }
    sheet = ss.insertSheet(JOB_DIST_SHEET_NAME);
    sheet.getRange(1, 1, 1, JOB_DIST_HEADERS.length).setValues([JOB_DIST_HEADERS]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, JOB_DIST_HEADERS.length).setValues([JOB_DIST_HEADERS]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  var existingCols = sheet.getLastColumn();
  if (existingCols < JOB_DIST_HEADERS.length) {
    var missingHeaders = JOB_DIST_HEADERS.slice(existingCols);
    sheet
      .getRange(1, existingCols + 1, 1, missingHeaders.length)
      .setValues([missingHeaders]);
  }
  return sheet;
}

function readJobDistRows_(sheet) {
  return readJobDistRowsWithIndex_(sheet).map(function (item) {
    return item.record;
  });
}

function readJobDistRowsWithIndex_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, JOB_DIST_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var jobId = unescapeJobCell_(row[0]);
    if (!jobId) continue;
    var statusRaw = unescapeJobCell_(row[14]);
    var status = JOB_DIST_STATUSES.indexOf(statusRaw) !== -1 ? statusRaw : 'Draft';
    var employmentRaw = unescapeJobCell_(row[6]);
    var employmentType =
      JOB_DIST_EMPLOYMENT_TYPES.indexOf(employmentRaw) !== -1 ? employmentRaw : 'FULL_TIME';
    out.push({
      rowNumber: i + 2,
      record: {
        jobId: jobId,
        slug: unescapeJobCell_(row[1]),
        companyName: unescapeJobCell_(row[2]),
        jobTitle: unescapeJobCell_(row[3]),
        location: unescapeJobCell_(row[4]),
        workMode: unescapeJobCell_(row[5]) || 'On-site',
        employmentType: employmentType,
        experience: unescapeJobCell_(row[7]),
        salary: unescapeJobCell_(row[8]),
        skills: unescapeJobCell_(row[9]),
        jobDescription: unescapeJobCell_(row[10]),
        companyWebsite: unescapeJobCell_(row[11]),
        companyId: unescapeJobCell_(row[12]),
        validThrough: row[13] ? normalizeJobIsoDate_(row[13]) : '',
        status: status,
        publishedAt: row[15] ? normalizeJobTimestamp_(row[15]) : '',
        createdAt: row[16] ? normalizeJobTimestamp_(row[16]) : '',
        updatedAt: row[17] ? normalizeJobTimestamp_(row[17]) : '',
        updatedBy: unescapeJobCell_(row[18]),
      },
    });
  }
  return out;
}

function jobDistRecordToRow_(record) {
  return [
    sanitizeJobCell_(record.jobId),
    sanitizeJobCell_(record.slug),
    sanitizeJobCell_(record.companyName),
    sanitizeJobCell_(record.jobTitle),
    sanitizeJobCell_(record.location),
    sanitizeJobCell_(record.workMode),
    sanitizeJobCell_(record.employmentType),
    sanitizeJobCell_(record.experience),
    sanitizeJobCell_(record.salary),
    sanitizeJobCell_(record.skills),
    sanitizeJobCell_(record.jobDescription),
    sanitizeJobCell_(record.companyWebsite),
    sanitizeJobCell_(record.companyId),
    sanitizeJobCell_(record.validThrough),
    sanitizeJobCell_(record.status),
    sanitizeJobCell_(record.publishedAt),
    sanitizeJobCell_(record.createdAt),
    sanitizeJobCell_(record.updatedAt),
    sanitizeJobCell_(record.updatedBy),
  ];
}

function generateJobId_() {
  return 'JOB-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

function sanitizeJobCell_(val) {
  var str = String(val == null ? '' : val).trim();
  if (/^[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function unescapeJobCell_(val) {
  var str = String(val == null ? '' : val).trim();
  if (str.length > 1 && str.charAt(0) === "'" && /^[=+\-@]/.test(str.charAt(1))) {
    return str.slice(1);
  }
  return str;
}

function normalizeJobIsoDate_(val) {
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var str = String(val || '').trim();
  var match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : str;
}

function normalizeJobTimestamp_(val) {
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val || '').trim();
}

function jobDistError_(code, message) {
  var err = new Error(message);
  err.jobDistCode = code;
  return err;
}

function jobDistJsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}
