import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

interface MockSheet {
  name: string;
  rows: unknown[][];
}

interface MockFile {
  id: string;
  name: string;
  mimeType: string;
  bytes: Buffer;
  folderId: string;
  url: string;
}

interface MockFolder {
  id: string;
  name: string;
  parentId: string;
}

function createSharedPoolHarness() {
  let idSeq = 1;
  const props = new Map<string, string>();
  const cache = new Map<string, string>();
  const sheets = new Map<string, MockSheet>();
  const files = new Map<string, MockFile>();
  const folders = new Map<string, MockFolder>();
  let driveCreateCount = 0;

  const centralFolder: MockFolder = {
    id: 'FOLDER-CENTRAL-RESUMES',
    name: 'Resumes',
    parentId: 'FOLDER-ROOT',
  };
  folders.set('FOLDER-ROOT', { id: 'FOLDER-ROOT', name: 'Credence TA360', parentId: '' });
  folders.set(centralFolder.id, centralFolder);

  props.set('TRACKER_SHEET_ID', 'SS-MASTER');
  props.set('AUTH_HMAC_SECRET', 'shared-pool-test-secret-32chars-minimum');
  props.set('SUPER_ADMIN_EMAIL', 'jacoban335@gmail.com');
  props.set('WORKSPACE_FOLDER_ID', 'FOLDER-ROOT');
  props.set('RESUME_FOLDER_ID', centralFolder.id);
  props.set('PROFILE_RESUMES_DRIVE_FOLDER_ID', centralFolder.id);

  function makeRange(sheet: MockSheet, row: number, col: number, numRows: number, numCols: number) {
    return {
      getValues: () => {
        const out: unknown[][] = [];
        for (let r = 0; r < numRows; r++) {
          const src = sheet.rows[row - 1 + r] || [];
          const rowOut: unknown[] = [];
          for (let c = 0; c < numCols; c++) {
            rowOut.push(src[col - 1 + c] ?? '');
          }
          out.push(rowOut);
        }
        return out;
      },
      setValues: (vals: unknown[][]) => {
        for (let r = 0; r < vals.length; r++) {
          const targetIdx = row - 1 + r;
          while (sheet.rows.length <= targetIdx) sheet.rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            sheet.rows[targetIdx][col - 1 + c] = vals[r][c];
          }
        }
      },
      getValue: () => (sheet.rows[row - 1] || [])[col - 1] ?? '',
      setValue: (v: unknown) => {
        while (sheet.rows.length <= row - 1) sheet.rows.push([]);
        sheet.rows[row - 1][col - 1] = v;
      },
      setFontWeight: () => undefined,
      setBackground: () => undefined,
    };
  }

  function makeSheetWrapper(sheet: MockSheet) {
    return {
      getName: () => sheet.name,
      getLastRow: () => sheet.rows.length,
      getLastColumn: () => sheet.rows.reduce((m, r) => Math.max(m, r.length), 0),
      getDataRange: () => {
        const numRows = Math.max(1, sheet.rows.length);
        const numCols = Math.max(1, sheet.rows.reduce((m, r) => Math.max(m, r.length), 0));
        return makeRange(sheet, 1, 1, numRows, numCols);
      },
      getRange: (r: number, c: number, nr = 1, nc = 1) => makeRange(sheet, r, c, nr, nc),
      appendRow: (row: unknown[]) => {
        sheet.rows.push(row.slice());
      },
      setFrozenRows: () => undefined,
    };
  }

  const ssWrapper = {
    getId: () => 'SS-MASTER',
    getName: () => 'Credence TA360 Master',
    getSheetByName: (name: string) => {
      const s = sheets.get(name);
      return s ? makeSheetWrapper(s) : null;
    },
    getSheets: () => Array.from(sheets.values()).map(makeSheetWrapper),
    insertSheet: (name: string) => {
      const s: MockSheet = { name, rows: [] };
      sheets.set(name, s);
      return makeSheetWrapper(s);
    },
  };

  function makeFileWrapper(f: MockFile) {
    return {
      getId: () => f.id,
      getName: () => f.name,
      getUrl: () => f.url,
      setContent: (txt: string) => {
        f.bytes = Buffer.from(txt, 'utf8');
      },
      getBlob: () => ({
        getBytes: () => Array.from(f.bytes),
        getContentType: () => f.mimeType,
        getDataAsString: () => f.bytes.toString('utf8'),
      }),
    };
  }

  function makeFolderWrapper(folder: MockFolder) {
    return {
      getId: () => folder.id,
      getName: () => folder.name,
      createFile: (blobOrName: any, content?: string, mimeType?: string) => {
        driveCreateCount += 1;
        const fid = `FILE-${idSeq++}`;
        const f: MockFile =
          typeof blobOrName === 'string'
            ? {
                id: fid,
                name: blobOrName,
                mimeType: mimeType || 'text/plain',
                bytes: Buffer.from(content || '', 'utf8'),
                folderId: folder.id,
                url: `https://drive.google.com/file/d/${fid}/view`,
              }
            : {
                id: fid,
                name: blobOrName.name || 'resume.pdf',
                mimeType: blobOrName.mimeType || 'application/pdf',
                bytes: Buffer.from(blobOrName.bytes || []),
                folderId: folder.id,
                url: `https://drive.google.com/file/d/${fid}/view`,
              };
        files.set(fid, f);
        return makeFileWrapper(f);
      },
      getFilesByName: (name: string) => {
        const list = Array.from(files.values())
          .filter((f) => f.folderId === folder.id && f.name === name)
          .map(makeFileWrapper);
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      getFoldersByName: (name: string) => {
        const list = Array.from(folders.values())
          .filter((f) => f.parentId === folder.id && f.name === name)
          .map(makeFolderWrapper);
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      createFolder: (name: string) => {
        const newId = `FOLDER-${idSeq++}`;
        const nf: MockFolder = { id: newId, name, parentId: folder.id };
        folders.set(newId, nf);
        return makeFolderWrapper(nf);
      },
    };
  }

  const sandbox: Record<string, any> = {
    console,
    Date,
    Math,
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
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ssWrapper,
      openById: () => ssWrapper,
      flush: () => undefined,
    },
    DriveApp: {
      getFolderById: (id: string) => {
        const f = folders.get(id);
        if (!f) throw new Error(`Folder not found: ${id}`);
        return makeFolderWrapper(f);
      },
      getFileById: (id: string) => {
        const f = files.get(id);
        if (!f) throw new Error(`File not found: ${id}`);
        return makeFileWrapper(f);
      },
      getFoldersByName: (name: string) => {
        const list = Array.from(folders.values())
          .filter((f) => f.name === name)
          .map(makeFolderWrapper);
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      createFolder: (name: string) => {
        const newId = `FOLDER-${idSeq++}`;
        const nf: MockFolder = { id: newId, name, parentId: '' };
        folders.set(newId, nf);
        return makeFolderWrapper(nf);
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props.get(k) ?? null,
        setProperty: (k: string, v: string) => {
          props.set(k, v);
        },
        deleteProperty: (k: string) => {
          props.delete(k);
        },
        getProperties: () => Object.fromEntries(props.entries()),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => cache.get(k) ?? null,
        put: (k: string, v: string) => {
          cache.set(k, v);
        },
        remove: (k: string) => {
          cache.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => undefined,
        releaseLock: () => undefined,
      }),
    },
    MailApp: {
      sendEmail: () => undefined,
    },
    Session: {
      getScriptTimeZone: () => 'UTC',
      getEffectiveUser: () => ({ getEmail: () => 'jacoban335@gmail.com' }),
    },
    Logger: { log: () => undefined },
    MimeType: { PLAIN_TEXT: 'text/plain' },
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
    Utilities: {
      getUuid: () => `uuid-${idSeq++}`,
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_alg: string, input: string) =>
        Array.from(Buffer.from(input.padEnd(32, 'x').slice(0, 32), 'utf8')),
      computeHmacSha256Signature: (value: string, key: string) => {
        return Array.from(crypto.createHmac('sha256', key).update(value).digest());
      },
      base64Encode: (bytes: number[] | Uint8Array) =>
        Buffer.from(bytes as number[]).toString('base64'),
      base64EncodeWebSafe: (bytes: number[] | Uint8Array) =>
        Buffer.from(bytes as number[]).toString('base64url'),
      base64Decode: (str: string) => Array.from(Buffer.from(str, 'base64')),
      base64DecodeWebSafe: (b64: string) => {
        const norm = String(b64).replace(/-/g, '+').replace(/_/g, '/');
        return Array.from(Buffer.from(norm, 'base64'));
      },
      newBlob: (contentOrBytes: string | number[] | Uint8Array, mime?: string, name?: string) => {
        const buf =
          typeof contentOrBytes === 'string'
            ? Buffer.from(contentOrBytes, 'utf8')
            : Buffer.from(Uint8Array.from(contentOrBytes as any));
        return {
          bytes: Array.from(buf),
          mimeType: mime || 'text/plain',
          name: name || 'file',
          _content: buf.toString('utf8'),
          _bytes: Array.from(buf),
          _mime: mime || 'text/plain',
          _name: name || 'file',
          getBytes: () => Array.from(buf),
          getContentType: () => mime || 'text/plain',
          getDataAsString: () => buf.toString('utf8'),
        };
      },
      formatDate: (d: Date, _tz: string, fmt: string) => {
        const iso = d.toISOString();
        return fmt === 'yyyy-MM-dd' ? iso.slice(0, 10) : iso.slice(11, 16);
      },
    },
  };

  const context = vm.createContext(sandbox);
  for (const gs of [
    'docs/Code.gs',
    'docs/Code.tracker.gs',
    'docs/Code.profileSubmissions.gs',
    'docs/Code.offersOnboarding.gs',
    'docs/Code.interviewAutomation.gs',
  ]) {
    vm.runInContext(read(gs), context, { filename: gs });
  }

  // Seed companies, users, requirements
  const compSheet = sandbox.ensureTrackerSheet_(
    ssWrapper,
    sandbox.TRACKER_SHEET_NAMES.COMPANIES,
    sandbox.TRACKER_HEADERS.COMPANIES
  );
  compSheet.appendRow([
    'COMP-DEFAULT',
    'Credence Bright Labs',
    'Active',
    '',
    '',
    '',
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    'SYSTEM',
  ]);
  compSheet.appendRow([
    'COMP-B',
    'Beta Corp',
    'Active',
    '',
    '',
    '',
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    'SYSTEM',
  ]);

  // Seed Bootstrap Super Admin
  let lastMailBody = '';
  sandbox.MailApp.sendEmail = (opts: any) => {
    lastMailBody = String(opts.body || '');
  };
  const bs = sandbox.prepareSuperAdminBootstrap_('jacoban335@gmail.com');
  const reqOtp = callAction('tracker.bootstrapSuperAdminRequestOtp', {
    email: 'jacoban335@gmail.com',
    setupSecret: bs.setupSecret,
  });
  assert.equal(reqOtp.success, true);

  const superOtp = lastMailBody.match(/\b(\d{6})\b/)?.[1];
  assert.ok(superOtp);
  const ver = callAction('tracker.bootstrapSuperAdminVerify', {
    email: 'jacoban335@gmail.com',
    setupSecret: bs.setupSecret,
    otp: superOtp,
  });
  assert.equal(ver.success, true);
  const superToken: string = ver.data.token;

  function loginUser(email: string): string {
    lastMailBody = '';
    for (const k of Array.from(cache.keys())) {
      if (k.startsWith('otp_cd_')) cache.delete(k);
    }
    const r = callAction('tracker.authRequestOtp', { email });
    assert.equal(r.success, true, `OTP request failed for ${email}: ${r.message}`);
    const otp = lastMailBody.match(/\b(\d{6})\b/)?.[1];
    assert.ok(otp);
    const v = callAction('tracker.authVerifyOtp', { email, otp });
    assert.equal(v.success, true, `OTP verify failed for ${email}: ${v.message}`);
    return v.data.token;
  }

  function callAction(action: string, body: Record<string, unknown>) {
    const out = sandbox.dispatchTrackerAction_({ action, ...body });
    return JSON.parse(out.getContent());
  }

  // Create Credence Recruiter + Beta Admin Manager + Requirements
  const resU1 = callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-CBL',
      name: 'CBL Recruiter',
      email: 'recruiter@cbl.com',
      role: 'RECRUITER',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(resU1.success, true, `upsertUser CBL Recruiter failed: ${resU1.message}`);

  const resU2 = callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-AM-BETA',
      name: 'Beta Manager',
      email: 'manager@betacorp.com',
      role: 'ADMIN_MANAGER',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  assert.equal(resU2.success, true, `upsertUser Beta Manager failed: ${resU2.message}`);

  const resU3 = callAction('tracker.upsertUser', {
    token: superToken,
    user: {
      userId: 'USR-REC-BETA',
      name: 'Beta Recruiter',
      email: 'recruiter@betacorp.com',
      role: 'RECRUITER',
      status: 'Active',
      companyId: 'COMP-B',
    },
  });
  assert.equal(resU3.success, true, `upsertUser Beta Recruiter failed: ${resU3.message}`);

  const resR1 = callAction('tracker.upsertRequirement', {
    token: superToken,
    requirement: {
      requirementId: 'REQ-CBL-1',
      jobTitle: 'Senior React Engineer',
      department: 'Engineering',
      location: 'Bengaluru',
      companyName: 'Credence Bright Labs',
      companyId: 'COMP-DEFAULT',
      status: 'Open',
      assignedRecruiterIds: ['USR-REC-CBL'],
    },
  });
  assert.equal(resR1.success, true, `upsertRequirement REQ-CBL-1 failed: ${resR1.message}`);

  const resR2 = callAction('tracker.upsertRequirement', {
    token: superToken,
    requirement: {
      requirementId: 'REQ-BETA-1',
      jobTitle: 'Frontend Lead',
      department: 'Engineering',
      location: 'Bengaluru',
      companyName: 'Beta Corp',
      companyId: 'COMP-B',
      status: 'Open',
      assignedRecruiterIds: ['USR-REC-BETA'],
    },
  });
  assert.equal(resR2.success, true, `upsertRequirement REQ-BETA-1 failed: ${resR2.message}`);

  // Seed Companies Registry JSON for Code.gs submitCandidateRegistration
  const regCompanies = [
    {
      id: 'COMP-DEFAULT',
      companyId: 'COMP-DEFAULT',
      name: 'Credence Bright Labs',
      status: 'Active',
      spreadsheetId: 'SS-MASTER',
      resumesFolderId: centralFolder.id,
    },
  ];
  files.set('FILE-REG-COMP', {
    id: 'FILE-REG-COMP',
    name: 'Credence_TA360_Companies.json',
    mimeType: 'text/plain',
    bytes: Buffer.from(JSON.stringify({ companies: regCompanies }), 'utf8'),
    folderId: 'FOLDER-ROOT',
    url: 'https://drive.google.com/file/d/FILE-REG-COMP/view',
  });
  sheets.set('Candidates', {
    name: 'Candidates',
    rows: [
      [
        'Date',
        'Time',
        'Name',
        'Contact',
        'Email',
        'Experience',
        'Applied Role',
        'Current Company',
        'Current CTC',
        'Expected CTC',
        'Notice Period',
        'Source',
        'Resume Filename',
        'Resume URL',
      ],
    ],
  });

  return {
    sandbox,
    sheets,
    files,
    cache,
    props,
    superToken,
    cblRecToken: loginUser('recruiter@cbl.com'),
    betaToken: loginUser('manager@betacorp.com'),
    callAction,
    getDriveCreateCount: () => driveCreateCount,
  };
}

