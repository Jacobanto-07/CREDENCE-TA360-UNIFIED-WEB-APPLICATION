import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  dispatchInterviewAutomationFallback,
  FallbackDispatchError,
} from '../src/server/interviewAutomationFallback';
import {
  checkPhase1ExpressTenantGate,
  verifyTrackerSessionWithEndpoint,
} from '../src/server/trackerSession';

function createSheetStoreHarness(options?: {
  scriptProperties?: Record<string, string>;
  loadCodeGs?: boolean;
}) {
  const sheets = new Map<string, any[][]>();
  const props = new Map<string, string>(Object.entries(options?.scriptProperties || {}));
  const cache = new Map<string, string>();
  const events: string[] = [];
  const driveFiles = new Map<string, { id: string; name: string; content: string; mimeType: string; size: number }>();
  let lockHeld = false;
  let seq = 1;

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getLastRow: () => getRows().length,
      getLastColumn: () => Math.max(0, ...(getRows().map((r) => r.length))),
      setFrozenRows: () => {},
      appendRow: (row: any[]) => {
        getRows().push([...row]);
      },
      getDataRange: () => ({
        getValues: () => getRows().map((r) => [...r]),
      }),
      getRange: (row: number, col: number, numRows = 1, numCols = 1) => ({
        setValues: (vals: any[][]) => {
          const rows = getRows();
          for (let r = 0; r < numRows; r++) {
            const idx = row - 1 + r;
            while (rows.length <= idx) rows.push([]);
            for (let c = 0; c < numCols; c++) {
              rows[idx][col - 1 + c] = vals[r][c];
            }
          }
        },
        getValues: () => {
          const rows = getRows();
          const out: any[][] = [];
          for (let r = 0; r < numRows; r++) {
            const src = rows[row - 1 + r] || [];
            out.push(src.slice(col - 1, col - 1 + numCols));
          }
          return out;
        },
        getValue: () => {
          const rows = getRows();
          const src = rows[row - 1] || [];
          return src[col - 1] !== undefined ? src[col - 1] : '';
        },
      }),
    };
  }

  const ss = {
    getId: () => 'SPREADSHEET-TEST-1',
    getName: () => 'Test Workbook',
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    insertSheet: (name: string) => {
      sheets.set(name, []);
      return makeSheet(name);
    },
    getSheets: () => Array.from(sheets.keys()).map((k) => makeSheet(k)),
  };

  function makeDriveFile(name: string, content: string, mimeType = 'text/plain') {
    const id = `FILE-${seq++}`;
    const rec = { id, name, content, mimeType, size: Buffer.byteLength(content) };
    driveFiles.set(id, rec);
    return {
      getId: () => rec.id,
      getName: () => rec.name,
      setName: (n: string) => {
        rec.name = n;
      },
      setContent: (c: string) => {
        rec.content = c;
      },
      getUrl: () => `https://drive.google.com/file/d/${rec.id}/view`,
      getLastUpdated: () => new Date('2026-06-01T10:00:00.000Z'),
      getSize: () => rec.size,
      getMimeType: () => rec.mimeType,
      getBlob: () => ({
        getDataAsString: () => rec.content,
        getBytes: () => Array.from(Buffer.from(rec.content)),
        getContentType: () => rec.mimeType,
      }),
    };
  }

  const folders = new Map<string, any>();
  function makeFolder(name: string) {
    if (folders.has(name)) return folders.get(name);
    const files: any[] = [];
    const subFolders = new Map<string, any>();
    const folder = {
      getName: () => name,
      setName: (n: string) => n,
      getFilesByName: (target: string) => {
        const list = files.filter((f) => f.getName() === target);
        let idx = 0;
        return {
          hasNext: () => idx < list.length,
          next: () => list[idx++],
        };
      },
      createFile: (arg1: any, arg2?: any, arg3?: any) => {
        const f =
          typeof arg1 === 'string'
            ? makeDriveFile(arg1, String(arg2 || ''), String(arg3 || 'text/plain'))
            : makeDriveFile(arg1.name, arg1.bytes.toString(), arg1.mimeType);
        files.push(f);
        return f;
      },
      getFoldersByName: (subName: string) => {
        const found = subFolders.get(subName);
        let yielded = false;
        return {
          hasNext: () => Boolean(found) && !yielded,
          next: () => {
            yielded = true;
            return found;
          },
        };
      },
      createFolder: (subName: string) => {
        const sub = makeFolder(subName);
        subFolders.set(subName, sub);
        return sub;
      },
    };
    folders.set(name, folder);
    return folder;
  }

  const sandbox: Record<string, any> = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _text: txt,
        setMimeType: () => ({ getContent: () => txt }),
      }),
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutput: (html: string) => ({
        _html: html,
        setTitle() {
          return this;
        },
        setXFrameOptionsMode() {
          return this;
        },
        addMetaTag() {
          return this;
        },
      }),
    },
    MimeType: { PLAIN_TEXT: 'text/plain' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (props.has(k) ? props.get(k)! : null),
        setProperty: (k: string, v: string) => {
          props.set(k, String(v));
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => (cache.has(k) ? cache.get(k)! : null),
        put: (k: string, v: string) => {
          cache.set(k, String(v));
        },
        remove: (k: string) => {
          cache.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          lockHeld = true;
          events.push('lock:acquire');
        },
        releaseLock: () => {
          lockHeld = false;
          events.push('lock:release');
        },
      }),
    },
    SpreadsheetApp: {
      openById: () => ss,
      getActiveSpreadsheet: () => ss,
    },
    DriveApp: {
      getFoldersByName: (name: string) => {
        const f = folders.get(name);
        let used = false;
        return {
          hasNext: () => Boolean(f) && !used,
          next: () => {
            used = true;
            return f;
          },
        };
      },
      getFolderById: (id: string) => folders.get(id) || makeFolder(id),
      getFileById: (id: string) => {
        const f = driveFiles.get(id);
        if (!f) throw new Error('File not found');
        return makeDriveFile(f.name, f.content, f.mimeType);
      },
      createFolder: (name: string) => makeFolder(name),
    },
    Utilities: {
      getUuid: () => `uuid-${seq++}-${Date.now()}`,
      formatDate: () => '2026-06-01',
      base64Decode: (b64: string) => Array.from(Buffer.from(String(b64), 'base64')),
      base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
      base64DecodeWebSafe: (b64: string) => Array.from(Buffer.from(String(b64), 'base64url')),
      base64EncodeWebSafe: (bytes: number[]) => Buffer.from(bytes).toString('base64url'),
      newBlob: (bytes: any, mimeType = 'text/plain', name = 'blob') => {
        const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
        return {
          bytes: buf,
          mimeType,
          name,
          getBytes: () => Array.from(buf),
          getDataAsString: () => buf.toString('utf8'),
          getAs: () => ({
            setName: (n: string) => ({
              name: n,
              bytes: Buffer.from('PDF'),
              mimeType: 'application/pdf',
            }),
          }),
        };
      },
      unzip: () => [],
      computeDigest: () => [1, 2, 3, 4],
      computeHmacSha256Signature: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
    },
    MailApp: {
      getRemainingDailyQuota: () => 50,
      sendEmail: () => {
        events.push('mail:send');
      },
    },
    getTrackerSpreadsheet_: () => ss,
    isLockHeld: () => lockHeld,
  };

  vm.createContext(sandbox);

  const gsFiles = [
    ...(options?.loadCodeGs ? ['docs/Code.gs'] : []),
    'docs/Code.tracker.gs',
    'docs/Code.profileSubmissions.gs',
    'docs/Code.offersOnboarding.gs',
    'docs/Code.interviewAutomation.gs',
  ];
  for (const rel of gsFiles) {
    const code = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }

  return { sandbox, sheets, props, cache, events, ss, makeFolder, makeDriveFile };
}

