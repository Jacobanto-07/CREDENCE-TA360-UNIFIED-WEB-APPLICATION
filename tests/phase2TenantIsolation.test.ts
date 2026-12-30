import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

function createPhase2Harness() {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string }> = [];

  scriptProps.set('AUTH_HMAC_SECRET', 'phase2-test-hmac-secret-32chars-minimum');
  scriptProps.set('SUPER_ADMIN_EMAIL', 'jacoban335@gmail.com');

  sheets.set('Tracker_Users', [
    ['User ID', 'Name', 'Email', 'Role', 'Status', 'Created At'],
    ['USR-ADMIN-01', 'Jacob Admin', 'jacoban335@gmail.com', 'Admin', 'Active', '2026-01-01T00:00:00.000Z'],
    ['USR-REC-DEF', 'Default Recruiter', 'rec@default.com', 'Recruiter', 'Active', '2026-01-01T00:00:00.000Z'],
  ]);

  sheets.set('Requirements', [
    [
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
    ],
    [
      'REQ-DEF-1',
      'Platform Architect',
      'Engineering',
      'Bengaluru',
      1,
      'USR-REC-DEF',
      'High',
      'Open',
      '2026-01-05T00:00:00.000Z',
      '2026-01-05T00:00:00.000Z',
      'Default Org',
      '8+ yrs',
      'Node.js',
      'Default JD',
      'Manual',
    ],
  ]);

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getDataRange: () => ({
        getValues: () => getRows().map((r) => [...r]),
      }),
      getRange: (row: number, col: number, numRows = 1, numCols = 1) => ({
        setValue: (val: any) => {
          const data = getRows();
          while (data.length <= row - 1) data.push([]);
          data[row - 1][col - 1] = val;
        },
        getValue: () => {
          const data = getRows();
          return data[row - 1] ? data[row - 1][col - 1] ?? '' : '';
        },
        setValues: (vals: any[][]) => {
          const data = getRows();
          for (let r = 0; r < numRows; r++) {
            const targetRow = row - 1 + r;
            while (data.length <= targetRow) data.push([]);
            for (let c = 0; c < numCols; c++) {
              data[targetRow][col - 1 + c] = vals[r][c];
            }
          }
        },
        getValues: () => {
          const data = getRows();
          const out: any[][] = [];
          for (let r = 0; r < numRows; r++) {
            const src = data[row - 1 + r] || [];
            out.push(src.slice(col - 1, col - 1 + numCols));
          }
          return out;
        },
        clearContent: () => {
          const data = getRows();
          for (let r = 0; r < numRows; r++) {
            const targetRow = row - 1 + r;
            if (!data[targetRow]) continue;
            for (let c = 0; c < numCols; c++) {
              data[targetRow][col - 1 + c] = '';
            }
          }
        },
        setNumberFormat: () => undefined,
      }),
      appendRow: (row: any[]) => {
        getRows().push([...row]);
      },
      setFrozenRows: () => undefined,
      getLastRow: () => getRows().length,
      getLastColumn: () => {
        const rows = getRows();
        return rows.reduce((max, r) => Math.max(max, r.length), 0);
      },
    };
  }

  const ss = {
    getId: () => 'SPREADSHEET-PHASE2-TEST',
    getName: () => 'Credence TA360 Phase 2 Test',
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    insertSheet: (name: string) => {
      sheets.set(name, []);
      return makeSheet(name);
    },
  };

  const sandbox: Record<string, any> = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      flush: () => undefined,
    },
    DriveApp: {
      getFileById: (id: string) => ({
        getId: () => id,
        getName: () => 'Credence TA360 Phase 2 Test',
        makeCopy: (name: string) => ({
          getId: () => 'BACKUP-P2-1',
          getName: () => name,
          getUrl: () => 'https://docs.google.com/spreadsheets/d/BACKUP-P2-1/edit',
        }),
      }),
      getFolderById: () => ({
        getId: () => 'FOLDER-P2',
        createFile: () => ({
          getId: () => 'FILE-P2',
          getUrl: () => 'https://drive.google.com/file/d/FILE-P2/view',
        }),
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _content: txt,
        setMimeType: function () {
          return this;
        },
        getContent: function () {
          return this._content;
        },
      }),
    },
    Session: {
      getScriptTimeZone: () => 'UTC',
      getEffectiveUser: () => ({ getEmail: () => 'owner@credenceta360.local' }),
    },
    Logger: { log: () => undefined },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => scriptCache.get(k) ?? null,
        put: (k: string, v: string) => {
          scriptCache.set(k, v);
        },
        remove: (k: string) => {
          scriptCache.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
        getProperties: () => Object.fromEntries(scriptProps.entries()),
        setProperty: (k: string, v: string) => scriptProps.set(k, v),
        deleteProperty: (k: string) => scriptProps.delete(k),
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (_alg: string, input: string) =>
        Array.from(crypto.createHash('sha256').update(String(input), 'utf8').digest()),
      computeHmacSha256Signature: (msg: string, secret: string) =>
        Array.from(crypto.createHmac('sha256', String(secret)).update(String(msg), 'utf8').digest()),
      base64EncodeWebSafe: (bytesOrStr: number[] | Buffer | string) => {
        const buf =
          typeof bytesOrStr === 'string'
            ? Buffer.from(bytesOrStr, 'utf8')
            : Buffer.isBuffer(bytesOrStr)
              ? bytesOrStr
              : Buffer.from(Uint8Array.from(bytesOrStr));
        return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
      },
      base64DecodeWebSafe: (b64: string) => {
        const norm = String(b64).replace(/-/g, '+').replace(/_/g, '/');
        return Array.from(Buffer.from(norm, 'base64'));
      },
      formatDate: (d: Date, _tz: string, fmt?: string) =>
        fmt === 'yyyyMMdd_HHmmss'
          ? d.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15)
          : d.toISOString().slice(0, 10),
      newBlob: (contentOrBytes: string | number[], mime?: string, name?: string) => {
        const buf =
          typeof contentOrBytes === 'string'
            ? Buffer.from(contentOrBytes, 'utf8')
            : Buffer.from(Uint8Array.from(contentOrBytes));
        return {
          getBytes: () => Array.from(buf),
          getDataAsString: () => buf.toString('utf8'),
          getAs: () => ({
            setName: (n: string) => ({ name: n, mime }),
          }),
        };
      },
    },
    MailApp: {
      sendEmail: (opts: any) => {
        sentEmails.push({
          to: String(opts.to || ''),
          subject: String(opts.subject || ''),
          body: String(opts.body || ''),
        });
      },
    },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () => '{}',
      }),
    },
  };

  vm.createContext(sandbox);
  for (const relPath of [
    'docs/Code.tracker.gs',
    'docs/Code.profileSubmissions.gs',
    'docs/Code.offersOnboarding.gs',
    'docs/Code.interviewAutomation.gs',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    vm.runInContext(src, sandbox, { filename: relPath });
  }

  function callAction(action: string, payload: Record<string, unknown> = {}) {
    const out = sandbox.dispatchTrackerAction_({ action, ...payload });
    assert.ok(out, `Expected response for action ${action}`);
    return JSON.parse(out.getContent()) as {
      success: boolean;
      code?: string;
      message?: string;
      data?: any;
    };
  }

  function extractOtp(email: string): string {
    for (let i = sentEmails.length - 1; i >= 0; i--) {
      if (sentEmails[i].to.toLowerCase() === email.toLowerCase()) {
        const m = sentEmails[i].body.match(/\b(\d{6})\b/);
        if (m) return m[1];
      }
    }
    throw new Error(`OTP email not found for ${email}`);
  }

  function bootstrapSuperAdmin(email = 'jacoban335@gmail.com') {
    const prep = sandbox.prepareSuperAdminBootstrap_(email);
    const req = callAction('tracker.bootstrapSuperAdminRequestOtp', {
      email,
      setupSecret: prep.setupSecret,
    });
    assert.equal(req.success, true, req.message);
    const otp = extractOtp(email);
    const ver = callAction('tracker.bootstrapSuperAdminVerify', {
      email,
      setupSecret: prep.setupSecret,
      otp,
    });
    assert.equal(ver.success, true, ver.message);
    return { token: ver.data.token as string, user: ver.data.user };
  }

  function loginViaOtp(email: string): string {
    const req = callAction('tracker.authRequestOtp', { email });
    assert.equal(req.success, true, `OTP request failed for ${email}: ${req.message}`);
    const otp = extractOtp(email);
    const ver = callAction('tracker.authVerifyOtp', { email, otp });
    assert.equal(ver.success, true, `OTP verify failed for ${email}: ${ver.message}`);
    return ver.data.token as string;
  }

  return { sheets, scriptProps, sandbox, callAction, bootstrapSuperAdmin, loginViaOtp };
}

test('Phase 2 migration enforces backup check, header validation, idempotent backfill, and unlocks tenant isolation', () => {
  const h = createPhase2Harness();
  h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });

  // Seed a legacy Profile_Submissions row missing trailing companyId (25 cols A-Y)
  const legacyHeaders = h.sandbox.PROFILE_HEADERS.SUBMISSIONS.slice(0, 25);
  h.sheets.set('Profile_Submissions', [
    legacyHeaders,
    [
      'PRF-LEGACY-1',
      'REQ-DEF-1',
      'USR-REC-DEF',
      'Legacy Candidate',
      '9876543210',
      'legacy@example.com',
      '6 yrs',
      'OldCo',
      '18 LPA',
      '24 LPA',
      '30 days',
      '',
      '',
      '',
      'Notes',
      'Pending',
      'Pending',
      'Pending',
      'Pending',
      '',
      '',
      '2026-02-01T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
      'Default Recruiter',
      'Bengaluru',
    ],
  ]);

  // Clear Phase 1 backup evidence so Phase 2 backup check is exercised explicitly
  h.scriptProps.delete('LAST_PHASE1_BACKUP_FILE_ID');
  assert.throws(
    () => h.sandbox.migratePhase2MultiTenant_({}),
    (err: any) => err && err.trackerCode === 'BACKUP_REQUIRED'
  );

  // Header mismatch aborts safely
  const savedHeader = h.sheets.get('Profile_Submissions')![0][0];
  h.sheets.get('Profile_Submissions')![0][0] = 'wrongColumn';
  assert.throws(
    () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
    (err: any) => err && err.trackerCode === 'SCHEMA_MISMATCH'
  );
  h.sheets.get('Profile_Submissions')![0][0] = savedHeader;

  // Read-only dry run detects missing companyId without mutating the sheet
  const dryRun = h.sandbox.dryRunPhase2Migration_();
  assert.equal(dryRun.phase2Complete, false);
  assert.equal(dryRun.hasHeaderMismatch, false);
  assert.equal(dryRun.modules.profileSubmissions.tabs.Profile_Submissions.missingCompanyId, 1);
  assert.equal(h.sheets.get('Profile_Submissions')![1][25], undefined);

  // Execute Phase 2 migration
  const mig1 = h.sandbox.migratePhase2MultiTenant_({
    confirmBackupCompleted: true,
    backupFileId: 'BACKUP-P2-CHECK',
  });
  assert.equal(mig1.phase2Complete, true);
  assert.equal(mig1.results.profileSubmissions.Profile_Submissions, 1);
  assert.equal(h.sheets.get('Profile_Submissions')![0][25], 'companyId');
  assert.equal(h.sheets.get('Profile_Submissions')![1][25], 'COMP-DEFAULT');

  // Re-run is 100% idempotent
  const mig2 = h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true });
  assert.equal(mig2.results.profileSubmissions.Profile_Submissions, 0);
  assert.equal(mig2.verification.phase2Complete, true);
});

