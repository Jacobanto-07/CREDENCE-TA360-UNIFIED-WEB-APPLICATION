import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  ADMIN_MANAGER_NAV_ITEMS,
  SUPER_ADMIN_NAV_ITEMS,
} from '../src/config/portalModules.ts';
import {
  CLIENTS_SUPER_ADMIN_EMAIL,
  isClientsSuperAdminUser,
} from '../src/components/auth/ProtectedRoute.tsx';
import {
  COMPANY_LOGO_MAX_BYTES,
  getSafeCompanyLogoPreviewUrl,
  validateCompanyLogoFileMeta,
  verifyCompanyLogoMagicBytes,
} from '../src/utils/companyLogo.ts';
import {
  CREDENCE_COMPANY_ID,
  isCredenceCompanyRecord,
  LEGACY_DEFAULT_COMPANY_UUID,
} from '../src/utils/authAccess.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

interface MockFile {
  id: string;
  name: string;
  mimeType: string;
  content: string;
  bytes?: number[];
  parentFolderId?: string;
  trashed?: boolean;
}

interface MockFolder {
  id: string;
  name: string;
  parentFolderId?: string;
}

interface MockSpreadsheet {
  id: string;
  name: string;
  sheets: Map<string, any[][]>;
}

function createMultiTenantHarness() {
  const spreadsheets = new Map<string, MockSpreadsheet>();
  const folders = new Map<string, MockFolder>();
  const files = new Map<string, MockFile>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{
    to: string;
    subject: string;
    body: string;
    htmlBody?: string;
    inlineImages?: Record<string, any>;
    attachments?: any[];
  }> = [];

  let folderSeq = 0;
  let sheetSeq = 0;
  let fileSeq = 0;

  function makeSheetWrapper(ssObj: MockSpreadsheet, name: string) {
    if (!ssObj.sheets.has(name)) ssObj.sheets.set(name, []);
    const getRows = () => ssObj.sheets.get(name)!;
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
      deleteRow: (rowNumber: number) => {
        getRows().splice(rowNumber - 1, 1);
      },
      setFrozenRows: () => undefined,
      getLastRow: () => getRows().length,
      getLastColumn: () => {
        const rows = getRows();
        return rows.reduce((max, r) => Math.max(max, r.length), 0);
      },
    };
  }

  function makeSpreadsheetWrapper(ssObj: MockSpreadsheet) {
    return {
      getId: () => ssObj.id,
      getName: () => ssObj.name,
      getSheetByName: (name: string) =>
        ssObj.sheets.has(name) ? makeSheetWrapper(ssObj, name) : null,
      getSheets: () =>
        Array.from(ssObj.sheets.keys()).map((name) => makeSheetWrapper(ssObj, name)),
      insertSheet: (name: string) => {
        ssObj.sheets.set(name, []);
        return makeSheetWrapper(ssObj, name);
      },
    };
  }

  function makeFileWrapper(fileObj: MockFile) {
    return {
      getId: () => fileObj.id,
      getName: () => fileObj.name,
      setName: (nextName: string) => {
        fileObj.name = nextName;
      },
      setContent: (nextContent: string) => {
        fileObj.content = nextContent;
        fileObj.bytes = undefined;
      },
      isTrashed: () => Boolean(fileObj.trashed),
      setTrashed: (val: boolean) => {
        fileObj.trashed = Boolean(val);
      },
      getParents: () => {
        const parent = fileObj.parentFolderId ? folders.get(fileObj.parentFolderId) : undefined;
        return makeIterator(parent ? [makeFolderWrapper(parent)] : []);
      },
      getUrl: () => `https://drive.google.com/file/d/${fileObj.id}/view`,
      setSharing: () => undefined,
      getBlob: () => ({
        getName: () => fileObj.name,
        getContentType: () => fileObj.mimeType,
        getDataAsString: () => fileObj.content,
        getBytes: () =>
          fileObj.bytes ? [...fileObj.bytes] : Array.from(Buffer.from(fileObj.content, 'utf8')),
      }),
      moveTo: (targetFolder: { getId: () => string }) => {
        fileObj.parentFolderId = targetFolder.getId();
      },
      makeCopy: (name: string) => {
        const copyId = `FILE-COPY-${++fileSeq}`;
        const copyObj: MockFile = {
          id: copyId,
          name,
          mimeType: fileObj.mimeType,
          content: fileObj.content,
          bytes: fileObj.bytes ? [...fileObj.bytes] : undefined,
          parentFolderId: fileObj.parentFolderId,
        };
        files.set(copyId, copyObj);
        return makeFileWrapper(copyObj);
      },
    };
  }

  function makeIterator<T>(items: T[]) {
    let idx = 0;
    return {
      hasNext: () => idx < items.length,
      next: () => items[idx++],
    };
  }

  function makeFolderWrapper(folderObj: MockFolder) {
    return {
      getId: () => folderObj.id,
      getName: () => folderObj.name,
      getParents: () => {
        const parent = folderObj.parentFolderId ? folders.get(folderObj.parentFolderId) : undefined;
        return makeIterator(parent ? [makeFolderWrapper(parent)] : []);
      },
      getFoldersByName: (name: string) =>
        makeIterator(
          Array.from(folders.values())
            .filter((f) => f.parentFolderId === folderObj.id && f.name === name)
            .map((f) => makeFolderWrapper(f))
        ),
      createFolder: (name: string) => {
        const newId = `FOLDER-${++folderSeq}`;
        const newFolder: MockFolder = {
          id: newId,
          name,
          parentFolderId: folderObj.id,
        };
        folders.set(newId, newFolder);
        return makeFolderWrapper(newFolder);
      },
      getFilesByName: (name: string) =>
        makeIterator(
          Array.from(files.values())
            .filter((f) => !f.trashed && f.parentFolderId === folderObj.id && f.name === name)
            .map((f) => makeFileWrapper(f))
        ),
      createFile: (blobOrName: any, content?: string, mimeType?: string) => {
        const newId = `FILE-${++fileSeq}`;
        const isBlob = typeof blobOrName === 'object' && blobOrName !== null;
        const name = isBlob
          ? String(blobOrName.name || blobOrName.getName?.() || `file-${newId}`)
          : String(blobOrName);
        const rawBytes = isBlob && typeof blobOrName.getBytes === 'function' ? blobOrName.getBytes() : undefined;
        const body = isBlob
          ? String(blobOrName.content ?? blobOrName.getDataAsString?.() ?? '')
          : String(content ?? '');
        const mt = isBlob
          ? String(blobOrName.mimeType || blobOrName.getContentType?.() || 'application/octet-stream')
          : String(mimeType || 'text/plain');
        const newFile: MockFile = {
          id: newId,
          name,
          mimeType: mt,
          content: body,
          bytes: rawBytes,
          parentFolderId: folderObj.id,
        };
        files.set(newId, newFile);
        return makeFileWrapper(newFile);
      },
      removeFile: () => undefined,
      addFile: () => undefined,
    };
  }

  // Root workspace folder & master spreadsheet (Credence Bright Labs)
  const rootFolder: MockFolder = { id: 'FOLDER-ROOT', name: 'Credence_TA360_Workspace' };
  const cblResumesFolder: MockFolder = {
    id: 'FOLDER-CBL-RESUMES',
    name: 'Resumes',
    parentFolderId: rootFolder.id,
  };
  folders.set(rootFolder.id, rootFolder);
  folders.set(cblResumesFolder.id, cblResumesFolder);

  const masterSs: MockSpreadsheet = {
    id: 'SS-MASTER-CBL',
    name: 'Credence Bright Labs Tracker',
    sheets: new Map(),
  };
  spreadsheets.set(masterSs.id, masterSs);

  masterSs.sheets.set('Candidates', [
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
      'Resume File Name',
      'Resume URL',
    ],
    [
      '2026-01-10',
      '10:00',
      'Existing CBL Candidate',
      '+91 90000 00001',
      'cbl.candidate@example.com',
      '4',
      'Engineer',
      'Legacy Corp',
      '10 LPA',
      '14 LPA',
      '30 Days',
      'Public Form Link',
      'cbl.pdf',
      'https://drive.google.com/file/d/cbl-1/view',
    ],
  ]);

  masterSs.sheets.set('Tracker_Companies', [
    [
      'companyId',
      'companyName',
      'status',
      'primaryAdminEmail',
      'domain',
      'notes',
      'createdAt',
      'updatedAt',
      'createdBy',
    ],
    [
      'COMP-DEFAULT',
      'Credence Bright Labs',
      'Active',
      'jacoban335@gmail.com',
      'credencebrightlabs.com',
      'Primary protected workspace',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
      'USR-SA-1',
    ],
  ]);

  masterSs.sheets.set('Tracker_Users', [
    ['userId', 'name', 'email', 'role', 'status', 'createdAt', 'companyId', 'managerId'],
    ['USR-SA-1', 'Jacob Super Admin', 'jacoban335@gmail.com', 'Admin', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-DEFAULT', ''],
    ['USR-ADMIN-1', 'Client Admin', 'admin@example.com', 'Admin', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-DEFAULT', ''],
    ['USR-MGR-1', 'Client Manager', 'mgr@example.com', 'Manager', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-DEFAULT', ''],
    ['USR-REC-1', 'Client Recruiter', 'rec@example.com', 'Recruiter', 'Active', '2026-01-01T00:00:00.000Z', 'COMP-DEFAULT', ''],
  ]);

  // Existing Credence_TA360_Companies.json containing legacy UUID for Credence Bright Labs
  const registryFile: MockFile = {
    id: 'FILE-COMP-REGISTRY',
    name: 'Credence_TA360_Companies.json',
    mimeType: 'application/json',
    parentFolderId: rootFolder.id,
    content: JSON.stringify({
      companies: [
        {
          id: '6ceb9f13-e0a2-441c-928a-4adb21ad7b60',
          name: 'Credence Bright Labs',
          status: 'Active',
          folderId: rootFolder.id,
          spreadsheetId: masterSs.id,
          resumesFolderId: cblResumesFolder.id,
        },
      ],
    }),
  };
  files.set(registryFile.id, registryFile);

  scriptProps.set('AUTH_HMAC_SECRET', 'clients-test-hmac-secret-32chars-minimum');
  scriptProps.set('SUPER_ADMIN_EMAIL', 'jacoban335@gmail.com');
  scriptProps.set('PHASE2_MIGRATION_COMPLETE', 'true');
  scriptProps.set('TRACKER_SHEET_ID', masterSs.id);
  scriptProps.set('WORKSPACE_FOLDER_ID', rootFolder.id);
  scriptProps.set('RESUME_FOLDER_ID', cblResumesFolder.id);

  const sandbox: Record<string, any> = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => makeSpreadsheetWrapper(masterSs),
      openById: (id: string) => {
        const found = spreadsheets.get(id);
        if (!found) throw new Error(`Spreadsheet not found: ${id}`);
        return makeSpreadsheetWrapper(found);
      },
      create: (name: string) => {
        const newId = `SS-CLIENT-${++sheetSeq}`;
        const created: MockSpreadsheet = {
          id: newId,
          name,
          sheets: new Map([['Sheet1', []]]),
        };
        spreadsheets.set(newId, created);
        return makeSpreadsheetWrapper(created);
      },
      flush: () => undefined,
    },
    DriveApp: {
      getRootFolder: () => makeFolderWrapper(rootFolder),
      getFolderById: (id: string) => {
        const found = folders.get(id);
        if (!found) throw new Error(`Folder not found: ${id}`);
        return makeFolderWrapper(found);
      },
      getFoldersByName: (name: string) =>
        makeIterator(
          Array.from(folders.values())
            .filter((f) => f.name === name)
            .map((f) => makeFolderWrapper(f))
        ),
      createFolder: (name: string) => {
        const newId = `FOLDER-${++folderSeq}`;
        const created: MockFolder = {
          id: newId,
          name,
          parentFolderId: rootFolder.id,
        };
        folders.set(newId, created);
        return makeFolderWrapper(created);
      },
      getFileById: (id: string) => {
        const found = files.get(id);
        if (found) return makeFileWrapper(found);
        const ssFound = spreadsheets.get(id);
        if (ssFound) {
          const fakeSsFile: MockFile = {
            id: ssFound.id,
            name: ssFound.name,
            mimeType: 'application/vnd.google-apps.spreadsheet',
            content: '',
            parentFolderId: rootFolder.id,
          };
          files.set(fakeSsFile.id, fakeSsFile);
          return makeFileWrapper(fakeSsFile);
        }
        throw new Error(`File not found: ${id}`);
      },
    },
    MimeType: { PLAIN_TEXT: 'text/plain' },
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
      getEffectiveUser: () => ({ getEmail: () => 'jacoban335@gmail.com' }),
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
      base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
      base64Decode: (b64: string) => Array.from(Buffer.from(b64, 'base64')),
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
        if (fmt === 'yyyy-MM-dd') return d.toISOString().slice(0, 10);
        if (fmt === 'HH:mm') return d.toISOString().slice(11, 16);
        return d.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
      },
      newBlob: (contentOrBytes: string | number[], mime?: string, name?: string) => {
        const buf =
          typeof contentOrBytes === 'string'
            ? Buffer.from(contentOrBytes, 'utf8')
            : Buffer.from(Uint8Array.from(contentOrBytes));
        return {
          name: name || 'blob.bin',
          mimeType: mime || 'application/octet-stream',
          content: buf.toString('utf8'),
          getName: () => name || 'blob.bin',
          getContentType: () => mime || 'application/octet-stream',
          getBytes: () => Array.from(buf),
          getDataAsString: () => buf.toString('utf8'),
          getAs: () => ({
            name: name || 'blob.pdf',
            mimeType: 'application/pdf',
            content: buf.toString('utf8'),
            setName: (n: string) => ({
              name: n,
              mimeType: 'application/pdf',
              content: buf.toString('utf8'),
            }),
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
          htmlBody: opts.htmlBody ? String(opts.htmlBody) : undefined,
          inlineImages: opts.inlineImages || undefined,
          attachments: opts.attachments || undefined,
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
    'docs/Code.gs',
    'docs/Code.tracker.gs',
    'docs/Code.profileSubmissions.gs',
    'docs/Code.offersOnboarding.gs',
    'docs/Code.interviewAutomation.gs',
  ]) {
    vm.runInContext(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8'), sandbox, {
      filename: relPath,
    });
  }

  function callDoPost(body: Record<string, any>) {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.getContent());
  }

  function bootstrapSuperAdmin(email = 'jacoban335@gmail.com'): string {
    const prep = sandbox.prepareSuperAdminBootstrap_(email);
    const req = callDoPost({
      action: 'tracker.bootstrapSuperAdminRequestOtp',
      email,
      setupSecret: prep.setupSecret,
    });
    assert.equal(req.success, true, `Bootstrap OTP request failed: ${req.message}`);
    const lastEmail = sentEmails[sentEmails.length - 1];
    const otpMatch = lastEmail.body.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, 'Bootstrap OTP not found in email');
    const ver = callDoPost({
      action: 'tracker.bootstrapSuperAdminVerify',
      email,
      setupSecret: prep.setupSecret,
      otp: otpMatch[1],
    });
    assert.equal(ver.success, true, `Bootstrap OTP verify failed: ${ver.message}`);
    return ver.data.token;
  }

  function issueTokenFor(email: string): string {
    const req = callDoPost({ action: 'tracker.authRequestOtp', email });
    assert.equal(req.success, true, `OTP request failed for ${email}: ${req.message}`);
    const lastEmail = sentEmails[sentEmails.length - 1];
    const otpMatch = lastEmail.body.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, `OTP not found in email for ${email}`);
    const verify = callDoPost({
      action: 'tracker.authVerifyOtp',
      email,
      otp: otpMatch[1],
    });
    assert.equal(verify.success, true, `OTP verify failed for ${email}: ${verify.message}`);
    return verify.data.token;
  }

  return {
    sandbox,
    spreadsheets,
    folders,
    files,
    sentEmails,
    masterSs,
    registryFile,
    callDoPost,
    bootstrapSuperAdmin,
    issueTokenFor,
  };
}