test('docs/Code.gs: reconciles payload aliases (React & Android), enforces 1 MB resume limit, and preserves A-N columns', () => {
  const codeGs = fs.readFileSync(path.resolve(process.cwd(), 'docs/Code.gs'), 'utf8');
  assert.doesNotMatch(codeGs, /testExternalRequestPermission|testMailAuthorization/);
  assert.doesNotMatch(codeGs, /2 MB/);

  const h = createSheetStoreHarness({ loadCodeGs: true });
  const root = h.makeFolder('Credence TA360');
  root.createFile(
    'Credence_TA360_Companies.json',
    JSON.stringify({
      companies: [
        {
          id: 'COMP-REG-1',
          name: 'Acme Hiring',
          spreadsheetId: 'SPREADSHEET-REG-1',
        },
      ],
    }),
    'text/plain'
  );
  h.sheets.set('Candidates', [
    [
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
    ],
  ]);

  const smallPdfB64 = Buffer.from('%PDF-1.4 sample resume').toString('base64');

  // 1. React registration field names + numeric 0 experience
  const reactRes = h.sandbox.submitCandidateRegistration({
    companyId: 'COMP-REG-1',
    fullName: 'Priya Sharma',
    phone: '+91 9876543210',
    email: 'priya@example.com',
    totalExperience: 0,
    currentDesignation: 'QA Analyst',
    currentCompany: 'Fresher',
    noticePeriod: 'Immediate',
    resumeFileName: 'priya_cv.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: smallPdfB64,
  });
  assert.equal(reactRes.success, true);
  assert.equal(reactRes.candidateName, 'Priya Sharma');
  assert.equal(reactRes.companyName, 'Acme Hiring');

  // 2. Android legacy field names via doPost(e.parameter)
  const androidResp = h.sandbox.doPost({
    parameter: {
      companyId: 'COMP-REG-1',
      name: 'Arjun Mehta',
      contact: '9876500011',
      email: 'arjun@example.com',
      experience: '4.5',
      appliedRole: 'Android Developer',
      noticePeriod: '30 Days',
      resumeFileName: 'arjun.docx',
      resumeMimeType: '',
      resumeBase64: Buffer.from('PK\x03\x04 docx').toString('base64'),
    },
  });
  const parsedAndroid = JSON.parse(androidResp.getContent());
  assert.equal(parsedAndroid.success, true);
  assert.equal(parsedAndroid.candidateName, 'Arjun Mehta');

  // Verify A-N columns are preserved cleanly (14 columns)
  const candRows = h.sheets.get('Candidates')!;
  assert.equal(candRows[0].length, 14);
  assert.equal(candRows[0][12], 'Resume Filename');
  assert.equal(candRows[0][13], 'Resume URL');
  assert.equal(candRows[1][2], 'Priya Sharma');
  assert.equal(candRows[1][5], '0');
  assert.equal(candRows[1][6], 'QA Analyst');
  assert.equal(candRows[2][2], 'Arjun Mehta');
  assert.equal(candRows[2][6], 'Android Developer');

  // 3. Reject > 1 MB resume cleanly
  const oversizedB64 = Buffer.alloc(1 * 1024 * 1024 + 5, 65).toString('base64');
  assert.throws(
    () =>
      h.sandbox.validateResumePayload_('big.pdf', 'application/pdf', oversizedB64),
    /1 MB limit/
  );
});

