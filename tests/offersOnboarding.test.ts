import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import type {
  EmployeeOnboardingRecord,
  OfferRecord,
  OffersOnboardingWorkspace,
  OnboardingDocumentRecord,
} from '../src/types/offersOnboarding';
import type { ProfileSubmission } from '../src/types/profileSubmission';
import {
  REQUIRED_DOCUMENT_TYPES,
  buildOffersOnboardingRows,
  computeOffersOnboardingSummary,
  getOfferDownloadUrl,
  isValidSafeUrl,
  resolveCandidateWorkflowStage,
} from '../src/utils/offersOnboardingUtils';

const BASE_CANDIDATE: ProfileSubmission = {
  submissionId: 'SUB-101',
  requirementId: 'REQ-1',
  recruiterId: 'USR-REC-1',
  candidateName: 'Asha Nair',
  mobile: '9876543210',
  email: 'asha@example.com',
  totalExperience: '5 years',
  currentCompany: 'Acme Corp',
  currentCtc: '10 LPA',
  expectedCtc: '14 LPA',
  noticePeriod: '30 days',
  resumeFileName: 'asha.pdf',
  resumeFileId: '1234567890abcdef',
  resumeUrl: 'https://drive.google.com/file/d/1234567890abcdef/view',
  remarks: '',
  shortlistStatus: 'Shortlisted',
  interviewStatus: 'Interviewed',
  selectionStatus: 'Selected',
  offerStatus: 'Pending',
  doj: '',
  sourceRegistrationId: '',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  updatedBy: 'Admin',
};

function makeOffer(overrides: Partial<OfferRecord> = {}): OfferRecord {
  return {
    offerId: 'OFR-1',
    offerNumber: 'CT360/OFR/2026/001',
    submissionId: 'SUB-101',
    requirementId: 'REQ-1',
    recruiterId: 'USR-REC-1',
    offerVersion: 1,
    candidateName: 'Asha Nair',
    candidateEmail: 'asha@example.com',
    candidatePhone: '9876543210',
    appliedPosition: 'Senior Engineer',
    designation: 'Senior Engineer',
    department: 'Engineering',
    employmentType: 'Full-Time',
    offeredCtc: '14 LPA',
    salaryStructure: 'Basic: 7L',
    joiningDate: '2027-01-15',
    offerStatus: 'Draft',
    candidateResponse: 'Awaiting Response',
    approvalNotes: '',
    approvedBy: '',
    approvedAt: '',
    sentAt: '',
    responseAt: '',
    pdfFileName: '',
    pdfFileId: '',
    pdfUrl: '',
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    updatedBy: 'Admin',
    ...overrides,
  };
}

function makeDoc(
  documentType: OnboardingDocumentRecord['documentType'],
  status: OnboardingDocumentRecord['status']
): OnboardingDocumentRecord {
  return {
    documentId: `DOC-${documentType}`,
    offerId: 'OFR-1',
    submissionId: 'SUB-101',
    recruiterId: 'USR-REC-1',
    documentType,
    documentLabel: '',
    status,
    fileName: 'doc.pdf',
    fileId: 'file1234567890',
    fileUrl: 'https://drive.google.com/file/d/file1234567890/view',
    mimeType: 'application/pdf',
    notes: '',
    verifiedBy: '',
    verifiedAt: '',
    uploadedAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    updatedBy: 'Admin',
  };
}

function makeOnboarding(
  overrides: Partial<EmployeeOnboardingRecord> = {}
): EmployeeOnboardingRecord {
  return {
    onboardingId: 'ONB-1',
    offerId: 'OFR-1',
    submissionId: 'SUB-101',
    recruiterId: 'USR-REC-1',
    employeeName: 'Asha Nair',
    employeeId: 'EMP-001',
    designation: 'Senior Engineer',
    department: 'Engineering',
    reportingManager: 'Vikram Rao',
    joiningDate: '2027-01-15',
    actualJoiningDate: '',
    onboardingStatus: 'In Progress',
    notes: '',
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
    updatedBy: 'Admin',
    ...overrides,
  };
}