test('Clients sidebar entry sits directly below Offers & Onboarding and is guarded strictly to Credence Super Admin jacoban335@gmail.com', () => {
  // ADMIN_MANAGER portal never exposes Clients
  assert.ok(!ADMIN_MANAGER_NAV_ITEMS.some((i) => i.id === 'clients'));

  const saOffersIdx = SUPER_ADMIN_NAV_ITEMS.findIndex((i) => i.id === 'offers-onboarding');
  const saClientsIdx = SUPER_ADMIN_NAV_ITEMS.findIndex((i) => i.id === 'clients');
  assert.ok(saOffersIdx >= 0);
  assert.equal(saClientsIdx, saOffersIdx + 1);
  assert.equal(SUPER_ADMIN_NAV_ITEMS[saClientsIdx].label, 'Clients management');
  assert.equal(SUPER_ADMIN_NAV_ITEMS[saClientsIdx].path, '/super-admin/clients');

  // Strict email + role guard (including safe whitespace/casing/label normalization for SUPER_ADMIN only)
  assert.equal(CLIENTS_SUPER_ADMIN_EMAIL, 'jacoban335@gmail.com');
  assert.equal(isClientsSuperAdminUser({ role: 'SUPER_ADMIN', email: 'jacoban335@gmail.com' }), true);
  assert.equal(isClientsSuperAdminUser({ role: 'SUPER_ADMIN', email: 'JACOBAN335@GMAIL.COM' }), true);
  assert.equal(isClientsSuperAdminUser({ role: 'SUPER_ADMIN', email: '  jacoban335@gmail.com  ' }), true);
  assert.equal(isClientsSuperAdminUser({ role: ' SUPER_ADMIN ' as any, email: 'jacoban335@gmail.com' }), true);
  assert.equal(isClientsSuperAdminUser({ role: 'Super Admin' as any, email: 'jacoban335@gmail.com' }), true);
  assert.equal(isClientsSuperAdminUser({ role: 'super_admin' as any, email: 'jacoban335@gmail.com' }), true);
  assert.equal(isClientsSuperAdminUser({ role: 'SUPER_ADMIN', email: 'other.sa@example.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'Super Admin' as any, email: 'other.sa@example.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'ADMIN_MANAGER', email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'Admin' as any, email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'Manager' as any, email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'MANAGER' as any, email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'Recruiter' as any, email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'RECRUITER', email: 'jacoban335@gmail.com' }), false);
  assert.equal(isClientsSuperAdminUser({ role: 'SUPER_ADMIN', email: '' }), false);
  assert.equal(isClientsSuperAdminUser(null), false);

  // Layouts filter clients item, App.tsx guards both routes, ClientsPage exposes Add Client, and LoginPage preserves /admin/clients return
  assert.match(read('src/layouts/AdminLayout.tsx'), /isClientsSuperAdminUser/);
  assert.match(read('src/layouts/AdminLayout.tsx'), /SUPER_ADMIN_NAV_ITEMS/);
  assert.match(read('src/layouts/AdminLayout.tsx'), /\/super-admin/);
  assert.match(read('src/layouts/SuperAdminLayout.tsx'), /isClientsSuperAdminUser/);
  assert.match(read('src/pages/superAdmin/ClientsPage.tsx'), /<span>Add Client<\/span>/);
  assert.match(read('src/pages/LoginPage.tsx'), /navigateToPortal\(verifiedUser\.role, verifiedUser\.email\)/);
  assert.match(read('src/pages/UnauthorizedPage.tsx'), /Current Account/);
  const appSrc = read('src/App.tsx');
  assert.match(appSrc, /path="\/admin\/clients"/);
  assert.match(appSrc, /path="clients" element=\{<ClientsPage \/>\}/);
  assert.match(appSrc, /allowedEmails=\{\[CLIENTS_SUPER_ADMIN_EMAIL\]\}/);

  // Client list, KPI statistics, search, filters, and details exclude COMP-DEFAULT / Default Organization / Credence Bright Labs
  const clientsSrc = read('src/pages/superAdmin/ClientsPage.tsx');
  assert.match(clientsSrc, /const externalCompanies = useMemo\(\s*\(\) => companies\.filter\(\(c\) => !isCredenceBrightLabs\(c\)\)/);
  assert.match(clientsSrc, /const detailCompany = useMemo\(\s*\(\) => externalCompanies\.find\(\(c\) => c\.companyId === detailCompanyId\)/);
  assert.match(clientsSrc, /return externalCompanies\.filter\(\(company\) =>/);
  assert.match(clientsSrc, /externalCompanies\.length === 0/);
  assert.match(clientsSrc, /const total = externalCompanies\.length/);
  const authAccessSrc = read('src/utils/authAccess.ts');
  assert.match(authAccessSrc, /name === 'default organization'/);
  assert.match(authAccessSrc, /name === 'credence bright labs'/);
  assert.match(authAccessSrc, /id === CREDENCE_COMPANY_ID/);
  assert.match(clientsSrc, /POC 1 – Head/);
  assert.match(clientsSrc, /POC 2 – Manager/);
  assert.match(clientsSrc, /Office Timings/);
  assert.match(clientsSrc, /id="client-poc1-name"/);
  assert.match(clientsSrc, /id="client-poc1-email"/);
  assert.match(clientsSrc, /id="client-poc1-contact"/);
  assert.match(clientsSrc, /id="client-poc2-name"/);
  assert.match(clientsSrc, /id="client-poc2-email"/);
  assert.match(clientsSrc, /id="client-poc2-contact"/);
  assert.match(clientsSrc, /id="client-office-working-days"/);
  assert.match(clientsSrc, /id="client-office-opening-time"/);
  assert.match(clientsSrc, /id="client-office-closing-time"/);
  assert.ok(!clientsSrc.includes('id="client-recruiter-name"'));
  assert.ok(!clientsSrc.includes('id="client-recruiter-role"'));
  assert.ok(!clientsSrc.includes('id="client-interview-dt"'));
  assert.ok(!clientsSrc.includes('id="client-admin-email"'));
  assert.ok(!clientsSrc.includes('id="client-domain"'));

  // Two-button company scope control + Viewing Client banner + TrackerContext read-only scoping + RecruitersPage separation
  const saLayoutSrc = read('src/layouts/SuperAdminLayout.tsx');
  assert.ok(!saLayoutSrc.includes('id="super-admin-company-selector"'));
  assert.ok(!saLayoutSrc.includes('All Companies'));
  assert.match(saLayoutSrc, /id="super-admin-internal-company-btn"/);
  assert.match(saLayoutSrc, /id="super-admin-client-view-btn"/);
  assert.match(saLayoutSrc, /Viewing Client:\s*\{selectedCompany\?\.companyName \|\| selectedCompanyId\}/);
  assert.match(saLayoutSrc, /Return to Internal Company/);
  const trackerCtxSrc = read('src/context/TrackerContext.tsx');
  assert.match(trackerCtxSrc, /useState<string>\(CREDENCE_COMPANY_ID\)/);
  assert.match(trackerCtxSrc, /isInspectingCompany/);
  assert.match(trackerCtxSrc, /isCompanyReadOnly/);
  assert.match(trackerCtxSrc, /u\.companyId === targetCompanyId && !isSuperAdminRole\(u\.role\)/);
  const recruitersSrc = read('src/pages/admin/RecruitersPage.tsx');
  assert.match(recruitersSrc, /id="team-company-selector"/);
  assert.match(recruitersSrc, /setSelectedCompanyId\(nextCompanyId\)/);
  assert.ok(!recruitersSrc.includes('isReadOnlyClientTeamView'));
  assert.match(recruitersSrc, /u\.companyId === targetCompanyId && !isSuperAdminRole\(u\.role\)/);
  assert.match(recruitersSrc, /isCredenceInternalUser/);
});

test('Clients backend enforces jacoban335@gmail.com SUPER_ADMIN, provisions isolated Drive/Sheet workspaces idempotently, and preserves Credence Bright Labs', () => {
  const h = createMultiTenantHarness();

  const saToken = h.bootstrapSuperAdmin('jacoban335@gmail.com');
  // Add a second SUPER_ADMIN account after bootstrap to verify backend still restricts Clients to jacoban335@gmail.com
  h.masterSs.sheets.get('Tracker_Users')!.push([
    'USR-SA-2',
    'Other Super Admin',
    'other.sa@example.com',
    'SUPER_ADMIN',
    'Active',
    '2026-01-01T00:00:00.000Z',
    'PLATFORM',
    '',
  ]);
  const otherSaSession = h.sandbox.mintSessionToken_(
    {
      userId: 'USR-SA-2',
      email: 'other.sa@example.com',
      name: 'Other Super Admin',
      role: 'SUPER_ADMIN',
      companyId: 'PLATFORM',
      status: 'Active',
    },
    'clients-test-hmac-secret-32chars-minimum'
  );
  const otherSaToken = otherSaSession.token;
  const adminToken = h.issueTokenFor('admin@example.com');
  const mgrToken = h.issueTokenFor('mgr@example.com');
  const recToken = h.issueTokenFor('rec@example.com');

  // 1. RBAC: Reject everyone except jacoban335@gmail.com SUPER_ADMIN
  for (const [label, tok, expectedCode] of [
    ['other SUPER_ADMIN', otherSaToken, 'NOT_AUTHORIZED'],
    ['Admin', adminToken, 'FORBIDDEN'],
    ['Manager', mgrToken, 'FORBIDDEN'],
    ['Recruiter', recToken, 'FORBIDDEN'],
  ] as const) {
    const res = h.callDoPost({
      action: 'tracker.company.upsert',
      token: tok,
      company: { companyName: `Blocked ${label}`, status: 'Active' },
    });
    assert.equal(res.success, false, `Expected ${label} upsert to fail`);
    assert.equal(res.code, expectedCode, `Unexpected code for ${label} upsert`);

    const provRes = h.callDoPost({
      action: 'tracker.company.provision',
      token: tok,
      companyId: 'COMP-DEFAULT',
    });
    assert.equal(provRes.success, false, `Expected ${label} provision to fail`);
    assert.equal(provRes.code, expectedCode, `Unexpected code for ${label} provision`);
  }

  // Defense-in-depth: even if another SUPER_ADMIN passes session auth, handlers still throw FORBIDDEN
  assert.throws(
    () =>
      h.sandbox.handleTrackerCompanyUpsert_(
        { companyName: 'Sneaky Corp', status: 'Active' },
        { userId: 'USR-SA-2', email: 'other.sa@example.com', role: 'SUPER_ADMIN', companyId: 'PLATFORM' }
      ),
    (err: any) => err && err.trackerCode === 'FORBIDDEN'
  );
  assert.throws(
    () =>
      h.sandbox.handleTrackerCompanyProvision_(
        { companyId: 'COMP-DEFAULT' },
        { userId: 'USR-SA-2', email: 'other.sa@example.com', role: 'SUPER_ADMIN', companyId: 'PLATFORM' }
      ),
    (err: any) => err && err.trackerCode === 'FORBIDDEN'
  );

  // 2. Credence Bright Labs protection: cannot be deactivated or duplicated
  const cblDeactivate = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-DEFAULT',
      companyName: 'Credence Bright Labs',
      status: 'Inactive',
    },
  });
  assert.equal(cblDeactivate.success, false);
  assert.equal(cblDeactivate.code, 'VALIDATION_ERROR');

  const cblCountBefore = h.spreadsheets.size;
  const cblEdit = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-DEFAULT',
      companyName: 'Credence Bright Labs',
      status: 'Active',
      domain: 'credencebrightlabs.com',
    },
  });
  assert.equal(cblEdit.success, true);
  assert.equal(h.spreadsheets.size, cblCountBefore);
  assert.equal(cblEdit.data.company.companyId, 'COMP-DEFAULT');
  assert.equal(cblEdit.data.company.legacyCompanyId, '6ceb9f13-e0a2-441c-928a-4adb21ad7b60');
  assert.equal(cblEdit.data.company.spreadsheetId, 'SS-MASTER-CBL');
  assert.equal(h.masterSs.sheets.get('Candidates')!.length, 2);

  // 3. Create Client A with blank companyId -> auto-generates COMP-..., folder, spreadsheet & 4 subfolders
  const usersCountBeforeA = h.masterSs.sheets.get('Tracker_Users')!.length;
  const createA = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyName: 'Alpha Tech Solutions',
      status: 'Active',
      primaryAdminEmail: 'admin@alphatech.io',
      domain: 'alphatech.io',
      companyWebsite: 'https://alphatech.io',
      poc1Name: 'Priya Sharma',
      poc1Email: 'priya.head@alphatech.io',
      poc1Contact: '+91 98765 43210',
      poc2Name: 'Rohan Mehta',
      poc2Email: 'rohan.manager@alphatech.io',
      poc2Contact: '+91 98765 43211',
      officeWorkingDays: 'Mon – Fri',
      officeOpeningTime: '09:30',
      officeClosingTime: '18:30',
      notes: 'Enterprise client A',
      provisionResources: true,
    },
  });
  assert.equal(createA.success, true);
  // POC details must never automatically create recruiter/user accounts
  assert.equal(h.masterSs.sheets.get('Tracker_Users')!.length, usersCountBeforeA);
  const clientA = createA.data.company;
  assert.equal(clientA.poc1Name, 'Priya Sharma');
  assert.equal(clientA.poc1Email, 'priya.head@alphatech.io');
  assert.equal(clientA.poc1Contact, '+91 98765 43210');
  assert.equal(clientA.poc2Name, 'Rohan Mehta');
  assert.equal(clientA.poc2Email, 'rohan.manager@alphatech.io');
  assert.equal(clientA.poc2Contact, '+91 98765 43211');
  assert.equal(clientA.officeWorkingDays, 'Mon – Fri');
  assert.equal(clientA.officeOpeningTime, '09:30');
  assert.equal(clientA.officeClosingTime, '18:30');
  assert.match(clientA.companyId, /^COMP-/);
  assert.ok(clientA.folderId);
  assert.ok(clientA.spreadsheetId);
  assert.notEqual(clientA.spreadsheetId, 'SS-MASTER-CBL');
  assert.ok(clientA.resumesFolderId);
  assert.ok(clientA.offersFolderId);
  assert.ok(clientA.onboardingDocsFolderId);
  assert.ok(clientA.backupsFolderId);

  // Verify subfolders exist inside Client A's folder
  const clientASubNames = Array.from(h.folders.values())
    .filter((f) => f.parentFolderId === clientA.folderId)
    .map((f) => f.name)
    .sort();
  assert.deepEqual(clientASubNames, ['Backups', 'Offers', 'Onboarding_Documents', 'Resumes']);

  // Verify Client A spreadsheet has Candidates A-N exact headers
  const clientASs = h.spreadsheets.get(clientA.spreadsheetId)!;
  assert.equal(clientASs.sheets.get('Candidates')![0].length, 14);

  // Verify Tracker_Companies stays exact 9 columns A-I
  assert.equal(h.masterSs.sheets.get('Tracker_Companies')![0].length, 9);

  // Verify Tracker_Client_Workspaces & Credence_TA360_Companies.json stay synced
  const wsRows = h.masterSs.sheets.get('Tracker_Client_Workspaces')!;
  assert.ok(wsRows.some((r) => r[0] === clientA.companyId && r[4] === clientA.spreadsheetId));
  const syncedJson = JSON.parse(h.registryFile.content);
  assert.ok(
    syncedJson.companies.some(
      (c: any) =>
        (c.companyId === clientA.companyId || c.id === clientA.companyId) &&
        c.spreadsheetId === clientA.spreadsheetId &&
        c.resumesFolderId === clientA.resumesFolderId
    )
  );
  // Credence Bright Labs legacy UUID stays preserved in registry
  assert.ok(
    syncedJson.companies.some(
      (c: any) =>
        c.id === '6ceb9f13-e0a2-441c-928a-4adb21ad7b60' &&
        c.spreadsheetId === 'SS-MASTER-CBL'
    )
  );

  // 4. Idempotency: edit + explicit re-provision do NOT duplicate folders or spreadsheets
  const folderCountAfterA = h.folders.size;
  const sheetCountAfterA = h.spreadsheets.size;
  // Verify invalid POC email is rejected
  const badPocEmail = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: clientA.companyId,
      companyName: 'Alpha Tech Solutions',
      status: 'Active',
      poc1Email: 'not-an-email',
    },
  });
  assert.equal(badPocEmail.success, false);
  assert.equal(badPocEmail.code, 'VALIDATION_ERROR');

  // Verify edit preserves omitted POC fields, and explicitly empty string clears optional POC
  const editA = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: clientA.companyId,
      companyName: 'Alpha Tech Solutions',
      status: 'Active',
      poc2Name: '',
      poc2Email: '',
      poc2Contact: '',
      notes: 'Updated notes',
    },
  });
  assert.equal(editA.success, true);
  assert.equal(editA.data.company.poc1Name, 'Priya Sharma');
  assert.equal(editA.data.company.officeWorkingDays, 'Mon – Fri');
  assert.equal(editA.data.company.poc2Name || '', '');
  assert.equal(editA.data.company.poc2Email || '', '');
  assert.equal(editA.data.company.poc2Contact || '', '');
  const reprovA = h.callDoPost({
    action: 'tracker.company.provision',
    token: saToken,
    companyId: clientA.companyId,
  });
  assert.equal(reprovA.success, true);
  assert.equal(h.folders.size, folderCountAfterA);
  assert.equal(h.spreadsheets.size, sheetCountAfterA);
  assert.equal(reprovA.data.company.folderId, clientA.folderId);
  assert.equal(reprovA.data.company.spreadsheetId, clientA.spreadsheetId);

  // 5. Create Client B -> separate isolated spreadsheet & folders
  const createB = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-BETA',
      companyName: 'Beta Cloud Systems',
      status: 'Active',
      provisionResources: true,
    },
  });
  assert.equal(createB.success, true);
  const clientB = createB.data.company;
  assert.notEqual(clientB.folderId, clientA.folderId);
  assert.notEqual(clientB.spreadsheetId, clientA.spreadsheetId);
  assert.notEqual(clientB.resumesFolderId, clientA.resumesFolderId);

  // 6. Strict Tenant Isolation: Recruiters, Requirements, Profile Submissions, Drive Resumes & Public Registration
  const recARes = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Alpha Recruiter',
      email: 'rec.a@alphatech.io',
      role: 'RECRUITER',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(recARes.success, true, recARes.message);
  const recAId = recARes.data.user.userId;

  const recBRes = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Beta Recruiter',
      email: 'rec.b@betacloud.io',
      role: 'RECRUITER',
      status: 'Active',
      companyId: clientB.companyId,
    },
  });
  assert.equal(recBRes.success, true, recBRes.message);
  const recBId = recBRes.data.user.userId;

  // Cross-tenant recruiter assignment must be rejected
  const crossAssign = h.callDoPost({
    action: 'tracker.upsertRequirement',
    token: saToken,
    requirement: {
      companyId: clientA.companyId,
      jobTitle: 'Cross Tenant Blocked',
      department: 'Engineering',
      location: 'Remote',
      openings: 1,
      assignedRecruiterIds: [recBId],
      priority: 'High',
      status: 'Open',
    },
  });
  assert.equal(crossAssign.success, false);

  const reqA = h.callDoPost({
    action: 'tracker.upsertRequirement',
    token: saToken,
    requirement: {
      companyId: clientA.companyId,
      jobTitle: 'Alpha React Engineer',
      department: 'Engineering',
      location: 'Remote',
      openings: 2,
      assignedRecruiterIds: [recAId],
      priority: 'High',
      status: 'Open',
    },
  });
  assert.equal(reqA.success, true, reqA.message);
  const reqAId = reqA.data.requirement.requirementId;

  const reqB = h.callDoPost({
    action: 'tracker.upsertRequirement',
    token: saToken,
    requirement: {
      companyId: clientB.companyId,
      jobTitle: 'Beta Go Architect',
      department: 'Platform',
      location: 'Bengaluru',
      openings: 1,
      assignedRecruiterIds: [recBId],
      priority: 'Medium',
      status: 'Open',
    },
  });
  assert.equal(reqB.success, true, reqB.message);

  // Verify requirements landed ONLY in each client's own spreadsheet
  const alphaReqRows = clientASs.sheets.get('Requirements')!;
  const betaReqRows = h.spreadsheets.get(clientB.spreadsheetId)!.sheets.get('Requirements')!;
  assert.equal(alphaReqRows.length, 2);
  assert.equal(alphaReqRows[1][1], 'Alpha React Engineer');
  assert.equal(betaReqRows.length, 2);
  assert.equal(betaReqRows[1][1], 'Beta Go Architect');
  assert.ok((h.masterSs.sheets.get('Requirements') || []).length <= 1);

  // Submit profile + resume under Client A -> lands in Client A's sheet & Resumes folder
  const profA = h.callDoPost({
    action: 'tracker.profile.create',
    token: saToken,
    profile: {
      companyId: clientA.companyId,
      requirementId: reqAId,
      recruiterId: recAId,
      candidateName: 'Asha Candidate',
      mobile: '+91 98111 22233',
      email: 'asha@alphacand.io',
      currentCompany: 'Prev Corp',
      currentDesignation: 'Frontend Dev',
      totalExperience: '5',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 Days',
      resume: {
        fileName: 'asha_resume.pdf',
        mimeType: 'application/pdf',
        base64Content: Buffer.from('%PDF-1.4 Asha resume').toString('base64'),
      },
    },
  });
  assert.equal(profA.success, true, profA.message);
  assert.equal(clientASs.sheets.get('Profile_Submissions')!.length, 2);
  assert.ok(
    (h.spreadsheets.get(clientB.spreadsheetId)!.sheets.get('Profile_Submissions') || []).length <= 1
  );
  assert.ok(profA.data.profile.resumeFileId);

  // Verify Client B list does NOT see Client A's profile
  const listB = h.callDoPost({
    action: 'tracker.profile.list',
    token: saToken,
    companyId: clientB.companyId,
  });
  assert.equal(listB.success, true);
  assert.equal(listB.data.profiles.length, 0);

  // Public candidate registration routes to Client A's Candidates sheet & Resumes folder
  const pubRegA = h.callDoPost({
    companyId: clientA.companyId,
    fullName: 'Public Alpha Applicant',
    phone: '+91 97000 12345',
    email: 'public.alpha@example.com',
    totalExperience: '4',
    currentDesignation: 'Software Engineer',
    currentCompany: 'Startup X',
    currentCtc: '12 LPA',
    expectedCtc: '18 LPA',
    noticePeriod: '30 Days',
    resumeFileName: 'pub_alpha.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: Buffer.from('%PDF-1.4 Public Alpha').toString('base64'),
  });
  assert.equal(pubRegA.success, true);
  assert.equal(clientASs.sheets.get('Candidates')!.length, 2);
  assert.equal(h.masterSs.sheets.get('Candidates')!.length, 2); // CBL untouched

  // 7. Deactivate Client B -> public registration & lookup rejected
  const deactB = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: clientB.companyId,
      companyName: clientB.companyName,
      status: 'Inactive',
    },
  });
  assert.equal(deactB.success, true);
  assert.equal(deactB.data.company.status, 'Inactive');
  assert.equal(h.sandbox.findCompanyById_(clientB.companyId), null);

  const pubRegB = h.callDoPost({
    companyId: clientB.companyId,
    fullName: 'Blocked Beta Applicant',
    phone: '+91 97000 99999',
    email: 'blocked.beta@example.com',
    totalExperience: '3',
    currentDesignation: 'Engineer',
    resumeFileName: 'pub_beta.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: Buffer.from('%PDF-1.4 Blocked Beta').toString('base64'),
  });
  assert.equal(pubRegB.success, false);
  assert.match(String(pubRegB.error || pubRegB.message || ''), /unavailable|inactive/i);

  // Reactivate Client B -> lookup succeeds again
  const reactB = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: clientB.companyId,
      companyName: clientB.companyName,
      status: 'Active',
    },
  });
  assert.equal(reactB.success, true);
  assert.ok(h.sandbox.findCompanyById_(clientB.companyId));

  // 7. Team Management: Delete, Activate/Deactivate & RBAC Isolation
  const saRow = (h.masterSs.sheets.get('Tracker_Users') || []).find(
    (r) => r[2] === 'jacoban335@gmail.com'
  );
  const saUserId = saRow ? saRow[0] : 'USR-SA-1';

  // Cannot delete SUPER_ADMIN
  const saDelAttempt = h.callDoPost({
    action: 'tracker.deleteUser',
    token: saToken,
    userId: saUserId,
  });
  assert.equal(saDelAttempt.success, false);
  assert.match(
    String(saDelAttempt.error || saDelAttempt.message || ''),
    /Super Admin account cannot be deleted/i
  );

  // Deactivate and reactivate Recruiter A
  const deactRecA = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: recAId,
      name: 'Alpha Recruiter',
      email: 'rec.a@alphatech.io',
      role: 'RECRUITER',
      status: 'Inactive',
      companyId: clientA.companyId,
    },
  });
  assert.equal(deactRecA.success, true);
  assert.equal(deactRecA.data.user.status, 'Inactive');

  // Manager of Alpha cannot delete Beta's recruiter
  const mgrARes = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Alpha Manager',
      email: 'mgr.a@alphatech.io',
      role: 'ADMIN_MANAGER',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(mgrARes.success, true);
  const mgrAToken = h.issueTokenFor('mgr.a@alphatech.io');

  const crossDelAttempt = h.callDoPost({
    action: 'tracker.deleteUser',
    token: mgrAToken,
    userId: recBId,
  });
  assert.equal(crossDelAttempt.success, false);
  assert.match(
    String(crossDelAttempt.error || crossDelAttempt.message || ''),
    /another organization|permission/i
  );

  // Super Admin can delete Recruiter B
  const delRecB = h.callDoPost({
    action: 'tracker.deleteUser',
    token: saToken,
    userId: recBId,
    companyId: clientB.companyId,
  });
  assert.equal(delRecB.success, true);
  assert.equal(delRecB.data.deleted, true);
  assert.equal(delRecB.data.deletedUserId, recBId);

  const usersAfterDel = h.masterSs.sheets.get('Tracker_Users')!;
  assert.ok(!usersAfterDel.some((r) => r[0] === recBId));

  // 8. Role validation: Add & Edit for Admin, Manager, Recruiter, and SUPER_ADMIN
  const addAdminA = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Alpha Admin',
      email: 'admin.a@alphatech.io',
      role: 'Admin',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(addAdminA.success, true, addAdminA.message);
  assert.equal(addAdminA.data.user.storedRole, 'Admin');
  assert.equal(addAdminA.data.user.companyId, clientA.companyId);

  const editToMgrA = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: addAdminA.data.user.userId,
      name: 'Alpha Manager Updated',
      email: 'admin.a@alphatech.io',
      role: 'Manager',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(editToMgrA.success, true, editToMgrA.message);
  assert.equal(editToMgrA.data.user.storedRole, 'Manager');

  const addRecBeta = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Beta Recruiter Two',
      email: 'rec2.b@betacloud.io',
      role: 'Recruiter',
      status: 'Active',
      companyId: clientB.companyId,
    },
  });
  assert.equal(addRecBeta.success, true, addRecBeta.message);
  assert.equal(addRecBeta.data.user.storedRole, 'Recruiter');

  // Existing SUPER_ADMIN profile edit succeeds with SUPER_ADMIN role
  const editSa = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: saUserId,
      name: 'Jacob Super Admin',
      email: 'jacoban335@gmail.com',
      role: 'SUPER_ADMIN',
      status: 'Active',
    },
  });
  assert.equal(editSa.success, true, editSa.message);

  // Invalid role returns exact validation message
  const badRoleRes = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Bad Role',
      email: 'badrole@alphatech.io',
      role: 'Contractor',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(badRoleRes.success, false);
  assert.equal(badRoleRes.message, 'Role must be SUPER_ADMIN, Admin, Manager, or Recruiter.');

  // Tenant Manager cannot promote or add Admin/Manager
  const mgrPromoteAttempt = h.callDoPost({
    action: 'tracker.upsertUser',
    token: mgrAToken,
    user: {
      name: 'Illegal Admin',
      email: 'illegal.admin@alphatech.io',
      role: 'Admin',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(mgrPromoteAttempt.success, false);
  assert.equal(mgrPromoteAttempt.code, 'FORBIDDEN');

  // Client Admin/Manager cannot create SUPER_ADMIN accounts
  const clientCreateSaAttempt = h.callDoPost({
    action: 'tracker.upsertUser',
    token: mgrAToken,
    user: {
      name: 'Illegal Super Admin',
      email: 'illegal.sa@alphatech.io',
      role: 'SUPER_ADMIN',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(clientCreateSaAttempt.success, false);
  assert.equal(clientCreateSaAttempt.code, 'FORBIDDEN');

  // Adding a user in Client B with an email already belonging to Client A (without userId) is blocked
  const crossTenantEmailAdd = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Cross Tenant Collision',
      email: 'admin.a@alphatech.io',
      role: 'Recruiter',
      status: 'Active',
      companyId: clientB.companyId,
    },
  });
  assert.equal(crossTenantEmailAdd.success, false);
  assert.equal(crossTenantEmailAdd.code, 'DUPLICATE_EMAIL');

  // Deleting a Client A user with mismatched Client B companyId hint is blocked
  const mismatchedDelAttempt = h.callDoPost({
    action: 'tracker.deleteUser',
    token: saToken,
    userId: addAdminA.data.user.userId,
    companyId: clientB.companyId,
  });
  assert.equal(mismatchedDelAttempt.success, false);
  assert.equal(mismatchedDelAttempt.code, 'FORBIDDEN');

  // 9. Provisioning an unprovisioned client via tracker.company.upsert (fallback) & tracker.company.provision prevents duplicates & preserves company/team data
  h.masterSs.sheets.get('Tracker_Companies')!.push([
    'COMP-GAMMA',
    'Gamma FinTech',
    'Active',
    'admin@gammafintech.io',
    'gammafintech.io',
    'Pending setup client',
    '2026-04-01T00:00:00.000Z',
    '2026-04-01T00:00:00.000Z',
    'jacoban335@gmail.com',
  ]);
  const preList = h.callDoPost({ action: 'tracker.company.list', token: saToken });
  const preGamma = preList.data.companies.find((c: any) => c.companyId === 'COMP-GAMMA');
  assert.ok(preGamma);
  assert.equal(Boolean(preGamma.folderId), false);
  assert.equal(Boolean(preGamma.spreadsheetId), false);

  const gammaUserRes = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Gamma Admin',
      email: 'admin@gammafintech.io',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-GAMMA',
    },
  });
  assert.equal(gammaUserRes.success, true);

  const provViaUpsert = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-GAMMA',
      companyName: 'Gamma FinTech',
      status: 'Active',
      provisionResources: true,
    },
  });
  assert.equal(provViaUpsert.success, true);
  const gammaProv = provViaUpsert.data.company;
  assert.ok(gammaProv.folderId);
  assert.ok(gammaProv.spreadsheetId);
  assert.ok(gammaProv.resumesFolderId);
  assert.ok(gammaProv.offersFolderId);
  assert.ok(gammaProv.onboardingDocsFolderId);
  assert.ok(gammaProv.backupsFolderId);
  assert.equal(gammaProv.primaryAdminEmail, 'admin@gammafintech.io');
  assert.equal(gammaProv.domain, 'gammafintech.io');
  assert.equal(gammaProv.notes, 'Pending setup client');

  const folderCountGamma = h.folders.size;
  const sheetCountGamma = h.spreadsheets.size;
  const repeatProv = h.callDoPost({
    action: 'tracker.company.provision',
    token: saToken,
    companyId: 'COMP-GAMMA',
  });
  assert.equal(repeatProv.success, true);
  assert.equal(h.folders.size, folderCountGamma);
  assert.equal(h.spreadsheets.size, sheetCountGamma);
  assert.equal(repeatProv.data.company.folderId, gammaProv.folderId);
  assert.equal(repeatProv.data.company.spreadsheetId, gammaProv.spreadsheetId);

  // Team member added prior to provisioning remains associated with COMP-GAMMA
  const gammaState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-GAMMA',
  });
  assert.equal(gammaState.success, true);
  assert.ok(
    gammaState.data.users.some(
      (u: any) => u.email === 'admin@gammafintech.io' && u.companyId === 'COMP-GAMMA'
    )
  );
  assert.match(
    fs.readFileSync(path.resolve(process.cwd(), 'src/services/trackerApi.ts'), 'utf8'),
    /isUnsupportedTrackerActionError/
  );

  // 10. Backend company-level view filtering & cross-tenant authorization enforcement
  const scopedAlphaState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: clientA.companyId,
  });
  assert.equal(scopedAlphaState.success, true, scopedAlphaState.message);
  assert.equal(scopedAlphaState.data.activeCompanyId, clientA.companyId);
  assert.ok(scopedAlphaState.data.users.length >= 2);
  assert.ok(
    scopedAlphaState.data.users.every(
      (u: any) =>
        u.companyId === clientA.companyId &&
        String(u.role || '').toUpperCase() !== 'SUPER_ADMIN'
    )
  );
  assert.ok(
    !scopedAlphaState.data.users.some(
      (u: any) => u.companyId === 'COMP-DEFAULT' || u.companyId === 'PLATFORM' || u.companyId === clientB.companyId
    )
  );
  assert.ok(
    scopedAlphaState.data.requirements.every((r: any) => r.companyId === clientA.companyId)
  );
  assert.ok(
    !scopedAlphaState.data.requirements.some((r: any) => r.companyId === clientB.companyId)
  );

  // Platform-wide ALL companies view includes Credence internal team and client data
  const allCompaniesState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'ALL',
  });
  assert.equal(allCompaniesState.success, true);
  assert.ok(allCompaniesState.data.users.some((u: any) => u.companyId === 'COMP-DEFAULT'));
  assert.ok(allCompaniesState.data.users.some((u: any) => u.companyId === clientA.companyId));

  // Client Admin/Manager cannot inspect another company via tracker.getState
  const crossStateAttempt = h.callDoPost({
    action: 'tracker.getState',
    token: mgrAToken,
    companyId: clientB.companyId,
  });
  assert.equal(crossStateAttempt.success, false);
  assert.equal(crossStateAttempt.code, 'FORBIDDEN');

  // Monthly targets and recruiter performance respect companyId filtering and block cross-company reads
  const reactRecA = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: recAId,
      name: 'Alpha Recruiter',
      email: 'rec.a@alphatech.io',
      role: 'Recruiter',
      status: 'Active',
      companyId: clientA.companyId,
    },
  });
  assert.equal(reactRecA.success, true, reactRecA.message);

  const setMtA = h.callDoPost({
    action: 'tracker.setMonthlyTarget',
    token: saToken,
    target: {
      companyId: clientA.companyId,
      recruiterId: recAId,
      targetMonth: 4,
      targetYear: 2026,
      monthlyTarget: 20,
    },
  });
  assert.equal(setMtA.success, true, setMtA.message);

  const mtScopedA = h.callDoPost({
    action: 'tracker.getMonthlyTargets',
    token: saToken,
    companyId: clientA.companyId,
    targetMonth: 4,
    targetYear: 2026,
  });
  assert.equal(mtScopedA.success, true);
  assert.ok(mtScopedA.data.monthlyTargets.every((mt: any) => mt.companyId === clientA.companyId));

  const mtScopedB = h.callDoPost({
    action: 'tracker.getMonthlyTargets',
    token: saToken,
    companyId: clientB.companyId,
    targetMonth: 4,
    targetYear: 2026,
  });
  assert.equal(mtScopedB.success, true);
  assert.equal(mtScopedB.data.monthlyTargets.length, 0);

  const mtCrossAttempt = h.callDoPost({
    action: 'tracker.getMonthlyTargets',
    token: mgrAToken,
    companyId: clientB.companyId,
  });
  assert.equal(mtCrossAttempt.success, false);
  assert.equal(mtCrossAttempt.code, 'FORBIDDEN');

  const perfCrossCompanyMismatch = h.callDoPost({
    action: 'tracker.getRecruiterMonthlyPerformance',
    token: saToken,
    companyId: clientB.companyId,
    recruiterId: recAId,
    targetMonth: 4,
    targetYear: 2026,
  });
  assert.equal(perfCrossCompanyMismatch.success, false);
  assert.equal(perfCrossCompanyMismatch.code, 'FORBIDDEN');

  const perfScopedA = h.callDoPost({
    action: 'tracker.getRecruiterMonthlyPerformance',
    token: saToken,
    companyId: clientA.companyId,
    recruiterId: recAId,
    targetMonth: 4,
    targetYear: 2026,
  });
  assert.equal(perfScopedA.success, true, perfScopedA.message);
  assert.equal(perfScopedA.data.recruiterId, recAId);

  // Resume corpus & candidate matching enforce companyId scope and deny cross-tenant access
  const corpusScopedA = h.callDoPost({
    action: 'tracker.profile.getResumeCorpus',
    token: saToken,
    companyId: clientA.companyId,
  });
  assert.equal(corpusScopedA.success, true, corpusScopedA.message);
  assert.ok(
    corpusScopedA.data.candidates.some((m: any) => m.submissionId === profA.data.profile.submissionId)
  );

  const corpusScopedB = h.callDoPost({
    action: 'tracker.profile.getResumeCorpus',
    token: saToken,
    companyId: clientB.companyId,
  });
  assert.equal(corpusScopedB.success, true, corpusScopedB.message);
  assert.ok(
    !corpusScopedB.data.candidates.some((m: any) => m.submissionId === profA.data.profile.submissionId)
  );

  const matchCrossAttempt = h.callDoPost({
    action: 'tracker.profile.getResumeCorpus',
    token: mgrAToken,
    companyId: clientB.companyId,
  });
  assert.equal(matchCrossAttempt.success, false);
  assert.equal(matchCrossAttempt.code, 'FORBIDDEN');

  // Follow-up scheduler enforces companyId scoping and blocks cross-company triggers
  const schedScopedB = h.callDoPost({
    action: 'tracker.followup.runScheduler',
    token: saToken,
    companyId: clientB.companyId,
  });
  assert.equal(schedScopedB.success, true, schedScopedB.message);
  assert.equal(schedScopedB.data.evaluated, 0);

  const schedCrossAttempt = h.callDoPost({
    action: 'tracker.followup.runScheduler',
    token: mgrAToken,
    companyId: clientB.companyId,
  });
  assert.equal(schedCrossAttempt.success, false);
  assert.equal(schedCrossAttempt.code, 'FORBIDDEN');

  // Offers workspace excludes SUPER_ADMIN users and scopes strictly to requested companyId
  const ooAlpha = h.callDoPost({
    action: 'tracker.offer.getWorkspace',
    token: saToken,
    companyId: clientA.companyId,
  });
  assert.equal(ooAlpha.success, true, ooAlpha.message);
  assert.ok(
    ooAlpha.data.users.every(
      (u: any) => String(u.role || '').toUpperCase() !== 'SUPER_ADMIN'
    )
  );
  assert.ok(
    ooAlpha.data.candidates.every((c: any) => c.companyId === clientA.companyId)
  );
  assert.ok(
    ooAlpha.data.requirements.every((r: any) => r.companyId === clientA.companyId)
  );
});

