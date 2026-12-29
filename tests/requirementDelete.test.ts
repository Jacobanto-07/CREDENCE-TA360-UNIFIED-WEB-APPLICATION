import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

function createTrackerDeleteHarness() {
  const sheets = new Map<string, unknown[][]>();
  let idSeq = 0;
  let flushCount = 0;
  let authRole: 'ADMIN_MANAGER' | 'RECRUITER' | null = 'ADMIN_MANAGER';

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getDataRange: () => ({
        getValues: () => getRows().map((r) => [...r]),
      }),
      getLastRow: () => getRows().length,
      getLastColumn: () => Math.max(0, ...getRows().map((r) => r.length)),
      setFrozenRows: () => undefined,
      getRange: (row: number, col: number, numRows: number, numCols: number) => ({
        setValues: (vals: unknown[][]) => {
          const data = getRows();
          for (let r = 0; r < numRows; r++) {
            const target = row - 1 + r;
            while (data.length <= target) data.push([]);
            for (let c = 0; c < numCols; c++) {
              data[target][col - 1 + c] = vals[r][c];
            }
          }
        },
        getValues: () => {
          const data = getRows();
          return Array.from({ length: numRows }, (_, r) =>
            (data[row - 1 + r] || []).slice(col - 1, col - 1 + numCols)
          );
        },
      }),
      appendRow: (row: unknown[]) => {
        getRows().push([...row]);
      },
      deleteRow: (rowNumber: number) => {
        if (rowNumber < 1 || rowNumber > getRows().length) {
          throw new Error(`Invalid rowNumber: ${rowNumber}`);
        }
        getRows().splice(rowNumber - 1, 1);
      },
    };
  }

  const ss = {
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    insertSheet: (name: string) => {
      sheets.set(name, []);
      return makeSheet(name);
    },
  };

  const sandbox: Record<string, unknown> = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    JSON,
    parseInt,
    isFinite,
    LockService: {
      getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => null,
        setProperty: () => undefined,
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      flush: () => {
        flushCount += 1;
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        setMimeType: () => txt,
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: () => [1, 2, 3, 4],
      base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
      base64EncodeWebSafe: (bytes: number[]) => Buffer.from(bytes).toString('base64url'),
      getUuid: () => {
        idSeq += 1;
        return `${idSeq.toString(16).padStart(8, '0')}-0000-4000-8000-${String(idSeq).padStart(12, '0')}`;
      },
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'admin@example.com' }),
    },
  };

  const gsCode = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.tracker.gs'),
    'utf8'
  );
  new vm.Script(gsCode, { filename: 'Code.tracker.gs' });
  vm.createContext(sandbox);
  vm.runInContext(gsCode, sandbox);

  (sandbox.setupTrackerSheets as () => void)();
  const usersSheet = ss.getSheetByName('Tracker_Users');
  usersSheet?.appendRow([
    'USR-REC',
    'Recruiter User',
    'recruiter@example.com',
    'Recruiter',
    'Active',
    '2026-01-01T00:00:00.000Z',
    'COMP-DEFAULT',
    '',
    '2026-01-01T00:00:00.000Z',
    'TEST_SEED',
  ]);

  // Override authorizeTracker_ strictly to simulate Admin / Recruiter / Unauthenticated calls
  sandbox.authorizeTracker_ = (_body: unknown, allowedRoles: string[]) => {
    if (!authRole) {
      const err = new Error('Authentication required.') as Error & { trackerCode?: string };
      err.trackerCode = 'UNAUTHORIZED';
      throw err;
    }
    if (!allowedRoles.includes(authRole)) {
      const err = new Error('Admin access required.') as Error & { trackerCode?: string };
      err.trackerCode = 'FORBIDDEN';
      throw err;
    }
    return {
      user: {
        userId: authRole === 'ADMIN_MANAGER' ? 'USR-ADMIN' : 'USR-REC',
        name: authRole === 'ADMIN_MANAGER' ? 'Admin / Manager User' : 'Recruiter User',
        email: authRole === 'ADMIN_MANAGER' ? 'admin@example.com' : 'recruiter@example.com',
        role: authRole,
      },
    };
  };

  function post(body: Record<string, unknown>) {
    const raw = (sandbox.dispatchTrackerAction_ as (payload: unknown) => string)(body);
    return JSON.parse(raw) as {
      success: boolean;
      code?: string;
      message?: string;
      data?: Record<string, unknown>;
    };
  }

  return {
    post,
    sheets,
    setRole: (role: 'ADMIN_MANAGER' | 'RECRUITER' | null) => {
      authRole = role;
    },
    getFlushCount: () => flushCount,
  };
}

