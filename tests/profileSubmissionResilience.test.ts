import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { postAppsScriptTracker, TrackerApiError } from '../src/services/trackerApi';

function withMockFetch(
  impl: (url: string | URL | Request, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = impl as typeof fetch;
  return run().finally(() => {
    globalThis.fetch = originalFetch;
  });
}

test('postAppsScriptTracker sends CORS-safe text/plain POST with body token and no Authorization header', async () => {
  let capturedInit: RequestInit | undefined;
  let capturedBody: Record<string, unknown> | undefined;

  await withMockFetch(
    async (_url, init) => {
      capturedInit = init;
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ success: true, data: { profiles: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
    async () => {
      const data = await postAppsScriptTracker<{ profiles: unknown[] }>(
        'tracker.profile.list',
        { token: 'tok-123' }
      );
      assert.deepEqual(data, { profiles: [] });
    }
  );

  assert.equal(capturedInit?.method, 'POST');
  assert.equal(capturedInit?.redirect, 'follow');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.equal(headers.Authorization, undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(capturedBody?.action, 'tracker.profile.list');
  assert.equal(capturedBody?.token, 'tok-123');
});

test('postAppsScriptTracker retries idempotent reads once on transient fetch failure', async () => {
  let calls = 0;

  await withMockFetch(
    async () => {
      calls += 1;
      if (calls === 1) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(
        JSON.stringify({ success: true, data: { profiles: [{ submissionId: 'PRF-1' }] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
    async () => {
      const res = await postAppsScriptTracker<{ profiles: Array<{ submissionId: string }> }>(
        'tracker.profile.list',
        { token: 'tok-abc' }
      );
      assert.equal(res.profiles.length, 1);
      assert.equal(res.profiles[0].submissionId, 'PRF-1');
    }
  );

  assert.equal(calls, 2);
});

test('postAppsScriptTracker does NOT retry mutating tracker.profile.create and exposes sanitized diagnostic detail', async () => {
  let calls = 0;

  await withMockFetch(
    async () => {
      calls += 1;
      throw new TypeError('Failed to fetch from https://script.google.com/secret?token=xyz');
    },
    async () => {
      await assert.rejects(
        () =>
          postAppsScriptTracker('tracker.profile.create', {
            token: 'tok-secret',
            profile: { requirementId: 'REQ-1', candidateName: 'Test Candidate' },
          }),
        (err: unknown) => {
          assert.ok(err instanceof TrackerApiError);
          assert.equal(err.code, 'NETWORK_ERROR');
          assert.match(err.message, /Unable to reach the authentication and tracker server/);
          assert.match(err.message, /\[url\]/);
          assert.doesNotMatch(err.message, /token=xyz/);
          assert.match(err.message, /avoid duplicates/i);
          return true;
        }
      );
    }
  );

  assert.equal(calls, 1);
});

test('postAppsScriptTracker maps AbortError to REQUEST_TIMEOUT without retrying write actions', async () => {
  let calls = 0;

  await withMockFetch(
    async () => {
      calls += 1;
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    },
    async () => {
      await assert.rejects(
        () =>
          postAppsScriptTracker('tracker.profile.create', {
            token: 'tok-1',
            profile: { requirementId: 'REQ-1' },
          }),
        (err: unknown) => {
          assert.ok(err instanceof TrackerApiError);
          assert.equal(err.code, 'REQUEST_TIMEOUT');
          assert.match(err.message, /took too long to respond/);
          assert.match(err.message, /already saved/i);
          return true;
        }
      );
    }
  );

  assert.equal(calls, 1);
});

test('postAppsScriptTracker reports offline state when navigator.onLine is false', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });

  try {
    await withMockFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => {
        await assert.rejects(
          () => postAppsScriptTracker('tracker.profile.list', { token: 'tok-1' }),
          (err: unknown) => {
            assert.ok(err instanceof TrackerApiError);
            assert.equal(err.code, 'NETWORK_ERROR');
            assert.match(err.message, /offline/i);
            return true;
          }
        );
      }
    );
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }
});

test('postAppsScriptTracker handles empty and non-JSON responses clearly', async () => {
  await withMockFetch(
    async () => new Response('', { status: 200 }),
    async () => {
      await assert.rejects(
        () => postAppsScriptTracker('tracker.profile.create', { token: 'tok' }),
        (err: unknown) => {
          assert.ok(err instanceof TrackerApiError);
          assert.equal(err.code, 'INVALID_RESPONSE');
          return true;
        }
      );
    }
  );

  await withMockFetch(
    async () => new Response('<html>Apps Script Error</html>', { status: 200 }),
    async () => {
      await assert.rejects(
        () => postAppsScriptTracker('tracker.profile.create', { token: 'tok' }),
        (err: unknown) => {
          assert.ok(err instanceof TrackerApiError);
          assert.equal(err.code, 'BACKEND_UNAVAILABLE');
          return true;
        }
      );
    }
  );
});

function createProfileGasHarness(options?: { omitRoleHelpers?: boolean }) {
  const sheets = new Map<string, any[][]>();
  const events: string[] = [];
  let lockHeld = false;
  let hookSawLockHeld: boolean | null = null;
  let idCounter = 1;

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getDataRange: () => ({
        getValues: () => getRows().map((r) => [...r]),
      }),
      getRange: (row: number, col: number, numRows: number, numCols: number) => ({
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
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    insertSheet: (name: string) => {
      sheets.set(name, []);
      return makeSheet(name);
    },
  };

  const sandbox: Record<string, any> = {
    DEFAULT_COMPANY_ID: 'COMP-1',
    TRACKER_SHEET_NAMES: {
      USERS: 'Users',
      REQUIREMENTS: 'Requirements',
    },
    TRACKER_HEADERS: {
      USERS: ['userId', 'name', 'email', 'role', 'status', 'companyId'],
      REQUIREMENTS: ['requirementId', 'jobTitle', 'status', 'assignedRecruiterIds', 'companyId'],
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
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _content: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._content;
        },
      }),
    },
    getTrackerSpreadsheet_: () => ss,
    ensureTrackerSheet_: (spreadsheet: any, name: string, headers: string[]) => {
      let sh = spreadsheet.getSheetByName(name);
      if (!sh) {
        sh = spreadsheet.insertSheet(name);
        sh.appendRow(headers);
      }
      return sh;
    },
    readUsersRows_: () => [
      { userId: 'USR-REC-1', name: 'Rec One', email: 'rec@comp1.com', role: 'RECRUITER', companyId: 'COMP-1' },
      { userId: 'USR-MGR-1', name: 'Mgr One', email: 'mgr@comp1.com', role: 'MANAGER', companyId: 'COMP-1' },
    ],
    readRequirementsRows_: () => [
      {
        requirementId: 'REQ-1',
        jobTitle: 'Full Stack Engineer',
        status: 'Open',
        assignedRecruiterIds: ['USR-REC-1'],
        companyId: 'COMP-1',
      },
      {
        requirementId: 'REQ-OTHER',
        jobTitle: 'Other Org Role',
        status: 'Open',
        assignedRecruiterIds: ['USR-REC-2'],
        companyId: 'COMP-2',
      },
    ],
    normalizeEmail_: (v: string) => String(v || '').trim().toLowerCase(),
    isValidEmail_: (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim()),
    sanitizeCell_: (v: unknown) => String(v ?? ''),
    unescapeCell_: (v: unknown) => String(v ?? ''),
    normalizeTimestamp_: (v: unknown) => String(v ?? ''),
    normalizeIsoDate_: (v: unknown) => String(v ?? ''),
    generateTrackerId_: (prefix: string) => `${prefix}-${idCounter++}`,
    trackerError_: (code: string, message: string) => {
      const err: any = new Error(message);
      err.trackerCode = code;
      return err;
    },
    trackerJsonResponse_: (payload: unknown) => ({
      getContent: () => JSON.stringify(payload),
    }),
    enforceRecordCompanyAccess_: (auth: any, companyId: string) => {
      if (auth.role !== 'SUPER_ADMIN' && auth.companyId !== companyId) {
        const err: any = new Error('Cross-company access denied.');
        err.trackerCode = 'FORBIDDEN';
        throw err;
      }
    },
    resolveEffectiveCompanyScope_: (auth: any, requestedCompanyId?: string) => {
      if (auth.role === 'SUPER_ADMIN') {
        return requestedCompanyId && requestedCompanyId !== 'ALL' ? requestedCompanyId : '';
      }
      if (requestedCompanyId && requestedCompanyId !== auth.companyId) {
        const err: any = new Error('Cross-company access denied.');
        err.trackerCode = 'FORBIDDEN';
        throw err;
      }
      return auth.companyId;
    },
    authorizeTracker_: (body: any) => body.__auth,
    triggerInterviewAutomationStageHook_: (_ss: any, submissionId: string, stage: string) => {
      hookSawLockHeld = lockHeld;
      events.push(`hook:${stage}:${submissionId}`);
    },
  };

  if (!options?.omitRoleHelpers) {
    sandbox.isPlatformAdminRole_ = (r: string) => r === 'SUPER_ADMIN';
    sandbox.isCompanyAdminRole_ = (r: string) => r === 'Admin' || r === 'Manager' || r === 'MANAGER';
    sandbox.isRecruiterRole_ = (r: string) => r === 'Recruiter' || r === 'RECRUITER';
  }

  vm.createContext(sandbox);
  const code = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.profileSubmissions.gs'),
    'utf8'
  );
  vm.runInContext(code, sandbox, { filename: 'Code.profileSubmissions.gs' });

  return {
    sandbox,
    events,
    getHookSawLockHeld: () => hookSawLockHeld,
    resetEvents: () => {
      events.length = 0;
      hookSawLockHeld = null;
    },
  };
}

test('handleProfileCreate_ and handleProfileUpdateStage_ release script lock BEFORE follow-up hooks', () => {
  const h = createProfileGasHarness();
  const recruiterAuth = {
    userId: 'USR-REC-1',
    name: 'Rec One',
    email: 'rec@comp1.com',
    role: 'RECRUITER',
    companyId: 'COMP-1',
  };

  const created = h.sandbox.handleProfileCreate_(
    {
      requirementId: 'REQ-1',
      candidateName: 'Priya Nair',
      mobile: '9876543210',
      email: 'priya@example.com',
      totalExperience: '5',
      currentCompany: 'Acme Tech',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 days',
      location: 'Bengaluru',
    },
    recruiterAuth
  );

  assert.ok(created.profile.submissionId);
  assert.equal(h.getHookSawLockHeld(), false, 'lock must be released before Profile Submission hook runs');
  assert.ok(
    h.events.indexOf('lock:release') < h.events.indexOf(`hook:Profile Submission:${created.profile.submissionId}`)
  );

  h.resetEvents();
  const stageResult = h.sandbox.handleProfileUpdateStage_(
    {
      submissionId: created.profile.submissionId,
      interviewStatus: 'Interviewed',
      notes: 'Panel completed',
    },
    recruiterAuth
  );

  assert.equal(stageResult.changedCount, 1);
  assert.equal(h.getHookSawLockHeld(), false, 'lock must be released before Interview Completion hook runs');
  assert.ok(
    h.events.indexOf('lock:release') < h.events.indexOf(`hook:Interview Completion:${created.profile.submissionId}`)
  );
});

test('dispatchProfileSubmissionAction_ fallback role checks accept uppercase MANAGER and RECRUITER and preserve tenant isolation', () => {
  const h = createProfileGasHarness({ omitRoleHelpers: true });
  const recAuth = {
    userId: 'USR-REC-1',
    name: 'Rec One',
    email: 'rec@comp1.com',
    role: 'RECRUITER',
    companyId: 'COMP-1',
  };
  const mgrAuth = {
    userId: 'USR-MGR-1',
    name: 'Mgr One',
    email: 'mgr@comp1.com',
    role: 'MANAGER',
    companyId: 'COMP-1',
  };

  const createRes = JSON.parse(
    h.sandbox.dispatchProfileSubmissionAction_('tracker.profile.create', {
      __auth: recAuth,
      profile: {
        requirementId: 'REQ-1',
        candidateName: 'Aarav Patel',
        mobile: '9988776655',
        email: 'aarav@example.com',
        totalExperience: '6',
        currentCompany: 'Beta Corp',
        currentCtc: '20 LPA',
        expectedCtc: '26 LPA',
        noticePeriod: '15 days',
      },
    }).getContent()
  );
  assert.equal(createRes.success, true, createRes.message);

  // Duplicate check preserved
  const dupRes = JSON.parse(
    h.sandbox.dispatchProfileSubmissionAction_('tracker.profile.create', {
      __auth: recAuth,
      profile: {
        requirementId: 'REQ-1',
        candidateName: 'Aarav Dup',
        mobile: '9988776655',
        email: 'aarav@example.com',
        totalExperience: '6',
        currentCompany: 'Beta Corp',
        currentCtc: '20 LPA',
        expectedCtc: '26 LPA',
        noticePeriod: '15 days',
      },
    }).getContent()
  );
  assert.equal(dupRes.success, false);
  assert.equal(dupRes.code, 'DUPLICATE_PROFILE');

  // Cross-tenant create blocked
  const crossTenantRes = JSON.parse(
    h.sandbox.dispatchProfileSubmissionAction_('tracker.profile.create', {
      __auth: mgrAuth,
      profile: {
        requirementId: 'REQ-OTHER',
        candidateName: 'Intruder',
        mobile: '9111222333',
        email: 'intruder@example.com',
        totalExperience: '4',
        currentCompany: 'Co',
        currentCtc: '12 LPA',
        expectedCtc: '16 LPA',
        noticePeriod: '30 days',
      },
    }).getContent()
  );
  assert.equal(crossTenantRes.success, false);
  assert.equal(crossTenantRes.code, 'FORBIDDEN');

  // Canonical ADMIN_MANAGER can list company profiles
  const listRes = JSON.parse(
    h.sandbox.dispatchProfileSubmissionAction_('tracker.profile.list', {
      __auth: { ...mgrAuth, role: 'ADMIN_MANAGER' },
    }).getContent()
  );
  assert.equal(listRes.success, true, listRes.message);
  assert.equal(listRes.data.profiles.length, 1);
});