test('Company logo validation rejects invalid types, SVG XSS payloads, mismatched magic bytes, and oversized files', () => {
  assert.equal(validateCompanyLogoFileMeta({ name: 'logo.png', type: 'image/png', size: 1024 }).valid, true);
  assert.equal(validateCompanyLogoFileMeta({ name: 'logo.jpg', type: 'image/jpeg', size: 1024 }).valid, true);
  assert.equal(validateCompanyLogoFileMeta({ name: 'logo.webp', type: 'image/webp', size: 1024 }).valid, true);

  const svgCheck = validateCompanyLogoFileMeta({ name: 'xss.svg', type: 'image/svg+xml', size: 256 });
  assert.equal(svgCheck.valid, false);
  const bigCheck = validateCompanyLogoFileMeta({
    name: 'huge.png',
    type: 'image/png',
    size: COMPANY_LOGO_MAX_BYTES + 1,
  });
  assert.equal(bigCheck.valid, false);

  const fakePng = new Uint8Array(Buffer.from('<html><script>alert(1)</script></html>'));
  assert.equal(verifyCompanyLogoMagicBytes(fakePng, 'image/png'), false);

  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  assert.equal(verifyCompanyLogoMagicBytes(validPng, 'image/png'), true);
  assert.equal(getSafeCompanyLogoPreviewUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(
    getSafeCompanyLogoPreviewUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );

  const clientsSrc = read('src/pages/superAdmin/ClientsPage.tsx');
  assert.match(clientsSrc, /id="client-logo-input"/);
  assert.match(clientsSrc, /Upload Logo/);
  assert.match(clientsSrc, /Replace Logo/);
  assert.match(clientsSrc, /Remove Logo/);
  assert.match(clientsSrc, /Logo File ID/);
});

test('Company logo management stores logos per company Drive workspace, supports replace/remove, brands client interview emails, and keeps Credence branding for internal interviews', () => {
  const h = createMultiTenantHarness();
  const saToken = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const jpgBytes = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  ]);

  // 1. Reject invalid file types / magic bytes / oversized images on Add Client before provisioning folders
  const folderCountStart = h.folders.size;
  const badSvg = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyName: 'Blocked Logo Corp',
      status: 'Active',
      provisionResources: true,
      logoUpload: {
        fileName: 'bad.svg',
        mimeType: 'image/svg+xml',
        base64Content: Buffer.from('<svg></svg>').toString('base64'),
      },
    },
  });
  assert.equal(badSvg.success, false);
  assert.equal(badSvg.code, 'VALIDATION_ERROR');
  assert.equal(h.folders.size, folderCountStart);

  const badMagic = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyName: 'Blocked Magic Corp',
      status: 'Active',
      provisionResources: true,
      logoUpload: {
        fileName: 'fake.png',
        mimeType: 'image/png',
        base64Content: Buffer.from('not-actually-a-png-header').toString('base64'),
      },
    },
  });
  assert.equal(badMagic.success, false);
  assert.equal(badMagic.code, 'VALIDATION_ERROR');

  const oversized = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyName: 'Too Big Logo Corp',
      status: 'Active',
      provisionResources: true,
      logoUpload: {
        fileName: 'huge.png',
        mimeType: 'image/png',
        base64Content: Buffer.concat([pngBytes, Buffer.alloc(520 * 1024)]).toString('base64'),
      },
    },
  });
  assert.equal(oversized.success, false);
  assert.equal(oversized.code, 'VALIDATION_ERROR');

  // 2. Create Client Acme with PNG logo -> saved inside Acme's own Branding subfolder inside Acme's Drive folder
  const createAcme = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-ACME',
      companyName: 'Acme Robotics',
      status: 'Active',
      provisionResources: true,
      logoUpload: {
        fileName: 'acme-brand.png',
        mimeType: 'image/png',
        base64Content: pngBytes.toString('base64'),
      },
    },
  });
  assert.equal(createAcme.success, true, createAcme.message);
  const acme = createAcme.data.company;
  assert.ok(acme.logoFileId);
  assert.equal(acme.logoMimeType, 'image/png');
  assert.equal(acme.logoFileName, 'acme-brand.png');
  assert.match(acme.logoDataUri || '', /^data:image\/png;base64,/);

  const acmeLogoFile = h.files.get(acme.logoFileId)!;
  assert.ok(acmeLogoFile);
  assert.equal(acmeLogoFile.name, 'COMP-ACME-logo.png');
  const acmeLogoParent = h.folders.get(acmeLogoFile.parentFolderId!)!;
  assert.equal(acmeLogoParent.name, 'Branding');
  assert.equal(acmeLogoParent.parentFolderId, acme.folderId);

  // Create second tenant Nova WITHOUT logo to verify tenant isolation
  const createNova = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-NOVA',
      companyName: 'Nova Analytics',
      status: 'Active',
      provisionResources: true,
    },
  });
  assert.equal(createNova.success, true, createNova.message);
  assert.equal(createNova.data.company.logoFileId || '', '');
  assert.equal(createNova.data.company.logoDataUri || '', '');

  // 3. Editing non-logo fields preserves Acme's logoFileId & Drive file
  const editAcmeMeta = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-ACME',
      companyName: 'Acme Robotics',
      status: 'Active',
      notes: 'Updated notes only',
    },
  });
  assert.equal(editAcmeMeta.success, true);
  assert.equal(editAcmeMeta.data.company.logoFileId, acme.logoFileId);
  assert.equal(Boolean(h.files.get(acme.logoFileId)?.trashed), false);

  // 4. Send external client interview invitation (COMP-ACME) AND internal interview invitation (COMP-DEFAULT)
  const acmeSs = h.spreadsheets.get(acme.spreadsheetId)!;
  acmeSs.sheets.get('Requirements')!.push([
    'REQ-ACME-1',
    'Robotics Engineer',
    'Hardware',
    'Bengaluru',
    1,
    '',
    'High',
    'Open',
    '2026-04-01T00:00:00.000Z',
    '2026-04-01T00:00:00.000Z',
    'Acme Robotics',
    '3-5 yrs',
    'ROS2',
    'Build robots',
    'Manual',
    'COMP-ACME',
  ]);
  const acmeProf = h.callDoPost({
    action: 'tracker.profile.create',
    token: saToken,
    profile: {
      companyId: 'COMP-ACME',
      requirementId: 'REQ-ACME-1',
      recruiterId: 'USR-SA-1',
      candidateName: 'Kiran Rao',
      mobile: '+91 98111 00001',
      email: 'kiran.rao@example.com',
      currentCompany: 'BotWorks',
      currentDesignation: 'Robotics Dev',
      totalExperience: '4',
      currentCtc: '18 LPA',
      expectedCtc: '24 LPA',
      noticePeriod: '30 Days',
    },
  });
  assert.equal(acmeProf.success, true, acmeProf.message);

  // Schedule external client interview
  const schedAcme = h.callDoPost({
    action: 'tracker.schedule.create',
    token: saToken,
    companyId: 'COMP-ACME',
    submissionId: acmeProf.data.profile.submissionId,
    roundName: 'Technical Round',
    startTimeIso: '2026-05-10T10:00:00.000Z',
    endTimeIso: '2026-05-10T10:45:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Acme Panel',
    interviewerEmail: 'panel@acmerobotics.io',
    sendInvites: true,
  });
  assert.equal(schedAcme.success, true, schedAcme.message);
  const acmeInviteEmail = h.sentEmails[h.sentEmails.length - 1];
  assert.ok(acmeInviteEmail.inlineImages?.companyLogo, 'Expected external client invite email to attach inline companyLogo');
  assert.match(acmeInviteEmail.htmlBody || '', /cid:companyLogo/);
  assert.match(acmeInviteEmail.htmlBody || '', /Acme Robotics/);

  // Send manual follow-up notification for COMP-ACME -> also carries Acme's inline logo
  const acmeNotif = h.callDoPost({
    action: 'tracker.followup.sendManual',
    token: saToken,
    companyId: 'COMP-ACME',
    submissionId: acmeProf.data.profile.submissionId,
    channel: 'email',
    stage: 'Interview Scheduling',
    subject: 'Interview Prep Reminder',
    message: 'Looking forward to meeting you tomorrow.',
  });
  assert.equal(acmeNotif.success, true, acmeNotif.message);
  const acmeFollowupEmail = h.sentEmails[h.sentEmails.length - 1];
  assert.ok(acmeFollowupEmail.inlineImages?.companyLogo, 'Expected client notification email to attach inline companyLogo');
  assert.match(acmeFollowupEmail.htmlBody || '', /cid:companyLogo/);

  // Schedule internal interview on COMP-DEFAULT -> preserves Credence branding with NO client logo
  h.masterSs.sheets.set('Requirements', [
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
      'companyId',
    ],
    [
      'REQ-CBL-1',
      'Internal Recruiter',
      'Talent',
      'Remote',
      1,
      'USR-REC-1',
      'High',
      'Open',
      '2026-04-01T00:00:00.000Z',
      '2026-04-01T00:00:00.000Z',
      'Credence Bright Labs',
      '3 yrs',
      'Sourcing',
      'Internal hire',
      'Manual',
      'COMP-DEFAULT',
    ],
  ]);
  const cblProf = h.callDoPost({
    action: 'tracker.profile.create',
    token: saToken,
    companyId: 'COMP-DEFAULT',
    profile: {
      companyId: 'COMP-DEFAULT',
      requirementId: 'REQ-CBL-1',
      recruiterId: 'USR-REC-1',
      candidateName: 'Meera Nair',
      mobile: '+91 98111 00002',
      email: 'meera.nair@example.com',
      currentCompany: 'TalentCo',
      currentDesignation: 'Recruiter',
      totalExperience: '3',
      currentCtc: '8 LPA',
      expectedCtc: '11 LPA',
      noticePeriod: '15 Days',
    },
  });
  assert.equal(cblProf.success, true, cblProf.message);

  const schedInternal = h.callDoPost({
    action: 'tracker.schedule.create',
    token: saToken,
    companyId: 'COMP-DEFAULT',
    submissionId: cblProf.data.profile.submissionId,
    roundName: 'HR Discussion',
    startTimeIso: '2026-05-11T10:00:00.000Z',
    endTimeIso: '2026-05-11T10:30:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Jacob',
    interviewerEmail: 'jacoban335@gmail.com',
    sendInvites: true,
  });
  assert.equal(schedInternal.success, true, schedInternal.message);
  const internalInviteEmail = h.sentEmails[h.sentEmails.length - 1];
  assert.equal(internalInviteEmail.inlineImages?.companyLogo, undefined);
  assert.match(internalInviteEmail.htmlBody || '', /CREDENCE TA360/);
  assert.doesNotMatch(internalInviteEmail.htmlBody || '', /cid:companyLogo/);

  // 5. Replace Acme's logo with JPEG -> trashes old PNG file and binds new JPEG file in Acme Branding folder
  const replaceAcme = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-ACME',
      companyName: 'Acme Robotics',
      status: 'Active',
      logoUpload: {
        fileName: 'acme-v2.jpg',
        mimeType: 'image/jpeg',
        base64Content: jpgBytes.toString('base64'),
      },
    },
  });
  assert.equal(replaceAcme.success, true, replaceAcme.message);
  const acmeV2 = replaceAcme.data.company;
  assert.notEqual(acmeV2.logoFileId, acme.logoFileId);
  assert.equal(acmeV2.logoMimeType, 'image/jpeg');
  assert.equal(acmeV2.logoFileName, 'acme-v2.jpg');
  assert.match(acmeV2.logoDataUri || '', /^data:image\/jpeg;base64,/);
  assert.equal(Boolean(h.files.get(acme.logoFileId)?.trashed), true);
  assert.equal(Boolean(h.files.get(acmeV2.logoFileId)?.trashed), false);

  // 6. Remove Acme's logo -> trashes Drive file, clears workspace metadata, and stops attaching inline logo in future emails
  const removeAcme = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: {
      companyId: 'COMP-ACME',
      companyName: 'Acme Robotics',
      status: 'Active',
      removeLogo: true,
    },
  });
  assert.equal(removeAcme.success, true, removeAcme.message);
  assert.equal(removeAcme.data.company.logoFileId || '', '');
  assert.equal(removeAcme.data.company.logoDataUri || '', '');
  assert.equal(Boolean(h.files.get(acmeV2.logoFileId)?.trashed), true);

  // Next invite after logo removal renders company name cleanly without cid:companyLogo
  const schedAcmeNoLogo = h.callDoPost({
    action: 'tracker.schedule.create',
    token: saToken,
    companyId: 'COMP-ACME',
    submissionId: acmeProf.data.profile.submissionId,
    roundName: 'Final Round',
    startTimeIso: '2026-05-12T10:00:00.000Z',
    endTimeIso: '2026-05-12T10:45:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Acme Lead',
    interviewerEmail: 'lead@acmerobotics.io',
    sendInvites: true,
  });
  assert.equal(schedAcmeNoLogo.success, true, schedAcmeNoLogo.message);
  const acmeAfterRemoveEmail = h.sentEmails[h.sentEmails.length - 1];
  assert.equal(acmeAfterRemoveEmail.inlineImages?.companyLogo, undefined);
  assert.doesNotMatch(acmeAfterRemoveEmail.htmlBody || '', /cid:companyLogo/);
  assert.match(acmeAfterRemoveEmail.htmlBody || '', /Acme Robotics/);
});