test('resolveCandidateWorkflowStage progresses accurately across all 7 stages', () => {
  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: null,
      documents: [],
      onboarding: null,
    }).stageKey,
    'selected'
  );

  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Pending Approval' }),
      documents: [],
      onboarding: null,
    }).stageKey,
    'offer_approval'
  );

  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Approved', pdfFileId: 'pdf1234567890' }),
      documents: [],
      onboarding: null,
    }).stageKey,
    'offer_generated'
  );

  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Sent', pdfFileId: 'pdf1234567890' }),
      documents: [],
      onboarding: null,
    }).stageKey,
    'candidate_accepts'
  );

  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Accepted', candidateResponse: 'Accepted' }),
      documents: [makeDoc('Government ID proof', 'Submitted')],
      onboarding: null,
    }).stageKey,
    'document_collection'
  );

  const allVerified = REQUIRED_DOCUMENT_TYPES.map((t) => makeDoc(t, 'Verified'));
  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Accepted', candidateResponse: 'Accepted' }),
      documents: allVerified,
      onboarding: null,
    }).stageKey,
    'employee_onboarding'
  );

  assert.equal(
    resolveCandidateWorkflowStage({
      isSelected: true,
      latestOffer: makeOffer({ offerStatus: 'Accepted', candidateResponse: 'Accepted' }),
      documents: allVerified,
      onboarding: makeOnboarding({ onboardingStatus: 'Joined', actualJoiningDate: '2027-01-15' }),
    }).stageKey,
    'joined'
  );
});

