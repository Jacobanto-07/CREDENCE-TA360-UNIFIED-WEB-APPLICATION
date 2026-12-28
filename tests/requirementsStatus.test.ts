import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

function createTrackerRequirementsHarness() {
  const sheets = new Map<string, any[][]>();
  let idSeq = 0;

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
        setValues: (vals: any[][]) => {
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
      appendRow: (row: any[]) => {
        getRows().push([...row]);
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

  const sandbox: Record<string, any> = {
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
        return `00000000-0000-4000-8000-${String(idSeq).padStart(12, '0')}`;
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
  vm.createContext(sandbox);
  vm.runInContext(gsCode, sandbox);

  // Initialize tracker sheets via the real setup function
  sandbox.setupTrackerSheets();
  ss.getSheetByName('Tracker_Users')?.appendRow([
    'USR-1',
    'Recruiter One',
    'rec1@example.com',
    'Recruiter',
    'Active',
    '2026-01-01T00:00:00.000Z',
    'COMP-DEFAULT',
    '',
    '2026-01-01T00:00:00.000Z',
    'TEST_SEED',
  ]);
  const adminAuth = {
    userId: 'USR-ADMIN',
    name: 'Admin User',
    email: 'admin@example.com',
    role: 'Admin',
    companyId: 'COMP-DEFAULT',
  };

  return {
    upsert: (input: Record<string, any>) => sandbox.handleTrackerUpsertRequirement_(input, adminAuth),
    readAllState: () => sandbox.readAllTrackerState_(),
    sheets,
  };
}

test('Requirement status persists across Open, On Hold, and Closed without creating duplicates', () => {
  const h = createTrackerRequirementsHarness();

  // 1. Create new requirement -> always Open
  const created = h.upsert({
    jobTitle: 'Java Developer',
    companyName: 'Credence Bright Labs',
    department: 'Engineering',
    location: 'Bengaluru',
    openings: 2,
    assignedRecruiterIds: ['USR-1'],
    priority: 'High',
    status: 'Open',
  });
  const reqId = created.requirement.requirementId;
  assert.equal(created.requirement.status, 'Open');
  assert.equal(created.state.requirements.length, 1);

  // 2. Edit requirement status Open -> On Hold (in-place update, no duplicate row)
  const onHold = h.upsert({
    requirementId: reqId,
    jobTitle: 'Java Developer',
    companyName: 'Credence Bright Labs',
    department: 'Engineering',
    location: 'Bengaluru',
    openings: 2,
    assignedRecruiterIds: ['USR-1'],
    priority: 'High',
    status: 'On Hold',
  });
  assert.equal(onHold.requirement.status, 'On Hold');
  assert.equal(onHold.state.requirements.length, 1);

  // Simulate page refresh / re-login read
  const afterRefresh1 = h.readAllState();
  assert.equal(afterRefresh1.requirements.length, 1);
  assert.equal(afterRefresh1.requirements[0].status, 'On Hold');

  // 3. Action On Hold -> Resume (Open)
  const resumed = h.upsert({
    requirementId: reqId,
    jobTitle: 'Java Developer',
    department: 'Engineering',
    location: 'Bengaluru',
    openings: 2,
    assignedRecruiterIds: ['USR-1'],
    priority: 'High',
    status: 'Open',
  });
  assert.equal(resumed.requirement.status, 'Open');
  assert.equal(resumed.state.requirements.length, 1);

  // 4. Action Open -> Close (Closed)
  const closed = h.upsert({
    requirementId: reqId,
    jobTitle: 'Java Developer',
    department: 'Engineering',
    location: 'Bengaluru',
    openings: 2,
    assignedRecruiterIds: ['USR-1'],
    priority: 'High',
    status: 'Closed',
  });
  assert.equal(closed.requirement.status, 'Closed');
  assert.equal(closed.state.requirements.length, 1);

  // Simulate re-login read
  const afterRefresh2 = h.readAllState();
  assert.equal(afterRefresh2.requirements.length, 1);
  assert.equal(afterRefresh2.requirements[0].status, 'Closed');

  // 5. Action Closed -> Reopen (Open)
  const reopened = h.upsert({
    requirementId: reqId,
    jobTitle: 'Java Developer',
    department: 'Engineering',
    location: 'Bengaluru',
    openings: 2,
    assignedRecruiterIds: ['USR-1'],
    priority: 'High',
    status: 'Open',
  });
  assert.equal(reopened.requirement.status, 'Open');
  assert.equal(reopened.state.requirements.length, 1);
  // Sheet has exactly 1 header row + 1 requirement row (zero duplicates)
  assert.equal(h.sheets.get('Requirements')!.length, 2);
});