test('Super Admin Internal Company (COMP-DEFAULT) vs Client View scopes tracker state, profiles, interviews, offers, and read-only team UI without mixing tenants', () => {
  const h = createMultiTenantHarness();
  const saToken = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  const internalRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Credence Recruiter',
      email: 'internal.rec@credence.test',
      role: 'RECRUITER',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(internalRec.success, true, internalRec.message);
  const internalRecId = internalRec.data.user.userId;

  const internalReq = h.callDoPost({
    action: 'tracker.upsertRequirement',
    token: saToken,
    requirement: {
      companyId: 'COMP-DEFAULT',
      jobTitle: 'Credence Platform Architect',
      department: 'Engineering',
      location: 'Bengaluru',
      openings: 1,
      priority: 'High',
      assignedRecruiterIds: [internalRecId],
      status: 'Open',
    },
  });
  assert.equal(internalReq.success, true, internalReq.message);

  // Provision two external client companies: ABB and INFOTECH
  assert.equal(
    h.callDoPost({
      action: 'tracker.company.upsert',
      token: saToken,
      company: { companyId: 'COMP-ABB', companyName: 'ABB', status: 'Active' },
    }).success,
    true
  );
  assert.equal(
    h.callDoPost({
      action: 'tracker.company.upsert',
      token: saToken,
      company: { companyId: 'COMP-INFOTECH', companyName: 'INFOTECH', status: 'Active' },
    }).success,
    true
  );

  const abbRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'ABB Recruiter',
      email: 'recruiter@abb.test',
      role: 'RECRUITER',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(abbRec.success, true, abbRec.message);

  const infotechRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Infotech Recruiter',
      email: 'recruiter@infotech.test',
      role: 'RECRUITER',
      status: 'Active',
      companyId: 'COMP-INFOTECH',
    },
  });
  assert.equal(infotechRec.success, true, infotechRec.message);

  assert.equal(
    h.callDoPost({
      action: 'tracker.upsertRequirement',
      token: saToken,
      requirement: {
        companyId: 'COMP-ABB',
        jobTitle: 'ABB Automation Lead',
        department: 'Robotics',
        location: 'Chennai',
        openings: 1,
        priority: 'Medium',
        assignedRecruiterIds: [abbRec.data.user.userId],
        status: 'Open',
      },
    }).success,
    true
  );

  // Internal Company scope (COMP-DEFAULT) returns only Credence Bright Labs internal employees & data
  const internalState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-DEFAULT',
  });
  assert.equal(internalState.success, true, internalState.message);
  assert.equal(internalState.data.activeCompanyId, 'COMP-DEFAULT');
  assert.ok(internalState.data.users.every((u: any) => u.companyId === 'COMP-DEFAULT' && u.role !== 'SUPER_ADMIN'));
  assert.ok(internalState.data.requirements.every((r: any) => r.companyId === 'COMP-DEFAULT'));
  assert.ok(!internalState.data.requirements.some((r: any) => /ABB Automation/i.test(r.jobTitle)));

  // Client View scope (COMP-ABB) returns only ABB team & requirements (no Credence, no INFOTECH)
  const abbState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-ABB',
  });
  assert.equal(abbState.success, true, abbState.message);
  assert.equal(abbState.data.activeCompanyId, 'COMP-ABB');
  assert.deepEqual(
    abbState.data.users.map((u: any) => u.companyId),
    ['COMP-ABB']
  );
  assert.deepEqual(
    abbState.data.requirements.map((r: any) => r.jobTitle),
    ['ABB Automation Lead']
  );

  // Registered company list remains available for Internal Company & Client View switcher
  assert.ok(abbState.data.companies.some((c: any) => c.companyId === 'COMP-DEFAULT'));
  assert.ok(abbState.data.companies.some((c: any) => c.companyId === 'COMP-ABB'));
  assert.ok(abbState.data.companies.some((c: any) => c.companyId === 'COMP-INFOTECH'));

  // Clients management & Client View external filter strictly exclude COMP-DEFAULT / Default Organization / Credence Bright Labs
  assert.equal(isCredenceCompanyRecord({ companyId: CREDENCE_COMPANY_ID, companyName: 'Default Organization' }), true);
  assert.equal(isCredenceCompanyRecord({ companyId: CREDENCE_COMPANY_ID, companyName: 'Credence Bright Labs' }), true);
  assert.equal(isCredenceCompanyRecord({ companyId: 'COMP-OTHER', companyName: 'Default Organization' }), true);
  assert.equal(isCredenceCompanyRecord({ companyId: 'PLATFORM', companyName: 'Platform' }), true);
  assert.equal(isCredenceCompanyRecord({ companyId: LEGACY_DEFAULT_COMPANY_UUID, companyName: 'Legacy' }), true);
  assert.equal(isCredenceCompanyRecord({ companyId: 'COMP-ABB', companyName: 'ABB' }), false);
  assert.equal(isCredenceCompanyRecord({ companyId: 'COMP-INFOTECH', companyName: 'INFOTECH' }), false);
});