test('Code.profileSubmissions.gs: Resume_Text_Cache reads and writes all 10 columns including companyId without guessing', () => {
  const h = createSheetStoreHarness();
  const f1 = h.makeDriveFile('resume.txt', 'TypeScript React Cloud SQL experience', 'text/plain');

  h.sheets.set('Resume_Text_Cache', [
    h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE,
    [
      f1.getId(),
      'resume.txt',
      'text/plain',
      '2026-06-01T10:00:00.000Z',
      String(f1.getSize()),
      'Cached TypeScript React resume text',
      'ok',
      '',
      '2026-06-01T10:00:00.000Z',
      'COMP-A',
    ],
  ]);

  const cacheSheet = h.ss.getSheetByName('Resume_Text_Cache');
  const readCache = h.sandbox.readResumeTextCache_(cacheSheet);
  assert.equal(readCache.byFileId[f1.getId()].record.companyId, 'COMP-A');

  const row10 = h.sandbox.resumeCacheRecordToRow_(readCache.byFileId[f1.getId()].record);
  assert.equal(row10.length, 10);
  assert.equal(row10[9], 'COMP-A');

  const f2 = h.makeDriveFile('unmigrated.txt', 'Kotlin Android Jetpack Compose', 'text/plain');
  const unmigratedExtract = h.sandbox.extractAndCacheResumeText_(
    { resumeFileId: f2.getId(), resumeFileName: 'unmigrated.txt', companyId: '' },
    { byFileId: {} },
    false
  );
  assert.equal(unmigratedExtract.shouldPersist, true);
  assert.equal(unmigratedExtract.cacheRecord.companyId, '');
  assert.equal(h.sandbox.resumeCacheRecordToRow_(unmigratedExtract.cacheRecord).length, 10);

  // Backfilling blank companyId on cache hit only uses non-empty profile.companyId
  h.sheets.set('Resume_Text_Cache', [
    h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE,
    [
      f1.getId(),
      'resume.txt',
      'text/plain',
      '2026-06-01T10:00:00.000Z',
      String(f1.getSize()),
      'Cached text',
      'ok',
      '',
      '2026-06-01T10:00:00.000Z',
      '',
    ],
  ]);
  const hitState = h.sandbox.readResumeTextCache_(h.ss.getSheetByName('Resume_Text_Cache'));
  const backfillRes = h.sandbox.extractAndCacheResumeText_(
    { resumeFileId: f1.getId(), resumeFileName: 'resume.txt', companyId: 'COMP-B' },
    hitState,
    false
  );
  assert.equal(backfillRes.cacheHit, true);
  assert.equal(backfillRes.shouldPersist, true);
  assert.equal(backfillRes.cacheRecord.companyId, 'COMP-B');
});

test('Code.offersOnboarding.gs: preserves companyId in syncProfileStageFromWorkflow_, scopes offer numbers, employeeId, and branding per tenant', () => {
  const h = createSheetStoreHarness({
    scriptProperties: {
      PHASE2_MIGRATION_COMPLETE: 'true',
      COMPANY_NAME: 'Default HQ Pvt Ltd',
      COMPANY_ADDRESS: '100 Default Lane',
      COMPANY_EMAIL: 'hr@default.example',
    },
  });

  h.sheets.set('Tracker_Companies', [
    h.sandbox.TRACKER_HEADERS.COMPANIES,
    ['COMP-DEFAULT', 'Default HQ Pvt Ltd', 'Active', '', '', ''],
    ['COMP-B', 'Beta Systems Inc', 'Active', '', '', ''],
  ]);
  h.sheets.set('Profile_Submissions', [
    h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
    [
      'PROF-B-1', 'REQ-B-1', 'USR-REC-B', 'Riya Rao', '9876543210', 'riya@beta.example',
      '5', 'OldCo', '12 LPA', '18 LPA', '30 Days', 'cv.pdf', 'FILE-1', 'https://drive.google.com/1',
      'Good', 'Shortlisted', 'Pending', 'Pending', 'Pending', '', '', '2026-06-01T00:00:00.000Z',
      '2026-06-01T00:00:00.000Z', 'USR-REC-B', 'Pune', 'COMP-B',
    ],
  ]);
  h.sheets.set('Profile_Stage_History', [h.sandbox.PROFILE_HEADERS.STAGE_HISTORY]);

  const profSheet = h.ss.getSheetByName('Profile_Submissions');
  const profiles = h.sandbox.readProfileSubmissionRows_(profSheet);
  h.sandbox.syncProfileStageFromWorkflow_(
    h.ss,
    profiles[0],
    { interviewStatus: 'Interviewed', offerStatus: 'Offered', notes: 'Approved offer' },
    { userId: 'USR-ADM-B', name: 'Beta Admin', email: 'admin@beta.example', role: 'Admin', companyId: 'COMP-B' }
  );

  // Preserves COMP-B instead of overwriting with COMP-DEFAULT & appends 11th companyId col in Profile_Stage_History
  assert.equal(h.sheets.get('Profile_Submissions')![1][25], 'COMP-B');
  const histRows = h.sheets.get('Profile_Stage_History')!;
  assert.equal(histRows[1].length, 11);
  assert.equal(histRows[1][10], 'COMP-B');

  // Tenant-scoped offer numbers
  const year = new Date().getFullYear();
  const nextB = h.sandbox.generateOfferNumber_(
    [
      { companyId: 'COMP-DEFAULT', offerNumber: `CT360/OFR/${year}/001` },
      { companyId: 'COMP-DEFAULT', offerNumber: `CT360/OFR/${year}/002` },
      { companyId: 'COMP-B', offerNumber: `CT360/OFR/${year}/001` },
    ],
    'COMP-B'
  );
  assert.equal(nextB, `CT360/OFR/${year}/002`);

  // Tenant-scoped branding prevents leaking COMP-DEFAULT address/email to COMP-B
  const brandingB = h.sandbox.getOoCompanyBranding_(h.ss, 'COMP-B');
  assert.equal(brandingB.companyName, 'Beta Systems Inc');
  assert.equal(brandingB.companyAddress, '');
  assert.equal(brandingB.companyEmail, '');

  const brandingDef = h.sandbox.getOoCompanyBranding_(h.ss, 'COMP-DEFAULT');
  assert.equal(brandingDef.companyName, 'Default HQ Pvt Ltd');
  assert.equal(brandingDef.companyAddress, '100 Default Lane');

  // Same employeeId allowed across different companies, rejected within same company
  h.sandbox.setupOffersOnboardingSheets_(h.ss);
  h.sheets.set('Offers', [
    h.sandbox.OO_HEADERS.OFFERS,
    [
      'OFR-A-1', `CT360/OFR/${year}/001`, 'PROF-A-1', 'REQ-A-1', 'USR-A', '1',
      'Alex', 'alex@alpha.example', '9111111111', 'Dev', 'Dev', 'Eng', 'Full-Time',
      '10 LPA', 'Fixed', '2026-07-01', 'Accepted', 'Accepted', '', 'USR-A', '', '', '', '', '', '',
      '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', 'USR-A', 'COMP-A',
    ],
    [
      'OFR-B-1', `CT360/OFR/${year}/001`, 'PROF-B-1', 'REQ-B-1', 'USR-REC-B', '1',
      'Riya Rao', 'riya@beta.example', '9876543210', 'Dev', 'Dev', 'Eng', 'Full-Time',
      '15 LPA', 'Fixed', '2026-07-01', 'Accepted', 'Accepted', '', 'USR-ADM-B', '', '', '', '', '', '',
      '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', 'USR-ADM-B', 'COMP-B',
    ],
  ]);
  h.sheets.set('Onboarding', [
    h.sandbox.OO_HEADERS.ONBOARDING,
    [
      'ONB-A-1', 'OFR-A-1', 'PROF-A-1', 'USR-A', 'Alex', 'EMP-001', 'Dev', 'Eng',
      'Lead', '2026-07-01', '', 'In Progress', '', '2026-06-01T00:00:00.000Z',
      '2026-06-01T00:00:00.000Z', 'USR-A', 'COMP-A',
    ],
  ]);

  const onbB = h.sandbox.handleOoUpsertOnboarding_(
    { offerId: 'OFR-B-1', submissionId: 'PROF-B-1', employeeName: 'Riya Rao', designation: 'Dev', department: 'Eng', joiningDate: '2026-07-01', employeeId: 'EMP-001', onboardingStatus: 'In Progress' },
    { userId: 'USR-ADM-B', name: 'Beta Admin', email: 'admin@beta.example', role: 'Admin', companyId: 'COMP-B' }
  );
  assert.equal(onbB.onboarding.employeeId, 'EMP-001');
  assert.equal(onbB.onboarding.companyId, 'COMP-B');

  // Same employeeId within COMP-B for another offer must still fail
  h.sheets.get('Offers')!.push([
    'OFR-B-2', `CT360/OFR/${year}/002`, 'PROF-B-2', 'REQ-B-1', 'USR-REC-B', '1',
    'Kiran Das', 'kiran@beta.example', '9876543219', 'Dev', 'Dev', 'Eng', 'Full-Time',
    '16 LPA', 'Fixed', '2026-07-10', 'Accepted', 'Accepted', '', 'USR-ADM-B', '', '', '', '', '', '',
    '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', 'USR-ADM-B', 'COMP-B',
  ]);
  assert.throws(
    () =>
      h.sandbox.handleOoUpsertOnboarding_(
        { offerId: 'OFR-B-2', submissionId: 'PROF-B-2', employeeName: 'Kiran Das', designation: 'Dev', department: 'Eng', joiningDate: '2026-07-10', employeeId: 'EMP-001', onboardingStatus: 'In Progress' },
        { userId: 'USR-ADM-B', name: 'Beta Admin', email: 'admin@beta.example', role: 'Admin', companyId: 'COMP-B' }
      ),
    /already assigned/
  );
});