test('tracker.deleteRequirement enforces Admin RBAC, permanently removes only the target row, flushes, and preserves candidate submissions', () => {
  const h = createTrackerDeleteHarness();

  const req1Res = h.post({
    action: 'tracker.upsertRequirement',
    token: 'tok-admin',
    requirement: {
      jobTitle: 'Senior React Developer',
      companyName: 'Credence Labs',
      department: 'Engineering',
      location: 'Bengaluru',
      openings: 2,
      assignedRecruiterIds: ['USR-REC'],
      priority: 'High',
      status: 'Open',
    },
  });
  assert.equal(req1Res.success, true);
  const req1Id = (req1Res.data as { requirement: { requirementId: string } }).requirement
    .requirementId;

  const req2Res = h.post({
    action: 'tracker.upsertRequirement',
    token: 'tok-admin',
    requirement: {
      jobTitle: 'Java Backend Engineer',
      companyName: 'Credence Labs',
      department: 'Engineering',
      location: 'Hyderabad',
      openings: 1,
      assignedRecruiterIds: ['USR-REC'],
      priority: 'Medium',
      status: 'Open',
    },
  });
  assert.equal(req2Res.success, true);
  const req2Id = (req2Res.data as { requirement: { requirementId: string } }).requirement
    .requirementId;

  // Seed unrelated submission and profile records to ensure they are untouched
  h.sheets.set('Daily_Submissions', [
    ['submissionId', 'submissionDate', 'recruiterId', 'requirementId', 'profilesSubmitted'],
    ['SUB-1', '2026-12-26', 'USR-REC', req1Id, 3],
  ]);
  h.sheets.set('Profile_Submissions', [
    ['submissionId', 'requirementId', 'candidateName'],
    ['PRF-1', req1Id, 'Asha Rao'],
  ]);

  // 1. Unauthenticated -> UNAUTHORIZED
  h.setRole(null);
  const unauthRes = h.post({ action: 'tracker.deleteRequirement', requirementId: req1Id });
  assert.equal(unauthRes.success, false);
  assert.equal(unauthRes.code, 'UNAUTHORIZED');

  // 2. Recruiter -> FORBIDDEN
  h.setRole('RECRUITER');
  const recRes = h.post({
    action: 'tracker.deleteRequirement',
    token: 'tok-rec',
    requirementId: req1Id,
  });
  assert.equal(recRes.success, false);
  assert.equal(recRes.code, 'FORBIDDEN');

  // 3. Admin / Manager with missing requirementId -> VALIDATION_ERROR
  h.setRole('ADMIN_MANAGER');
  const blankRes = h.post({
    action: 'tracker.deleteRequirement',
    token: 'tok-admin',
    requirementId: '   ',
  });
  assert.equal(blankRes.success, false);
  assert.equal(blankRes.code, 'VALIDATION_ERROR');

  // 4. Admin with unknown requirementId -> NOT_FOUND
  const missingRes = h.post({
    action: 'tracker.deleteRequirement',
    token: 'tok-admin',
    requirementId: 'REQ-DOES-NOT-EXIST',
  });
  assert.equal(missingRes.success, false);
  assert.equal(missingRes.code, 'NOT_FOUND');

  // Nothing deleted yet
  assert.equal(h.sheets.get('Requirements')?.length, 3); // header + 2 rows

  // 5. Admin deletes req1
  const flushBefore = h.getFlushCount();
  const deleteRes = h.post({
    action: 'tracker.deleteRequirement',
    token: 'tok-admin',
    requirementId: req1Id,
  });
  assert.equal(deleteRes.success, true);
  assert.equal(deleteRes.data?.deleted, true);
  assert.equal(deleteRes.data?.requirementId, req1Id);
  assert.equal(h.getFlushCount(), flushBefore + 1);

  const stateAfter = deleteRes.data?.state as { requirements: Array<{ requirementId: string }> };
  assert.equal(stateAfter.requirements.length, 1);
  assert.equal(stateAfter.requirements[0].requirementId, req2Id);

  // 6. Verify persistence across fresh tracker.getState
  const refreshed = h.post({ action: 'tracker.getState', token: 'tok-admin' });
  assert.equal(refreshed.success, true);
  const refreshedReqs = (refreshed.data as { requirements: Array<{ requirementId: string }> })
    .requirements;
  assert.equal(refreshedReqs.length, 1);
  assert.equal(refreshedReqs[0].requirementId, req2Id);

  // 7. Second delete returns NOT_FOUND
  const secondDelete = h.post({
    action: 'tracker.deleteRequirement',
    token: 'tok-admin',
    requirementId: req1Id,
  });
  assert.equal(secondDelete.success, false);
  assert.equal(secondDelete.code, 'NOT_FOUND');

  // 8. Candidate submissions & daily submissions remain untouched
  assert.equal(h.sheets.get('Daily_Submissions')?.length, 2);
  assert.equal(h.sheets.get('Profile_Submissions')?.length, 2);
});

test('RequirementsPage wires DeleteConfirmModal to real backend deleteRequirement with Admin guard and refresh', () => {
  const apiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/trackerApi.ts'),
    'utf8'
  );
  const ctxSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/context/TrackerContext.tsx'),
    'utf8'
  );
  const pageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/admin/RequirementsPage.tsx'),
    'utf8'
  );
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/tracker/DeleteConfirmModal.tsx'),
    'utf8'
  );

  assert.match(apiSrc, /'tracker\.deleteRequirement'/);
  assert.match(apiSrc, /remote\.deleted !== true/);
  assert.match(ctxSrc, /removeRequirement/);
  assert.match(pageSrc, /await removeRequirement\(target\.requirementId\)/);
  assert.match(pageSrc, /await refresh\(\)/);
  assert.match(pageSrc, /if \(!isAdmin \|\| !token\)/);
  assert.match(pageSrc, /onConfirm=\{handleConfirmDelete\}/);
  assert.match(modalSrc, /role="alert"/);
  assert.match(modalSrc, /onConfirm/);
});