test('Phase 2 Tenant Isolation: SUPER_ADMIN unrestricted across all companies; Manager & Recruiter strictly isolated', () => {
  const h = createPhase2Harness();
  h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
  const { token: superToken, user: superUser } = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  // Verify existing account jacoban335@gmail.com was upgraded in place (no duplicate row!)
  assert.equal(superUser.id, 'USR-ADMIN-01');
  assert.equal(superUser.role, 'SUPER_ADMIN');
  const userRows = h.sheets.get('Tracker_Users')!.slice(1);
  const matchingSaRows = userRows.filter(
    (r) => String(r[2] || '').toLowerCase() === 'jacoban335@gmail.com'
  );
  assert.equal(matchingSaRows.length, 1);

  // Pre-migration safety gate still blocks COMP-B before Phase 2 migration runs
  h.callAction('tracker.company.upsert', {
    token: superToken,
    company: { companyId: 'COMP-A', companyName: 'Alpha Staffing', status: 'Active' },
  });
  h.callAction('tracker.company.upsert', {
    token: superToken,
    company: { companyId: 'COMP-B', companyName: 'Beta Staffing', status: 'Active' },
  });

  // Create company-level ADMIN_MANAGERs and RECRUITERs for Alpha & Beta
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-ADM-A', name: 'Alpha Manager', email: 'mgr@alpha.com', role: 'ADMIN_MANAGER', companyId: 'COMP-A' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-REC-A', name: 'Alpha Recruiter', email: 'rec@alpha.com', role: 'RECRUITER', companyId: 'COMP-A' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-ADM-B', name: 'Beta Manager', email: 'mgr@beta.com', role: 'ADMIN_MANAGER', companyId: 'COMP-B' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-REC-B', name: 'Beta Recruiter', email: 'rec@beta.com', role: 'RECRUITER', companyId: 'COMP-B' },
  });

  const alphaMgrToken = h.loginViaOtp('mgr@alpha.com');
  const alphaRecToken = h.loginViaOtp('rec@alpha.com');
  const betaMgrToken = h.loginViaOtp('mgr@beta.com');
  const betaRecToken = h.loginViaOtp('rec@beta.com');

  // Tenant isolation holds even BEFORE Phase 2 migration flag is set
  assert.equal(h.callAction('tracker.profile.list', { token: alphaMgrToken }).success, true);
  assert.equal(h.callAction('tracker.profile.list', { token: alphaMgrToken, companyId: 'COMP-B' }).code, 'FORBIDDEN');
  assert.equal(h.callAction('tracker.offer.getWorkspace', { token: superToken }).success, true);
  assert.equal(h.callAction('tracker.offer.getWorkspace', { token: alphaMgrToken, companyId: 'COMP-DEFAULT' }).code, 'FORBIDDEN');

  // Complete Phase 2 migration
  h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true });

  // Create requirements in Alpha & Beta
  const reqARes = h.callAction('tracker.upsertRequirement', {
    token: alphaMgrToken,
    requirement: {
      requirementId: 'REQ-A-1',
      jobTitle: 'Alpha React Engineer',
      department: 'Product',
      location: 'Mumbai',
      openings: 2,
      assignedRecruiterIds: ['USR-REC-A'],
      priority: 'High',
      status: 'Open',
      companyName: 'Alpha Staffing',
    },
  });
  assert.equal(reqARes.success, true, reqARes.message);

  const reqBRes = h.callAction('tracker.upsertRequirement', {
    token: betaMgrToken,
    requirement: {
      requirementId: 'REQ-B-1',
      jobTitle: 'Beta Data Engineer',
      department: 'Data',
      location: 'Pune',
      openings: 1,
      assignedRecruiterIds: ['USR-REC-B'],
      priority: 'Medium',
      status: 'Open',
      companyName: 'Beta Staffing',
    },
  });
  assert.equal(reqBRes.success, true, reqBRes.message);

  // Recruiters submit candidates in their own companies
  const profARes = h.callAction('tracker.profile.create', {
    token: alphaRecToken,
    profile: {
      requirementId: 'REQ-A-1',
      candidateName: 'Aarav Alpha',
      mobile: '9111111111',
      email: 'aarav@alpha-cand.com',
      totalExperience: '5',
      currentCompany: 'TechOne',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 days',
      location: 'Mumbai',
    },
  });
  assert.equal(profARes.success, true, profARes.message);
  const subAId = profARes.data.profile.submissionId;

  const profBRes = h.callAction('tracker.profile.create', {
    token: betaRecToken,
    profile: {
      requirementId: 'REQ-B-1',
      candidateName: 'Bhavna Beta',
      mobile: '9222222222',
      email: 'bhavna@beta-cand.com',
      totalExperience: '7',
      currentCompany: 'DataTwo',
      currentCtc: '22 LPA',
      expectedCtc: '28 LPA',
      noticePeriod: '15 days',
      location: 'Pune',
    },
  });
  assert.equal(profBRes.success, true, profBRes.message);
  const subBId = profBRes.data.profile.submissionId;

  // Cross-company submission creation blocked for Recruiter & Manager
  assert.equal(
    h.callAction('tracker.profile.create', {
      token: alphaRecToken,
      profile: {
        requirementId: 'REQ-B-1',
        candidateName: 'Intruder',
        mobile: '9333333333',
        email: 'intruder@test.com',
        totalExperience: '4',
        currentCompany: 'Co',
        currentCtc: '10',
        expectedCtc: '12',
        noticePeriod: '30 days',
      },
    }).code,
    'FORBIDDEN'
  );

  // SUPER_ADMIN sees ALL companies on tracker.getState with 'ALL', and can filter by COMP-A or COMP-B
  const saAllState = h.callAction('tracker.getState', { token: superToken, companyId: 'ALL' });
  assert.equal(saAllState.success, true);
  assert.equal(saAllState.data.activeCompanyId, 'ALL');
  assert.ok(saAllState.data.requirements.some((r: any) => r.requirementId === 'REQ-A-1'));
  assert.ok(saAllState.data.requirements.some((r: any) => r.requirementId === 'REQ-B-1'));

  const saAlphaState = h.callAction('tracker.getState', { token: superToken, companyId: 'COMP-A' });
  assert.deepEqual(
    saAlphaState.data.requirements.map((r: any) => r.requirementId),
    ['REQ-A-1']
  );

  // SUPER_ADMIN sees ALL profiles across companies and can filter to one company
  const saAllProfiles = h.callAction('tracker.profile.list', { token: superToken, filters: { companyId: 'ALL' } });
  assert.equal(saAllProfiles.data.profiles.length, 2);
  const saBetaProfiles = h.callAction('tracker.profile.list', { token: superToken, filters: { companyId: 'COMP-B' } });
  assert.deepEqual(
    saBetaProfiles.data.profiles.map((p: any) => p.submissionId),
    [subBId]
  );

  // Alpha Manager strictly confined to COMP-A
  const alphaProfiles = h.callAction('tracker.profile.list', { token: alphaMgrToken });
  assert.deepEqual(
    alphaProfiles.data.profiles.map((p: any) => p.submissionId),
    [subAId]
  );
  assert.equal(
    h.callAction('tracker.profile.list', { token: alphaMgrToken, filters: { companyId: 'ALL' } }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.profile.list', { token: alphaMgrToken, filters: { companyId: 'COMP-B' } }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.profile.getById', { token: alphaMgrToken, submissionId: subBId }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.profile.listByRequirement', { token: alphaMgrToken, requirementId: 'REQ-B-1' }).code,
    'FORBIDDEN'
  );

  // Offers & Onboarding isolation + SUPER_ADMIN unrestricted offer approval across companies
  const offerBRes = h.callAction('tracker.offer.save', {
    token: betaMgrToken,
    offer: {
      submissionId: subBId,
      designation: 'Senior Data Engineer',
      department: 'Data',
      employmentType: 'Full-Time',
      offeredCtc: '28 LPA',
      salaryStructure: 'Base 24 LPA + Variable 4 LPA',
      joiningDate: '2027-01-15',
      submitForApproval: true,
    },
  });
  assert.equal(offerBRes.success, true, offerBRes.message);
  const offerBId = offerBRes.data.offer.offerId;

  // Alpha Manager CANNOT see, spoof, approve, or audit Beta's offer
  assert.equal(
    h.callAction('tracker.offer.getWorkspace', { token: alphaMgrToken, companyId: 'COMP-B' }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.offer.approve', { token: alphaMgrToken, offerId: offerBId, notes: 'hijack' }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.offer.getAuditHistory', { token: alphaMgrToken, offerId: offerBId }).code,
    'FORBIDDEN'
  );

  // Beta Recruiter sees own offer with salary redacted and CANNOT approve
  const betaRecWs = h.callAction('tracker.offer.getWorkspace', { token: betaRecToken });
  assert.equal(betaRecWs.success, true);
  assert.equal(betaRecWs.data.offers.length, 1);
  assert.equal(betaRecWs.data.offers[0].offeredCtc, '');
  assert.equal(
    h.callAction('tracker.offer.approve', { token: betaRecToken, offerId: offerBId }).code,
    'FORBIDDEN'
  );

  // SUPER_ADMIN sees ALL companies' offers and approves Beta's offer
  const saWsAll = h.callAction('tracker.offer.getWorkspace', { token: superToken, companyId: 'ALL' });
  assert.equal(saWsAll.data.candidates.length, 2);
  assert.equal(saWsAll.data.offers.length, 1);
  const saApprove = h.callAction('tracker.offer.approve', {
    token: superToken,
    offerId: offerBId,
    notes: 'Approved by platform Super Admin',
  });
  assert.equal(saApprove.success, true, saApprove.message);
  assert.equal(saApprove.data.offer.offerStatus, 'Approved');

  // Interview schedules isolation + SUPER_ADMIN cross-company visibility
  const schedARes = h.callAction('tracker.schedule.create', {
    token: alphaRecToken,
    submissionId: subAId,
    roundName: 'Technical Round 1',
    roundNumber: 1,
    startTimeIso: '2027-02-01T05:00:00.000Z',
    endTimeIso: '2027-02-01T06:00:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Panel A',
    interviewerEmail: 'panel@alpha.com',
    sendInvites: false,
  });
  assert.equal(schedARes.success, true, schedARes.message);
  const schedAId = schedARes.data.schedule.scheduleId;

  const schedBRes = h.callAction('tracker.schedule.create', {
    token: betaRecToken,
    submissionId: subBId,
    roundName: 'Data Round 1',
    roundNumber: 1,
    startTimeIso: '2027-02-02T05:00:00.000Z',
    endTimeIso: '2027-02-02T06:00:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Panel B',
    interviewerEmail: 'panel@beta.com',
    sendInvites: false,
  });
  assert.equal(schedBRes.success, true, schedBRes.message);
  const schedBId = schedBRes.data.schedule.scheduleId;

  // Alpha Manager sees only COMP-A schedule and cannot cancel COMP-B schedule
  const alphaScheds = h.callAction('tracker.schedule.list', { token: alphaMgrToken });
  assert.deepEqual(
    alphaScheds.data.schedules.map((s: any) => s.scheduleId),
    [schedAId]
  );
  assert.equal(
    h.callAction('tracker.schedule.cancel', { token: alphaMgrToken, scheduleId: schedBId }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.schedule.list', { token: alphaMgrToken, companyId: 'COMP-B' }).code,
    'FORBIDDEN'
  );

  // SUPER_ADMIN sees BOTH schedules with 'ALL', and filters cleanly per company
  const saAllScheds = h.callAction('tracker.schedule.list', { token: superToken, companyId: 'ALL' });
  assert.equal(saAllScheds.data.schedules.length, 2);
  const saAlphaScheds = h.callAction('tracker.schedule.list', { token: superToken, companyId: 'COMP-A' });
  assert.deepEqual(
    saAlphaScheds.data.schedules.map((s: any) => s.scheduleId),
    [schedAId]
  );
  const saBetaScheds = h.callAction('tracker.schedule.list', { token: superToken, companyId: 'COMP-B' });
  assert.deepEqual(
    saBetaScheds.data.schedules.map((s: any) => s.scheduleId),
    [schedBId]
  );
});