test('Code.interviewAutomation.gs: syncScheduleToOoInterviews_ sets companyId inside lock, comm logs & consent keep companyId, and follow-up rules isolate per tenant', () => {
  const h = createSheetStoreHarness({
    scriptProperties: {
      PHASE2_MIGRATION_COMPLETE: 'true',
      COMPANY_NAME: 'Default Corp',
    },
  });
  h.sheets.set('Tracker_Companies', [
    h.sandbox.TRACKER_HEADERS.COMPANIES,
    ['COMP-DEFAULT', 'Default Corp', 'Active', '', '', ''],
    ['COMP-B', 'Beta Org', 'Active', '', '', ''],
  ]);
  h.sheets.set('Requirements', [
    h.sandbox.TRACKER_HEADERS.REQUIREMENTS,
    ['REQ-B-1', 'Backend Dev', 'Eng', 'Remote', 1, 'USR-REC-B', 'High', 'Open', '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', '', '4 yrs', 'Node', '', '', 'COMP-B'],
  ]);
  h.sheets.set('Profile_Submissions', [
    h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
    [
      'PROF-B-1', 'REQ-B-1', 'USR-REC-B', 'Riya Rao', '9876543210', 'riya@beta.example',
      '5', 'OldCo', '12 LPA', '18 LPA', '30 Days', '', '', '', 'Good', 'Shortlisted',
      'Pending', 'Pending', 'Pending', '', '', '2026-06-01T00:00:00.000Z',
      '2026-06-01T00:00:00.000Z', 'USR-REC-B', 'Pune', 'COMP-B',
    ],
  ]);

  // Wrap syncScheduleToOoInterviews_ to verify ScriptLock is held when it executes
  const origSync = h.sandbox.syncScheduleToOoInterviews_;
  let syncSawLock = false;
  h.sandbox.syncScheduleToOoInterviews_ = function () {
    syncSawLock = h.sandbox.isLockHeld();
    return origSync.apply(this, arguments);
  };

  const authB = {
    userId: 'USR-REC-B',
    name: 'Beta Rec',
    email: 'rec@beta.example',
    role: 'Recruiter',
    companyId: 'COMP-B',
  };

  // Company-scoped name lookup should use Tracker_Companies ('Beta Org'), never COMP-DEFAULT property
  assert.equal(h.sandbox.getIaCompanyName_(h.ss, 'COMP-B'), 'Beta Org');

  const schedRes = h.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'PROF-B-1',
      roundName: 'Tech Round 1',
      startTimeIso: '2026-07-02T10:00:00.000Z',
      endTimeIso: '2026-07-02T10:45:00.000Z',
      timezone: 'Asia/Kolkata',
      interviewerName: 'Panel Lead',
      interviewerEmail: 'panel@beta.example',
      sendInvites: false,
    },
    authB,
    false
  );
  assert.equal(syncSawLock, true, 'syncScheduleToOoInterviews_ must run inside write ScriptLock');
  assert.ok(schedRes.schedule.linkedInterviewId);
  const ooInterviews = h.sheets.get('Interviews')!;
  assert.equal(ooInterviews[1][13], 'COMP-B');

  // Default consent carries companyId
  const consent = h.sandbox.getOrDefaultConsent_(h.ss, { submissionId: 'PROF-B-1', email: 'riya@beta.example', mobile: '9876543210', companyId: 'COMP-B' });
  assert.equal(consent.companyId, 'COMP-B');

  // Chatbot logs inbound and outbound records with companyId
  h.sandbox.handleIaChatbotAsk_(
    {
      submissionId: 'PROF-B-1',
      question: 'When is my next interview?',
      aiReplyOverride: 'Your interview is on 2026-07-02.',
    },
    authB
  );
  const commLogs = h.sheets.get('Communication_Logs')!;
  const chatIn = commLogs.find((r) => String(r[4] || '').startsWith('CHAT-IN::'));
  const chatOut = commLogs.find((r) => String(r[4] || '').startsWith('CHAT-OUT::'));
  assert.equal(chatIn?.[16], 'COMP-B');
  assert.equal(chatOut?.[16], 'COMP-B');

  // Strict follow-up rule isolation: COMP-DEFAULT rule must NOT fire for COMP-B candidate when COMP-B has no rule
  const logCountBeforeHook = h.sheets.get('Communication_Logs')!.length;
  h.sandbox.triggerInterviewAutomationStageHook_(h.ss, 'PROF-B-1', 'Offer', 'OFFER-PROF-B-1', 'Beta Admin');
  assert.equal(h.sheets.get('Communication_Logs')!.length, logCountBeforeHook);
});

