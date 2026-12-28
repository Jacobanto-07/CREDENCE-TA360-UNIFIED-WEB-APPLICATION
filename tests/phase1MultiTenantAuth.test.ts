import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  ALL_TRACKER_ROLES,
  checkPhase1ExpressTenantGate,
  verifyTrackerSessionWithEndpoint,
} from '../src/server/trackerSession';

function createPhase1Harness(options?: { seedLegacyRows?: boolean; extraProperties?: Record<string, string> }) {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string }> = [];
  const driveCopies: Array<{ sourceId: string; copyName: string; copyId: string }> = [];
  const logs: string[] = [];

  scriptProps.set('AUTH_HMAC_SECRET', 'phase1-test-hmac-secret-32chars-minimum');
  scriptProps.set('SUPER_ADMIN_EMAIL', 'jacoban335@gmail.com');
  if (options?.extraProperties) {
    for (const [k, v] of Object.entries(options.extraProperties)) {
      scriptProps.set(k, v);
    }
  }

  if (options?.seedLegacyRows) {
    sheets.set('Tracker_Users', [
      ['User ID', 'Name', 'Email', 'Role', 'Status', 'Created At'],
      ['USR-ADMIN-01', 'Jacob Admin', 'jacoban335@gmail.com', 'Admin', 'Active', '2026-01-01T00:00:00.000Z'],
      ['USR-REC-01', 'Legacy Recruiter', 'recruiter@default.com', 'Recruiter', 'Active', '2026-01-01T00:00:00.000Z'],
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
        'REQ-LEGACY-1',
        'Senior Backend Engineer',
        'Engineering',
        'Bengaluru',
        2,
        'USR-REC-01',
        'High',
        'Open',
        '2026-01-05T00:00:00.000Z',
        '2026-01-05T00:00:00.000Z',
        'Acme Client',
        '5+ yrs',
        'Node.js, TypeScript',
        'Legacy JD text',
        'Manual',
      ],
    ]);
    sheets.set('Daily_Targets', [
      ['targetId', 'targetDate', 'recruiterId', 'requirementId', 'dailyTarget', 'updatedBy', 'updatedAt'],
      ['TGT-LEGACY-1', '2026-04-01', 'USR-REC-01', 'REQ-LEGACY-1', 4, 'Jacob Admin', '2026-04-01T09:00:00.000Z'],
    ]);
    sheets.set('Monthly_Targets', [
      ['targetId', 'recruiterId', 'targetMonth', 'targetYear', 'monthlyTarget', 'createdAt', 'updatedAt', 'updatedBy'],
      ['MTGT-LEGACY-1', 'USR-REC-01', 4, 2026, 35, '2026-04-01T09:00:00.000Z', '2026-04-01T09:00:00.000Z', 'Jacob Admin'],
    ]);
    sheets.set('Daily_Submissions', [
      ['submissionId', 'submissionDate', 'recruiterId', 'requirementId', 'profilesSubmitted', 'notes', 'updatedAt'],
      ['SUB-LEGACY-1', '2026-04-01', 'USR-REC-01', 'REQ-LEGACY-1', 3, 'Submitted 3 profiles', '2026-04-01T16:00:00.000Z'],
    ]);
    sheets.set('Profile_Submissions', [
      [
        'Submission ID',
        'Requirement ID',
        'Recruiter ID',
        'Candidate Name',
        'Mobile',
        'Email',
        'Location',
        'Total Experience',
        'Current Company',
        'Current CTC',
        'Expected CTC',
        'Notice Period',
        'Shortlist Status',
        'Interview Status',
        'Selection Status',
        'Offer Status',
        'DOJ',
        'Remarks',
        'Resume File Name',
        'Resume File ID',
        'Resume URL',
        'Submitted By',
        'Created At',
        'Updated At',
      ],
      [
        'PROF-LEGACY-1',
        'REQ-LEGACY-1',
        'USR-REC-01',
        'Asha Candidate',
        '9876543210',
        'asha@candidate.example',
        'Bengaluru',
        '5',
        'PrevCorp',
        '15 LPA',
        '20 LPA',
        '30 days',
        'Pending',
        'Pending',
        'Pending',
        'Pending',
        '',
        'Strong profile',
        '',
        '',
        '',
        'Legacy Recruiter',
        '2026-04-01T11:00:00.000Z',
        '2026-04-01T11:00:00.000Z',
      ],
    ]);
  }

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getDataRange: () => ({
        getValues: () => getRows().map((r) => [...r]),
      }),
      getRange: (row: number, col: number, numRows = 1, numCols = 1) => ({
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
      getLastColumn: () => (getRows()[0] ? getRows()[0].length : 0),
    };
  }

  const ss = {
    getId: () => 'SPREADSHEET-TEST-ID',
    getName: () => 'Credence TA360 Production Copy',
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
        getName: () => 'Credence TA360 Production Copy',
        makeCopy: (name: string) => {
          const copyId = `BACKUP-${driveCopies.length + 1}`;
          driveCopies.push({ sourceId: id, copyName: name, copyId });
          return {
            getId: () => copyId,
            getName: () => name,
            getUrl: () => `https://docs.google.com/spreadsheets/d/${copyId}/edit`,
          };
        },
      }),
      getFolderById: () => ({
        getId: () => 'FOLDER-TEST-ID',
        createFile: () => ({ getId: () => 'FILE-1', getUrl: () => 'https://drive.google.com/file/d/FILE-1/view' }),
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
    Logger: {
      log: (msg: unknown) => {
        logs.push(String(msg ?? ''));
      },
    },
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
      formatDate: (d: Date, _tz: string, fmt?: string) => {
        if (fmt === 'yyyyMMdd_HHmmss') {
          return d.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
        }
        return d.toISOString().slice(0, 10);
      },
      newBlob: (contentOrBytes: string | number[], mime?: string, name?: string) => {
        const buf =
          typeof contentOrBytes === 'string'
            ? Buffer.from(contentOrBytes, 'utf8')
            : Buffer.from(Uint8Array.from(contentOrBytes));
        return {
          _content: buf.toString('utf8'),
          _bytes: Array.from(buf),
          _mime: mime || 'text/plain',
          _name: name || 'file',
          getBytes: () => Array.from(buf),
          getDataAsString: () => buf.toString('utf8'),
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

  function extractLastOtp(): string {
    const latest = sentEmails[sentEmails.length - 1];
    assert.ok(latest, 'Expected verification email to be sent');
    const match = latest.body.match(/\b(\d{6})\b/);
    assert.ok(match, `Expected 6-digit OTP in email body, got: ${latest.body}`);
    return match[1];
  }

  function loginViaOtp(email: string): string {
    const req = callAction('tracker.authRequestOtp', { email });
    assert.equal(req.success, true, `authRequestOtp failed for ${email}: ${req.message}`);
    const otp = extractLastOtp();
    const ver = callAction('tracker.authVerifyOtp', { email, otp });
    assert.equal(ver.success, true, `authVerifyOtp failed for ${email}: ${ver.message}`);
    return ver.data.token as string;
  }

  function bootstrapSuperAdmin(email = 'jacoban335@gmail.com') {
    const prep = sandbox.prepareSuperAdminBootstrap_(email);
    const req = callAction('tracker.bootstrapSuperAdminRequestOtp', {
      email,
      setupSecret: prep.setupSecret,
    });
    assert.equal(req.success, true, `bootstrap request failed: ${req.message}`);
    const otp = extractLastOtp();
    const ver = callAction('tracker.bootstrapSuperAdminVerify', {
      email,
      setupSecret: prep.setupSecret,
      otp,
    });
    assert.equal(ver.success, true, `bootstrap verify failed: ${ver.message}`);
    return {
      prep,
      token: ver.data.token as string,
      user: ver.data.user,
    };
  }

  return {
    sandbox,
    sheets,
    scriptProps,
    scriptCache,
    sentEmails,
    driveCopies,
    logs,
    callAction,
    extractLastOtp,
    loginViaOtp,
    bootstrapSuperAdmin,
  };
}

test('Phase 1 Migration: pre-migration backup, strictly read-only dry-run, idempotent backfill, and Phase 2 tab preservation', () => {
  const h = createPhase1Harness({ seedLegacyRows: true });

  // Snapshot before dry-run
  const beforeSnapshot = JSON.stringify(Array.from(h.sheets.entries()));
  const beforePropsSnapshot = JSON.stringify(Array.from(h.scriptProps.entries()));

  const backup = h.sandbox.createPreMigrationSheetBackup_();
  assert.equal(backup.sourceSpreadsheetId, 'SPREADSHEET-TEST-ID');
  assert.equal(h.driveCopies.length, 1);
  assert.match(backup.backupFileName, /Phase1_Backup_/);

  const dryRun = h.sandbox.dryRunPhase1Migration_();
  assert.equal(dryRun.mode, 'DRY_RUN_READ_ONLY');
  assert.deepEqual(Array.from(dryRun.missingSheetsToCreate), [
    'Tracker_Companies',
    'Platform_Settings',
  ]);
  assert.equal(dryRun.rowsToBackfillToDefaultCompany.Tracker_Users, 2);
  assert.equal(dryRun.rowsToBackfillToDefaultCompany.Requirements, 1);
  assert.equal(dryRun.rowsToBackfillToDefaultCompany.Daily_Targets, 1);
  assert.equal(dryRun.rowsToBackfillToDefaultCompany.Monthly_Targets, 1);
  assert.equal(dryRun.rowsToBackfillToDefaultCompany.Daily_Submissions, 1);
  assert.equal(dryRun.superAdminTargetEmail, 'jacoban335@gmail.com');
  assert.equal(dryRun.superAdminExistingRow.currentRole, 'Admin');
  assert.equal(dryRun.activeCompDefaultAdminsAfterBootstrap, 0);
  assert.equal(dryRun.warnings.length, 1);
  assert.equal(dryRun.preservedUnmodifiedTabs.Profile_Submissions, 1);

  // Confirm dry-run made ZERO mutations
  assert.equal(JSON.stringify(Array.from(h.sheets.entries())), beforeSnapshot);
  assert.equal(JSON.stringify(Array.from(h.scriptProps.entries())), beforePropsSnapshot);

  // Execute Phase 1 migration (requires backup evidence)
  assert.throws(
    () => h.sandbox.migratePhase1MultiTenant_(),
    (err: any) => err && err.trackerCode === 'MIGRATION_BACKUP_REQUIRED'
  );
  assert.equal(dryRun.readyToMigrate, true);
  assert.deepEqual(Object.keys(dryRun.headerMismatches), []);
  assert.equal(dryRun.duplicateUserEmails.length, 0);

  const mig1 = h.sandbox.migratePhase1MultiTenant_({ backupFileId: backup.backupFileId });
  assert.equal(mig1.defaultCompanyId, 'COMP-DEFAULT');
  assert.equal(mig1.backupFileId, backup.backupFileId);
  assert.equal(mig1.backfilledRows.Tracker_Users, 2);
  assert.equal(mig1.backfilledRows.Requirements, 1);
  assert.equal(mig1.backfilledRows.Daily_Targets, 1);
  assert.equal(mig1.backfilledRows.Monthly_Targets, 1);
  assert.equal(mig1.backfilledRows.Daily_Submissions, 1);

  // SUPER_ADMIN must NOT be auto-granted during migration!
  const usersRows = h.sheets.get('Tracker_Users')!;
  const adminRow = usersRows.find((r) => r[2] === 'jacoban335@gmail.com');
  assert.equal(adminRow?.[3], 'Admin');
  assert.equal(adminRow?.[6], 'COMP-DEFAULT');

  // Existing Profile_Submissions remains completely untouched (no companyId added in Phase 1)
  assert.equal(h.sheets.get('Profile_Submissions')!.length, 2);
  assert.ok(!h.sheets.get('Profile_Submissions')![0].includes('companyId'));

  // Re-running migration must be 100% idempotent
  const mig2 = h.sandbox.migratePhase1MultiTenant_({ backupFileId: backup.backupFileId });
  assert.equal(mig2.backfilledRows.Tracker_Users, 0);
  assert.equal(mig2.backfilledRows.Requirements, 0);
  assert.equal(mig2.backfilledRows.Daily_Targets, 0);
  assert.equal(mig2.backfilledRows.Monthly_Targets, 0);
  assert.equal(mig2.backfilledRows.Daily_Submissions, 0);
});

test('Super Admin Security: rejects unverified SUPER_ADMIN row, enforces one-time OTP bootstrap, and locks replay', () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });

  // Attempt 1: Directly tamper a SUPER_ADMIN row in the sheet without OTP bootstrap
  h.sheets.get('Tracker_Users')!.push([
    'USR-ROGUE-SA',
    'Rogue',
    'rogue@attacker.com',
    'SUPER_ADMIN',
    'Active',
    '2026-04-01T00:00:00.000Z',
    'PLATFORM',
    '',
    '2026-04-01T00:00:00.000Z',
    'MANUAL',
  ]);
  const rogueOtp = h.callAction('tracker.authRequestOtp', { email: 'rogue@attacker.com' });
  assert.equal(rogueOtp.success, false);
  assert.equal(rogueOtp.code, 'NOT_AUTHORIZED');

  // Remove rogue row and run real one-time bootstrap for jacoban335@gmail.com
  h.sheets.get('Tracker_Users')!.pop();

  // Before prepareSuperAdminBootstrap_, request must fail
  const notPrepared = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: 'fake-secret',
  });
  assert.equal(notPrepared.success, false);
  assert.equal(notPrepared.code, 'BOOTSTRAP_LOCKED');

  const prep = h.sandbox.prepareSuperAdminBootstrap_('jacoban335@gmail.com');
  assert.ok(prep.setupSecret);

  // Wrong setupSecret rejected
  const wrongSecret = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: 'wrong-secret',
  });
  assert.equal(wrongSecret.success, false);
  assert.equal(wrongSecret.code, 'NOT_AUTHORIZED');

  // Wrong email rejected
  const wrongEmail = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'someone@else.com',
    setupSecret: prep.setupSecret,
  });
  assert.equal(wrongEmail.success, false);
  assert.equal(wrongEmail.code, 'NOT_AUTHORIZED');

  // Request valid bootstrap OTP
  const reqOtp = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: prep.setupSecret,
  });
  assert.equal(reqOtp.success, true);
  const validOtp = h.extractLastOtp();

  // Invalid OTP rejected
  const badOtpRes = h.callAction('tracker.bootstrapSuperAdminVerify', {
    email: 'jacoban335@gmail.com',
    setupSecret: prep.setupSecret,
    otp: validOtp === '000000' ? '111111' : '000000',
  });
  assert.equal(badOtpRes.success, false);
  assert.equal(badOtpRes.code, 'OTP_INVALID');

  // Valid OTP verifies & promotes user to SUPER_ADMIN under PLATFORM
  const verifyRes = h.callAction('tracker.bootstrapSuperAdminVerify', {
    email: 'jacoban335@gmail.com',
    setupSecret: prep.setupSecret,
    otp: validOtp,
  });
  assert.equal(verifyRes.success, true);
  assert.equal(verifyRes.data.user.role, 'SUPER_ADMIN');
  assert.equal(verifyRes.data.user.displayRole, 'Super Admin');
  assert.equal(verifyRes.data.user.companyId, 'PLATFORM');
  const superToken = verifyRes.data.token as string;

  // Replay attempt permanently locked
  assert.throws(
    () => h.sandbox.prepareSuperAdminBootstrap_('jacoban335@gmail.com'),
    (err: any) => /already been completed|already exists/i.test(String(err && err.message))
  );
  const replayRes = h.callAction('tracker.bootstrapSuperAdminVerify', {
    email: 'jacoban335@gmail.com',
    setupSecret: prep.setupSecret,
    otp: validOtp,
  });
  assert.equal(replayRes.success, false);
  assert.equal(replayRes.code, 'BOOTSTRAP_LOCKED');

  // Normal authMe + OTP login works for verified SUPER_ADMIN
  const me = h.callAction('tracker.authMe', { token: superToken });
  assert.equal(me.success, true);
  assert.equal(me.data.user.role, 'SUPER_ADMIN');
  assert.equal(me.data.user.companyId, 'PLATFORM');

  const secondLoginToken = h.loginViaOtp('jacoban335@gmail.com');
  assert.ok(secondLoginToken);
});

