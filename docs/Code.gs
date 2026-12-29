// Credence TA360 Public Candidate Registration Web App (Google Apps Script)
// 1. Open https://script.google.com -> New project -> Paste this entire file into Code.gs
// 2. Click Deploy -> New deployment (or Manage deployments -> Edit -> New version) -> Web app
// 3. Execute as: Me | Who has access: Anyone -> Deploy -> Authorize -> Copy the /exec URL
// 4. Paste that /exec URL into Credence TA360 to generate public links for every company.

const CREDENCE_FOLDER_NAME = 'Credence TA360';
const LEGACY_FOLDER_NAME = 'HireSheet';
const COMPANIES_REGISTRY_FILE = 'Credence_TA360_Companies.json';
const LEGACY_COMPANIES_REGISTRY_FILE = 'HireSheet_Companies.json';
const CENTRAL_REGISTRY_FILE = 'Credence_TA360_Candidate_Registry.json';
const LEGACY_CENTRAL_REGISTRY_FILE = 'HireSheet_Candidate_Registry.json';
const RESUMES_ROOT_FOLDER_NAME = 'Credence TA360 Resumes';
const LEGACY_RESUMES_ROOT_FOLDER_NAME = 'HireSheet Resumes';
const CANDIDATES_SHEET_NAME = 'Candidates';
const MAX_RESUME_BYTES = 1 * 1024 * 1024; // 1 MB
const GLOBAL_DUPLICATE_ERROR = 'You have already registered with Credence TA360.';
const NOTICE_OPTIONS = ['Immediate', '15 Days', '30 Days', '45 Days', '60 Days', '90 Days', 'Serving Notice'];
const ALLOWED_RESUME_EXT = { pdf: true, doc: true, docx: true };
const ALLOWED_RESUME_MIME = {
  'application/pdf': true,
  'application/msword': true,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': true,
};

function pickRegistrationField_(obj, keys, fallback) {
  if (obj && typeof obj === 'object') {
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && obj[k] !== null) {
        var str = String(obj[k]).trim();
        if (str !== '') {
          return str;
        }
      }
    }
  }
  return fallback !== undefined ? String(fallback).trim() : '';
}