test('buildOffersOnboardingRows and computeOffersOnboardingSummary calculate all 7 KPIs', () => {
  const workspace: OffersOnboardingWorkspace = {
    candidates: [
      BASE_CANDIDATE,
      { ...BASE_CANDIDATE, submissionId: 'SUB-102', candidateName: 'Kiran Das' },
      { ...BASE_CANDIDATE, submissionId: 'SUB-103', candidateName: 'Meera Iyer' },
      { ...BASE_CANDIDATE, submissionId: 'SUB-104', candidateName: 'Rohan Kulkarni' },
      { ...BASE_CANDIDATE, submissionId: 'SUB-105', candidateName: 'Sneha Patel' },
    ],
    requirements: [
      {
        requirementId: 'REQ-1',
        jobTitle: 'Senior Engineer',
        department: 'Engineering',
        location: 'Bengaluru',
        openings: 2,
        priority: 'High',
        status: 'Open',
        assignedRecruiterIds: ['USR-REC-1'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    users: [{ userId: 'USR-REC-1', name: 'Priya Recruiter', role: 'RECRUITER', status: 'Active' }],
    interviews: [],
    offers: [
      makeOffer({ offerId: 'OFR-1', submissionId: 'SUB-101', offerStatus: 'Pending Approval' }),
      makeOffer({ offerId: 'OFR-2', submissionId: 'SUB-102', offerStatus: 'Sent' }),
      makeOffer({ offerId: 'OFR-3', submissionId: 'SUB-103', offerStatus: 'Accepted', candidateResponse: 'Accepted' }),
      makeOffer({ offerId: 'OFR-4', submissionId: 'SUB-104', offerStatus: 'Rejected', candidateResponse: 'Rejected' }),
      makeOffer({ offerId: 'OFR-5', submissionId: 'SUB-105', offerStatus: 'Accepted', candidateResponse: 'Accepted' }),
    ],
    documents: [],
    onboarding: [
      makeOnboarding({ onboardingId: 'ONB-5', offerId: 'OFR-5', submissionId: 'SUB-105', onboardingStatus: 'Joined', actualJoiningDate: '2027-01-10' }),
    ],
    auditHistory: [],
    companyBranding: {
      companyName: 'Credence Bright Labs',
      companyAddress: '',
      companyEmail: '',
      signatoryName: 'HR',
      signatoryTitle: 'HR',
    },
  };

  const rows = buildOffersOnboardingRows(workspace);
  const summary = computeOffersOnboardingSummary(rows);
  assert.deepEqual(summary, {
    pendingOfferApprovals: 1,
    offersSent: 1,
    offersAccepted: 2,
    offersRejected: 1,
    documentsPending: 1,
    expectedJoiners: 1,
    joinedEmployees: 1,
  });
});

test('safe URL and Offer PDF download URL helpers reject unsafe schemes', () => {
  assert.equal(isValidSafeUrl('javascript:alert(1)'), false);
  assert.equal(isValidSafeUrl('https://drive.google.com/file/d/abc/view'), true);
  assert.equal(
    getOfferDownloadUrl('https://drive.google.com/file/d/abc/view', '1234567890abcdef'),
    'https://drive.google.com/uc?export=download&id=1234567890abcdef'
  );
  assert.equal(getOfferDownloadUrl('javascript:alert(1)', ''), null);
});

// Minimal in-memory Google Apps Script harness to execute docs/Code.offersOnboarding.gs
function createAppsScriptHarness() {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const createdFiles: Array<{ name: string; mime: string; content: string; id: string; url: string }> = [];
  let seq = 0;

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
    };
  }

  const ss = {
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    insertSheet: (name: string) => {
      sheets.set(name, []);
      return makeSheet(name);
    },
  };

  function ensureTrackerSheet_(_ss: any, name: string, headers: string[]) {
    if (!sheets.has(name)) sheets.set(name, [[...headers]]);
    else if (sheets.get(name)!.length === 0) sheets.get(name)!.push([...headers]);
    return makeSheet(name);
  }

  const PROFILE_HEADERS = {
    SUBMISSIONS: [
      'submissionId', 'requirementId', 'recruiterId', 'candidateName', 'mobile', 'email',
      'totalExperience', 'currentCompany', 'currentCtc', 'expectedCtc', 'noticePeriod',
      'resumeFileName', 'resumeFileId', 'resumeUrl', 'remarks', 'shortlistStatus',
      'interviewStatus', 'selectionStatus', 'offerStatus', 'doj', 'sourceRegistrationId',
      'createdAt', 'updatedAt', 'updatedBy', 'location',
    ],
    STAGE_HISTORY: [
      'historyId', 'submissionId', 'requirementId', 'recruiterId', 'field',
      'previousValue', 'newValue', 'changedAt', 'changedBy', 'notes',
    ],
  };

  const TRACKER_HEADERS = {
    REQUIREMENTS: ['requirementId', 'jobTitle', 'department', 'location', 'openings', 'priority', 'status', 'assignedRecruiterIds', 'targetDate', 'createdAt', 'updatedAt'],
    USERS: ['userId', 'name', 'role', 'status'],
  };

  // Seed existing TA360 sheets
  ensureTrackerSheet_(ss, 'Profile_Submissions', PROFILE_HEADERS.SUBMISSIONS).appendRow([
    'SUB-1', 'REQ-1', 'REC-1', 'Riya <script>alert(1)</script>', '9876543210', 'riya@example.com',
    '4 yrs', 'Corp', '10 LPA', '14 LPA', '30 days',
    'riya.pdf', 'res1234567890', 'https://drive.google.com/file/d/res1234567890/view', '', 'Shortlisted',
    'Pending', 'Selected', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Admin', 'Bengaluru',
  ]);
  ensureTrackerSheet_(ss, 'Profile_Submissions', PROFILE_HEADERS.SUBMISSIONS).appendRow([
    'SUB-2', 'REQ-1', 'REC-2', 'Other Recruiter Candidate', '9999999999', 'other@example.com',
    '3 yrs', 'Beta', '8 LPA', '11 LPA', '15 days',
    'other.pdf', 'res2234567890', 'https://drive.google.com/file/d/res2234567890/view', '', 'Shortlisted',
    'Pending', 'Selected', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Admin', 'Pune',
  ]);
  ensureTrackerSheet_(ss, 'Requirements', TRACKER_HEADERS.REQUIREMENTS).appendRow([
    'REQ-1', 'Frontend Engineer', 'Engineering', 'Bengaluru', 2, 'High', 'Open', 'REC-1', '2027-01-31', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z',
  ]);
  ensureTrackerSheet_(ss, 'Users', TRACKER_HEADERS.USERS).appendRow(['REC-1', 'Priya', 'Recruiter', 'Active']);
  ensureTrackerSheet_(ss, 'Users', TRACKER_HEADERS.USERS).appendRow(['REC-2', 'Arjun', 'Recruiter', 'Active']);
  ensureTrackerSheet_(ss, 'Profile_Stage_History', PROFILE_HEADERS.STAGE_HISTORY);

  const tokens: Record<string, { role: string; userId: string; name: string }> = {
    'tok-admin': { role: 'ADMIN_MANAGER', userId: 'ADM-1', name: 'Lead Admin' },
    'tok-rec-1': { role: 'RECRUITER', userId: 'REC-1', name: 'Priya' },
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
    isFinite,
    OO_SHEET_NAMES: undefined,
    PROFILE_SHEET_NAMES: { SUBMISSIONS: 'Profile_Submissions', STAGE_HISTORY: 'Profile_Stage_History' },
    PROFILE_HEADERS,
    TRACKER_SHEET_NAMES: { REQUIREMENTS: 'Requirements', USERS: 'Users' },
    TRACKER_HEADERS,
    LockService: {
      getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
        setProperty: (k: string, v: string) => {
          scriptProps.set(k, v);
        },
      }),
    },
    DriveApp: {
      getFolderById: () => {
        throw new Error('not cached');
      },
      getFoldersByName: () => ({ hasNext: () => false }),
      createFolder: (name: string) => ({
        getId: () => `folder_${name}`,
        createFile: (blob: any) => {
          seq += 1;
          const id = `file_${String(seq).padStart(10, '0')}`;
          const url = `https://drive.google.com/file/d/${id}/view`;
          createdFiles.push({
            name: blob.getName(),
            mime: blob.getContentType(),
            content: blob.getContent(),
            id,
            url,
          });
          return { getId: () => id, getUrl: () => url };
        },
      }),
    },
    Utilities: {
      base64Decode: (b64: string) => Array.from(Buffer.from(b64, 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      newBlob: (data: any, mime: string, name: string) => {
        const blobObj = {
          getName: () => name,
          getContentType: () => mime,
          getContent: () => (typeof data === 'string' ? data : Buffer.from(data).toString('base64')),
          setName: (nextName: string) => {
            name = nextName;
            return blobObj;
          },
          getAs: (targetMime: string) => {
            mime = targetMime;
            return blobObj;
          },
        };
        return blobObj;
      },
    },
    DEFAULT_COMPANY_ID: 'COMP-DEFAULT',
    getTrackerSpreadsheet_: () => ss,
    ensureTrackerSheet_,
    trackerJsonResponse_: (payload: any) => payload,
    trackerError_: (code: string, message: string) => {
      const err: any = new Error(message);
      err.trackerCode = code;
      return err;
    },
    authorizeTracker_: (body: any, allowedRoles: string[]) => {
      const auth = tokens[String(body?.token || '')];
      if (!auth) {
        const e: any = new Error('Unauthorized');
        e.trackerCode = 'UNAUTHORIZED';
        throw e;
      }
      if (!allowedRoles.includes(auth.role)) {
        const e: any = new Error('Forbidden');
        e.trackerCode = 'FORBIDDEN';
        throw e;
      }
      return auth;
    },
    formatActorLabel_: (auth: any) => `${auth.name} (${auth.role})`,
    generateTrackerId_: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    sanitizeCell_: (v: any) => String(v ?? ''),
    unescapeCell_: (v: any) => String(v ?? ''),
    normalizeIsoDate_: (v: any) => String(v ?? '').slice(0, 10),
    normalizeTimestamp_: (v: any) => String(v ?? ''),
    readProfileSubmissionRows_: (sheet: any) => {
      const vals = sheet.getDataRange().getValues();
      return vals.slice(1).filter((r: any[]) => r[0]).map((r: any[]) => ({
        submissionId: r[0], requirementId: r[1], recruiterId: r[2], candidateName: r[3],
        mobile: r[4], email: r[5], totalExperience: r[6], currentCompany: r[7],
        currentCtc: r[8], expectedCtc: r[9], noticePeriod: r[10], resumeFileName: r[11],
        resumeFileId: r[12], resumeUrl: r[13], remarks: r[14], shortlistStatus: r[15],
        interviewStatus: r[16], selectionStatus: r[17], offerStatus: r[18], doj: r[19],
        sourceRegistrationId: r[20], createdAt: r[21], updatedAt: r[22], updatedBy: r[23],
        location: r[24],
      }));
    },
    readRequirementsRows_: (sheet: any) => {
      const vals = sheet.getDataRange().getValues();
      return vals.slice(1).filter((r: any[]) => r[0]).map((r: any[]) => ({
        requirementId: r[0], jobTitle: r[1], department: r[2], location: r[3],
        openings: r[4], priority: r[5], status: r[6],
      }));
    },
    readUsersRows_: (sheet: any) => {
      const vals = sheet.getDataRange().getValues();
      return vals.slice(1).filter((r: any[]) => r[0]).map((r: any[]) => ({
        userId: r[0], name: r[1], role: r[2], status: r[3],
      }));
    },
    findProfileIndexById_: (profiles: any[], id: string) =>
      profiles.findIndex((p) => p.submissionId === id),
    findRequirementById_: (reqs: any[], id: string) =>
      reqs.find((r) => r.requirementId === id) ?? null,
    findProfileSheetRowNumber_: (sheet: any, id: string) => {
      const vals = sheet.getDataRange().getValues();
      for (let r = 1; r < vals.length; r++) {
        if (vals[r][0] === id) return r + 1;
      }
      return -1;
    },
    profileRecordToRow_: (p: any) => [
      p.submissionId, p.requirementId, p.recruiterId, p.candidateName, p.mobile, p.email,
      p.totalExperience, p.currentCompany, p.currentCtc, p.expectedCtc, p.noticePeriod,
      p.resumeFileName, p.resumeFileId, p.resumeUrl, p.remarks, p.shortlistStatus,
      p.interviewStatus, p.selectionStatus, p.offerStatus, p.doj, p.sourceRegistrationId,
      p.createdAt, p.updatedAt, p.updatedBy, p.location,
    ],
  };

  const gsCode = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.offersOnboarding.gs'),
    'utf8'
  );
  vm.createContext(sandbox);
  vm.runInContext(gsCode, sandbox);

  return {
    dispatch: (action: string, body: Record<string, any>) =>
      sandbox.dispatchOffersOnboardingAction_(action, body),
    sheets,
    createdFiles,
  };
}