test('Multi-Tenant Isolation, Manager Scoping, Company Status & RBAC Matrix', () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
  const { token: superToken } = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  // Super Admin creates Company A admin, two managers, and recruiters in COMP-DEFAULT
  const caDefault = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-DEF',
      name: 'Default Company Admin',
      email: 'admin@default.com',
      role: 'Admin',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(caDefault.success, true);

  const mgrA1 = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-A1',
      name: 'Manager A1',
      email: 'mgra1@default.com',
      role: 'Manager',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(mgrA1.success, true);

  const mgrA2 = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-A2',
      name: 'Manager A2',
      email: 'mgra2@default.com',
      role: 'Manager',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(mgrA2.success, true);

  // Assign legacy recruiter USR-REC-01 to MGR-A1 and add another recruiter under MGR-A2
  const recA1 = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-01',
      name: 'Legacy Recruiter',
      email: 'recruiter@default.com',
      role: 'Recruiter',
      companyId: 'COMP-DEFAULT',
      managerId: 'USR-MGR-A1',
    },
  });
  assert.equal(recA1.success, true);

  const recA2 = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-02',
      name: 'Recruiter Under MGR A2',
      email: 'rec2@default.com',
      role: 'Recruiter',
      companyId: 'COMP-DEFAULT',
      managerId: 'USR-MGR-A2',
    },
  });
  assert.equal(recA2.success, true);

  // Super Admin creates Client Company B and its Company Admin + Recruiter
  const compB = h.callAction('tracker.company.upsert', {
    token: superToken,
    company: {
      companyId: 'COMP-B',
      companyName: 'Beta Staffing Pvt Ltd',
      status: 'Active',
      primaryAdminEmail: 'admin@betastaffing.com',
    },
  });
  assert.equal(compB.success, true);

  const caBeta = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-BETA',
      name: 'Beta Company Admin',
      email: 'admin@betastaffing.com',
      role: 'Admin',
      companyId: 'COMP-B',
    },
  });
  assert.equal(caBeta.success, true);

  const recBeta = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-BETA',
      name: 'Beta Recruiter',
      email: 'rec@betastaffing.com',
      role: 'Recruiter',
      companyId: 'COMP-B',
    },
  });
  assert.equal(recBeta.success, true);

  // Sign in Company Admin B and create a Company B requirement
  const caBetaToken = h.loginViaOtp('admin@betastaffing.com');
  const reqB = h.callAction('tracker.upsertRequirement', {
    token: caBetaToken,
    requirement: {
      requirementId: 'REQ-BETA-1',
      jobTitle: 'Beta Staff Architect',
      department: 'Engineering',
      companyName: 'Beta Client',
      location: 'Mumbai',
      experience: '8+ yrs',
      skills: 'Go, Kubernetes',
      assignedRecruiterIds: ['USR-REC-BETA'],
      openings: 1,
    },
  });
  assert.equal(reqB.success, true);

  // Cross-tenant isolation checks on Company Admin B
  const betaState = h.callAction('tracker.getState', {
    token: caBetaToken,
    companyId: 'COMP-DEFAULT', // spoof attempt
  });
  assert.equal(betaState.success, false);
  assert.equal(betaState.code, 'FORBIDDEN');

  const betaOwnState = h.callAction('tracker.getState', { token: caBetaToken });
  assert.equal(betaOwnState.success, true);
  assert.equal(betaOwnState.data.activeCompanyId, 'COMP-B');
  assert.deepEqual(
    betaOwnState.data.requirements.map((r: any) => r.requirementId),
    ['REQ-BETA-1']
  );
  assert.ok(betaOwnState.data.users.every((u: any) => u.companyId === 'COMP-B'));

  // Company Admin B cannot access company management, platform settings, or mutate COMP-DEFAULT data
  assert.equal(
    h.callAction('tracker.company.list', { token: caBetaToken }).data.companies.length,
    1
  );
  assert.equal(
    h.callAction('tracker.company.list', { token: caBetaToken }).data.companies[0].companyId,
    'COMP-B'
  );
  assert.equal(h.callAction('tracker.company.upsert', { token: caBetaToken, company: { companyName: 'Evil Co' } }).code, 'FORBIDDEN');
  assert.equal(h.callAction('tracker.settings.get', { token: caBetaToken }).code, 'FORBIDDEN');
  assert.equal(
    h.callAction('tracker.deleteRequirement', { token: caBetaToken, requirementId: 'REQ-LEGACY-1' }).code,
    'FORBIDDEN'
  );

  // Company Admin Default can manage own company Manager/Recruiter, cannot promote to SUPER_ADMIN or spoof COMP-B
  const caDefaultToken = h.loginViaOtp('admin@default.com');
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: caDefaultToken,
      user: {
        name: 'Fake SA',
        email: 'fakesa@default.com',
        role: 'SUPER_ADMIN',
      },
    }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: caDefaultToken,
      user: {
        name: 'Cross Tenant',
        email: 'cross@betastaffing.com',
        role: 'Recruiter',
        companyId: 'COMP-B',
      },
    }).code,
    'FORBIDDEN'
  );

  // Manager A1 strict scoping checks
  const mgrA1Token = h.loginViaOtp('mgra1@default.com');
  const mgrState = h.callAction('tracker.getState', { token: mgrA1Token });
  assert.equal(mgrState.success, true);
  assert.deepEqual(
    mgrState.data.users.map((u: any) => u.userId).sort(),
    ['USR-MGR-A1', 'USR-REC-01']
  );
  // Manager sees assigned recruiter's submissions & monthly performance
  assert.equal(mgrState.data.submissions.length, 1);
  assert.equal(mgrState.data.submissions[0].recruiterId, 'USR-REC-01');
  const mgrPerf = h.callAction('tracker.getRecruiterMonthlyPerformance', {
    token: mgrA1Token,
    input: {
      recruiterId: 'USR-REC-01',
      targetMonth: 4,
      targetYear: 2026,
    },
  });
  assert.equal(mgrPerf.success, true);
  assert.equal(mgrPerf.data.recruiterId, 'USR-REC-01');
  assert.equal(mgrPerf.data.actualSubmitted, 3);
  assert.equal(mgrPerf.data.monthlyTarget, 35);

  // Manager CANNOT view unassigned recruiter's monthly performance
  assert.equal(
    h.callAction('tracker.getRecruiterMonthlyPerformance', {
      token: mgrA1Token,
      input: {
        recruiterId: 'USR-REC-02',
        targetMonth: 4,
        targetYear: 2026,
      },
    }).code,
    'FORBIDDEN'
  );

  // Manager can set daily/monthly targets for assigned recruiter USR-REC-01
  const mgrDailyOk = h.callAction('tracker.setDailyTarget', {
    token: mgrA1Token,
    target: {
      targetDate: '2026-04-02',
      recruiterId: 'USR-REC-01',
      requirementId: 'REQ-LEGACY-1',
      dailyTarget: 6,
    },
  });
  assert.equal(mgrDailyOk.success, true, `mgrDailyOk failed: ${mgrDailyOk.message}`);

  const mgrMonthlyOk = h.callAction('tracker.setMonthlyTarget', {
    token: mgrA1Token,
    target: {
      recruiterId: 'USR-REC-01',
      targetMonth: 5,
      targetYear: 2026,
      monthlyTarget: 40,
    },
  });
  assert.equal(mgrMonthlyOk.success, true, `mgrMonthlyOk failed: ${mgrMonthlyOk.message}`);

  // Manager CANNOT set targets for unassigned recruiter USR-REC-02 or Beta recruiter
  assert.equal(
    h.callAction('tracker.setDailyTarget', {
      token: mgrA1Token,
      target: {
        targetDate: '2026-04-02',
        recruiterId: 'USR-REC-02',
        requirementId: 'REQ-LEGACY-1',
        dailyTarget: 6,
      },
    }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.setMonthlyTarget', {
      token: mgrA1Token,
      target: {
        recruiterId: 'USR-REC-02',
        targetMonth: 4,
        targetYear: 2026,
        monthlyTarget: 20,
      },
    }).code,
    'FORBIDDEN'
  );

  // Manager CANNOT edit daily submissions (view-only) or create/modify Admin/Manager/User accounts
  assert.equal(
    h.callAction('tracker.upsertSubmission', {
      token: mgrA1Token,
      submission: {
        submissionDate: '2026-04-02',
        recruiterId: 'USR-REC-01',
        requirementId: 'REQ-LEGACY-1',
        profilesSubmitted: 2,
      },
    }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: mgrA1Token,
      user: {
        name: 'New Rec',
        email: 'newrec@default.com',
        role: 'Recruiter',
      },
    }).code,
    'FORBIDDEN'
  );

  // Platform settings reject secret-like keys, allow safe platform config keys
  const badSetting = h.callAction('tracker.settings.upsert', {
    token: superToken,
    setting: {
      settingKey: 'GEMINI_API_KEY',
      settingValue: 'should-never-store',
    },
  });
  assert.equal(badSetting.success, false);
  assert.equal(badSetting.code, 'VALIDATION_ERROR');

  const okSetting = h.callAction('tracker.settings.upsert', {
    token: superToken,
    setting: {
      settingKey: 'PLATFORM_BRAND_NAME',
      settingValue: 'Credence TA360',
    },
  });
  assert.equal(okSetting.success, true);

  // Company disable blocks login & active tokens immediately
  const disableBeta = h.callAction('tracker.company.upsert', {
    token: superToken,
    company: {
      companyId: 'COMP-B',
      companyName: 'Beta Staffing Pvt Ltd',
      status: 'Inactive',
    },
  });
  assert.equal(disableBeta.success, true);
  assert.equal(h.callAction('tracker.authMe', { token: caBetaToken }).code, 'COMPANY_DISABLED');
  assert.equal(
    h.callAction('tracker.authRequestOtp', { email: 'rec@betastaffing.com' }).code,
    'COMPANY_DISABLED'
  );
});