test('Code.tracker.gs & server phase2Complete flag unlock Phase 2 tenant-isolated execution while keeping Phase 1 fail-closed', async () => {
  const h = createSheetStoreHarness({
    scriptProperties: {
      AUTH_HMAC_SECRET: 'phase2-test-hmac-secret-32chars-minimum',
      SUPER_ADMIN_EMAIL: 'root@platform.example',
    },
  });
  h.sandbox.setupTrackerSheets();
  h.sheets.get('Tracker_Users')!.push([
    'USR-DEFAULT-ADMIN',
    'Default Admin',
    'admin@default.com',
    'Admin',
    'Active',
    '2026-06-01T00:00:00.000Z',
    'COMP-DEFAULT',
    '',
    '2026-06-01T00:00:00.000Z',
    'TEST',
  ]);

  // Verify phase2Complete flips dynamically on tracker.authMe
  const p1Res = h.sandbox.handleTrackerAuthMe_({
    token: h.sandbox.mintSessionToken_(
      {
        userId: 'USR-DEFAULT-ADMIN',
        email: 'admin@default.com',
        role: 'Admin',
        companyId: 'COMP-DEFAULT',
      },
      'phase2-test-hmac-secret-32chars-minimum'
    ).token,
  });
  assert.equal(p1Res.phase2Complete, false);
  h.props.set('PHASE2_MIGRATION_COMPLETE', 'true');
  const p2Res = h.sandbox.handleTrackerAuthMe_({
    token: h.sandbox.mintSessionToken_(
      {
        userId: 'USR-DEFAULT-ADMIN',
        email: 'admin@default.com',
        role: 'Admin',
        companyId: 'COMP-DEFAULT',
      },
      'phase2-test-hmac-secret-32chars-minimum'
    ).token,
  });
  assert.equal(p2Res.phase2Complete, true);

  // Express verifyTrackerSessionWithEndpoint & checkPhase1ExpressTenantGate
  const verifiedPhase2 = await verifyTrackerSessionWithEndpoint(
    'https://script.google.com/macros/s/fake/exec',
    'tok-b',
    ['Manager'],
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            phase2Complete: true,
            user: { id: 'MGR-B', name: 'Mgr B', email: 'mgr@b.com', role: 'Manager', companyId: 'COMP-B' },
          },
        }),
        { status: 200 }
      )
  );
  assert.equal(verifiedPhase2.ok, true);
  assert.equal(verifiedPhase2.phase2Complete, true);
  assert.equal(checkPhase1ExpressTenantGate(verifiedPhase2, 'Interviews').ok, true);
  assert.equal(
    checkPhase1ExpressTenantGate({ role: 'Manager', companyId: 'COMP-B', phase2Complete: false }, 'Interviews').code,
    'PHASE2_MIGRATION_PENDING'
  );

  // Express Interview Automation Fallback isolates schedules & rules per company when phase2Complete: true
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta360-p2-fallback-'));
  try {
    await fs.promises.writeFile(
      path.join(tmpDir, 'interview-automation-state.json'),
      JSON.stringify({
        calendarMeta: [],
        schedules: [
          {
            scheduleId: 'SCH-A-1',
            submissionId: 'SUB-A-1',
            requirementId: 'REQ-A-1',
            recruiterId: 'REC-A-1',
            candidateName: 'Alpha Cand',
            candidateEmail: 'a@cand.test',
            candidatePhone: '9000000001',
            roundName: 'R1',
            roundNumber: 1,
            startTimeIso: '2026-07-01T10:00:00.000Z',
            endTimeIso: '2026-07-01T10:30:00.000Z',
            timezone: 'Asia/Kolkata',
            calendarProvider: 'ics_email',
            organizerEmail: 'hr@a.test',
            interviewerName: 'Int A',
            interviewerEmail: 'int@a.test',
            attendeeEmails: '',
            externalEventId: '',
            calendarEventLink: '',
            meetingProvider: 'none',
            meetUrl: '',
            scheduleStatus: 'Scheduled',
            inviteSentAt: '',
            icsUid: 'ics-a-1',
            icsSequence: 0,
            notes: '',
            linkedInterviewId: '',
            createdAt: '2026-06-01T00:00:00.000Z',
            updatedAt: '2026-06-01T00:00:00.000Z',
            updatedBy: 'Admin A',
            companyId: 'COMP-A',
          },
          {
            scheduleId: 'SCH-B-1',
            submissionId: 'SUB-B-1',
            requirementId: 'REQ-B-1',
            recruiterId: 'REC-B-1',
            candidateName: 'Beta Cand',
            candidateEmail: 'b@cand.test',
            candidatePhone: '9000000002',
            roundName: 'R1',
            roundNumber: 1,
            startTimeIso: '2026-07-01T11:00:00.000Z',
            endTimeIso: '2026-07-01T11:30:00.000Z',
            timezone: 'Asia/Kolkata',
            calendarProvider: 'ics_email',
            organizerEmail: 'hr@b.test',
            interviewerName: 'Int B',
            interviewerEmail: 'int@b.test',
            attendeeEmails: '',
            externalEventId: '',
            calendarEventLink: '',
            meetingProvider: 'none',
            meetUrl: '',
            scheduleStatus: 'Scheduled',
            inviteSentAt: '',
            icsUid: 'ics-b-1',
            icsSequence: 0,
            notes: '',
            linkedInterviewId: '',
            createdAt: '2026-06-01T00:00:00.000Z',
            updatedAt: '2026-06-01T00:00:00.000Z',
            updatedBy: 'Admin B',
            companyId: 'COMP-B',
          },
        ],
        rules: [
          {
            ruleId: 'RULE-A-1',
            stage: 'Offer',
            delayMinutes: 0,
            channel: 'email',
            enabled: true,
            subjectTemplate: 'Alpha Offer',
            templateText: 'Alpha Body',
            updatedAt: '2026-06-01T00:00:00.000Z',
            updatedBy: 'Admin A',
            companyId: 'COMP-A',
          },
        ],
        consents: [],
        conversations: [],
        logs: [],
      }),
      'utf8'
    );

    const listB = (await dispatchInterviewAutomationFallback({
      action: 'tracker.schedule.list',
      body: {},
      token: 'tok-b',
      actor: {
        userId: 'MGR-B',
        name: 'Mgr B',
        email: 'mgr@b.com',
        role: 'Manager',
        companyId: 'COMP-B',
        phase2Complete: true,
      },
      appsScriptEndpoint: 'https://example.invalid/exec',
      ai: null,
      dataDir: tmpDir,
    })) as { schedules: Array<{ scheduleId: string }> };
    assert.deepEqual(
      listB.schedules.map((s) => s.scheduleId),
      ['SCH-B-1']
    );

    await assert.rejects(
      () =>
        dispatchInterviewAutomationFallback({
          action: 'tracker.followup.updateRule',
          body: { ruleId: 'RULE-A-1', enabled: false },
          token: 'tok-b',
          actor: {
            userId: 'MGR-B',
            name: 'Mgr B',
            email: 'mgr@b.com',
            role: 'Manager',
            companyId: 'COMP-B',
            phase2Complete: true,
          },
          appsScriptEndpoint: 'https://example.invalid/exec',
          ai: null,
          dataDir: tmpDir,
        }),
      (err: unknown) => err instanceof FallbackDispatchError && err.code === 'FORBIDDEN'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 2 exclusion & preservation check: Daily_Submissions preserved, Daily/Monthly Targets & Job Distribution excluded', () => {
  const trackerGs = fs.readFileSync(path.resolve(process.cwd(), 'docs/Code.tracker.gs'), 'utf8');
  assert.ok(trackerGs.includes("SUBMISSIONS: 'Daily_Submissions'"));
  assert.doesNotMatch(trackerGs, /PHASE2_MIGRATION_COMPLETE.*Daily_Targets|migratePhase2.*JobDistribution/i);

  // Confirm auditExistingCompanyIds_ covers the 14 Phase 2 sheets and excludes targets & job distribution
  const h = createSheetStoreHarness();
  const auditReport = h.sandbox.auditExistingCompanyIds_();
  const schemaTabs = auditReport.missingSheets || [];
  const auditedTabs = schemaTabs.filter((n: string) =>
    !['Tracker_Companies', 'Tracker_Users', 'Requirements'].includes(n)
  );
  assert.equal(auditedTabs.length, 14);
  assert.equal(schemaTabs.includes('Daily_Targets'), false);
  assert.equal(schemaTabs.includes('Monthly_Targets'), false);
  assert.equal(schemaTabs.includes('Job_Distribution'), false);
});