function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const action = String(params.action || '').trim();
  const companyId = String(params.companyId || '').trim();

  // JSON endpoint used by the standalone React registration page.
  if (action === 'companyDetails') {
    return handleGetCompanyDetails_(companyId);
  }

  // Existing HTML registration behavior remains unchanged.
  const company = companyId ? findCompanyById_(companyId) : null;

  if (!company) {
    return HtmlService.createHtmlOutput(renderNotFoundHtml_())
      .setTitle('Credence TA360 - Registration Link Unavailable')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  const logoDataUri = loadCompanyLogoDataUri_(company);
  const html = renderFormHtml_(company, logoDataUri);
  return HtmlService.createHtmlOutput(html)
    .setTitle(company.name + ' - Candidate Registration')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) {
      const rawBody = String(e.postData.contents).trim();
      if (rawBody.startsWith('{')) {
        payload = JSON.parse(rawBody);

        // Route tracker.* requests to the additive tracker module.
        // Non-tracker requests continue through the existing candidate registration flow.
        var trackerResponse = dispatchTrackerAction_(payload);
        if (trackerResponse) return trackerResponse;
      }
    }
    if ((!payload || !payload.companyId) && e && e.parameter) {
      payload = {
        companyId: e.parameter.companyId || '',
        name: pickRegistrationField_(e.parameter, ['name', 'fullName']),
        contact: pickRegistrationField_(e.parameter, ['contact', 'phone', 'mobile']),
        email: pickRegistrationField_(e.parameter, ['email']),
        experience: pickRegistrationField_(e.parameter, ['experience', 'totalExperience']),
        appliedRole: pickRegistrationField_(e.parameter, ['appliedRole', 'currentDesignation']),
        currentCompany: pickRegistrationField_(e.parameter, ['currentCompany']),
        currentCtc: pickRegistrationField_(e.parameter, ['currentCtc']),
        expectedCtc: pickRegistrationField_(e.parameter, ['expectedCtc']),
        noticePeriod: pickRegistrationField_(e.parameter, ['noticePeriod'], 'Immediate'),
        resumeFileName: e.parameter.resumeFileName || '',
        resumeMimeType: e.parameter.resumeMimeType || '',
        resumeBase64: e.parameter.resumeBase64 || ''
      };
    }

    const result = submitCandidateRegistration(payload);
    if (e && e.parameter && e.parameter.responseFormat === 'html') {
      return HtmlService.createHtmlOutput(renderSubmittedHtml_(result.candidateName, result.companyName))
        .setTitle(result.companyName + ' - Registration Confirmed')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }

    return ContentService
      .createTextOutput(JSON.stringify({
        success: true,
        candidateName: result.candidateName,
        companyName: result.companyName
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    const message = (err && err.message) ? err.message : 'Candidate submission failed.';
    if (e && e.parameter && e.parameter.responseFormat === 'html') {
      return HtmlService.createHtmlOutput(renderPostErrorHtml_(message))
        .setTitle('Submission Error')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, error: message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function submitCandidateRegistration(payload) {
  if (!payload || !payload.companyId) {
    throw new Error('Missing company identifier.');
  }

  const companyId = String(payload.companyId).trim();
  const name = pickRegistrationField_(payload, ['name', 'fullName']);
  const contact = pickRegistrationField_(payload, ['contact', 'phone', 'mobile']);
  const email = pickRegistrationField_(payload, ['email']);
  const experience = pickRegistrationField_(payload, ['experience', 'totalExperience']);
  const appliedRole = pickRegistrationField_(payload, ['appliedRole', 'currentDesignation']);
  const currentCompany = pickRegistrationField_(payload, ['currentCompany']);
  const currentCtc = pickRegistrationField_(payload, ['currentCtc']);
  const expectedCtc = pickRegistrationField_(payload, ['expectedCtc']);
  const noticePeriod = pickRegistrationField_(payload, ['noticePeriod'], 'Immediate');
  const resumeFileName = String(payload.resumeFileName || '').trim();
  const resumeMimeType = String(payload.resumeMimeType || '').trim();
  const resumeBase64 = String(payload.resumeBase64 || '').trim();

  if (!name || !contact || !email || !experience || !appliedRole) {
    throw new Error('Please fill in all required candidate fields.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  const normalizedPhone = normalizePhone_(contact);
  if (normalizedPhone.length < 7) {
    throw new Error('Please enter a valid contact number.');
  }
  const normalizedEmail = normalizeRegEmail_(email);

  const resumeCheck = validateResumePayload_(resumeFileName, resumeMimeType, resumeBase64);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const context = loadWorkspaceContext_();
    let company = null;
    for (let i = 0; i < context.companies.length; i++) {
      if (String(context.companies[i].id) === companyId) {
        company = context.companies[i];
        break;
      }
    }
    if (!company || !company.spreadsheetId) {
      throw new Error('Company spreadsheet could not be located.');
    }

    // 1. Server-side global duplicate check across all companies & links
    const registryState = loadOrSeedCentralRegistry_(context.rootFolder, context.companies);
    checkGlobalDuplicate_(registryState.entries, normalizedPhone, normalizedEmail);

    const ss = SpreadsheetApp.openById(company.spreadsheetId);
    const sheet = ss.getSheetByName(CANDIDATES_SHEET_NAME) || ss.getSheets()[0];
    const rows = sheet.getDataRange().getValues();
    for (let r = 1; r < rows.length; r++) {
      const rowPhone = normalizePhone_(String(rows[r][3] || ''));
      const rowEmail = normalizeRegEmail_(String(rows[r][4] || ''));
      if ((rowPhone && rowPhone === normalizedPhone) || (rowEmail && rowEmail === normalizedEmail)) {
        throw new Error(GLOBAL_DUPLICATE_ERROR);
      }
    }

    // 2. Upload resume strictly private to owner's company resumes folder in Drive
    const resumesFolder = ensureCompanyResumesFolder_(context.rootFolder, company);
    const uploadedResume = savePrivateResumeToFolder_(
      resumesFolder,
      name,
      resumeFileName,
      resumeCheck.resolvedMime,
      resumeCheck.bytes
    );

    // 3. Ensure columns M & N headers exist on legacy 12-column sheets without touching A2:L
    ensureResumeHeaders_(sheet);

    const now = new Date();
    const tz = Session.getScriptTimeZone() || 'UTC';
    const dateStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    const timeStr = Utilities.formatDate(now, tz, 'HH:mm');

    // Preserve exact candidate registration columns A-N
    sheet.appendRow([
      dateStr,
      timeStr,
      name,
      contact,
      email,
      experience,
      appliedRole,
      currentCompany,
      currentCtc,
      expectedCtc,
      noticePeriod,
      'Public Form Link',
      uploadedResume.fileName,
      uploadedResume.url
    ]);

    // 4. Persist normalized identifier in Central Candidate Registry
    registryState.entries.push({
      normalizedPhone: normalizedPhone,
      normalizedEmail: normalizedEmail,
      companyId: company.id,
      companyName: company.name,
      registeredAt: dateStr + ' ' + timeStr,
      submissionSource: 'Public Form Link'
    });
    saveCentralRegistry_(context.rootFolder, registryState.file, registryState.entries);

    return {
      success: true,
      candidateName: name,
      companyName: company.name
    };
  } finally {
    lock.releaseLock();
  }
}

function validateResumePayload_(fileName, mimeType, base64Data) {
  if (!fileName || !base64Data) {
    throw new Error('Resume upload (PDF, DOC, or DOCX) is mandatory.');
  }
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
  const mime = String(mimeType || '').toLowerCase();
  if (!ALLOWED_RESUME_EXT[ext] && !ALLOWED_RESUME_MIME[mime]) {
    throw new Error('Unsupported resume format. Only PDF, DOC, and DOCX files up to 1 MB are accepted.');
  }
  const cleanB64 = (base64Data.indexOf(',') >= 0 ? base64Data.split(',').pop() : base64Data).replace(/\s+/g, '');
  if (!cleanB64) {
    throw new Error('Uploaded resume file is empty.');
  }
  if (cleanB64.length > Math.ceil(MAX_RESUME_BYTES * 1.4)) {
    throw new Error('Resume file exceeds the 1 MB limit.');
  }
  const bytes = Utilities.base64Decode(cleanB64);
  if (!bytes || bytes.length === 0) {
    throw new Error('Uploaded resume file is empty.');
  }
  if (bytes.length > MAX_RESUME_BYTES) {
    throw new Error('Resume file exceeds the 1 MB limit.');
  }
  let resolvedMime = mime;
  if (!ALLOWED_RESUME_MIME[resolvedMime]) {
    if (ext === 'doc') {
      resolvedMime = 'application/msword';
    } else if (ext === 'docx') {
      resolvedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      resolvedMime = 'application/pdf';
    }
  }
  return { bytes: bytes, resolvedMime: resolvedMime };
}

function loadWorkspaceContextFromFolder_(folder) {
  let files = folder.getFilesByName(COMPANIES_REGISTRY_FILE);
  if (!files.hasNext()) {
    files = folder.getFilesByName(LEGACY_COMPANIES_REGISTRY_FILE);
  }
  if (files.hasNext()) {
    const file = files.next();
    if (file.getName() !== COMPANIES_REGISTRY_FILE) {
      try { file.setName(COMPANIES_REGISTRY_FILE); } catch (ignore) {}
    }
    const raw = file.getBlob().getDataAsString();
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        rootFolder: folder,
        companies: parsed.companies || []
      };
    }
  }
  return null;
}

function loadWorkspaceContext_() {
  const props = PropertiesService.getScriptProperties();
  let fallbackRootFolder = null;

  const folderId =
    props.getProperty('WORKSPACE_FOLDER_ID') ||
    props.getProperty('PARENT_FOLDER_ID');

  if (folderId && String(folderId).trim()) {
    try {
      const folder = DriveApp.getFolderById(String(folderId).trim());
      fallbackRootFolder = folder;
      const ctx = loadWorkspaceContextFromFolder_(folder);
      if (ctx && Array.isArray(ctx.companies) && ctx.companies.length > 0) {
        return ctx;
      }
    } catch (err) {
      // Folder inaccessible by ID, continue to folder-name discovery and tracker sheet
    }
  }

  // Restore existing Drive workspace discovery ('Credence TA360' / legacy 'HireSheet')
  const folderNames = [CREDENCE_FOLDER_NAME, LEGACY_FOLDER_NAME];
  for (let n = 0; n < folderNames.length; n++) {
    try {
      const folders = DriveApp.getFoldersByName(folderNames[n]);
      while (folders.hasNext()) {
        const candidateFolder = folders.next();
        if (!fallbackRootFolder) {
          fallbackRootFolder = candidateFolder;
        }
        const ctx = loadWorkspaceContextFromFolder_(candidateFolder);
        if (ctx) {
          return ctx;
        }
      }
    } catch (err) {
      // Continue to fallback below
    }
  }

  // Fallback: read active companies directly from TRACKER_SHEET_ID -> Tracker_Companies
  const trackerSheetId = props.getProperty('TRACKER_SHEET_ID');
  if (trackerSheetId && String(trackerSheetId).trim()) {
    try {
      const ss = SpreadsheetApp.openById(String(trackerSheetId).trim());
      const compSheet = ss.getSheetByName('Tracker_Companies');
      if (compSheet && compSheet.getLastRow() > 1) {
        const rows = compSheet.getDataRange().getValues();
        const companies = [];
        for (let r = 1; r < rows.length; r++) {
          const cid = String(rows[r][0] || '').trim();
          const cname = String(rows[r][1] || '').trim();
          const status = String(rows[r][2] || '').trim();
          if (cid && status !== 'Inactive') {
            companies.push({
              id: cid,
              name: cname || cid,
              spreadsheetId: String(trackerSheetId).trim(),
              resumesFolderId:
                props.getProperty('RESUME_FOLDER_ID') ||
                props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
                ''
            });
          }
        }
        if (companies.length > 0) {
          return {
            rootFolder: fallbackRootFolder,
            companies: companies
          };
        }
      }
    } catch (err) {
      // Continue
    }
  }

  if (fallbackRootFolder) {
    return {
      rootFolder: fallbackRootFolder,
      companies: []
    };
  }

  throw new Error('Credence TA360 workspace registry was not found.');
}

function findCompanyById_(companyId) {
  try {
    const context = loadWorkspaceContext_();
    for (let i = 0; i < context.companies.length; i++) {
      if (String(context.companies[i].id) === companyId) {
        return context.companies[i];
      }
    }
  } catch (err) {
    // Check fallback below
  }

  try {
    const props = PropertiesService.getScriptProperties();
    const trackerSheetId = props.getProperty('TRACKER_SHEET_ID');
    if (trackerSheetId && String(trackerSheetId).trim()) {
      const ss = SpreadsheetApp.openById(String(trackerSheetId).trim());
      const compSheet = ss.getSheetByName('Tracker_Companies');
      if (compSheet && compSheet.getLastRow() > 1) {
        const rows = compSheet.getDataRange().getValues();
        for (let r = 1; r < rows.length; r++) {
          const cid = String(rows[r][0] || '').trim();
          if (cid === companyId) {
            return {
              id: cid,
              name: String(rows[r][1] || cid).trim(),
              spreadsheetId: String(trackerSheetId).trim(),
              resumesFolderId:
                props.getProperty('RESUME_FOLDER_ID') ||
                props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID') ||
                ''
            };
          }
        }
      }
    }
  } catch (e) {
    return null;
  }
  return null;
}

function loadOrSeedCentralRegistry_(rootFolder, companies) {
  if (!rootFolder) {
    return { file: null, entries: [] };
  }
  let existingFiles = rootFolder.getFilesByName(CENTRAL_REGISTRY_FILE);
  if (!existingFiles.hasNext()) {
    existingFiles = rootFolder.getFilesByName(LEGACY_CENTRAL_REGISTRY_FILE);
  }
  if (existingFiles.hasNext()) {
    const file = existingFiles.next();
    if (file.getName() !== CENTRAL_REGISTRY_FILE) {
      try { file.setName(CENTRAL_REGISTRY_FILE); } catch (ignore) {}
    }
    const raw = file.getBlob().getDataAsString();
    const parsed = raw ? JSON.parse(raw) : {};
    return { file: file, entries: parsed.candidates || [] };
  }

  const seeded = [];
  const seenPhones = {};
  const seenEmails = {};

  for (let c = 0; c < companies.length; c++) {
    const comp = companies[c];
    if (!comp.spreadsheetId) continue;
    try {
      const ss = SpreadsheetApp.openById(comp.spreadsheetId);
      const sheet = ss.getSheetByName(CANDIDATES_SHEET_NAME) || ss.getSheets()[0];
      const rows = sheet.getDataRange().getValues();
      for (let r = 1; r < rows.length; r++) {
        const p = normalizePhone_(String(rows[r][3] || ''));
        const e = normalizeRegEmail_(String(rows[r][4] || ''));
        if (!p && !e) continue;
        if ((p && seenPhones[p]) || (e && seenEmails[e])) continue;
        if (p) seenPhones[p] = true;
        if (e) seenEmails[e] = true;
        seeded.push({
          normalizedPhone: p,
          normalizedEmail: e,
          companyId: comp.id,
          companyName: comp.name,
          registeredAt: (String(rows[r][0] || '') + ' ' + String(rows[r][1] || '')).trim(),
          submissionSource: String(rows[r][11] || 'Manual Entry')
        });
      }
    } catch (ignore) {}
  }

  const created = rootFolder.createFile(
    CENTRAL_REGISTRY_FILE,
    JSON.stringify({ candidates: seeded }, null, 2),
    MimeType.PLAIN_TEXT
  );
  return { file: created, entries: seeded };
}

function saveCentralRegistry_(rootFolder, existingFile, entries) {
  const json = JSON.stringify({ candidates: entries }, null, 2);
  if (existingFile) {
    existingFile.setContent(json);
  } else if (rootFolder) {
    rootFolder.createFile(CENTRAL_REGISTRY_FILE, json, MimeType.PLAIN_TEXT);
  }
}

function checkGlobalDuplicate_(entries, normalizedPhone, normalizedEmail) {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (normalizedPhone && entry.normalizedPhone === normalizedPhone) {
      throw new Error(GLOBAL_DUPLICATE_ERROR);
    }
    if (normalizedEmail && entry.normalizedEmail === normalizedEmail) {
      throw new Error(GLOBAL_DUPLICATE_ERROR);
    }
  }
}

function ensureCompanyResumesFolder_(rootFolder, company) {
  if (company && company.resumesFolderId) {
    try {
      return DriveApp.getFolderById(company.resumesFolderId);
    } catch (ignore) {}
  }
  const props = PropertiesService.getScriptProperties();
  const configuredResumeFolder =
    props.getProperty('RESUME_FOLDER_ID') ||
    props.getProperty('PROFILE_RESUMES_DRIVE_FOLDER_ID');
  if (configuredResumeFolder && String(configuredResumeFolder).trim()) {
    try {
      return DriveApp.getFolderById(String(configuredResumeFolder).trim());
    } catch (ignore) {}
  }
  if (rootFolder) {
    let rootIter = rootFolder.getFoldersByName(RESUMES_ROOT_FOLDER_NAME);
    if (!rootIter.hasNext()) {
      rootIter = rootFolder.getFoldersByName(LEGACY_RESUMES_ROOT_FOLDER_NAME);
    }
    const resumesRoot = rootIter.hasNext()
      ? rootIter.next()
      : rootFolder.createFolder(RESUMES_ROOT_FOLDER_NAME);
    const safeCompany = String((company && company.name) || 'Company').replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'Company';
    const folderName = safeCompany + ' - Resumes';
    const compIter = resumesRoot.getFoldersByName(folderName);
    return compIter.hasNext() ? compIter.next() : resumesRoot.createFolder(folderName);
  }
  throw new Error('Resumes Drive folder is not configured (RESUME_FOLDER_ID).');
}

function savePrivateResumeToFolder_(folder, candidateName, originalFileName, mimeType, bytes) {
  const safeCandidate = String(candidateName || 'Candidate').replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'Candidate';
  const dotIdx = originalFileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? originalFileName.slice(dotIdx + 1).toLowerCase() : 'pdf';
  const rawBase = dotIdx >= 0 ? originalFileName.slice(0, dotIdx) : originalFileName;
  const cleanBase = rawBase.replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'Resume';
  const targetName = safeCandidate + '_' + cleanBase + '.' + ext;

  const blob = Utilities.newBlob(bytes, mimeType, targetName);
  // Private by default inside owner's Drive folder (never shared publicly)
  const file = folder.createFile(blob);
  return {
    fileName: file.getName(),
    url: file.getUrl()
  };
}

function ensureResumeHeaders_(sheet) {
  const m1 = String(sheet.getRange(1, 13).getValue() || '').trim();
  const n1 = String(sheet.getRange(1, 14).getValue() || '').trim();
  if (m1 !== 'Resume Filename' || n1 !== 'Resume URL') {
    sheet.getRange(1, 13, 1, 2).setValues([['Resume Filename', 'Resume URL']]);
  }
}

function loadCompanyLogoDataUri_(company) {
  if (!company.logoFileId) return '';
  try {
    const file = DriveApp.getFileById(company.logoFileId);
    const blob = file.getBlob();
    const mime = company.logoMimeType || blob.getContentType() || 'image/png';
    return 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (err) {
    return '';
  }
}

function normalizePhone_(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function normalizeRegEmail_(raw) {
  return String(raw || '').trim().toLowerCase();
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderNotFoundHtml_() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>' +
    'html{color-scheme:dark}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0b1120;margin:0;padding:24px;color:#f1f5f9;}' +
    '.card{max-width:560px;margin:40px auto;background:#131c2e;border:1px solid #263248;border-radius:16px;padding:28px;border-top:5px solid #3b82f6;box-shadow:0 10px 28px rgba(0,0,0,.35);}' +
    'p{color:#94a3b8;line-height:1.5;}' +
    '</style></head><body><div class="card"><h2 style="margin-top:0;color:#f8fafc;">Registration Link Not Found</h2>' +
    '<p>Please ask your recruiter for an updated candidate registration link.</p></div></body></html>';
}

function renderSubmittedHtml_(candidateName, companyName) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>' +
    'html{color-scheme:dark}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0b1120;margin:0;padding:24px;color:#f1f5f9;}' +
    '.card{max-width:560px;margin:40px auto;background:#131c2e;border:1px solid #263248;border-radius:16px;padding:32px;border-top:5px solid #10b981;text-align:center;box-shadow:0 10px 28px rgba(0,0,0,.35);}' +
    '</style></head><body><div class="card"><h2 style="color:#34d399;margin-top:0;">Registration Confirmed</h2>' +
    '<p style="color:#cbd5e1;line-height:1.5;">Thank you, ' + escapeHtml_(candidateName) + '. Your profile and resume have been registered for ' + escapeHtml_(companyName) + '.</p>' +
    '<p style="color:#94a3b8;font-size:13px;">Duplicate or repeat submissions are disabled.</p></div></body></html>';
}

function renderPostErrorHtml_(message) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>' +
    'html{color-scheme:dark}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0b1120;margin:0;padding:24px;color:#f1f5f9;}' +
    '.card{max-width:560px;margin:40px auto;background:#131c2e;border:1px solid #451a1a;border-radius:16px;padding:28px;border-top:5px solid #ef4444;box-shadow:0 10px 28px rgba(0,0,0,.35);}' +
    '</style></head><body><div class="card"><h2 style="color:#f87171;margin-top:0;">Unable to Submit</h2>' +
    '<p style="color:#fca5a5;">' + escapeHtml_(message) + '</p></div></body></html>';
}

function renderFormHtml_(company, logoDataUri) {
  const safeName = escapeHtml_(company.name);
  const safeId = escapeHtml_(company.id);
  const recruiterBits = [company.recruiterName, company.recruiterRole].filter(Boolean).map(escapeHtml_).join(' • ');
  const initials = escapeHtml_(String(company.name || 'CT').trim().slice(0, 2).toUpperCase());
  const logoBlock = logoDataUri
    ? '<div class="logo-wrap"><img src="' + logoDataUri + '" alt="' + safeName + ' logo" class="company-logo"></div>'
    : '<div class="logo-wrap"><div class="logo-fallback">' + initials + '</div></div>';

  const noticeOptionsHtml = NOTICE_OPTIONS.map(function(opt) {
    return '<option value="' + escapeHtml_(opt) + '">' + escapeHtml_(opt) + '</option>';
  }).join('');

  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>' +
    '*{box-sizing:border-box}html{color-scheme:dark;}' +
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0b1120;background-image:linear-gradient(180deg,#0f172a 0%,#080d18 100%);min-height:100vh;margin:0;padding:16px;color:#f1f5f9;}' +
    '.wrap{max-width:620px;margin:8px auto 40px;}' +
    '.header-card{background:#131c2e;border:1px solid #263248;border-radius:18px;padding:28px 24px 22px;border-top:5px solid #3b82f6;box-shadow:0 12px 30px rgba(0,0,0,.38);margin-bottom:14px;text-align:center;}' +
    '.logo-wrap{display:flex;justify-content:center;align-items:center;margin:0 auto 16px;}' +
    '.company-logo{max-width:220px;max-height:92px;width:auto;height:auto;object-fit:contain;border-radius:12px;padding:8px 14px;border:1px solid #334155;background:#ffffff;display:block;margin:0 auto;}' +
    '.logo-fallback{width:72px;height:72px;border-radius:16px;background:rgba(59,130,246,.16);border:1px solid rgba(96,165,250,.35);color:#93c5fd;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:24px;margin:0 auto;}' +
    '.title{margin:0;font-size:24px;font-weight:700;color:#f8fafc;letter-spacing:-.01em;}' +
    '.sub{margin:6px 0 0;color:#93c5fd;font-size:14px;font-weight:500;}' +
    '.header-note{margin:12px 0 0;font-size:13px;color:#94a3b8;line-height:1.45;}' +
    '.q-card{background:#131c2e;border:1px solid #233046;border-radius:14px;padding:18px 20px;margin-bottom:12px;box-shadow:0 4px 14px rgba(0,0,0,.22);}' +
    'label{display:block;font-size:14px;font-weight:600;margin-bottom:8px;color:#e2e8f0;}' +
    '.req{color:#f87171;}' +
    'input,select{width:100%;padding:12px 14px;border:1px solid #334155;border-radius:10px;font-size:15px;outline:none;background:#0b1220;color:#f8fafc;}' +
    'input::placeholder{color:#64748b;}' +
    'input:focus,select:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.22);}' +
    '.file-wrap{position:relative;border:2px dashed #334155;border-radius:12px;padding:18px 16px;text-align:center;background:#0b1220;cursor:pointer;transition:border-color .2s,background .2s;}' +
    '.file-wrap.has-file{border-color:#10b981;background:rgba(16,185,129,.10);}' +
    '.file-wrap input[type=file]{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;}' +
    '.file-name{margin-top:6px;font-size:13px;color:#f1f5f9;font-weight:600;word-break:break-word;}' +
    '.file-hint{font-size:12px;color:#94a3b8;margin-top:4px;}' +
    '.prog-wrap{display:none;margin-bottom:12px;background:#131c2e;border:1px solid #233046;padding:14px 16px;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.22);}' +
    '.prog-track{width:100%;height:8px;background:#1e293b;border-radius:99px;overflow:hidden;margin-top:8px;}' +
    '.prog-bar{height:100%;width:0%;background:linear-gradient(90deg,#3b82f6,#10b981);transition:width .25s ease;}' +
    '.err{display:none;background:rgba(239,68,68,.14);border:1px solid rgba(248,113,113,.45);color:#fca5a5;padding:12px 16px;border-radius:12px;margin-bottom:12px;font-size:14px;font-weight:500;}' +
    '.btn{width:100%;padding:15px;border:none;border-radius:12px;background:linear-gradient(135deg,#2563eb 0%,#1d4ed8 100%);color:#ffffff;font-size:16px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(37,99,235,.32);}' +
    '.btn:disabled{opacity:.6;cursor:wait;}' +
    '.done{display:none;background:#131c2e;border:1px solid #233046;border-radius:18px;padding:34px 24px;border-top:5px solid #10b981;text-align:center;box-shadow:0 12px 30px rgba(0,0,0,.38);}' +
    '</style></head><body><div class="wrap">' +
    '<div class="header-card">' + logoBlock +
    '<h1 class="title">' + safeName + '</h1>' +
    '<p class="sub">Candidate Registration Form' + (recruiterBits ? ' • ' + recruiterBits : '') + '</p>' +
    '<p class="header-note">Fields marked <span class="req">*</span> are required. Each candidate may register only once across Credence TA360.</p></div>' +
    '<div id="errorBox" class="err"></div>' +
    '<form id="regForm" onsubmit="return handleSubmit(event)">' +
    '<div class="q-card"><label>Full Name <span class="req">*</span></label><input id="name" required placeholder="Your full name"></div>' +
    '<div class="q-card"><label>Contact Number <span class="req">*</span></label><input id="contact" type="tel" required placeholder="e.g. +91 9876543210"></div>' +
    '<div class="q-card"><label>Email ID <span class="req">*</span></label><input id="email" type="email" required placeholder="name@email.com"></div>' +
    '<div class="q-card"><label>Total Experience <span class="req">*</span></label><input id="experience" required placeholder="e.g. 4.5 Years"></div>' +
    '<div class="q-card"><label>Applied Role <span class="req">*</span></label><input id="appliedRole" required placeholder="e.g. Senior Android Engineer"></div>' +
    '<div class="q-card"><label>Current Company</label><input id="currentCompany" placeholder="Current or last employer"></div>' +
    '<div class="q-card"><label>Current CTC</label><input id="currentCtc" placeholder="e.g. 14 LPA"></div>' +
    '<div class="q-card"><label>Expected CTC</label><input id="expectedCtc" placeholder="e.g. 18 LPA"></div>' +
    '<div class="q-card"><label>Notice Period <span class="req">*</span></label><select id="noticePeriod">' + noticeOptionsHtml + '</select></div>' +
    '<div class="q-card"><label>Resume Upload (PDF, DOC, DOCX • Max 1 MB) <span class="req">*</span></label>' +
    '<div id="fileWrap" class="file-wrap"><div style="font-weight:600;color:#60a5fa;">Tap to Choose Resume File</div>' +
    '<div id="fileLabel" class="file-name">No file selected</div>' +
    '<div class="file-hint">Supported: PDF, DOC, DOCX up to 1 MB</div>' +
    '<input id="resumeFile" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onchange="onFilePicked()"></div></div>' +
    '<div id="progWrap" class="prog-wrap"><div id="progText" style="font-size:13px;font-weight:600;color:#60a5fa;">Preparing upload...</div>' +
    '<div class="prog-track"><div id="progBar" class="prog-bar"></div></div></div>' +
    '<button id="submitBtn" class="btn" type="submit">Submit Application</button>' +
    '</form>' +
    '<div id="doneBox" class="done"><h2 style="color:#34d399;margin-top:0;">Registration Confirmed</h2>' +
    '<p id="doneMsg" style="color:#cbd5e1;font-size:15px;line-height:1.5;"></p>' +
    '<p style="color:#94a3b8;font-size:13px;margin-top:12px;">Your registration is complete. Further submissions from this link are disabled.</p></div>' +
    '</div><script>' +
    'const COMPANY_ID="' + safeId + '";' +
    'const MAX_BYTES=' + MAX_RESUME_BYTES + ';' +
    'const STORAGE_KEY="hf_submitted_v1_"+COMPANY_ID;' +
    'let formLocked=false;let uploadTimer=null;' +
    '(function initState(){try{if(localStorage.getItem(STORAGE_KEY)==="1"){lockConfirmed("Candidate","' + safeName + '");}}catch(e){}})();' +
    'function showErr(msg){const err=document.getElementById("errorBox");err.textContent=msg;err.style.display="block";window.scrollTo(0,0);}' +
    'function setProgress(pct,text){const w=document.getElementById("progWrap");w.style.display="block";' +
    'document.getElementById("progBar").style.width=Math.min(100,Math.max(0,pct))+"%";document.getElementById("progText").textContent=text;}' +
    'function validatePickedFile(file){if(!file){return "Please attach your resume (PDF, DOC, or DOCX).";}' +
    'const name=(file.name||"").toLowerCase();const okExt=/\\.(pdf|doc|docx)$/.test(name);' +
    'const okMime=["application/pdf","application/msword","application/vnd.openxmlformats-officedocument.wordprocessingml.document"].indexOf((file.type||"").toLowerCase())>=0;' +
    'if(!okExt&&!okMime){return "Invalid file format. Please select a PDF, DOC, or DOCX file.";}' +
    'if(file.size<=0){return "Selected file is empty.";}' +
    'if(file.size>MAX_BYTES){return "File exceeds 1 MB limit. Please upload a smaller resume.";}return null;}' +
    'function onFilePicked(){const inp=document.getElementById("resumeFile");const wrap=document.getElementById("fileWrap");const lbl=document.getElementById("fileLabel");' +
    'document.getElementById("errorBox").style.display="none";const f=inp.files&&inp.files[0];' +
    'if(!f){wrap.classList.remove("has-file");lbl.textContent="No file selected";return;}' +
    'const verr=validatePickedFile(f);if(verr){inp.value="";wrap.classList.remove("has-file");lbl.textContent="No file selected";showErr(verr);return;}' +
    'const kb=Math.max(1,Math.round(f.size/1024));const sz=kb>=1024?(f.size/(1024*1024)).toFixed(1)+" MB":kb+" KB";' +
    'wrap.classList.add("has-file");lbl.textContent=f.name+" ("+sz+")";}' +
    'function lockConfirmed(candName,compName){formLocked=true;const rf=document.getElementById("regForm");if(rf){rf.style.display="none";rf.innerHTML="";}' +
    'document.getElementById("doneMsg").textContent="Thank you, "+candName+". Your profile and resume have been registered for "+compName+".";' +
    'document.getElementById("doneBox").style.display="block";try{localStorage.setItem(STORAGE_KEY,"1");}catch(e){}}' +
    'function handleSubmit(e){e.preventDefault();if(formLocked)return false;' +
    'const err=document.getElementById("errorBox");err.style.display="none";' +
    'const inp=document.getElementById("resumeFile");const file=inp.files&&inp.files[0];' +
    'const verr=validatePickedFile(file);if(verr){showErr(verr);return false;}' +
    'const btn=document.getElementById("submitBtn");btn.disabled=true;btn.textContent="Uploading Resume...";' +
    'setProgress(10,"Reading resume file...");' +
    'const reader=new FileReader();' +
    'reader.onprogress=function(ev){if(ev.lengthComputable){const p=10+Math.round((ev.loaded/ev.total)*35);setProgress(p,"Reading resume ("+p+"%)...");}};' +
    'reader.onerror=function(){btn.disabled=false;btn.textContent="Submit Application";document.getElementById("progWrap").style.display="none";showErr("Unable to read selected file on this device.");};' +
    'reader.onload=function(){' +
    'const dataUrl=String(reader.result||"");const b64=dataUrl.indexOf(",")>=0?dataUrl.split(",").pop():dataUrl;' +
    'let pct=50;setProgress(pct,"Uploading resume & verifying registration (50%)...");' +
    'uploadTimer=setInterval(function(){if(pct<92){pct+=6;setProgress(pct,"Uploading resume & saving to Drive ("+pct+"%)...");}},450);' +
    'const payload={companyId:COMPANY_ID,name:document.getElementById("name").value,contact:document.getElementById("contact").value,' +
    'email:document.getElementById("email").value,experience:document.getElementById("experience").value,' +
    'appliedRole:document.getElementById("appliedRole").value,currentCompany:document.getElementById("currentCompany").value,' +
    'currentCtc:document.getElementById("currentCtc").value,expectedCtc:document.getElementById("expectedCtc").value,' +
    'noticePeriod:document.getElementById("noticePeriod").value,resumeFileName:file.name,resumeMimeType:file.type||"",resumeBase64:b64};' +
    'google.script.run.withSuccessHandler(function(res){clearInterval(uploadTimer);setProgress(100,"Completed");lockConfirmed(res.candidateName,res.companyName);' +
    '}).withFailureHandler(function(ex){clearInterval(uploadTimer);document.getElementById("progWrap").style.display="none";' +
    'btn.disabled=false;btn.textContent="Submit Application";' +
    'showErr((ex&&ex.message)?ex.message:"Submission failed. Please try again.");' +
    '}).submitCandidateRegistration(payload);};' +
    'reader.readAsDataURL(file);return false;}' +
    '</script></body></html>';
}

// Returns company branding details to the standalone React registration page.
function handleGetCompanyDetails_(companyId) {
  if (!companyId) {
    return jsonOutput_({
      success: false,
      code: 'MISSING_COMPANY_ID',
      message: 'Company ID is required.'
    });
  }

  const company = findCompanyById_(companyId);

  if (!company) {
    return jsonOutput_({
      success: false,
      code: 'COMPANY_NOT_FOUND',
      message: 'Company not found.'
    });
  }

  // Read optional interview and website details from this company's registry record.
  // Multiple property aliases are supported for compatibility with existing records.
  const interviewDateTime = String(
    company.interviewDateTime ||
    company.interview_date_time ||
    company.interviewDate ||
    company.interview ||
    ''
  ).trim();

  const companyWebsite = String(
    company.companyWebsite ||
    company.website ||
    company.websiteUrl ||
    ''
  ).trim();

  return jsonOutput_({
    success: true,
    companyId: company.id,
    companyName: company.name,
    recruiterName: company.recruiterName || '',
    recruiterRole: company.recruiterRole || '',
    logoDataUri: loadCompanyLogoDataUri_(company) || null,
    interviewDateTime: interviewDateTime,
    companyWebsite: companyWebsite
  });
}

function jsonOutput_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