test('Super Admin Team Management: full CRUD across Internal Company and Client View enforces SUPER_ADMIN restriction, sole-Admin guard, and strict separation', () => {
  const h = createMultiTenantHarness();
  const saToken = h.bootstrapSuperAdmin('jacoban335@gmail.com');
  const saRow = (h.masterSs.sheets.get('Tracker_Users') || []).find(
    (r) => String(r[2] || '').toLowerCase() === 'jacoban335@gmail.com'
  );
  const saUser = {
    userId: String(saRow?.[0] || 'USR-SA-1'),
    name: String(saRow?.[1] || 'Jacob Super Admin'),
    email: 'jacoban335@gmail.com',
  };

  assert.equal(
    h.callDoPost({
      action: 'tracker.company.upsert',
      token: saToken,
      company: { companyId: 'COMP-ABB', companyName: 'ABB', status: 'Active' },
    }).success,
    true
  );

  // Add Credence internal employee under COMP-DEFAULT
  const credMgr = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Credence Manager',
      email: 'mgr@credence.test',
      role: 'Manager',
      status: 'Active',
      companyId: 'COMP-DEFAULT',
    },
  });
  assert.equal(credMgr.success, true, credMgr.message);
  assert.equal(credMgr.data.user.companyId, 'COMP-DEFAULT');
  assert.equal(credMgr.data.user.storedRole, 'Manager');

  // Add ABB Admin, Manager, and Recruiter under COMP-ABB
  const abbAdmin = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'ABB Admin One',
      email: 'admin1@abb.test',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(abbAdmin.success, true, abbAdmin.message);
  assert.equal(abbAdmin.data.user.storedRole, 'Admin');

  const abbMgr = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'ABB Manager Two',
      email: 'mgr2@abb.test',
      role: 'Manager',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(abbMgr.success, true, abbMgr.message);

  const abbRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'ABB Recruiter',
      email: 'rec@abb.test',
      role: 'Recruiter',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(abbRec.success, true, abbRec.message);

  // Never allow creating or promoting a client account to SUPER_ADMIN, or assigning SUPER_ADMIN to a client company
  const clientCreateSuper = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'Blocked SA',
      email: 'blocked.sa@abb.test',
      role: 'SUPER_ADMIN',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(clientCreateSuper.success, false);
  assert.equal(clientCreateSuper.code, 'FORBIDDEN');

  const clientPromoteSuper = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: abbAdmin.data.user.userId,
      name: 'ABB Admin One',
      email: 'admin1@abb.test',
      role: 'SUPER_ADMIN',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(clientPromoteSuper.success, false);
  assert.equal(clientPromoteSuper.code, 'FORBIDDEN');

  const assignSaToClient = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: saUser.userId,
      name: saUser.name,
      email: saUser.email,
      role: 'SUPER_ADMIN',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(assignSaToClient.success, false);
  assert.equal(assignSaToClient.code, 'FORBIDDEN');

  // Edit + Deactivate + Activate + Delete ABB Recruiter cleanly
  const editRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: abbRec.data.user.userId,
      name: 'ABB Senior Recruiter',
      email: 'rec@abb.test',
      role: 'Recruiter',
      status: 'Inactive',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(editRec.success, true, editRec.message);
  assert.equal(editRec.data.user.status, 'Inactive');
  assert.equal(editRec.data.user.name, 'ABB Senior Recruiter');

  const reactivateRec = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      userId: abbRec.data.user.userId,
      name: 'ABB Senior Recruiter',
      email: 'rec@abb.test',
      role: 'Recruiter',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(reactivateRec.success, true, reactivateRec.message);
  assert.equal(reactivateRec.data.user.status, 'Active');

  // Deleting one of two Active ADMIN_MANAGERs succeeds, deleting the sole remaining Active ADMIN_MANAGER is blocked
  const delMgr = h.callDoPost({
    action: 'tracker.deleteUser',
    token: saToken,
    userId: abbMgr.data.user.userId,
    companyId: 'COMP-ABB',
  });
  assert.equal(delMgr.success, true, delMgr.message);

  const delSoleAdmin = h.callDoPost({
    action: 'tracker.deleteUser',
    token: saToken,
    userId: abbAdmin.data.user.userId,
    companyId: 'COMP-ABB',
  });
  assert.equal(delSoleAdmin.success, false);
  assert.equal(delSoleAdmin.code, 'VALIDATION_ERROR');

  // Client View and Internal Company remain strictly separated
  const abbState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-ABB',
  });
  assert.equal(abbState.success, true);
  assert.ok(abbState.data.users.every((u: any) => u.companyId === 'COMP-ABB' && u.role !== 'SUPER_ADMIN'));
  assert.ok(!abbState.data.users.some((u: any) => u.email === 'mgr@credence.test'));

  const credState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-DEFAULT',
  });
  assert.equal(credState.success, true);
  assert.ok(credState.data.users.some((u: any) => u.email === 'mgr@credence.test'));
  assert.ok(!credState.data.users.some((u: any) => u.companyId === 'COMP-ABB'));
});