test('Phase 1 Safety Gate: unmigrated Apps Script modules & Express fallback protect new tenants while preserving COMP-DEFAULT', async () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  h.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true });
  const { token: superToken } = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-DEF',
      name: 'Default Company Admin',
      email: 'admin@default.com',
      role: 'Admin',
      companyId: 'COMP-DEFAULT',
    },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-A1',
      name: 'Manager A1',
      email: 'mgra1@default.com',
      role: 'Manager',
      companyId: 'COMP-DEFAULT',
    },
  });
  h.callAction('tracker.company.upsert', {
    token: superToken,
    company: { companyId: 'COMP-B', companyName: 'Beta Corp', status: 'Active' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-BETA',
      name: 'Beta Admin',
      email: 'admin@betacorp.com',
      role: 'Admin',
      companyId: 'COMP-B',
    },
  });

  const defAdminToken = h.loginViaOtp('admin@default.com');
  const defRecToken = h.loginViaOtp('recruiter@default.com');
  const mgrToken = h.loginViaOtp('mgra1@default.com');
  const betaAdminToken = h.loginViaOtp('admin@betacorp.com');

  // 1) ProfileSubmissions.gs: COMP-DEFAULT works; COMP-B, Manager, SUPER_ADMIN get PHASE2_MIGRATION_PENDING
  assert.equal(h.callAction('tracker.profile.list', { token: defAdminToken }).success, true);
  assert.equal(h.callAction('tracker.profile.list', { token: defRecToken }).success, true);
  assert.equal(
    h.callAction('tracker.profile.list', { token: betaAdminToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );
  assert.equal(
    h.callAction('tracker.profile.list', { token: mgrToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );
  assert.equal(
    h.callAction('tracker.profile.list', { token: superToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );

  // 2) OffersOnboarding.gs: COMP-DEFAULT works; COMP-B, Manager, SUPER_ADMIN get PHASE2_MIGRATION_PENDING
  assert.equal(h.callAction('tracker.offer.getWorkspace', { token: defAdminToken }).success, true);
  assert.equal(
    h.callAction('tracker.offer.getWorkspace', { token: betaAdminToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );
  assert.equal(
    h.callAction('tracker.offer.getWorkspace', { token: mgrToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );

  // 3) InterviewAutomation.gs: COMP-DEFAULT works; COMP-B, Manager, SUPER_ADMIN get PHASE2_MIGRATION_PENDING
  assert.equal(h.callAction('tracker.calendar.getStatus', { token: defAdminToken }).success, true);
  assert.equal(
    h.callAction('tracker.calendar.getStatus', { token: betaAdminToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );
  assert.equal(
    h.callAction('tracker.schedule.list', { token: mgrToken }).code,
    'PHASE2_MIGRATION_PENDING'
  );

  // 4) Express session helper + fallback gate
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta360-p1-gate-'));
  try {
    await assert.rejects(
      () =>
        dispatchInterviewAutomationFallback({
          action: 'tracker.schedule.list',
          body: {},
          token: betaAdminToken,
          actor: {
            userId: 'USR-CA-BETA',
            name: 'Beta Admin',
            email: 'admin@betacorp.com',
            role: 'Admin',
            companyId: 'COMP-B',
          },
          appsScriptEndpoint: 'https://unused.example/exec',
          ai: null,
          dataDir: tmpDir,
        }),
      (err: unknown) =>
        err instanceof FallbackDispatchError &&
        err.status === 403 &&
        err.code === 'PHASE2_MIGRATION_PENDING'
    );

    const defOk = await dispatchInterviewAutomationFallback({
      action: 'tracker.calendar.getStatus',
      body: {},
      token: defAdminToken,
      actor: {
        userId: 'USR-CA-DEF',
        name: 'Default Admin',
        email: 'admin@default.com',
        role: 'Admin',
        companyId: 'COMP-DEFAULT',
      },
      appsScriptEndpoint: 'https://unused.example/exec',
      ai: null,
      dataDir: tmpDir,
    });
    assert.ok(defOk);

    assert.equal(
      checkPhase1ExpressTenantGate({ role: 'Admin', companyId: 'COMP-DEFAULT' }).ok,
      true
    );
    assert.equal(
      checkPhase1ExpressTenantGate({ role: 'Admin', companyId: 'COMP-B' }).code,
      'PHASE2_MIGRATION_PENDING'
    );
    assert.equal(
      checkPhase1ExpressTenantGate({ role: 'Manager', companyId: 'COMP-DEFAULT' }).code,
      'PHASE2_MIGRATION_PENDING'
    );

    const mockFetch: typeof fetch = async (_url, init) => {
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      const res = h.callAction(bodyObj.action, bodyObj);
      return new Response(JSON.stringify(res), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const saSession = await verifyTrackerSessionWithEndpoint(
      'https://mock.example/exec',
      superToken,
      ALL_TRACKER_ROLES,
      mockFetch
    );
    assert.equal(saSession.ok, true);
    assert.equal(saSession.role, 'SUPER_ADMIN');
    assert.equal(saSession.companyId, 'PLATFORM');

    const jdCheckForManager = await verifyTrackerSessionWithEndpoint(
      'https://mock.example/exec',
      mgrToken,
      ['SUPER_ADMIN', 'Admin', 'Manager'],
      mockFetch
    );
    assert.equal(jdCheckForManager.ok, true);
    assert.equal(jdCheckForManager.role, 'Manager');
    assert.equal(jdCheckForManager.companyId, 'COMP-DEFAULT');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Audit Remediation: migration aborts on header mismatch and duplicate user emails', () => {
  const hHeader = createPhase1Harness({ seedLegacyRows: true });
  // Swap Email and Role headers to simulate a reordered production sheet
  hHeader.sheets.get('Tracker_Users')![0] = [
    'User ID',
    'Name',
    'Role',
    'Email',
    'Status',
    'Created At',
  ];
  const dryBadHeader = hHeader.sandbox.dryRunPhase1Migration_();
  assert.equal(dryBadHeader.readyToMigrate, false);
  assert.ok(dryBadHeader.headerMismatches.Tracker_Users.length >= 2);
  assert.throws(
    () => hHeader.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true }),
    (err: any) => err && err.trackerCode === 'SCHEMA_MISMATCH'
  );

  const hDup = createPhase1Harness({ seedLegacyRows: true });
  hDup.sheets
    .get('Tracker_Users')!
    .push(['USR-DUP-02', 'Dup User', 'recruiter@default.com', 'Recruiter', 'Active', '2026-01-02T00:00:00.000Z']);
  const dryDup = hDup.sandbox.dryRunPhase1Migration_();
  assert.equal(dryDup.readyToMigrate, false);
  assert.deepEqual(Array.from(dryDup.duplicateUserEmails), ['recruiter@default.com']);
  assert.throws(
    () => hDup.sandbox.migratePhase1MultiTenant_({ confirmBackupCompleted: true }),
    (err: any) => err && err.trackerCode === 'DUPLICATE_EMAIL'
  );
});

test('Audit Remediation: bootstrap secret log redaction, lockout on invalid setupSecret, and request cap', () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  const backup = h.sandbox.createPreMigrationSheetBackup_({ recordInProperties: true });
  h.sandbox.migratePhase1MultiTenant_({ backupFileId: backup.backupFileId });

  const prepared = h.sandbox.prepareSuperAdminBootstrap_('jacoban335@gmail.com');
  assert.ok(prepared.setupSecret.startsWith('SB-'));
  // Raw setupSecret must NEVER be written to Logger.log by default
  assert.ok(
    h.logs.every((line) => !line.includes(prepared.setupSecret)),
    'Raw setupSecret leaked into Logger.log'
  );

  // 4 invalid secret attempts return uniform NOT_AUTHORIZED; 5th triggers RATE_LIMITED lockout
  for (let i = 1; i <= 4; i++) {
    const bad = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
      email: 'jacoban335@gmail.com',
      setupSecret: `SB-WRONG-${i}`,
    });
    assert.equal(bad.code, 'NOT_AUTHORIZED');
    assert.equal(bad.message, 'Invalid Super Admin bootstrap credentials.');
  }
  const locked = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: 'SB-WRONG-5',
  });
  assert.equal(locked.code, 'RATE_LIMITED');

  // Even the valid secret is rejected while locked out
  const duringLock = h.callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: prepared.setupSecret,
  });
  assert.equal(duringLock.code, 'RATE_LIMITED');
});

test('Audit Remediation: per-JTI durable revocation, fail-closed store error, role/company claim invalidation, and Express missing-companyId fail-closed', async () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  const backup = h.sandbox.createPreMigrationSheetBackup_();
  h.sandbox.migratePhase1MultiTenant_({ backupFileId: backup.backupFileId });

  const { token: superToken } = h.bootstrapSuperAdmin('jacoban335@gmail.com');
  h.callAction('tracker.company.upsert', {
    token: superToken,
    company: { companyId: 'COMP-B', companyName: 'Beta Corp', status: 'Active' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-DEF',
      name: 'Default Admin',
      email: 'admin@default.com',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });

  // Logout persists per-JTI rev_jti_* property (not a single 9KB map) and revokes token
  const recToken = h.loginViaOtp('recruiter@default.com');
  const logoutRes = h.callAction('tracker.authLogout', { token: recToken });
  assert.equal(logoutRes.success, true);
  assert.ok(Array.from(h.scriptProps.keys()).some((k) => k.startsWith('rev_jti_')));
  assert.equal(h.callAction('tracker.authMe', { token: recToken }).code, 'SESSION_REVOKED');

  // Corrupted legacy REVOKED_JTI_MAP fails closed (rejects otherwise valid token)
  const freshDefAdminToken = h.loginViaOtp('admin@default.com');
  h.scriptProps.set('REVOKED_JTI_MAP', '{corrupt-json');
  assert.equal(
    h.callAction('tracker.authMe', { token: freshDefAdminToken }).code,
    'SESSION_REVOKED'
  );
  h.scriptProps.delete('REVOKED_JTI_MAP');
  assert.equal(h.callAction('tracker.authMe', { token: freshDefAdminToken }).success, true);

  // Moving a user to a different company immediately invalidates their old token (cid claim mismatch)
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-MOVE',
      name: 'Movable Rec',
      email: 'move@default.com',
      role: 'Recruiter',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });
  const preMoveToken = h.loginViaOtp('move@default.com');
  assert.equal(h.callAction('tracker.authMe', { token: preMoveToken }).success, true);
  const moved = h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-MOVE',
      name: 'Movable Rec',
      email: 'move@default.com',
      role: 'Recruiter',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  assert.equal(moved.success, true);
  assert.equal(h.callAction('tracker.authMe', { token: preMoveToken }).code, 'SESSION_REVOKED');

  // Changing role also invalidates old token (simulate 60s OTP cooldown elapsed)
  for (const k of Array.from(h.scriptCache.keys())) {
    if (k.startsWith('otp_cd_')) h.scriptCache.delete(k);
  }
  const prePromoteToken = h.loginViaOtp('move@default.com');
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-MOVE',
      name: 'Movable Rec',
      email: 'move@default.com',
      role: 'Manager',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  assert.equal(h.callAction('tracker.authMe', { token: prePromoteToken }).code, 'SESSION_REVOKED');

  // Express fails closed when non-SUPER_ADMIN response omits companyId
  const missingCidFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        success: true,
        data: { user: { id: 'U1', name: 'NoComp', email: 'nocomp@x.com', role: 'Admin' } },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  const missingCidRes = await verifyTrackerSessionWithEndpoint(
    'https://mock.example/exec',
    'tok',
    ALL_TRACKER_ROLES,
    missingCidFetch
  );
  assert.equal(missingCidRes.ok, false);
  assert.equal(missingCidRes.code, 'AUTH_COMPANY_MISSING');
  assert.equal(checkPhase1ExpressTenantGate({ role: 'Admin' }).code, 'PHASE2_MIGRATION_PENDING');
});

test('Audit Remediation: duplicate email collision, sole-Admin move, Manager orphan, COMP-DEFAULT guard, submission checks, performance enumeration, and single auth call', () => {
  const h = createPhase1Harness({ seedLegacyRows: true });
  const backup = h.sandbox.createPreMigrationSheetBackup_();
  h.sandbox.migratePhase1MultiTenant_({ backupFileId: backup.backupFileId });

  const { token: superToken } = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  // COMP-DEFAULT cannot be set Inactive; invalid companyId format rejected
  assert.equal(
    h.callAction('tracker.company.upsert', {
      token: superToken,
      company: { companyId: 'COMP-DEFAULT', companyName: 'Default Org', status: 'Inactive' },
    }).code,
    'VALIDATION_ERROR'
  );
  assert.equal(
    h.callAction('tracker.company.upsert', {
      token: superToken,
      company: { companyId: '=CMD|BAD', companyName: 'Bad Corp', status: 'Active' },
    }).code,
    'VALIDATION_ERROR'
  );

  h.callAction('tracker.company.upsert', {
    token: superToken,
    company: { companyId: 'COMP-B', companyName: 'Beta Corp', status: 'Active' },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-DEF',
      name: 'Default Admin',
      email: 'admin@default.com',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-CA-BETA',
      name: 'Beta Admin',
      email: 'admin@betacorp.com',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-MGR-B',
      name: 'Beta Manager',
      email: 'mgr@betacorp.com',
      role: 'Manager',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  h.callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-B',
      name: 'Beta Recruiter',
      email: 'rec@betacorp.com',
      role: 'Recruiter',
      status: 'Active',
      companyId: 'COMP-B',
      managerId: 'USR-MGR-B',
    },
  });

  // 1) Cross-company duplicate email collision blocked when updating userId with another user's email
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: superToken,
      user: {
        userId: 'USR-REC-B',
        name: 'Hijack Try',
        email: 'recruiter@default.com',
        role: 'Recruiter',
        status: 'Active',
        companyId: 'COMP-B',
      },
    }).code,
    'DUPLICATE_EMAIL'
  );

  // 2) Moving sole Active Admin of COMP-B to COMP-DEFAULT is blocked
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: superToken,
      user: {
        userId: 'USR-CA-BETA',
        name: 'Beta Admin',
        email: 'admin@betacorp.com',
        role: 'Admin',
        status: 'Active',
        companyId: 'COMP-DEFAULT',
      },
    }).code,
    'VALIDATION_ERROR'
  );

  // 3) Demoting/deactivating Manager with assigned recruiters is blocked
  assert.equal(
    h.callAction('tracker.upsertUser', {
      token: superToken,
      user: {
        userId: 'USR-MGR-B',
        name: 'Beta Manager',
        email: 'mgr@betacorp.com',
        role: 'Recruiter',
        status: 'Active',
        companyId: 'COMP-B',
      },
    }).code,
    'VALIDATION_ERROR'
  );

  // 4) Monthly performance returns uniform FORBIDDEN for unknown and cross-company userIds
  const defAdminToken = h.loginViaOtp('admin@default.com');
  assert.equal(
    h.callAction('tracker.getRecruiterMonthlyPerformance', {
      token: defAdminToken,
      recruiterId: 'USR-DOES-NOT-EXIST',
      targetMonth: 4,
      targetYear: 2026,
    }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.getRecruiterMonthlyPerformance', {
      token: defAdminToken,
      recruiterId: 'USR-REC-B',
      targetMonth: 4,
      targetYear: 2026,
    }).code,
    'FORBIDDEN'
  );

  // 5) Submission write rejects Admin userId and ignores client-supplied submissionId on insert
  assert.equal(
    h.callAction('tracker.upsertSubmission', {
      token: defAdminToken,
      submission: {
        submissionDate: '2026-04-02',
        recruiterId: 'USR-CA-DEF',
        requirementId: 'REQ-LEGACY-1',
        profilesSubmitted: 2,
      },
    }).code,
    'VALIDATION_ERROR'
  );
  const subOk = h.callAction('tracker.upsertSubmission', {
    token: defAdminToken,
    submission: {
      submissionId: 'SUB-SPOOFED-ID',
      submissionDate: '2026-04-02',
      recruiterId: 'USR-REC-01',
      requirementId: 'REQ-LEGACY-1',
      profilesSubmitted: 4,
    },
  });
  assert.equal(subOk.success, true);
  assert.notEqual(subOk.data.submission.submissionId, 'SUB-SPOOFED-ID');

  // 6) Unmigrated module dispatchers invoke authorizeTracker_ EXACTLY ONCE per request
  let authCallCount = 0;
  const origAuth = h.sandbox.authorizeTracker_;
  h.sandbox.authorizeTracker_ = (body: any, allowedRoles?: string[]) => {
    authCallCount += 1;
    return origAuth(body, allowedRoles);
  };
  try {
    authCallCount = 0;
    assert.equal(h.callAction('tracker.profile.list', { token: defAdminToken }).success, true);
    assert.equal(authCallCount, 1);

    authCallCount = 0;
    assert.equal(h.callAction('tracker.offer.getWorkspace', { token: defAdminToken }).success, true);
    assert.equal(authCallCount, 1);

    authCallCount = 0;
    assert.equal(h.callAction('tracker.calendar.getStatus', { token: defAdminToken }).success, true);
    assert.equal(authCallCount, 1);
  } finally {
    h.sandbox.authorizeTracker_ = origAuth;
  }
});