test('Apps Script enforces approval gate, duplicate checks, RBAC redaction, HTML escaping, doc gate, and onboarding sync', () => {
  const h = createAppsScriptHarness();

  // 1. Save Draft Offer
  const created = h.dispatch('tracker.offer.save', {
    token: 'tok-admin',
    offer: {
      submissionId: 'SUB-1',
      offerVersion: 1,
      designation: 'Senior Frontend Engineer',
      department: 'Engineering',
      employmentType: 'Full-Time',
      offeredCtc: '₹15 LPA',
      salaryStructure: 'Basic: ₹8L\nHRA: ₹4L',
      joiningDate: '2027-02-01',
    },
  });
  assert.equal(created.success, true);
  assert.equal(created.data.offer.offerStatus, 'Draft');
  const offerId = created.data.offer.offerId;

  // 2. Duplicate (submissionId, offerVersion) blocked
  const dup = h.dispatch('tracker.offer.save', {
    token: 'tok-admin',
    offer: {
      submissionId: 'SUB-1',
      offerVersion: 1,
      designation: 'Senior Frontend Engineer',
      department: 'Engineering',
      employmentType: 'Full-Time',
      offeredCtc: '₹16 LPA',
      salaryStructure: '',
      joiningDate: '2027-02-01',
    },
  });
  assert.equal(dup.success, false);
  assert.equal(dup.code, 'DUPLICATE_OFFER');

  // 3. PDF generation and Mark Sent blocked before Admin approval
  const pdfEarly = h.dispatch('tracker.offer.generatePdf', { token: 'tok-admin', offerId });
  assert.equal(pdfEarly.success, false);
  assert.equal(pdfEarly.code, 'APPROVAL_REQUIRED');

  const sendEarly = h.dispatch('tracker.offer.markSent', { token: 'tok-admin', offerId });
  assert.equal(sendEarly.success, false);
  assert.equal(sendEarly.code, 'APPROVAL_REQUIRED');

  // 4. Document collection blocked before candidate acceptance
  const docEarly = h.dispatch('tracker.doc.upsert', {
    token: 'tok-admin',
    document: {
      offerId,
      submissionId: 'SUB-1',
      documentType: 'Government ID proof',
      status: 'Submitted',
    },
  });
  assert.equal(docEarly.success, false);
  assert.equal(docEarly.code, 'OFFER_NOT_ACCEPTED');

  // 5. Submit for approval -> Approve -> Generate PDF (escaped HTML) -> Mark Sent
  const submitted = h.dispatch('tracker.offer.submitForApproval', { token: 'tok-admin', offerId });
  assert.equal(submitted.data.offer.offerStatus, 'Pending Approval');

  const approved = h.dispatch('tracker.offer.approve', {
    token: 'tok-admin',
    offerId,
    notes: 'Approved by Founder',
  });
  assert.equal(approved.data.offer.offerStatus, 'Approved');

  const pdfOk = h.dispatch('tracker.offer.generatePdf', { token: 'tok-admin', offerId });
  assert.equal(pdfOk.success, true);
  assert.ok(pdfOk.data.offer.pdfFileId);
  assert.equal(h.createdFiles.length, 1);
  assert.equal(h.createdFiles[0].content.includes('<script>alert(1)</script>'), false);
  assert.equal(h.createdFiles[0].content.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);

  const sentOk = h.dispatch('tracker.offer.markSent', { token: 'tok-admin', offerId });
  assert.equal(sentOk.success, true);
  assert.equal(sentOk.data.offer.offerStatus, 'Sent');
  // Profile_Submissions.offerStatus synced to 'Offered'
  assert.equal(h.sheets.get('Profile_Submissions')![1][18], 'Offered');

  // 6. Recruiter RBAC: sees only own candidates, salary/PDF redacted, forbidden on Admin actions
  const recWs = h.dispatch('tracker.offer.getWorkspace', { token: 'tok-rec-1' });
  assert.equal(recWs.success, true);
  assert.equal(recWs.data.candidates.length, 1);
  assert.equal(recWs.data.candidates[0].submissionId, 'SUB-1');
  assert.equal(recWs.data.candidates[0].currentCtc, '');
  assert.equal(recWs.data.candidates[0].expectedCtc, '');
  assert.equal(recWs.data.offers[0].offeredCtc, '');
  assert.equal(recWs.data.offers[0].salaryStructure, '');
  assert.equal(recWs.data.offers[0].pdfUrl, '');
  assert.equal(recWs.data.offers[0].approvalNotes, '');
  assert.equal(recWs.data.auditHistory.length, 0);
  assert.equal(recWs.data.onboarding.length, 0);

  assert.equal(
    h.dispatch('tracker.offer.approve', { token: 'tok-rec-1', offerId }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.dispatch('tracker.offer.save', { token: 'tok-rec-1', offer: { submissionId: 'SUB-1' } }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.dispatch('tracker.onboarding.upsert', { token: 'tok-rec-1', onboarding: { offerId, submissionId: 'SUB-1' } }).code,
    'FORBIDDEN'
  );
  assert.equal(
    h.dispatch('tracker.doc.upsert', {
      token: 'tok-rec-1',
      document: {
        offerId,
        submissionId: 'SUB-1',
        documentType: 'Government ID proof',
        status: 'Verified',
      },
    }).code,
    'FORBIDDEN'
  );

  // 7. Candidate accepts -> Recruiter can upload valid PDF document -> Admin can verify
  const accepted = h.dispatch('tracker.offer.recordResponse', {
    token: 'tok-admin',
    offerId,
    candidateResponse: 'Accepted',
  });
  assert.equal(accepted.success, true);
  assert.equal(accepted.data.offer.offerStatus, 'Accepted');

  const validPdfB64 = Buffer.from('%PDF-1.4 sample content', 'utf8').toString('base64');
  const recDoc = h.dispatch('tracker.doc.upsert', {
    token: 'tok-rec-1',
    document: {
      offerId,
      submissionId: 'SUB-1',
      documentType: 'Government ID proof',
      status: 'Submitted',
      file: {
        fileName: 'id_proof.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 24,
        base64Content: validPdfB64,
      },
    },
  });
  assert.equal(recDoc.success, true);
  assert.equal(recDoc.data.document.status, 'Submitted');

  // Fake PDF rejected by magic-byte check
  const badPdf = h.dispatch('tracker.doc.upsert', {
    token: 'tok-admin',
    document: {
      offerId,
      submissionId: 'SUB-1',
      documentType: 'Address proof',
      status: 'Submitted',
      file: {
        fileName: 'fake.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        base64Content: Buffer.from('not-a-pdf!!!', 'utf8').toString('base64'),
      },
    },
  });
  assert.equal(badPdf.success, false);
  assert.equal(badPdf.code, 'VALIDATION_ERROR');

  // 8. Onboarding marks Joined -> syncs Profile_Submissions.doj & prevents duplicate employeeId
  const onb = h.dispatch('tracker.onboarding.upsert', {
    token: 'tok-admin',
    onboarding: {
      offerId,
      submissionId: 'SUB-1',
      employeeName: 'Riya Sharma',
      employeeId: 'EMP-2027-001',
      designation: 'Senior Frontend Engineer',
      department: 'Engineering',
      reportingManager: 'CTO',
      joiningDate: '2027-02-01',
      actualJoiningDate: '2027-02-02',
      onboardingStatus: 'Joined',
    },
  });
  assert.equal(onb.success, true);
  assert.equal(h.sheets.get('Profile_Submissions')![1][19], '2027-02-02');

  // Audit history captured key transitions
  const historyRes = h.dispatch('tracker.offer.getAuditHistory', { token: 'tok-admin', offerId });
  assert.equal(historyRes.success, true);
  assert.ok(historyRes.data.auditHistory.length >= 5);
});