test('Shared Hiring Pool enforces default Pending consent, central private Drive resumes, hard-blocked duplicates, cross-tenant privacy, withdrawal, audit logs, and rate limits', () => {
  const h = createSharedPoolHarness();
  const samplePdfBase64 = Buffer.from('%PDF-1.4\nSample Resume Content').toString('base64');

  // 1) Upload new candidate via CBL Recruiter (Phase 1 allowed for COMP-DEFAULT)
  const created1 = h.callAction('tracker.profile.create', {
    token: h.cblRecToken,
    profile: {
      requirementId: 'REQ-CBL-1',
      candidateName: 'Asha Menon',
      mobile: '9876543210',
      email: 'asha.menon@example.com',
      totalExperience: '6',
      currentCompany: 'Acme Tech',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 Days',
      location: 'Bengaluru',
      remarks: 'PRIVATE-CBL-REMARK-DO-NOT-LEAK',
      resume: {
        fileName: 'asha_resume.pdf',
        mimeType: 'application/pdf',
        base64Content: samplePdfBase64,
      },
    },
  });
  assert.equal(created1.success, true);
  const ashaCandidateId: string = created1.data.profile.candidateId;
  assert.match(ashaCandidateId, /^CND-/);
  assert.equal(created1.data.profile.companyId, 'COMP-DEFAULT');
  const driveCountAfterCreate = h.getDriveCreateCount();

  // Default consent MUST be Pending / Restricted -> Client B CANNOT see Asha!
  const betaSearchPending = h.callAction('tracker.pool.search', {
    token: h.betaToken,
    query: 'Asha',
  });
  assert.equal(betaSearchPending.success, true);
  assert.equal(betaSearchPending.data.candidates.length, 0);

  // Client B uploading duplicate resume for Pending candidate gets neutral DUPLICATE_IN_POOL_RESTRICTED (no data leak, no Drive file created)
  const dupPending = h.callAction('tracker.profile.create', {
    token: h.betaToken,
    profile: {
      requirementId: 'REQ-BETA-1',
      candidateName: 'Asha Menon',
      mobile: '9876543210',
      email: 'asha.menon@example.com',
      totalExperience: '6',
      currentCompany: 'Acme Tech',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 Days',
      location: 'Bengaluru',
      resume: {
        fileName: 'asha_duplicate.pdf',
        mimeType: 'application/pdf',
        base64Content: samplePdfBase64,
      },
    },
  });
  assert.equal(dupPending.code, 'DUPLICATE_IN_POOL_RESTRICTED');
  assert.equal(h.getDriveCreateCount(), driveCountAfterCreate);
  assert.ok(!JSON.stringify(dupPending).includes('PRIVATE-CBL-REMARK-DO-NOT-LEAK'));

  // Offers & Onboarding enforces RBAC & tenant isolation instead of Phase 1 gate
  const betaOfferWs = h.callAction('tracker.offer.getWorkspace', { token: h.betaToken });
  assert.equal(betaOfferWs.success, true);
  assert.equal(betaOfferWs.data.candidates.length, 0);
  assert.equal(
    h.callAction('tracker.offer.getWorkspace', { token: h.betaToken, companyId: 'COMP-DEFAULT' }).code,
    'FORBIDDEN'
  );
  // Interview Automation now enforces RBAC & tenant isolation instead of Phase 1 gate
  assert.equal(
    h.callAction('tracker.calendar.getStatus', { token: h.betaToken }).success,
    true
  );
  assert.equal(
    h.callAction('tracker.schedule.list', { token: h.betaToken, companyId: 'COMP-DEFAULT' }).code,
    'FORBIDDEN'
  );

  // Client B CANNOT change consent or view audit logs
  assert.equal(
    h.callAction('tracker.pool.setConsent', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
      poolConsentStatus: 'Granted',
    }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.callAction('tracker.pool.listAuditLog', { token: h.betaToken }).code,
    'FORBIDDEN'
  );

  // Client B CANNOT select Pending candidate
  assert.equal(
    h.callAction('tracker.pool.selectForRequirement', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
      requirementId: 'REQ-BETA-1',
    }).code,
    'CONSENT_REQUIRED'
  );

  // Client B CANNOT download Pending candidate resume
  assert.equal(
    h.callAction('tracker.pool.getResumeContent', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
    }).code,
    'NOT_FOUND'
  );

  // CBL Recruiter trying to re-upload duplicate resume for Pending candidate is hard-blocked with neutral error & zero new Drive upload
  const dupCblPending = h.callAction('tracker.profile.create', {
    token: h.cblRecToken,
    profile: {
      requirementId: 'REQ-CBL-1',
      candidateName: 'Asha Menon',
      mobile: '9876543210',
      email: 'asha.menon@example.com',
      totalExperience: '6',
      currentCompany: 'Acme Tech',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 Days',
      resume: {
        fileName: 'asha_copy.pdf',
        mimeType: 'application/pdf',
        base64Content: samplePdfBase64,
      },
    },
  });
  assert.equal(dupCblPending.code, 'DUPLICATE_PROFILE');

  // 2) Super Admin grants shared-pool consent for Asha
  const granted = h.callAction('tracker.pool.setConsent', {
    token: h.superToken,
    candidateId: ashaCandidateId,
    poolConsentStatus: 'Granted',
    consentSource: 'Written Email Opt-In',
  });
  assert.equal(granted.success, true);
  assert.equal(granted.data.candidate.poolConsentStatus, 'Granted');
  assert.equal(granted.data.candidate.poolVisibility, 'Shared');

  // 3) Client B can now search & view sanitized profile — ZERO leakage of sourceCompanyId, remarks, CTC, or raw resumeUrl!
  const betaSearch = h.callAction('tracker.pool.search', {
    token: h.betaToken,
    query: 'Asha',
  });
  assert.equal(betaSearch.success, true);
  assert.equal(betaSearch.data.candidates.length, 1);
  const candCard = betaSearch.data.candidates[0];
  assert.equal(candCard.candidateId, ashaCandidateId);
  assert.equal(candCard.alreadySubmittedByYourCompany, false);
  assert.equal(candCard.sourceCompanyId, undefined);
  assert.equal(candCard.resumeUrl, undefined);
  assert.ok(!JSON.stringify(candCard).includes('PRIVATE-CBL-REMARK-DO-NOT-LEAK'));
  assert.ok(!JSON.stringify(candCard).includes('COMP-DEFAULT'));
  assert.ok(!JSON.stringify(candCard).includes('18 LPA'));

  // 4) Client B downloads resume via authenticated backend endpoint (private Drive, logged)
  const dl = h.callAction('tracker.pool.getResumeContent', {
    token: h.betaToken,
    candidateId: ashaCandidateId,
  });
  assert.equal(dl.success, true);
  assert.equal(dl.data.candidateId, ashaCandidateId);
  assert.equal(
    Buffer.from(dl.data.base64Content, 'base64').toString('utf8'),
    '%PDF-1.4\nSample Resume Content'
  );

  // 5) Client B selects existing candidate for its own requirement (NO duplicate Drive upload!)
  const selected = h.callAction('tracker.pool.selectForRequirement', {
    token: h.betaToken,
    candidateId: ashaCandidateId,
    requirementId: 'REQ-BETA-1',
    currentCtc: '19 LPA (Beta private)',
    expectedCtc: '25 LPA (Beta private)',
    noticePeriod: '15 Days',
    remarks: 'PRIVATE-BETA-NOTE',
  });
  assert.equal(selected.success, true);
  assert.equal(selected.data.profile.candidateId, ashaCandidateId);
  assert.equal(selected.data.profile.companyId, 'COMP-B');
  assert.equal(selected.data.profile.resumeUrl, '');
  assert.equal(h.getDriveCreateCount(), driveCountAfterCreate);

  // Client B CANNOT select for CBL's requirement (cross-tenant blocked)
  const crossReq = h.callAction('tracker.pool.selectForRequirement', {
    token: h.betaToken,
    candidateId: ashaCandidateId,
    requirementId: 'REQ-CBL-1',
  });
  assert.equal(crossReq.code, 'FORBIDDEN');

  // Duplicate selection for same requirement is blocked
  const dupSelect = h.callAction('tracker.pool.selectForRequirement', {
    token: h.betaToken,
    candidateId: ashaCandidateId,
    requirementId: 'REQ-BETA-1',
  });
  assert.equal(dupSelect.code, 'DUPLICATE_PROFILE');

  // 6) Public registration WITHOUT opt-in defaults to Pending/Restricted and preserves Candidates A-N
  h.sandbox.submitCandidateRegistration({
    companyId: 'COMP-DEFAULT',
    name: 'Vikram Nair',
    contact: '9123456789',
    email: 'vikram.nair@example.com',
    experience: '4',
    appliedRole: 'Backend Developer',
    currentCompany: 'CloudWorks',
    currentCtc: '12 LPA',
    expectedCtc: '16 LPA',
    noticePeriod: 'Immediate',
    resumeFileName: 'vikram.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: samplePdfBase64,
    poolConsentGranted: false,
  });
  assert.equal(h.sheets.get('Candidates')!.rows[1].length, 14);
  assert.equal(
    h.callAction('tracker.pool.search', { token: h.betaToken, query: 'Vikram' }).data.candidates
      .length,
    0
  );

  // Public registration WITH explicit opt-in becomes Shared/Granted
  h.sandbox.submitCandidateRegistration({
    companyId: 'COMP-DEFAULT',
    name: 'Meera Iyer',
    contact: '9988776655',
    email: 'meera.iyer@example.com',
    experience: '5',
    appliedRole: 'QA Engineer',
    currentCompany: 'QualityLabs',
    currentCtc: '10 LPA',
    expectedCtc: '14 LPA',
    noticePeriod: '30 Days',
    resumeFileName: 'meera.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: samplePdfBase64,
    poolConsentGranted: true,
  });
  const meeraSearch = h.callAction('tracker.pool.search', {
    token: h.betaToken,
    query: 'Meera',
  });
  assert.equal(meeraSearch.data.candidates.length, 1);

  // Duplicate upload against Shared + Granted candidate on another requirement returns DUPLICATE_IN_POOL + candidateId & zero Drive upload
  const countBeforeDup = h.getDriveCreateCount();
  h.callAction('tracker.upsertRequirement', {
    token: h.superToken,
    requirement: {
      requirementId: 'REQ-CBL-2',
      jobTitle: 'Staff QA Engineer',
      department: 'Engineering',
      location: 'Bengaluru',
      companyName: 'Credence Bright Labs',
      companyId: 'COMP-DEFAULT',
      status: 'Open',
      assignedRecruiterIds: ['USR-REC-CBL'],
    },
  });
  const dupPool = h.callAction('tracker.profile.create', {
    token: h.cblRecToken,
    profile: {
      requirementId: 'REQ-CBL-2',
      candidateName: 'Meera Iyer',
      mobile: '9988776655',
      email: 'meera.iyer@example.com',
      totalExperience: '5',
      currentCompany: 'QualityLabs',
      currentCtc: '10 LPA',
      expectedCtc: '14 LPA',
      noticePeriod: '30 Days',
      resume: {
        fileName: 'meera_dup.pdf',
        mimeType: 'application/pdf',
        base64Content: samplePdfBase64,
      },
    },
  });
  assert.equal(dupPool.success, false);
  assert.equal(dupPool.code, 'DUPLICATE_IN_POOL');
  assert.equal(dupPool.data.canSelectExisting, true);
  assert.equal(dupPool.data.candidateId, meeraSearch.data.candidates[0].candidateId);
  assert.equal(h.getDriveCreateCount(), countBeforeDup);

  // 7) Consent withdrawal immediately blocks search, view, download, and selection
  const revoked = h.callAction('tracker.pool.setConsent', {
    token: h.superToken,
    candidateId: ashaCandidateId,
    poolConsentStatus: 'Revoked',
    consentSource: 'Candidate Request',
  });
  assert.equal(revoked.data.candidate.poolVisibility, 'Withdrawn');
  assert.equal(
    h.callAction('tracker.pool.search', { token: h.betaToken, query: 'Asha' }).data.candidates
      .length,
    0
  );
  assert.equal(
    h.callAction('tracker.pool.getCandidate', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
    }).code,
    'NOT_FOUND'
  );
  assert.equal(
    h.callAction('tracker.pool.getResumeContent', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
    }).code,
    'NOT_FOUND'
  );
  assert.equal(
    h.callAction('tracker.pool.selectForRequirement', {
      token: h.betaToken,
      candidateId: ashaCandidateId,
      requirementId: 'REQ-BETA-1',
    }).code,
    'CONSENT_REQUIRED'
  );

  // 8) Audit log contains all expected pool events
  const auditRes = h.callAction('tracker.pool.listAuditLog', {
    token: h.superToken,
    limit: 50,
  });
  assert.equal(auditRes.success, true);
  const actions = new Set(auditRes.data.logs.map((l: any) => l.action));
  for (const expectedAction of [
    'SEARCH_HIT',
    'DOWNLOAD_RESUME',
    'LINK_TO_REQ',
    'DUPLICATE_BLOCKED',
    'CONSENT_CHANGE',
  ]) {
    assert.ok(actions.has(expectedAction), `Missing audit action ${expectedAction}`);
  }

  // 9) Rate limiting enforces caps on search
  h.cache.clear();
  for (let i = 0; i < 20; i++) {
    const ok = h.callAction('tracker.pool.search', { token: h.betaToken, query: 'Meera' });
    assert.equal(ok.success, true);
  }
  const limited = h.callAction('tracker.pool.search', { token: h.betaToken, query: 'Meera' });
  assert.equal(limited.code, 'RATE_LIMITED');
});

test('Frontend wires opt-in shared pool consent checkbox and Select Existing Candidate recovery', () => {
  const regSrc = read('src/pages/PublicRegistrationPage.tsx');
  assert.match(regSrc, /useState\(false\)/);
  assert.match(regSrc, /poolConsentGranted/);

  const modalSrc = read('src/components/profiles/ProfileFormModal.tsx');
  assert.match(modalSrc, /searchSharedCandidatePool/);
  assert.match(modalSrc, /DUPLICATE_IN_POOL/);
  assert.match(modalSrc, /Select Existing Candidate/);
});
