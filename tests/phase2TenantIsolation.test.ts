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

  // Create company-level Admins/Managers and Recruiters for Alpha & Beta
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-ADM-A', name: 'Alpha Manager', email: 'mgr@alpha.com', role: 'Admin', companyId: 'COMP-A' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-REC-A', name: 'Alpha Recruiter', email: 'rec@alpha.com', role: 'Recruiter', companyId: 'COMP-A' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-ADM-B', name: 'Beta Manager', email: 'mgr@beta.com', role: 'Admin', companyId: 'COMP-B' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: { userId: 'USR-REC-B', name: 'Beta Recruiter', email: 'rec@beta.com', role: 'Recruiter', companyId: 'COMP-B' },
  });

  const alphaMgrToken = h.loginViaOtp('mgr@alpha.com');
  const alphaRecToken = h.loginViaOtp('rec@alpha.com');
  const betaMgrToken = h.loginViaOtp('mgr@beta.com');
  const betaRecToken = h.loginViaOtp('rec@beta.com');

  // Gate holds BEFORE Phase 2 migration completes
  assert.equal(h.callAction('tracker.profile.list', { token: alphaMgrToken }).code, 'PHASE2_MIGRATION_PENDING');
  assert.equal(h.callAction('tracker.offer.getWorkspace', { token: superToken }).code, 'PHASE2_MIGRATION_PENDING');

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