test('Client View backend authorization blocks Clients management APIs while preserving team/recruitment access and restores Clients APIs in Internal Company mode', () => {
  const h = createMultiTenantHarness();
  const saToken = h.bootstrapSuperAdmin('jacoban335@gmail.com');

  const createAbb = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: { companyId: 'COMP-ABB', companyName: 'ABB', status: 'Active' },
  });
  assert.equal(createAbb.success, true, createAbb.message);

  // Switch Super Admin session to Client View (COMP-ABB)
  const enterClientView = h.callDoPost({
    action: 'tracker.scope.set',
    token: saToken,
    companyId: 'COMP-ABB',
  });
  assert.equal(enterClientView.success, true, enterClientView.message);
  assert.equal(enterClientView.data.mode, 'CLIENT_VIEW');
  assert.equal(enterClientView.data.clientView, true);

  // All Clients management APIs (list, upsert/create/edit/deactivate, provision) are blocked in Client View,
  // even if caller attempts to spoof scopeCompanyId='COMP-DEFAULT' in the request body
  for (const blockedReq of [
    { action: 'tracker.company.list', token: saToken },
    { action: 'tracker.company.list', token: saToken, scopeCompanyId: 'COMP-DEFAULT' },
    {
      action: 'tracker.company.upsert',
      token: saToken,
      company: { companyName: 'NewBlockedCo', status: 'Active' },
    },
    {
      action: 'tracker.company.upsert',
      token: saToken,
      company: { companyId: 'COMP-ABB', companyName: 'ABB', status: 'Inactive' },
    },
    {
      action: 'tracker.company.provision',
      token: saToken,
      companyId: 'COMP-ABB',
    },
  ]) {
    const res = h.callDoPost(blockedReq);
    assert.equal(res.success, false, `Expected ${blockedReq.action} to fail in Client View`);
    assert.equal(res.code, 'FORBIDDEN');
  }

  // Client-scoped Team Management and recruitment state remain operational while in Client View
  const abbTeamAdd = h.callDoPost({
    action: 'tracker.upsertUser',
    token: saToken,
    user: {
      name: 'ABB View Admin',
      email: 'viewadmin@abb.test',
      role: 'Admin',
      status: 'Active',
      companyId: 'COMP-ABB',
    },
  });
  assert.equal(abbTeamAdd.success, true, abbTeamAdd.message);

  const abbScopedState = h.callDoPost({
    action: 'tracker.getState',
    token: saToken,
    companyId: 'COMP-ABB',
  });
  assert.equal(abbScopedState.success, true, abbScopedState.message);
  assert.equal(abbScopedState.data.activeCompanyId, 'COMP-ABB');
  assert.ok(abbScopedState.data.users.some((u: any) => u.email === 'viewadmin@abb.test'));

  // Explicit clientView/scopeCompanyId request flag without session scope also fails closed
  const returnInternal = h.callDoPost({
    action: 'tracker.scope.set',
    token: saToken,
    companyId: 'COMP-DEFAULT',
  });
  assert.equal(returnInternal.success, true, returnInternal.message);
  assert.equal(returnInternal.data.mode, 'INTERNAL_COMPANY');
  assert.equal(returnInternal.data.clientView, false);

  const hintBlocked = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    clientView: true,
    scopeCompanyId: 'COMP-ABB',
    company: { companyName: 'BlockedByHint', status: 'Active' },
  });
  assert.equal(hintBlocked.success, false);
  assert.equal(hintBlocked.code, 'FORBIDDEN');

  // After returning to Internal Company mode, Clients management APIs are restored and existing ABB data is preserved
  const listRestored = h.callDoPost({ action: 'tracker.company.list', token: saToken });
  assert.equal(listRestored.success, true, listRestored.message);
  const abbRecord = listRestored.data.companies.find((c: any) => c.companyId === 'COMP-ABB');
  assert.ok(abbRecord);
  assert.equal(abbRecord.status, 'Active');

  const upsertRestored = h.callDoPost({
    action: 'tracker.company.upsert',
    token: saToken,
    company: { companyId: 'COMP-INFOTECH', companyName: 'INFOTECH', status: 'Active' },
  });
  assert.equal(upsertRestored.success, true, upsertRestored.message);

  const provRestored = h.callDoPost({
    action: 'tracker.company.provision',
    token: saToken,
    companyId: 'COMP-INFOTECH',
  });
  assert.equal(provRestored.success, true, provRestored.message);
});