test('Phase 2 safeguards: abort when any of the 3 dry-run or migration functions is missing', () => {
  const dryRunFns = [
    'dryRunPhase2ProfileSubmissions_',
    'dryRunPhase2OffersOnboarding_',
    'dryRunPhase2InterviewAutomation_',
  ];
  const migrateFns = [
    'migratePhase2ProfileSubmissions_',
    'migratePhase2OffersOnboarding_',
    'migratePhase2InterviewAutomation_',
  ];

  // Missing each dry-run function aborts both dryRunPhase2Migration_ and migratePhase2MultiTenant_
  for (const fnName of dryRunFns) {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    let migrationRan = false;
    const origProf = h.sandbox.migratePhase2ProfileSubmissions_;
    h.sandbox.migratePhase2ProfileSubmissions_ = (ss: any) => {
      migrationRan = true;
      return origProf(ss);
    };
    h.sandbox[fnName] = undefined;

    assert.throws(
      () => h.sandbox.dryRunPhase2Migration_(),
      (err: any) => err && err.trackerCode === 'MISSING_MODULE_HANDLER' && err.message.includes(fnName)
    );
    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) => err && err.trackerCode === 'MISSING_MODULE_HANDLER' && err.message.includes(fnName)
    );
    assert.equal(migrationRan, false, `No migration should run when ${fnName} is missing`);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
  }

  // Missing each migration function aborts migratePhase2MultiTenant_ before running any module
  for (const fnName of migrateFns) {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    let anyModuleRan = false;
    for (const mName of migrateFns) {
      if (mName === fnName) {
        h.sandbox[mName] = undefined;
      } else {
        const orig = h.sandbox[mName];
        h.sandbox[mName] = (ss: any) => {
          anyModuleRan = true;
          return orig(ss);
        };
      }
    }

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) => err && err.trackerCode === 'MISSING_MODULE_HANDLER' && err.message.includes(fnName)
    );
    assert.equal(anyModuleRan, false, `No module should run when ${fnName} is missing`);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATED_AT'), undefined);
  }
});

test('Phase 2 safeguards: abort when any module migration throws or returns failure/invalid result', () => {
  const migrateFns = [
    'migratePhase2ProfileSubmissions_',
    'migratePhase2OffersOnboarding_',
    'migratePhase2InterviewAutomation_',
  ];

  // 1. Exception thrown in each module
  for (const fnName of migrateFns) {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    h.sandbox[fnName] = () => {
      throw new Error(`Simulated failure in ${fnName}`);
    };

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) =>
        err &&
        err.trackerCode === 'MIGRATION_FAILED' &&
        err.message.includes(`Simulated failure in ${fnName}`)
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATED_AT'), undefined);
  }

  // 2. Module returns { success: false }
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    h.sandbox.migratePhase2OffersOnboarding_ = () => ({ success: false });

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) => err && err.trackerCode === 'MIGRATION_FAILED'
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
  }

  // 3. Module returns null
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    h.sandbox.migratePhase2InterviewAutomation_ = () => null;

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) => err && err.trackerCode === 'MIGRATION_FAILED'
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
  }
});

test('Phase 2 safeguards: abort on incomplete verification (missing companyId, header mismatch, missing module) and set flag strictly after verification', () => {
  // 1. Remaining missing companyId after migration aborts without setting PHASE2_MIGRATION_COMPLETE
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    let callCount = 0;
    const origDryRun = h.sandbox.dryRunPhase2ProfileSubmissions_;
    h.sandbox.dryRunPhase2ProfileSubmissions_ = (ss: any) => {
      callCount += 1;
      const res = origDryRun(ss);
      if (callCount >= 2) {
        // Simulate a row that still lacks companyId during post-migration verification
        res.tabs.Profile_Submissions = {
          exists: true,
          rows: 1,
          missingCompanyId: 1,
          headerOk: true,
        };
      }
      return res;
    };

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) =>
        err &&
        err.trackerCode === 'INCOMPLETE_MIGRATION' &&
        err.message.includes('Profile_Submissions (1)')
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATED_AT'), undefined);
  }

  // 2. Post-migration header mismatch aborts without setting PHASE2_MIGRATION_COMPLETE
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    let callCount = 0;
    const origDryRun = h.sandbox.dryRunPhase2OffersOnboarding_;
    h.sandbox.dryRunPhase2OffersOnboarding_ = (ss: any) => {
      callCount += 1;
      const res = origDryRun(ss);
      if (callCount >= 2) {
        res.hasHeaderMismatch = true;
        res.tabs.Offers = {
          exists: true,
          rows: 0,
          missingCompanyId: 0,
          headerOk: false,
        };
      }
      return res;
    };

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) =>
        err && err.trackerCode === 'SCHEMA_MISMATCH' && err.message.includes('Offers')
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
  }

  // 3. Invalid/missing module result during verification aborts without setting PHASE2_MIGRATION_COMPLETE
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    let callCount = 0;
    const origDryRun = h.sandbox.dryRunPhase2InterviewAutomation_;
    h.sandbox.dryRunPhase2InterviewAutomation_ = (ss: any) => {
      callCount += 1;
      if (callCount >= 2) {
        return null;
      }
      return origDryRun(ss);
    };

    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) => err && err.trackerCode === 'VERIFICATION_FAILED'
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);
  }

  // 4. Flag is set strictly AFTER verification executes and reports allModulesVerified === true
  {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    const flagDuringPostVerify: Array<string | undefined> = [];
    let iaCalls = 0;
    const origDryRun = h.sandbox.dryRunPhase2InterviewAutomation_;
    h.sandbox.dryRunPhase2InterviewAutomation_ = (ss: any) => {
      iaCalls += 1;
      if (iaCalls === 2) {
        flagDuringPostVerify.push(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'));
      }
      return origDryRun(ss);
    };

    const res = h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true });
    assert.deepEqual(flagDuringPostVerify, [undefined]);
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), 'true');
    assert.equal(res.phase2Complete, true);
    assert.equal(res.verification.phase2Complete, true);
    assert.equal(res.verification.allModulesVerified, true);
    assert.equal(res.verification.totalMissingCompanyId, 0);
  }
});