test('Phase B remediation: buildIaPhase2Resolver_ on FOLLOWUP_RULES never guesses DEFAULT_COMPANY_ID and flags blank rules unresolvable', () => {
  const h = createSheetStoreHarness();
  const ss = h.ss;
  const iaHeaders = h.sandbox.IA_HEADERS;
  const iaSheetNames = h.sandbox.IA_SHEET_NAMES;

  // Seed Followup_Schedules with:
  // 1. RULE-BLANK: no companyId, updatedBy 'System Default' -> MUST BE UNRESOLVABLE (never guessed to COMP-DEFAULT)
  // 2. RULE-CLEAN: companyId 'COMP-A'
  // 3. RULE-MULTI: duplicate rule with no companyId across multiple entries -> ambiguous
  h.sheets.set('Followup_Schedules', [
    iaHeaders.FOLLOWUP_RULES,
    ['RULE-BLANK', 'Profile Submission', 0, 'email', 'true', 'Sub', 'Body', '', 'System Default', ''],
    ['RULE-CLEAN', 'Interview Scheduling', 1, 'email', 'true', 'Sched', 'Body', '', 'Rec A', 'COMP-A'],
    ['RULE-MULTI', 'Offer', 0, 'email', 'true', 'Multi 1', 'Body', '', 'Admin 1', 'COMP-A'],
    ['RULE-MULTI', 'Offer', 0, 'whatsapp', 'true', 'Multi 2', 'Body', '', 'Admin 2', 'COMP-B'],
  ]);

  const resolver = h.sandbox.buildIaPhase2Resolver_(ss);
  assert.equal(typeof resolver, 'function');

  // Blank rule must return unresolvable and never COMP-DEFAULT
  const blankRes = resolver(iaSheetNames.FOLLOWUP_RULES, ['RULE-BLANK', 'Profile Submission', 0, 'email', 'true', 'Sub', 'Body', '', 'System Default', '']);
  assert.equal(blankRes.status, 'unresolvable');
  assert.equal(blankRes.companyId, '');
  assert.ok(blankRes.reason.includes('cannot be guessed or defaulted to COMP-DEFAULT'));

  // Multi-company / duplicate rule must return ambiguous
  const multiRes = resolver(iaSheetNames.FOLLOWUP_RULES, ['RULE-MULTI', 'Offer', 0, 'email', 'true', 'Multi', 'Body', '', 'Admin', '']);
  assert.equal(multiRes.status, 'ambiguous');
  assert.equal(multiRes.companyId, '');
  assert.deepEqual(Array.from(multiRes.candidates).sort(), ['COMP-A', 'COMP-B']);

  const dry = h.sandbox.dryRunPhase2InterviewAutomation_(ss);
  assert.ok(dry.unresolvableCount >= 1);
  assert.ok(dry.unresolvedRows.some((r: any) => r.recordId === 'RULE-BLANK' && r.status === 'unresolvable'));
});