test('Phase 2 audit: all 3 modules resolve reliably, preserve existing data/counts, never guess, and report ambiguous/unresolvable records', () => {
  // Helper to seed a realistic multi-company pre-Phase-2 workbook with mixed clean, ambiguous, and unresolvable rows
  function seedCommonBase() {
    const h = createPhase2Harness();
    h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
    // Upgrade Jacob Admin to SUPER_ADMIN (blank companyId)
    h.sheets.get('Tracker_Users')![1][3] = 'SUPER_ADMIN';
    h.sheets.get('Tracker_Users')![1][6] = '';
    h.sheets.get('Tracker_Users')!.push(
      ['USR-REC-A', 'Rec A', 'reca@alpha.com', 'Recruiter', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-A', '', '', ''],
      ['USR-REC-B', 'Rec B', 'recb@beta.com', 'Recruiter', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-B', '', '', '']
    );
    h.sheets.get('Requirements')!.push(
      ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha Co', '', '', '', 'Manual', 'COMP-A'],
      ['REQ-B', 'Beta Eng', 'Eng', 'Pune', 1, 'USR-REC-B', 'High', 'Open', '', '', 'Beta Co', '', '', '', 'Manual', 'COMP-B'],
      ['REQ-UNMIG', 'Unmigrated Req', 'Eng', 'Delhi', 1, '', 'Low', 'Open', '', '', 'Unknown', '', '', '', 'Manual', '']
    );
    return h;
  }

  // 1. Profile Submissions: resolves clean COMP-A/COMP-B, refuses to guess orphan/unmigrated, detects shared resumeFileId conflict & stage history conflict
  {
    const h = seedCommonBase();
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS.slice(0, 25),
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice A', '9001', 'a@test.com', '5', 'Co', '10', '12', '30d', 'a.pdf', 'FILE-SHARED', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai'],
      ['SUB-B', 'REQ-B', 'USR-REC-B', 'Bob B', '9002', 'b@test.com', '5', 'Co', '10', '12', '30d', 'b.pdf', 'FILE-SHARED', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune'],
      ['SUB-A-UNIQ', 'REQ-A', 'USR-REC-A', 'Asha A', '9003', 'aa@test.com', '5', 'Co', '10', '12', '30d', 'aa.pdf', 'FILE-A-ONLY', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai'],
      ['SUB-ORPHAN', 'REQ-UNMIG', '', 'Orphan', '9004', 'o@test.com', '5', 'Co', '10', '12', '30d', 'o.pdf', 'FILE-O', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Delhi'],
    ]);
    h.sheets.set('Profile_Stage_History', [
      h.sandbox.PROFILE_HEADERS.STAGE_HISTORY.slice(0, 10),
      ['HIS-OK', 'SUB-A', 'REQ-A', 'USR-REC-A', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', ''],
      ['HIS-CONFLICT', 'SUB-A', 'REQ-B', '', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', ''],
    ]);
    h.sheets.set('Resume_Text_Cache', [
      h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE.slice(0, 9),
      ['FILE-A-ONLY', 'aa.pdf', 'application/pdf', '', 100, 'text', 'ok', '', ''],
      ['FILE-SHARED', 'shared.pdf', 'application/pdf', '', 100, 'text', 'ok', '', ''],
      ['FILE-GHOST', 'ghost.pdf', 'application/pdf', '', 100, 'text', 'ok', '', ''],
    ]);

    const dry = h.sandbox.dryRunPhase2ProfileSubmissions_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(dry.ambiguousCount, 2); // HIS-CONFLICT + FILE-SHARED
    assert.equal(dry.unresolvableCount, 2); // SUB-ORPHAN + FILE-GHOST
    assert.equal(dry.tabs.Profile_Submissions.resolvableCount, 3);

    const mig = h.sandbox.migratePhase2ProfileSubmissions_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(mig.Profile_Submissions, 3);
    assert.equal(mig.Profile_Stage_History, 1);
    assert.equal(mig.Resume_Text_Cache, 1);
    assert.deepEqual(mig.beforeCounts, mig.afterCounts);

    // Verify clean assignments and untouched existing columns/ambiguous/unresolvable rows
    const subs = h.sheets.get('Profile_Submissions')!;
    assert.equal(subs[1][3], 'Alice A');
    assert.equal(subs[1][25], 'COMP-A');
    assert.equal(subs[2][25], 'COMP-B');
    assert.equal(subs[3][25], 'COMP-A');
    assert.equal(subs[4][25] || '', ''); // SUB-ORPHAN untouched

    const hist = h.sheets.get('Profile_Stage_History')!;
    assert.equal(hist[1][10], 'COMP-A');
    assert.equal(hist[2][10] || '', ''); // HIS-CONFLICT untouched

    const cache = h.sheets.get('Resume_Text_Cache')!;
    assert.equal(cache[1][9], 'COMP-A');
    assert.equal(cache[2][9] || '', ''); // FILE-SHARED untouched
    assert.equal(cache[3][9] || '', ''); // FILE-GHOST untouched
  }

  // 2. Offers & Onboarding: cross-checks offerId, submissionId, requirementId, recruiterId; leaves orphan/conflicting untouched
  {
    const h = seedCommonBase();
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice A', '9001', 'a@test.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-B', 'REQ-B', 'USR-REC-B', 'Bob B', '9002', 'b@test.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune', 'COMP-B'],
    ]);
    h.sheets.set('Interviews', [
      h.sandbox.OO_HEADERS.INTERVIEWS.slice(0, 13),
      ['INT-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Round 1', '', '', '', 'Pending', 'Pending', '', '', ''],
      ['INT-CONF', 'SUB-A', 'REQ-B', '', 'Round 1', '', '', '', 'Pending', 'Pending', '', '', ''],
      ['INT-ORPH', 'SUB-MISSING', '', '', 'Round 1', '', '', '', 'Pending', 'Pending', '', '', ''],
    ]);
    h.sheets.set('Offers', [
      h.sandbox.OO_HEADERS.OFFERS.slice(0, 29),
      ['OFF-B', 'O-1', 'SUB-B', 'REQ-B', 'USR-REC-B', 1, 'Bob B', 'b@test.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', ''],
      ['OFF-ORPH', 'O-2', '', '', '', 1, 'Ghost', '', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', ''],
    ]);
    h.sheets.set('Offer_Audit_History', [
      h.sandbox.OO_HEADERS.OFFER_AUDIT.slice(0, 10),
      ['AUD-B', 'OFF-B', '', 1, 'offerStatus', 'Draft', 'Approved', '', '', ''],
      ['AUD-CONF', 'OFF-B', 'SUB-A', 1, 'offerStatus', 'Draft', 'Approved', '', '', ''],
    ]);
    h.sheets.set('Onboarding_Documents', [
      h.sandbox.OO_HEADERS.DOCUMENTS.slice(0, 17),
      ['DOC-B', 'OFF-B', 'SUB-B', 'USR-REC-B', 'Government ID proof', 'ID', 'Pending', '', '', '', '', '', '', '', '', '', ''],
    ]);
    h.sheets.set('Employee_Onboarding', [
      h.sandbox.OO_HEADERS.ONBOARDING.slice(0, 16),
      ['ONB-ORPH', 'OFF-ORPH', '', '', 'Ghost', '', '', '', '', '', '', 'Pending', '', '', '', ''],
    ]);

    const dry = h.sandbox.dryRunPhase2OffersOnboarding_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(dry.ambiguousCount, 2); // INT-CONF + AUD-CONF
    assert.equal(dry.unresolvableCount, 3); // INT-ORPH + OFF-ORPH + ONB-ORPH

    const mig = h.sandbox.migratePhase2OffersOnboarding_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(mig.Interviews, 1);
    assert.equal(mig.Offers, 1);
    assert.equal(mig.Offer_Audit_History, 1);
    assert.equal(mig.Onboarding_Documents, 1);
    assert.equal(mig.Employee_Onboarding, 0);
    assert.deepEqual(mig.beforeCounts, mig.afterCounts);

    assert.equal(h.sheets.get('Interviews')![1][13], 'COMP-A');
    assert.equal(h.sheets.get('Interviews')![2][13] || '', '');
    assert.equal(h.sheets.get('Interviews')![3][13] || '', '');
    assert.equal(h.sheets.get('Offers')![1][29], 'COMP-B');
    assert.equal(h.sheets.get('Offers')![2][29] || '', '');
    assert.equal(h.sheets.get('Offer_Audit_History')![1][10], 'COMP-B');
    assert.equal(h.sheets.get('Offer_Audit_History')![2][10] || '', '');
    assert.equal(h.sheets.get('Onboarding_Documents')![1][17], 'COMP-B');
    assert.equal(h.sheets.get('Employee_Onboarding')![1][16] || '', '');
  }

  // 3. Interview Automation: SUPER_ADMIN calendar meta & custom follow-up rules are unresolvable; clean records resolve; migratePhase2MultiTenant_ aborts without setting flag
  {
    const h = seedCommonBase();
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice A', '9001', 'a@test.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-B', 'REQ-B', 'USR-REC-B', 'Bob B', '9002', 'b@test.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune', 'COMP-B'],
    ]);
    h.sheets.set('Calendar_Connections_Meta', [
      h.sandbox.IA_HEADERS.CALENDAR_META.slice(0, 11),
      ['CAL-A', 'USR-REC-A', 'reca@alpha.com', 'google', 'reca@alpha.com', 'Rec A', 'connected', '', '', '', ''],
      ['CAL-SA', 'USR-ADMIN-01', 'jacoban335@gmail.com', 'google', 'jacoban335@gmail.com', 'Super', 'connected', '', '', '', ''],
    ]);
    h.sheets.set('Interview_Schedules', [
      h.sandbox.IA_HEADERS.SCHEDULES.slice(0, 30),
      ['SCH-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@test.com', '', 'R1', 1, '', '', 'Asia/Kolkata', 'google', '', '', '', '', '', '', '', '', 'Scheduled', '', '', 0, '', '', '', '', ''],
      ['SCH-ORPH', 'SUB-MISSING', '', '', 'Orphan', '', '', 'R1', 1, '', '', 'Asia/Kolkata', 'ics_email', '', '', '', '', '', '', '', '', 'Scheduled', '', '', 0, '', '', '', '', ''],
    ]);
    h.sheets.set('Followup_Schedules', [
      h.sandbox.IA_HEADERS.FOLLOWUP_RULES,
      ['RULE-PROFILE-SUB', 'Profile Submission', 0, 'email', 'true', 'Sub', 'Body', '', 'System Default', 'COMP-A'],
      ['RULE-CUSTOM-99', 'Offer', 0, 'email', 'true', 'Custom', 'Body', '', 'Admin', ''],
    ]);
    h.sheets.set('Candidate_Consents', [
      h.sandbox.IA_HEADERS.CONSENTS.slice(0, 9),
      ['SUB-A', 'a@test.com', '', 'true', 'false', '', '', 'portal', ''],
    ]);
    h.sheets.set('Followup_Conversations', [
      h.sandbox.IA_HEADERS.CONVERSATIONS.slice(0, 16),
      ['CONV-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@test.com', '', 'Offer', 'false', '', 'false', '', 'email', '', '', ''],
    ]);
    h.sheets.set('Communication_Logs', [
      h.sandbox.IA_HEADERS.COMM_LOGS.slice(0, 16),
      ['MSG-A', 'CONV-A', '', 'Offer', 'tk1', 'outbound', 'email', 'bot', 'TA360', 'a@test.com', 'S', 'B', 'sent', '', '', ''],
      ['MSG-CONF', 'CONV-A', 'SUB-B', 'Offer', 'tk2', 'outbound', 'email', 'bot', 'TA360', 'b@test.com', 'S', 'B', 'sent', '', '', ''],
    ]);

    const dry = h.sandbox.dryRunPhase2InterviewAutomation_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(dry.ambiguousCount, 1); // MSG-CONF
    assert.equal(dry.unresolvableCount, 3); // CAL-SA + SCH-ORPH + RULE-CUSTOM-99

    // End-to-end migratePhase2MultiTenant_ MUST abort because unresolved/ambiguous rows remain (and never guess!)
    assert.throws(
      () => h.sandbox.migratePhase2MultiTenant_({ confirmBackupCompleted: true }),
      (err: any) =>
        err &&
        err.trackerCode === 'INCOMPLETE_MIGRATION' &&
        err.message.includes('ambiguous ownership') &&
        err.message.includes('unresolvable ownership')
    );
    assert.equal(h.scriptProps.get('PHASE2_MIGRATION_COMPLETE'), undefined);

    // Clean records were accurately resolved; ambiguous/unresolvable records were NOT modified
    assert.equal(h.sheets.get('Calendar_Connections_Meta')![1][11], 'COMP-A');
    assert.equal(h.sheets.get('Calendar_Connections_Meta')![2][11] || '', '');
    assert.equal(h.sheets.get('Interview_Schedules')![1][30], 'COMP-A');
    assert.equal(h.sheets.get('Interview_Schedules')![2][30] || '', '');
    assert.equal(h.sheets.get('Followup_Schedules')![1][9], 'COMP-A');
    assert.equal(h.sheets.get('Followup_Schedules')![2][9] || '', '');
    assert.equal(h.sheets.get('Candidate_Consents')![1][9], 'COMP-A');
    assert.equal(h.sheets.get('Followup_Conversations')![1][16], 'COMP-A');
    assert.equal(h.sheets.get('Communication_Logs')![1][16], 'COMP-A');
    assert.equal(h.sheets.get('Communication_Logs')![2][16] || '', '');
  }
});

test('auditExistingCompanyIds_ passes on clean multi-company data and detects all conflict categories read-only', () => {
  // 1. Clean multi-company dataset across all 3 modules passes with zero findings
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [
      h.sandbox.TRACKER_HEADERS.COMPANIES,
      ['COMP-DEFAULT', 'Default', 'Active', '', '', '', '', '', ''],
      ['COMP-A', 'Alpha', 'Active', '', '', '', '', '', ''],
      ['COMP-B', 'Beta', 'Active', '', '', '', '', '', ''],
    ]);
    h.sheets.set('Tracker_Users', [
      h.sandbox.TRACKER_HEADERS.USERS,
      ['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', ''],
      ['USR-REC-B', 'Rec B', 'b@beta.com', 'Recruiter', 'Active', '', 'COMP-B', '', '', ''],
    ]);
    h.sheets.set('Requirements', [
      h.sandbox.TRACKER_HEADERS.REQUIREMENTS,
      ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A'],
      ['REQ-B', 'Beta Eng', 'Eng', 'Pune', 1, 'USR-REC-B', 'High', 'Open', '', '', 'Beta', '', '', '', 'Manual', 'COMP-B'],
    ]);
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', 'a.pdf', 'FILE-A', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-B', 'REQ-B', 'USR-REC-B', 'Bob', '9002', 'b@c.com', '5', 'Co', '10', '12', '30d', 'b.pdf', 'FILE-B', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune', 'COMP-B'],
    ]);
    h.sheets.set('Profile_Stage_History', [
      h.sandbox.PROFILE_HEADERS.STAGE_HISTORY,
      ['HIS-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Resume_Text_Cache', [
      h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE,
      ['FILE-A', 'a.pdf', 'application/pdf', '', 100, 'ok', 'ok', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Interviews', [
      h.sandbox.OO_HEADERS.INTERVIEWS,
      ['INT-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'R1', '', '', '', 'Pending', 'Pending', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Offers', [
      h.sandbox.OO_HEADERS.OFFERS,
      ['OFF-A', 'OFF-NUM-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 1, 'Alice', 'a@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', 'PDF-A', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Offer_Audit_History', [
      h.sandbox.OO_HEADERS.OFFER_AUDIT,
      ['AUD-A', 'OFF-A', 'SUB-A', 1, 'offerStatus', 'Draft', 'Approved', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Onboarding_Documents', [
      h.sandbox.OO_HEADERS.DOCUMENTS,
      ['DOC-A', 'OFF-A', 'SUB-A', 'USR-REC-A', 'Government ID proof', 'ID', 'Pending', '', 'DF-A', '', '', '', '', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Employee_Onboarding', [
      h.sandbox.OO_HEADERS.ONBOARDING,
      ['ONB-A', 'OFF-A', 'SUB-A', 'USR-REC-A', 'Alice', 'EMP-1', '', '', '', '', '', 'Pending', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Calendar_Connections_Meta', [
      h.sandbox.IA_HEADERS.CALENDAR_META,
      ['CAL-A', 'USR-REC-A', 'a@alpha.com', 'google', 'a@alpha.com', 'Rec A', 'connected', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Interview_Schedules', [
      h.sandbox.IA_HEADERS.SCHEDULES,
      ['SCH-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'R1', 1, '', '', 'Asia/Kolkata', 'google', '', '', '', '', 'EVT-A', '', 'meet', '', 'Scheduled', '', 'UID-A', 0, '', 'INT-A', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Followup_Schedules', [
      h.sandbox.IA_HEADERS.FOLLOWUP_RULES,
      ['RULE-A', 'Offer', 0, 'email', 'true', 'S', 'B', '', 'Admin', 'COMP-A'],
    ]);
    h.sheets.set('Candidate_Consents', [
      h.sandbox.IA_HEADERS.CONSENTS,
      ['SUB-A', 'a@c.com', '', 'true', 'false', '', '', 'portal', '', 'COMP-A'],
    ]);
    h.sheets.set('Followup_Conversations', [
      h.sandbox.IA_HEADERS.CONVERSATIONS,
      ['CONV-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'Offer', 'false', '', 'false', '', 'email', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Communication_Logs', [
      h.sandbox.IA_HEADERS.COMM_LOGS,
      ['MSG-A', 'CONV-A', 'SUB-A', 'Offer', 'TK-A', 'outbound', 'email', 'bot', 'TA360', 'a@c.com', 'S', 'B', 'sent', '', '', '', 'COMP-A'],
    ]);

    const cleanReport = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(cleanReport.readOnly, true);
    assert.equal(cleanReport.passed, true);
    assert.equal(cleanReport.summary.totalFindings, 0);
    assert.equal(cleanReport.summary.nonEmptyCompanyIdRows, 15);
  }

  // 2. Detects invalid companyId, parent-child mismatches, orphaned records, and cross-company duplicates WITHOUT mutating any cell
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [
      h.sandbox.TRACKER_HEADERS.COMPANIES,
      ['COMP-A', 'Alpha', 'Active', '', '', '', '', '', ''],
      ['COMP-B', 'Beta', 'Active', '', '', '', '', '', ''],
      ['comp-a', 'Alpha Lower Dup', 'Active', '', '', '', '', '', ''],
    ]);
    h.sheets.set('Tracker_Users', [
      h.sandbox.TRACKER_HEADERS.USERS,
      ['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', ''],
      ['USR-REC-B', 'Rec B', 'b@beta.com', 'Recruiter', 'Active', '', 'COMP-B', '', '', ''],
    ]);
    h.sheets.set('Requirements', [
      h.sandbox.TRACKER_HEADERS.REQUIREMENTS,
      ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A'],
      ['REQ-B', 'Beta Eng', 'Eng', 'Pune', 1, 'USR-REC-B', 'High', 'Open', '', '', 'Beta', '', '', '', 'Manual', 'COMP-B'],
    ]);
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', 'a.pdf', 'FILE-SHARED', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-MISMATCH', 'REQ-A', 'USR-REC-B', 'WrongCo', '9002', 'w@c.com', '5', 'Co', '10', '12', '30d', 'w.pdf', 'FILE-SHARED', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune', 'COMP-B'],
      ['SUB-INVALID', 'REQ-A', 'USR-REC-A', 'BadCo', '9003', 'i@c.com', '5', 'Co', '10', '12', '30d', 'i.pdf', 'FILE-I', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-GHOST'],
      ['SUB-ORPHAN', 'REQ-DELETED', 'USR-REC-A', 'Orphan', '9004', 'o@c.com', '5', 'Co', '10', '12', '30d', 'o.pdf', 'FILE-O', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-DUP', 'REQ-A', 'USR-REC-A', 'Dup1', '9005', 'd1@c.com', '5', 'Co', '10', '12', '30d', 'd1.pdf', 'FILE-D1', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-DUP', 'REQ-B', 'USR-REC-B', 'Dup2', '9006', 'd2@c.com', '5', 'Co', '10', '12', '30d', 'd2.pdf', 'FILE-D2', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Pune', 'COMP-B'],
    ]);
    h.sheets.set('Profile_Stage_History', [
      h.sandbox.PROFILE_HEADERS.STAGE_HISTORY,
      ['HIS-MISMATCH', 'SUB-A', 'REQ-A', 'USR-REC-A', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', '', 'COMP-B'],
    ]);
    h.sheets.set('Resume_Text_Cache', [
      h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE,
      ['FILE-NOT-LINKED', 'ghost.pdf', 'application/pdf', '', 100, 'ok', 'ok', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Offers', [
      h.sandbox.OO_HEADERS.OFFERS,
      ['OFF-A', 'SHARED-OFF-NUM', 'SUB-A', 'REQ-A', 'USR-REC-A', 1, 'Alice', 'a@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', '', 'COMP-A'],
      ['OFF-B', 'SHARED-OFF-NUM', 'SUB-DUP', 'REQ-B', 'USR-REC-B', 1, 'Bob', 'b@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', '', 'COMP-B'],
      ['OFF-BAD-PLACEHOLDER', 'O-BAD', 'SUB-A', 'REQ-A', 'USR-REC-A', 1, 'Bad', '', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', '', 'ALL'],
    ]);
    h.sheets.set('Offer_Audit_History', [
      h.sandbox.OO_HEADERS.OFFER_AUDIT,
      ['AUD-ORPHAN', 'OFF-MISSING', 'SUB-A', 1, 'offerStatus', 'Draft', 'Approved', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Onboarding_Documents', [
      h.sandbox.OO_HEADERS.DOCUMENTS,
      ['DOC-MISMATCH', 'OFF-A', 'SUB-A', 'USR-REC-A', 'Government ID proof', 'ID', 'Pending', '', '', '', '', '', '', '', '', '', '', 'COMP-B'],
    ]);
    h.sheets.set('Employee_Onboarding', [
      h.sandbox.OO_HEADERS.ONBOARDING,
      ['ONB-ORPHAN', 'OFF-MISSING', 'SUB-MISSING', 'USR-REC-A', 'Ghost', '', '', '', '', '', '', 'Pending', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Calendar_Connections_Meta', [
      h.sandbox.IA_HEADERS.CALENDAR_META,
      ['CAL-MISMATCH', 'USR-REC-A', 'a@alpha.com', 'google', 'a@alpha.com', 'Rec A', 'connected', '', '', '', '', 'COMP-B'],
      ['CAL-ORPHAN', 'USR-NOPE', 'nope@test.com', 'google', 'nope@test.com', 'Nope', 'connected', '', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Interview_Schedules', [
      h.sandbox.IA_HEADERS.SCHEDULES,
      ['SCH-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'R1', 1, '', '', 'Asia/Kolkata', 'google', '', '', '', '', '', '', '', '', 'Scheduled', '', 'SHARED-UID', 0, '', 'INT-MISSING', '', '', '', 'COMP-A'],
      ['SCH-B', 'SUB-MISMATCH', 'REQ-B', 'USR-REC-B', 'Bob', 'b@c.com', '', 'R1', 1, '', '', 'Asia/Kolkata', 'google', '', '', '', '', '', '', '', '', 'Scheduled', '', 'SHARED-UID', 0, '', '', '', '', '', 'COMP-B'],
    ]);
    h.sheets.set('Followup_Schedules', [
      h.sandbox.IA_HEADERS.FOLLOWUP_RULES,
      ['RULE-DUP', 'Offer', 0, 'email', 'true', 'S', 'B', '', 'Admin', 'COMP-A'],
      ['RULE-DUP', 'Offer', 0, 'email', 'true', 'S', 'B', '', 'Admin', 'COMP-B'],
    ]);
    h.sheets.set('Candidate_Consents', [
      h.sandbox.IA_HEADERS.CONSENTS,
      ['SUB-A', 'a@c.com', '', 'true', 'false', '', '', 'portal', '', 'COMP-B'],
    ]);
    h.sheets.set('Followup_Conversations', [
      h.sandbox.IA_HEADERS.CONVERSATIONS,
      ['CONV-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'Offer', 'false', '', 'false', '', 'email', '', '', '', 'COMP-B'],
    ]);
    h.sheets.set('Communication_Logs', [
      h.sandbox.IA_HEADERS.COMM_LOGS,
      ['MSG-ORPHAN', 'CONV-MISSING', 'SUB-A', 'Offer', '', 'outbound', 'email', 'bot', 'TA360', 'a@c.com', 'S', 'B', 'sent', '', '', '', 'COMP-A'],
    ]);

    const beforeSheets = JSON.stringify(Array.from(h.sheets.entries()));
    const beforeProps = JSON.stringify(Array.from(h.scriptProps.entries()));

    const report = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());

    // Strict zero-mutation verification
    assert.equal(JSON.stringify(Array.from(h.sheets.entries())), beforeSheets);
    assert.equal(JSON.stringify(Array.from(h.scriptProps.entries())), beforeProps);
    assert.equal(report.readOnly, true);
    assert.equal(report.passed, false);

    // Every conflict category detected with exact sheet, row, and recordId
    assert.ok(report.byCategory.INVALID_COMPANY_ID.some((f: any) => f.sheetName === 'Profile_Submissions' && f.rowNumber === 4 && f.recordId === 'SUB-INVALID' && f.companyId === 'COMP-GHOST'));
    assert.ok(report.byCategory.INVALID_COMPANY_ID.some((f: any) => f.sheetName === 'Offers' && f.rowNumber === 4 && f.recordId === 'OFF-BAD-PLACEHOLDER' && f.companyId === 'ALL'));

    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Profile_Submissions' && f.rowNumber === 3 && f.recordId === 'SUB-MISMATCH'));
    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Profile_Stage_History' && f.rowNumber === 2 && f.recordId === 'HIS-MISMATCH'));
    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Onboarding_Documents' && f.rowNumber === 2 && f.recordId === 'DOC-MISMATCH'));
    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Calendar_Connections_Meta' && f.rowNumber === 2 && f.recordId === 'CAL-MISMATCH'));
    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Candidate_Consents' && f.rowNumber === 2 && f.recordId === 'SUB-A'));
    assert.ok(report.byCategory.PARENT_CHILD_MISMATCH.some((f: any) => f.sheetName === 'Followup_Conversations' && f.rowNumber === 2 && f.recordId === 'CONV-A'));

    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Profile_Submissions' && f.rowNumber === 5 && f.recordId === 'SUB-ORPHAN'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Resume_Text_Cache' && f.rowNumber === 2 && f.recordId === 'FILE-NOT-LINKED'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Offer_Audit_History' && f.rowNumber === 2 && f.recordId === 'AUD-ORPHAN'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Employee_Onboarding' && f.rowNumber === 2 && f.recordId === 'ONB-ORPHAN'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Calendar_Connections_Meta' && f.rowNumber === 3 && f.recordId === 'CAL-ORPHAN'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Interview_Schedules' && f.rowNumber === 2 && f.recordId === 'SCH-A'));
    assert.ok(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Communication_Logs' && f.rowNumber === 2 && f.recordId === 'MSG-ORPHAN'));

    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Tracker_Companies' && f.recordId === 'comp-a'));
    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Profile_Submissions' && f.reason.includes('resumeFileId="FILE-SHARED"')));
    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Profile_Submissions' && f.reason.includes('submissionId="SUB-DUP"')));
    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Offers' && f.reason.includes('offerNumber="SHARED-OFF-NUM"')));
    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Interview_Schedules' && f.reason.includes('icsUid="SHARED-UID"')));
    assert.ok(report.byCategory.DUPLICATE_ID_CROSS_COMPANY.some((f: any) => f.sheetName === 'Followup_Schedules' && f.reason.includes('ruleId="RULE-DUP"')));
  }
});

test('auditExistingCompanyIds_ warns on missing sheets/headers, catches blank/malformed records, skips unmapped checks, and stays strictly read-only', () => {
  // 1. Missing sheets & empty Tracker_Companies must NOT produce a false clean result
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [h.sandbox.TRACKER_HEADERS.COMPANIES]); // empty registry
    // Intentionally leave all 14 module tabs absent except empty Offers
    h.sheets.set('Offers', []); // zero rows -> MISSING_HEADER

    const report = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(report.passed, false);
    assert.ok(report.missingSheets.includes('Profile_Submissions'));
    assert.ok(report.missingSheets.includes('Interview_Schedules'));
    assert.ok(report.summary.missingSheetsCount >= 13);
    assert.ok(report.warnings.some((w: any) => w.category === 'MISSING_COMPANY_REGISTRY'));
    assert.ok(report.warnings.some((w: any) => w.category === 'MISSING_SHEET' && w.sheetName === 'Profile_Submissions'));
    assert.ok(report.warnings.some((w: any) => w.category === 'MISSING_HEADER' && w.sheetName === 'Offers'));
  }

  // 2. Missing columns, blank companyId rows, whitespace companyId, malformed IDs, skipped unmapped checks, and strict read-only spies
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [
      h.sandbox.TRACKER_HEADERS.COMPANIES,
      ['COMP-A', 'Alpha', 'Active', '', '', '', '', '', ''],
    ]);
    h.sheets.set('Tracker_Users', [
      h.sandbox.TRACKER_HEADERS.USERS,
      ['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', ''],
    ]);
    h.sheets.set('Requirements', [
      h.sandbox.TRACKER_HEADERS.REQUIREMENTS,
      ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A'],
      ['REQ-BLANK', 'Unmigrated Req', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', ''],
    ]);

    // Profile_Submissions with complete headers, plus valid row, blank companyId row, whitespace companyId row, padded companyId, padded ID, and blank primary ID
    h.sheets.set('Profile_Submissions', [
      h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
      ['SUB-VALID-A', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['SUB-BLANK-COMP', 'REQ-A', 'USR-REC-A', 'BlankComp', '9002', 'b@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', ''],
      ['SUB-WS-ONLY', 'REQ-A', 'USR-REC-A', 'WsOnly', '9003', 'w@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', '   '],
      ['SUB-PAD-COMP', 'REQ-A', 'USR-REC-A', 'PaddedComp', '9004', 'p@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', ' COMP-A '],
      [' SUB-PAD-ID ', 'REQ-A', 'USR-REC-A', 'PaddedId', '9005', 'pi@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
      ['', 'REQ-A', 'USR-REC-A', 'NoPrimaryId', '9006', 'noid@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A'],
    ]);

    // Offers missing trailing 'companyId' header (29 headers) even though data row has a value at index 29 — must NOT read index 29!
    h.sheets.set('Offers', [
      h.sandbox.OO_HEADERS.OFFERS.slice(0, 29),
      ['OFF-NO-HDR', 'O-1', 'SUB-VALID-A', 'REQ-A', 'USR-REC-A', 1, 'Alice', 'a@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', '', 'COMP-GHOST-IGNORED'],
    ]);

    // Missing 'submissionId' header on Profile_Stage_History (replaced with 'wrongSubmissionCol') -> must skip submissionId link rather than reading wrong col, while still checking mapped requirementId & recruiterId
    const badHistHeaders = [...h.sandbox.PROFILE_HEADERS.STAGE_HISTORY];
    badHistHeaders[1] = 'wrongSubmissionCol';
    h.sheets.set('Profile_Stage_History', [
      badHistHeaders,
      ['HIS-BLANK-PARENT', 'SUB-NONEXISTENT-IGNORED', 'REQ-BLANK', 'USR-GHOST', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', '', 'COMP-A'],
    ]);
    h.sheets.set('Resume_Text_Cache', [h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE]);
    h.sheets.set('Interviews', [h.sandbox.OO_HEADERS.INTERVIEWS]);
    h.sheets.set('Offer_Audit_History', [h.sandbox.OO_HEADERS.OFFER_AUDIT]);
    h.sheets.set('Onboarding_Documents', [h.sandbox.OO_HEADERS.DOCUMENTS]);
    h.sheets.set('Employee_Onboarding', [h.sandbox.OO_HEADERS.ONBOARDING]);
    h.sheets.set('Calendar_Connections_Meta', [h.sandbox.IA_HEADERS.CALENDAR_META]);
    h.sheets.set('Interview_Schedules', [h.sandbox.IA_HEADERS.SCHEDULES]);
    h.sheets.set('Followup_Schedules', [h.sandbox.IA_HEADERS.FOLLOWUP_RULES]);
    h.sheets.set('Candidate_Consents', [h.sandbox.IA_HEADERS.CONSENTS]);
    h.sheets.set('Followup_Conversations', [h.sandbox.IA_HEADERS.CONVERSATIONS]);
    h.sheets.set('Communication_Logs', [h.sandbox.IA_HEADERS.COMM_LOGS]);

    // Spy on DriveApp & PropertiesService to guarantee strictly zero reads/writes of Drive and zero writes of Script Properties
    let driveCalled = false;
    let propWriteCalled = false;
    h.sandbox.DriveApp = {
      getFileById: () => {
        driveCalled = true;
        throw new Error('DriveApp should not be called');
      },
      getFolderById: () => {
        driveCalled = true;
        throw new Error('DriveApp should not be called');
      },
    };
    const origPropsService = h.sandbox.PropertiesService;
    h.sandbox.PropertiesService = {
      getScriptProperties: () => ({
        getProperty: (k: string) => origPropsService.getScriptProperties().getProperty(k),
        getProperties: () => origPropsService.getScriptProperties().getProperties(),
        setProperty: () => {
          propWriteCalled = true;
          throw new Error('setProperty must not be called');
        },
        deleteProperty: () => {
          propWriteCalled = true;
          throw new Error('deleteProperty must not be called');
        },
      }),
    };

    const beforeSheets = JSON.stringify(Array.from(h.sheets.entries()));
    const report = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    const afterSheets = JSON.stringify(Array.from(h.sheets.entries()));

    assert.equal(driveCalled, false);
    assert.equal(propWriteCalled, false);
    assert.equal(afterSheets, beforeSheets);
    assert.equal(report.readOnly, true);
    assert.equal(report.passed, false);

    // Offers missing companyId header -> warned & skipped, NEVER read col 29 ('COMP-GHOST-IGNORED') as invalid companyId
    assert.ok(report.warnings.some((w: any) => w.category === 'MISSING_COLUMN' && w.sheetName === 'Offers'));
    assert.ok(report.warnings.some((w: any) => w.category === 'SKIPPED_RELATIONSHIP_CHECK' && w.sheetName === 'Offers'));
    assert.equal(report.findings.some((f: any) => f.sheetName === 'Offers'), false);

    // Profile_Stage_History missing 'submissionId' header -> warned & submissionId link skipped, NEVER flagged ORPHANED_RECORD from wrongSubmissionCol
    assert.ok(report.warnings.some((w: any) => w.category === 'MISSING_COLUMN' && w.sheetName === 'Profile_Stage_History'));
    assert.ok(report.warnings.some((w: any) => w.category === 'SKIPPED_RELATIONSHIP_CHECK' && w.sheetName === 'Profile_Stage_History' && w.message.includes('submissionId')));
    assert.equal(report.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Profile_Stage_History'), false);

    // Blank companyId rows counted and warned (never silently skipped)
    assert.ok(report.blankCompanyIdRecords.some((b: any) => b.sheetName === 'Profile_Submissions' && b.recordId === 'SUB-BLANK-COMP'));
    assert.ok(report.warnings.some((w: any) => w.category === 'BLANK_COMPANY_ID' && w.recordId === 'SUB-BLANK-COMP'));
    assert.ok(report.warnings.some((w: any) => w.category === 'BLANK_COMPANY_ID' && w.recordId === 'REQ-BLANK'));

    // Whitespace-only & padded companyId values caught as INVALID_COMPANY_ID
    assert.ok(report.byCategory.INVALID_COMPANY_ID.some((f: any) => f.recordId === 'SUB-WS-ONLY' && f.rowNumber === 4));
    assert.ok(report.byCategory.INVALID_COMPANY_ID.some((f: any) => f.recordId === 'SUB-PAD-COMP' && f.rowNumber === 5));

    // Malformed records: missing primary ID row (row 7) and padded primary ID (row 6) NOT silently skipped
    assert.ok(report.byCategory.MALFORMED_RECORD.some((f: any) => f.sheetName === 'Profile_Submissions' && f.rowNumber === 7 && f.recordId === '(blank)'));
    assert.ok(report.byCategory.MALFORMED_RECORD.some((f: any) => f.sheetName === 'Profile_Submissions' && f.rowNumber === 6 && f.recordId === 'SUB-PAD-ID'));

    // Mapped requirementId & recruiterId on Profile_Stage_History still evaluated
    assert.ok(report.warnings.some((w: any) => w.category === 'UNVERIFIED_PARENT_COMPANY_ID' && w.recordId === 'HIS-BLANK-PARENT'));
    assert.ok(report.warnings.some((w: any) => w.category === 'UNRESOLVED_RECRUITER' && w.recordId === 'HIS-BLANK-PARENT'));
  }
});

test('auditExistingCompanyIds_ uses header-name mapping across inserted, reordered, and duplicated headers', () => {
  // Helper to permute / insert columns for a sheet row set by target header layout
  function remapSheet(origHeaders: string[], origRows: any[][], newHeaders: string[], extraColValues: Record<number, any> = {}) {
    const out: any[][] = [newHeaders];
    for (const r of origRows) {
      const mapped = newHeaders.map((hdr, colIdx) => {
        if (Object.prototype.hasOwnProperty.call(extraColValues, colIdx)) {
          return extraColValues[colIdx];
        }
        const origIdx = origHeaders.indexOf(hdr);
        return origIdx >= 0 ? r[origIdx] : '';
      });
      out.push(mapped);
    }
    return out;
  }

  // 1. Manually inserted columns (including blank unheadered column) + reordered columns on clean dataset PASS without false errors
  {
    const h = createPhase2Harness();
    // Reorder Tracker_Companies so companyId is col 3 instead of col 0
    const compReordered = ['companyName', 'status', 'primaryAdminEmail', 'companyId', 'domain', 'notes', 'createdAt', 'updatedAt', 'createdBy'];
    h.sheets.set(
      'Tracker_Companies',
      remapSheet(h.sandbox.TRACKER_HEADERS.COMPANIES, [['COMP-A', 'Alpha', 'Active', '', '', '', '', '', '']], compReordered)
    );

    // Insert extra column & move companyId to front on Tracker_Users
    const userInserted = ['manualAuditCol', 'companyId', 'role', 'email', ...h.sandbox.TRACKER_HEADERS.USERS.filter((x: string) => !['companyId', 'role', 'email'].includes(x))];
    h.sheets.set(
      'Tracker_Users',
      remapSheet(h.sandbox.TRACKER_HEADERS.USERS, [['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', '']], userInserted, { 0: 'NOISE_USER_VAL' })
    );

    // Insert blank column at col 1 and move companyId before jobTitle on Requirements
    const reqInserted = ['requirementId', '', 'companyId', ...h.sandbox.TRACKER_HEADERS.REQUIREMENTS.filter((x: string) => !['requirementId', 'companyId'].includes(x))];
    h.sheets.set(
      'Requirements',
      remapSheet(h.sandbox.TRACKER_HEADERS.REQUIREMENTS, [['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A']], reqInserted, { 1: 'BLANK_HDR_NOISE' })
    );

    // Reorder & insert custom columns on Profile_Submissions (put noise at col 0, companyId at col 2, resumeFileId at col 4, submissionId near end)
    const subReordered = [
      'customInsertedStart',
      'candidateName',
      'companyId',
      'recruiterId',
      'resumeFileId',
      'requirementId',
      ...h.sandbox.PROFILE_HEADERS.SUBMISSIONS.filter(
        (x: string) => !['candidateName', 'companyId', 'recruiterId', 'resumeFileId', 'requirementId', 'submissionId'].includes(x)
      ),
      'submissionId',
    ];
    h.sheets.set(
      'Profile_Submissions',
      remapSheet(
        h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
        [['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', 'a.pdf', 'FILE-A', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A']],
        subReordered,
        { 0: 'WRONG_COL_COMP_B' }
      )
    );

    // Reorder Offers & Interview_Schedules & Resume_Text_Cache
    const cacheReordered = ['companyId', 'extraReviewer', ...h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE.filter((x: string) => x !== 'companyId')];
    h.sheets.set(
      'Resume_Text_Cache',
      remapSheet(h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE, [['FILE-A', 'a.pdf', 'application/pdf', '', 100, 'ok', 'ok', '', '', 'COMP-A']], cacheReordered, { 1: 'NOISE' })
    );
    const offReordered = ['companyId', 'pdfFileId', 'offerNumber', 'submissionId', 'requirementId', 'recruiterId', ...h.sandbox.OO_HEADERS.OFFERS.filter((x: string) => !['companyId', 'pdfFileId', 'offerNumber', 'submissionId', 'requirementId', 'recruiterId'].includes(x))];
    h.sheets.set(
      'Offers',
      remapSheet(
        h.sandbox.OO_HEADERS.OFFERS,
        [['OFF-A', 'OFF-NUM-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 1, 'Alice', 'a@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', 'PDF-A', '', '', '', '', 'COMP-A']],
        offReordered
      )
    );
    const schReordered = ['customTag', 'companyId', 'linkedInterviewId', 'submissionId', 'requirementId', 'recruiterId', ...h.sandbox.IA_HEADERS.SCHEDULES.filter((x: string) => !['companyId', 'linkedInterviewId', 'submissionId', 'requirementId', 'recruiterId'].includes(x))];
    h.sheets.set(
      'Interview_Schedules',
      remapSheet(
        h.sandbox.IA_HEADERS.SCHEDULES,
        [['SCH-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'R1', 1, '', '', 'Asia/Kolkata', 'google', '', '', '', '', 'EVT-A', '', 'meet', '', 'Scheduled', '', 'UID-A', 0, '', 'INT-A', '', '', '', 'COMP-A']],
        schReordered,
        { 0: 'NOISE_TAG' }
      )
    );

    h.sheets.set('Profile_Stage_History', [h.sandbox.PROFILE_HEADERS.STAGE_HISTORY, ['HIS-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', '', 'COMP-A']]);
    h.sheets.set('Interviews', [h.sandbox.OO_HEADERS.INTERVIEWS, ['INT-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'R1', '', '', '', 'Pending', 'Pending', '', '', '', 'COMP-A']]);
    h.sheets.set('Offer_Audit_History', [h.sandbox.OO_HEADERS.OFFER_AUDIT, ['AUD-A', 'OFF-A', 'SUB-A', 1, 'offerStatus', 'Draft', 'Approved', '', '', '', 'COMP-A']]);
    h.sheets.set('Onboarding_Documents', [h.sandbox.OO_HEADERS.DOCUMENTS, ['DOC-A', 'OFF-A', 'SUB-A', 'USR-REC-A', 'Government ID proof', 'ID', 'Pending', '', 'DF-A', '', '', '', '', '', '', '', '', 'COMP-A']]);
    h.sheets.set('Employee_Onboarding', [h.sandbox.OO_HEADERS.ONBOARDING, ['ONB-A', 'OFF-A', 'SUB-A', 'USR-REC-A', 'Alice', 'EMP-1', '', '', '', '', '', 'Pending', '', '', '', '', 'COMP-A']]);
    h.sheets.set('Calendar_Connections_Meta', [h.sandbox.IA_HEADERS.CALENDAR_META, ['CAL-A', 'USR-REC-A', 'a@alpha.com', 'google', 'a@alpha.com', 'Rec A', 'connected', '', '', '', '', 'COMP-A']]);
    h.sheets.set('Followup_Schedules', [h.sandbox.IA_HEADERS.FOLLOWUP_RULES, ['RULE-A', 'Offer', 0, 'email', 'true', 'S', 'B', '', 'Admin', 'COMP-A']]);
    h.sheets.set('Candidate_Consents', [h.sandbox.IA_HEADERS.CONSENTS, ['SUB-A', 'a@c.com', '', 'true', 'false', '', '', 'portal', '', 'COMP-A']]);
    h.sheets.set('Followup_Conversations', [h.sandbox.IA_HEADERS.CONVERSATIONS, ['CONV-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', 'a@c.com', '', 'Offer', 'false', '', 'false', '', 'email', '', '', '', 'COMP-A']]);
    h.sheets.set('Communication_Logs', [h.sandbox.IA_HEADERS.COMM_LOGS, ['MSG-A', 'CONV-A', 'SUB-A', 'Offer', 'TK-A', 'outbound', 'email', 'bot', 'TA360', 'a@c.com', 'S', 'B', 'sent', '', '', '', 'COMP-A']]);

    const cleanReport = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(cleanReport.passed, true);
    assert.equal(cleanReport.summary.totalFindings, 0);
    assert.equal(cleanReport.summary.warningsCount, 0);
    assert.ok(cleanReport.columnLayout.sheetsWithInsertedColumns.some((s: any) => s.sheetName === 'Profile_Submissions'));
    assert.ok(cleanReport.columnLayout.sheetsWithReorderedColumns.some((s: any) => s.sheetName === 'Offers'));
  }

  // 2. Real conflicts in shifted/reordered columns ARE accurately detected
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [h.sandbox.TRACKER_HEADERS.COMPANIES, ['COMP-A', 'Alpha', 'Active', '', '', '', '', '', ''], ['COMP-B', 'Beta', 'Active', '', '', '', '', '', '']]);
    h.sheets.set('Tracker_Users', [h.sandbox.TRACKER_HEADERS.USERS, ['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', '']]);
    h.sheets.set('Requirements', [h.sandbox.TRACKER_HEADERS.REQUIREMENTS, ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A']]);

    // Shift Profile_Submissions right with inserted custom col and move companyId to index 1
    const shiftedSubHeaders = ['customPad', 'companyId', ...h.sandbox.PROFILE_HEADERS.SUBMISSIONS.filter((x: string) => x !== 'companyId')];
    h.sheets.set(
      'Profile_Submissions',
      remapSheet(
        h.sandbox.PROFILE_HEADERS.SUBMISSIONS,
        [['SUB-SHIFTED-MISMATCH', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-B']],
        shiftedSubHeaders,
        { 0: 'IGNORED_COL_0' }
      )
    );
    h.sheets.set('Profile_Stage_History', [h.sandbox.PROFILE_HEADERS.STAGE_HISTORY]);
    h.sheets.set('Resume_Text_Cache', [h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE]);
    h.sheets.set('Interviews', [h.sandbox.OO_HEADERS.INTERVIEWS]);
    h.sheets.set('Offers', [h.sandbox.OO_HEADERS.OFFERS]);
    h.sheets.set('Offer_Audit_History', [h.sandbox.OO_HEADERS.OFFER_AUDIT]);
    h.sheets.set('Onboarding_Documents', [h.sandbox.OO_HEADERS.DOCUMENTS]);
    h.sheets.set('Employee_Onboarding', [h.sandbox.OO_HEADERS.ONBOARDING]);
    h.sheets.set('Calendar_Connections_Meta', [h.sandbox.IA_HEADERS.CALENDAR_META]);
    h.sheets.set('Interview_Schedules', [h.sandbox.IA_HEADERS.SCHEDULES]);
    h.sheets.set('Followup_Schedules', [h.sandbox.IA_HEADERS.FOLLOWUP_RULES]);
    h.sheets.set('Candidate_Consents', [h.sandbox.IA_HEADERS.CONSENTS]);
    h.sheets.set('Followup_Conversations', [h.sandbox.IA_HEADERS.CONVERSATIONS]);
    h.sheets.set('Communication_Logs', [h.sandbox.IA_HEADERS.COMM_LOGS]);

    const conflictReport = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(conflictReport.passed, false);
    assert.ok(
      conflictReport.byCategory.PARENT_CHILD_MISMATCH.some(
        (f: any) => f.sheetName === 'Profile_Submissions' && f.recordId === 'SUB-SHIFTED-MISMATCH' && f.companyId === 'COMP-B'
      )
    );
  }

  // 3. Duplicated required headers & missing foreign-key headers warn explicitly, skip affected checks, never interpret wrong columns, and never return clean
  {
    const h = createPhase2Harness();
    h.sheets.set('Tracker_Companies', [h.sandbox.TRACKER_HEADERS.COMPANIES, ['COMP-A', 'Alpha', 'Active', '', '', '', '', '', '']]);
    h.sheets.set('Tracker_Users', [h.sandbox.TRACKER_HEADERS.USERS, ['USR-REC-A', 'Rec A', 'a@alpha.com', 'Recruiter', 'Active', '', 'COMP-A', '', '', '']]);
    h.sheets.set('Requirements', [h.sandbox.TRACKER_HEADERS.REQUIREMENTS, ['REQ-A', 'Alpha Eng', 'Eng', 'Mumbai', 1, 'USR-REC-A', 'High', 'Open', '', '', 'Alpha', '', '', '', 'Manual', 'COMP-A']]);

    // Duplicate 'submissionId' header in Profile_Submissions -> primary ID ambiguous; child links referencing Profile_Submissions MUST skip instead of false ORPHANED_RECORD
    const dupSubHeaders = [...h.sandbox.PROFILE_HEADERS.SUBMISSIONS, 'submissionId'];
    h.sheets.set('Profile_Submissions', [
      dupSubHeaders,
      ['SUB-A', 'REQ-A', 'USR-REC-A', 'Alice', '9001', 'a@c.com', '5', 'Co', '10', '12', '30d', '', '', '', '', 'Pending', 'Pending', 'Pending', 'Pending', '', '', '', '', '', 'Mumbai', 'COMP-A', 'SUB-DUP-HDR-VAL'],
    ]);

    // Duplicate 'companyId' (case-variant 'CompanyId' appended) on Offers -> companyId ambiguous; must skip Offers companyId validation and emit DUPLICATE_HEADER + SKIPPED_RELATIONSHIP_CHECK
    const dupOfferHeaders = [...h.sandbox.OO_HEADERS.OFFERS, 'CompanyId'];
    h.sheets.set('Offers', [
      dupOfferHeaders,
      ['OFF-A', 'O-1', 'SUB-A', 'REQ-A', 'USR-REC-A', 1, 'Alice', 'a@c.com', '', '', '', '', 'Full-Time', '', '', '', 'Draft', 'Awaiting Response', '', '', '', '', '', '', '', '', '', '', '', 'BAD_IGNORED', 'COMP-A'],
    ]);

    // Missing 'offerId' header on Onboarding_Documents (renamed to 'unrelatedCol') -> must skip Offers link instead of reading 'NOT-AN-OFFER-ID' as offerId ORPHANED_RECORD
    const docMissingOfferHeaders = [...h.sandbox.OO_HEADERS.DOCUMENTS];
    docMissingOfferHeaders[1] = 'unrelatedCol';
    h.sheets.set('Onboarding_Documents', [
      docMissingOfferHeaders,
      ['DOC-A', 'NOT-AN-OFFER-ID', 'SUB-A', 'USR-REC-A', 'Government ID proof', 'ID', 'Pending', '', 'DF-A', '', '', '', '', '', '', '', '', 'COMP-A'],
    ]);

    // Exact duplicate 'companyId' on Followup_Schedules -> must NOT pick first column 'BAD_COMP_SHOULD_IGNORE'
    const dupRuleHeaders = [...h.sandbox.IA_HEADERS.FOLLOWUP_RULES, 'companyId'];
    h.sheets.set('Followup_Schedules', [
      dupRuleHeaders,
      ['RULE-A', 'Offer', 0, 'email', 'true', 'S', 'B', '', 'Admin', 'BAD_COMP_SHOULD_IGNORE', 'COMP-A'],
    ]);

    // Non-empty sheet with blank row 1 header -> MISSING_HEADER
    h.sheets.set('Followup_Conversations', [
      ['', '', ''],
      ['CONV-NO-HDR', 'SUB-A', 'COMP-A'],
    ]);

    h.sheets.set('Profile_Stage_History', [h.sandbox.PROFILE_HEADERS.STAGE_HISTORY, ['HIS-A', 'SUB-A', 'REQ-A', 'USR-REC-A', 'shortlistStatus', 'Pending', 'Shortlisted', '', '', '', 'COMP-A']]);
    h.sheets.set('Resume_Text_Cache', [h.sandbox.PROFILE_HEADERS.RESUME_TEXT_CACHE]);
    h.sheets.set('Interviews', [h.sandbox.OO_HEADERS.INTERVIEWS]);
    h.sheets.set('Offer_Audit_History', [h.sandbox.OO_HEADERS.OFFER_AUDIT]);
    h.sheets.set('Employee_Onboarding', [h.sandbox.OO_HEADERS.ONBOARDING]);
    h.sheets.set('Calendar_Connections_Meta', [h.sandbox.IA_HEADERS.CALENDAR_META]);
    h.sheets.set('Interview_Schedules', [h.sandbox.IA_HEADERS.SCHEDULES]);
    h.sheets.set('Candidate_Consents', [h.sandbox.IA_HEADERS.CONSENTS]);
    h.sheets.set('Communication_Logs', [h.sandbox.IA_HEADERS.COMM_LOGS]);

    const beforeSheets = JSON.stringify(Array.from(h.sheets.entries()));
    const dupReport = h.sandbox.auditExistingCompanyIds_(h.sandbox.getTrackerSpreadsheet_());
    assert.equal(JSON.stringify(Array.from(h.sheets.entries())), beforeSheets);
    assert.equal(dupReport.readOnly, true);
    assert.equal(dupReport.passed, false);

    // Explicit DUPLICATE_HEADER warnings for Profile_Submissions, Offers, and Followup_Schedules
    assert.ok(dupReport.warnings.some((w: any) => w.category === 'DUPLICATE_HEADER' && w.sheetName === 'Profile_Submissions' && w.message.includes('submissionId')));
    assert.ok(dupReport.warnings.some((w: any) => w.category === 'DUPLICATE_HEADER' && w.sheetName === 'Offers' && w.message.includes('companyId')));
    assert.ok(dupReport.warnings.some((w: any) => w.category === 'DUPLICATE_HEADER' && w.sheetName === 'Followup_Schedules' && w.message.includes('companyId')));
    assert.ok(dupReport.summary.duplicateHeadersCount >= 3);

    // Ambiguous/missing columns were NEVER interpreted as valid/invalid data
    assert.equal(dupReport.byCategory.INVALID_COMPANY_ID.length, 0);
    assert.equal(dupReport.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Profile_Stage_History'), false);
    assert.equal(dupReport.byCategory.ORPHANED_RECORD.some((f: any) => f.sheetName === 'Onboarding_Documents'), false);

    // Skipped relationship checks explicitly reported
    assert.ok(dupReport.skippedChecks.some((s: any) => s.sheetName === 'Profile_Stage_History' && s.check.includes('Profile_Submissions')));
    assert.ok(dupReport.skippedChecks.some((s: any) => s.sheetName === 'Onboarding_Documents' && s.check.includes('offerId')));
    assert.ok(dupReport.skippedChecks.some((s: any) => s.sheetName === 'Offers' && s.check === 'companyIdAndOwnershipAudit'));
    assert.ok(dupReport.skippedChecks.some((s: any) => s.sheetName === 'Followup_Schedules' && s.check === 'companyIdAndOwnershipAudit'));

    // Blank header row on non-empty Followup_Conversations flagged as MISSING_HEADER
    assert.ok(dupReport.warnings.some((w: any) => w.category === 'MISSING_HEADER' && w.sheetName === 'Followup_Conversations'));
  }
});