test('Phase B remediation: handleIaUpdateFollowupRule_ and server fallback isolate cross-tenant identical rule IDs and require companyId for SUPER_ADMIN', async () => {
  const h = createSheetStoreHarness({
    scriptProperties: { PHASE2_MIGRATION_COMPLETE: 'true' },
  });
  const iaHeaders = h.sandbox.IA_HEADERS;

  // 1. Apps Script handleIaUpdateFollowupRule_ test with identical rule IDs across COMP-A and COMP-B
  h.sheets.set('Followup_Schedules', [
    iaHeaders.FOLLOWUP_RULES,
    ['RULE-OFFER', 'Offer', 0, 'email', 'true', 'Sub A', 'Body A', '2026-06-01', 'Admin A', 'COMP-A'],
    ['RULE-OFFER', 'Offer', 0, 'whatsapp', 'true', 'Sub B', 'Body B', '2026-06-01', 'Admin B', 'COMP-B'],
    ['RULE-A-ONLY', 'Offer', 0, 'email', 'true', 'Sub A Only', 'Body A', '2026-06-01', 'Admin A', 'COMP-A'],
  ]);

  const authCompB = {
    userId: 'USR-MGR-B',
    name: 'Mgr B',
    email: 'mgr@b.com',
    role: 'Manager',
    companyId: 'COMP-B',
  };

  // User B updates RULE-OFFER to channel 'both' and enabled 'false'
  const resB = h.sandbox.handleIaUpdateFollowupRule_(
    { ruleId: 'RULE-OFFER', channel: 'both', enabled: false, subjectTemplate: 'Updated for B' },
    authCompB
  );
  assert.ok(resB.rule);
  assert.equal(resB.rule.companyId, 'COMP-B');
  assert.equal(resB.rule.channel, 'both');
  assert.equal(resB.rule.enabled, false);

  // Verify COMP-A rule row (row index 1) is completely unchanged!
  const rows = h.sheets.get('Followup_Schedules')!;
  assert.equal(rows[1][0], 'RULE-OFFER');
  assert.equal(rows[1][3], 'email'); // COMP-A still email
  assert.equal(rows[1][4], 'true');  // COMP-A still true
  assert.equal(rows[1][5], 'Sub A'); // COMP-A still Sub A
  assert.equal(rows[1][9], 'COMP-A');

  // Verify COMP-B rule row (row index 2) was updated
  assert.equal(rows[2][0], 'RULE-OFFER');
  assert.equal(rows[2][3], 'both');
  assert.equal(rows[2][4], 'false');
  assert.equal(rows[2][5], 'Updated for B');
  assert.equal(rows[2][9], 'COMP-B');

  // User B attempts to update RULE-A-ONLY -> must throw FORBIDDEN
  assert.throws(
    () => h.sandbox.handleIaUpdateFollowupRule_({ ruleId: 'RULE-A-ONLY', enabled: false }, authCompB),
    (err: any) => err && (err.trackerCode === 'FORBIDDEN' || String(err).includes('Forbidden'))
  );

  // SUPER_ADMIN attempts to update ambiguous RULE-OFFER without specifying companyId -> VALIDATION_ERROR
  const authSuper = {
    userId: 'USR-SUPER',
    name: 'Super Admin',
    email: 'super@credence.com',
    role: 'SUPER_ADMIN',
  };
  assert.throws(
    () => h.sandbox.handleIaUpdateFollowupRule_({ ruleId: 'RULE-OFFER', enabled: false }, authSuper),
    (err: any) => err && err.trackerCode === 'VALIDATION_ERROR'
  );

  // SUPER_ADMIN updates RULE-OFFER specifying companyId 'COMP-A' -> succeeds on COMP-A only
  const resSuper = h.sandbox.handleIaUpdateFollowupRule_(
    { ruleId: 'RULE-OFFER', companyId: 'COMP-A', channel: 'whatsapp', subjectTemplate: 'Updated by Super for A' },
    authSuper
  );
  assert.ok(resSuper.rule);
  assert.equal(resSuper.rule.companyId, 'COMP-A');
  assert.equal(rows[1][3], 'whatsapp');
  assert.equal(rows[1][5], 'Updated by Super for A');
  assert.equal(rows[2][3], 'both'); // COMP-B untouched

  // 2. Express Fallback dispatchInterviewAutomationFallback test with identical rule IDs
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta360-rule-test-'));
  try {
    const stateFile = path.join(tmpDir, 'interview-automation-state.json');
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        phase2Ready: true,
        rules: [
          { ruleId: 'RULE-COMM', stage: 'Offer', offsetDays: 0, channel: 'email', enabled: true, companyId: 'COMP-A' },
          { ruleId: 'RULE-COMM', stage: 'Offer', offsetDays: 0, channel: 'whatsapp', enabled: true, companyId: 'COMP-B' },
          { ruleId: 'RULE-ONLY-A', stage: 'Offer', offsetDays: 0, channel: 'email', enabled: true, companyId: 'COMP-A' },
        ],
        schedules: [],
        conversations: [],
        commLogs: [],
        consents: [],
        calendarMeta: [],
      })
    );

    // Actor COMP-B updates RULE-COMM
    const fbResB = (await dispatchInterviewAutomationFallback({
      action: 'tracker.followup.updateRule',
      body: { ruleId: 'RULE-COMM', channel: 'both', enabled: false },
      token: 'tok-b',
      actor: {
        userId: 'USR-MGR-B',
        name: 'Mgr B',
        email: 'mgr@b.com',
        role: 'Manager',
        companyId: 'COMP-B',
        phase2Complete: true,
      },
      appsScriptEndpoint: 'https://example.invalid/exec',
      ai: null,
      dataDir: tmpDir,
    })) as { rule: { companyId: string; channel: string; enabled: boolean } };

    assert.equal(fbResB.rule.companyId, 'COMP-B');
    assert.equal(fbResB.rule.channel, 'both');
    assert.equal(fbResB.rule.enabled, false);

    const savedState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const compARule = savedState.rules.find((r: any) => r.ruleId === 'RULE-COMM' && r.companyId === 'COMP-A');
    const compBRule = savedState.rules.find((r: any) => r.ruleId === 'RULE-COMM' && r.companyId === 'COMP-B');
    assert.equal(compARule.channel, 'email'); // unchanged
    assert.equal(compBRule.channel, 'both');   // changed

    // Actor COMP-B attempts to update RULE-ONLY-A -> 403 FORBIDDEN
    await assert.rejects(
      () =>
        dispatchInterviewAutomationFallback({
          action: 'tracker.followup.updateRule',
          body: { ruleId: 'RULE-ONLY-A', enabled: false },
          token: 'tok-b',
          actor: {
            userId: 'USR-MGR-B',
            name: 'Mgr B',
            email: 'mgr@b.com',
            role: 'Manager',
            companyId: 'COMP-B',
            phase2Complete: true,
          },
          appsScriptEndpoint: 'https://example.invalid/exec',
          ai: null,
          dataDir: tmpDir,
        }),
      (err: unknown) => err instanceof FallbackDispatchError && err.code === 'FORBIDDEN'
    );

    // SUPER_ADMIN without companyId for ambiguous rule -> 400 VALIDATION_ERROR
    await assert.rejects(
      () =>
        dispatchInterviewAutomationFallback({
          action: 'tracker.followup.updateRule',
          body: { ruleId: 'RULE-COMM', enabled: false },
          token: 'tok-super',
          actor: {
            userId: 'USR-SUPER',
            name: 'Super',
            email: 'super@credence.com',
            role: 'SUPER_ADMIN',
            phase2Complete: true,
          },
          appsScriptEndpoint: 'https://example.invalid/exec',
          ai: null,
          dataDir: tmpDir,
        }),
      (err: unknown) => err instanceof FallbackDispatchError && err.code === 'VALIDATION_ERROR'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase B remediation: Phase 2 fail-closed verification on tracker user upsert, scope resolution, and AuthContext/trackerApi wiring', () => {
  const h = createSheetStoreHarness({
    scriptProperties: { PHASE2_MIGRATION_COMPLETE: 'true' },
  });

  // handleTrackerUpsertUser_ in Phase 2 rejects missing companyId for non-platform user creation
  assert.throws(
    () =>
      h.sandbox.handleTrackerUpsertUser_(
        {
          userId: 'USR-NEW',
          name: 'New Recruiter',
          email: 'new@example.com',
          role: 'Recruiter',
          // no companyId
        },
        {
          userId: 'USR-SUPER',
          name: 'Super',
          email: 'super@credence.com',
          role: 'SUPER_ADMIN',
        }
      ),
    (err: any) => err && err.trackerCode === 'VALIDATION_ERROR' && err.message.includes('companyId is required')
  );

  // resolveEffectiveCompanyScope_ does not fall back to COMP-DEFAULT in Phase 2
  const nonPlatformAuth = {
    userId: 'USR-NO-COMP',
    name: 'No Comp',
    email: 'nocomp@example.com',
    role: 'Recruiter',
    companyId: '',
  };
  assert.throws(
    () => h.sandbox.resolveEffectiveCompanyScope_(nonPlatformAuth),
    (err: any) => err && err.trackerCode === 'FORBIDDEN'
  );

  // AuthContext and trackerApi verify phase2Complete typing and contracts
  const authContextSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AuthContext.tsx'), 'utf8');
  assert.ok(authContextSrc.includes('phase2Complete: boolean'));
  assert.ok(authContextSrc.includes('phase2Complete: Boolean(session?.phase2Complete)'));

  const trackerApiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/trackerApi.ts'), 'utf8');
  assert.ok(trackerApiSrc.includes('phase2Complete?: boolean'));

  const authTypesSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/types/auth.ts'), 'utf8');
  assert.ok(authTypesSrc.includes('phase2Complete: boolean'));
  assert.ok(authTypesSrc.includes('phase2Complete?: boolean'));
});

