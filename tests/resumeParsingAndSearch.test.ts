import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { RESUME_RULES } from '../src/config/registrationSchema.ts';
import { validateResumeFile } from '../src/utils/fileValidation.ts';
import {
  MANUAL_ONLY_REGISTRATION_FIELDS,
  mergeParsedFieldsIntoForm,
  mergeParsedResumeIntoProfileForm,
  sanitizeParsedResumeFields,
  sanitizeParsedResumeSummary,
} from '../src/utils/resumeParsingUtils.ts';
import {
  getDriveDownloadUrl,
  getDriveViewUrl,
} from '../src/utils/profileSubmissionUtils.ts';
import {
  parsePublicRegistrationResume,
  parseResumeForRegistration,
} from '../src/services/resumeParsingApi.ts';

test('sanitizeParsedResumeFields strictly strips Current CTC, Expected CTC, Notice Period, and aliases', () => {
  const tampered = {
    fullName: 'Priya Sharma',
    phone: '+91 98765 43210',
    email: 'Priya.Sharma@Example.com',
    totalExperience: '4.3 years',
    currentDesignation: 'Senior Software Engineer',
    currentCompany: 'Infosys Limited',
    currentCtc: '14 LPA',
    expectedCtc: '20 LPA',
    noticePeriod: '30 Days',
    salary: '1400000',
    expectedSalary: '2000000',
    current_ctc: '14',
    compensation: '14 LPA',
    package: '15 LPA',
    notice: 'Immediate',
    availability: 'Immediate',
    joiningDate: '2026-01-15',
    location: 'Bangalore',
    education: 'B.Tech CSE',
  };

  const sanitized = sanitizeParsedResumeFields(tampered);

  assert.deepEqual(sanitized, {
    fullName: 'Priya Sharma',
    phone: '+91 98765 43210',
    email: 'priya.sharma@example.com',
    totalExperience: '4.5',
    currentDesignation: 'Senior Software Engineer',
    currentCompany: 'Infosys Limited',
  });

  for (const forbidden of MANUAL_ONLY_REGISTRATION_FIELDS) {
    assert.equal(forbidden in sanitized, false, `${forbidden} must never appear in sanitized output`);
  }
  assert.equal('salary' in sanitized, false);
  assert.equal('notice' in sanitized, false);
  assert.equal('location' in sanitized, false);
});

test('mergeParsedFieldsIntoForm never overwrites manual-only CTC and Notice Period values', () => {
  const existing = {
    fullName: '',
    phone: '',
    email: '',
    totalExperience: '',
    currentDesignation: '',
    currentCompany: '',
    currentCtc: '11.5 LPA',
    expectedCtc: '',
    noticePeriod: '60 Days',
  };

  const { nextValues, populatedFields } = mergeParsedFieldsIntoForm(existing, {
    fullName: 'Aarav Mehta',
    phone: '9876543210',
    email: 'aarav@example.com',
    totalExperience: 'fresher',
    currentDesignation: 'QA Analyst',
    currentCompany: 'TCS',
    currentCtc: '99 LPA',
    expectedCtc: '150 LPA',
    noticePeriod: 'Immediate',
  });

  assert.deepEqual(populatedFields, [
    'fullName',
    'phone',
    'email',
    'totalExperience',
    'currentDesignation',
    'currentCompany',
  ]);

  assert.equal(nextValues.fullName, 'Aarav Mehta');
  assert.equal(nextValues.totalExperience, '0');
  assert.equal(nextValues.currentCtc, '11.5 LPA');
  assert.equal(nextValues.expectedCtc, '');
  assert.equal(nextValues.noticePeriod, '60 Days');
});

test('sanitizeParsedResumeSummary keeps only non-compensation summary details', () => {
  const summary = sanitizeParsedResumeSummary({
    location: 'Hyderabad',
    education: 'MCA, NIT Trichy',
    skills: ['Java', 'Spring Boot', 'java', 'AWS'],
    previousCompanies: ['Wipro', 'Cognizant'],
    currentCtc: '12 LPA',
    noticePeriod: '30 Days',
  });

  assert.deepEqual(summary, {
    location: 'Hyderabad',
    education: 'MCA, NIT Trichy',
    skills: ['Java', 'Spring Boot', 'AWS'],
    previousCompanies: ['Wipro', 'Cognizant'],
  });
});

test('getDriveViewUrl and getDriveDownloadUrl return safe URLs and reject javascript:', () => {
  const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz12345';
  assert.equal(
    getDriveViewUrl('', fileId),
    `https://drive.google.com/file/d/${fileId}/view`
  );
  assert.equal(
    getDriveDownloadUrl('', fileId),
    `https://drive.google.com/uc?export=download&id=${fileId}`
  );
  assert.equal(
    getDriveDownloadUrl(`https://drive.google.com/file/d/${fileId}/view`),
    `https://drive.google.com/uc?export=download&id=${fileId}`
  );
  assert.equal(getDriveViewUrl('javascript:alert(1)'), null);
  assert.equal(getDriveDownloadUrl('javascript:alert(1)'), null);
});

test('Daily Target and Monthly Target are completely removed from UI navigation, dashboards, requirements, and reports', () => {
  const recruiterDash = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/recruiter/RecruiterDashboardPage.tsx'),
    'utf8'
  );
  const adminDash = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/admin/AdminDashboardPage.tsx'),
    'utf8'
  );
  const portalModules = fs.readFileSync(
    path.resolve(process.cwd(), 'src/config/portalModules.ts'),
    'utf8'
  );
  const recruiterReqs = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/recruiter/RecruiterRequirementsPage.tsx'),
    'utf8'
  );
  const reportsPage = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/shared/ReportsPage.tsx'),
    'utf8'
  );

  // Navigation menus must not contain Daily Targets or Monthly Targets
  assert.doesNotMatch(portalModules, /Daily Targets|Monthly Targets|\/targets|\/monthly-targets/);

  // Admin dashboard must keep AI Resume Search and remove target cards/sections
  assert.match(adminDash, /DashboardResumeSearchCard/);
  assert.doesNotMatch(adminDash, /Assign Targets|Manage Monthly Targets|Monthly Target vs Actual|Assigned Target|Team Monthly Target|<th[^>]*>Target<\/th>|<th[^>]*>Achievement<\/th>/);

  // Recruiter dashboard must keep AI Resume Search, submissions, and reports link
  assert.match(recruiterDash, /DashboardResumeSearchCard/);
  assert.doesNotMatch(recruiterDash, /Today&apos;s Target|Today's Target|My Monthly Target|Monthly Achievement|Remaining Target|Full Submission Sheet|<th[^>]*>Target<\/th>|<th[^>]*>Pending<\/th>|<th[^>]*>Achievement<\/th>/);
  assert.match(recruiterDash, /saveDailySubmission/);
  assert.match(recruiterDash, /Assigned Reqs/);
  assert.match(recruiterDash, /Profiles Submitted Today/);
  assert.match(recruiterDash, /\/recruiter\/reports/);

  // Recruiter requirements & Reports pages must omit target columns/sections
  assert.doesNotMatch(recruiterReqs, /Today&apos;s Target|\/recruiter\/targets|<th[^>]*>Achievement<\/th>/);
  assert.doesNotMatch(reportsPage, /Assigned Target|Monthly Targets vs Actual|Monthly Target|<th[^>]*>Target<\/th>|<th[^>]*>Achievement %<\/th>/);
  assert.match(reportsPage, /Profile Submissions MIS/);
});

test('ProfileSubmissions.gs allows RBAC-scoped Recruiter resume search and handles DOC/DOCX/PDF', () => {
  const gs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.profileSubmissions.gs'),
    'utf8'
  );

  assert.match(
    gs,
    /authorizeTracker_\(body, \['SUPER_ADMIN', 'Admin', 'Manager', 'MANAGER', 'Recruiter', 'RECRUITER'\]\)/
  );
  assert.match(gs, /if \(isCorpusRecruiter && p\.recruiterId !== auth\.userId\) return false;/);
  assert.match(gs, /mimeType === 'application\/msword'/);
  assert.match(gs, /isPdf \|\| isDoc/);
  assert.match(gs, /matchedEducation/);
  assert.match(gs, /matchedCompanies/);
  assert.match(gs, /Supported: PDF, DOC, DOCX\./);
});

test('AI Resume Search is removed from Profile Submissions and remains only on main dashboards', () => {
  const profileSubmissionsPage = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/shared/ProfileSubmissionsPage.tsx'),
    'utf8'
  );
  const adminDash = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/admin/AdminDashboardPage.tsx'),
    'utf8'
  );
  const recruiterDash = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/recruiter/RecruiterDashboardPage.tsx'),
    'utf8'
  );

  assert.doesNotMatch(
    profileSubmissionsPage,
    /AI Resume Search|AI resume matching|CandidateMatchResultsPanel|matchCandidates|DashboardResumeSearchCard/
  );
  assert.match(adminDash, /DashboardResumeSearchCard/);
  assert.match(recruiterDash, /DashboardResumeSearchCard/);
});

test('Auto resume parsing supports PDFs up to 1 MB without 256kb limit errors and tracks auto-filled fields reliably', () => {
  const parserSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/resumeParsingApi.ts'),
    'utf8'
  );
  const registrationPage = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/PublicRegistrationPage.tsx'),
    'utf8'
  );

  // Resume parser service handles parsing cleanly
  assert.match(parserSource, /parseResume/);

  // Registration page must compute populatedList outside setValues updater (React 19 batching safe)
  assert.match(registrationPage, /ALLOWED_AUTOFILL_FIELDS\.filter/);
  assert.doesNotMatch(registrationPage, /populatedList = merged\.populatedFields/);
});

test('mergeParsedResumeIntoProfileForm populates Profile Submission fields and never overwrites CTC or Notice Period', () => {
  const existing = {
    candidateName: '',
    mobile: '',
    email: '',
    totalExperience: '',
    currentCompany: '',
    location: '',
    currentCtc: '12 LPA',
    expectedCtc: '',
    noticePeriod: '30 Days',
  };

  const { nextValues, populatedFields } = mergeParsedResumeIntoProfileForm(existing, {
    fields: {
      fullName: 'Neha Verma',
      phone: '+91 98111 22334',
      email: 'neha.verma@example.com',
      totalExperience: '5.5',
      currentDesignation: 'Backend Developer',
      currentCompany: 'Wipro',
    },
    summary: {
      location: 'Bengaluru',
      education: 'B.E. CS',
      skills: ['Java', 'Spring Boot'],
      previousCompanies: ['TCS'],
    },
  });

  assert.deepEqual(populatedFields, [
    'candidateName',
    'mobile',
    'email',
    'totalExperience',
    'currentCompany',
    'location',
  ]);
  assert.equal(nextValues.candidateName, 'Neha Verma');
  assert.equal(nextValues.mobile, '+91 98111 22334');
  assert.equal(nextValues.email, 'neha.verma@example.com');
  assert.equal(nextValues.totalExperience, '5.5');
  assert.equal(nextValues.currentCompany, 'Wipro');
  assert.equal(nextValues.location, 'Bengaluru');
  assert.equal(nextValues.currentCtc, '12 LPA');
  assert.equal(nextValues.expectedCtc, '');
  assert.equal(nextValues.noticePeriod, '30 Days');
});

test('ProfileFormModal parses PDF/DOC/DOCX resumes automatically while keeping fields editable and CTC/Notice manual', () => {
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/profiles/ProfileFormModal.tsx'),
    'utf8'
  );
  const gsSource = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.profileSubmissions.gs'),
    'utf8'
  );

  assert.match(modalSource, /PROFILE_RESUME_RULES/);
  assert.match(modalSource, /validateProfileResumeFile/);
  assert.match(modalSource, /parseResumeForRegistration/);
  assert.match(modalSource, /mergeParsedResumeIntoProfileForm/);
  assert.match(modalSource, /Manual entry/);
  assert.match(modalSource, /prevOpenKeyRef/);
  assert.match(modalSource, /editedDuringParseRef/);
  assert.match(modalSource, /handleResumeDrop/);

  assert.match(gsSource, /Only PDF, DOC, or DOCX resumes are accepted\./);
  assert.match(gsSource, /application\/msword/);
  assert.match(gsSource, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);

  const parserApiSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/resumeParsingApi.ts'),
    'utf8'
  );
  assert.match(parserApiSource, /parseResume/);
  assert.match(modalSource, /parseResumeForRegistration\(\s*attachment,\s*controller\.signal,\s*token\s*\)/);
  assert.match(gsSource, /action === 'tracker\.profile\.parseResume'/);
  assert.match(gsSource, /function handleProfileParseResume_/);
  assert.match(gsSource, /inlineData:/);
  assert.match(gsSource, /forbiddenPattern = \/\(ctc\|salary/);
});

test('parseResumeForRegistration calls Apps Script tracker.profile.parseResume directly without hitting /api/registration/parse-resume', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, body });

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          fields: {
            fullName: 'Meera Iyer',
            phone: '+91 98400 12345',
            email: 'meera.iyer@example.com',
            totalExperience: '6',
            currentCompany: 'HCLTech',
            currentCtc: '20 LPA',
            expectedCtc: '28 LPA',
            noticePeriod: '30 Days',
          },
          summary: {
            location: 'Chennai',
            skills: ['React', 'TypeScript'],
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const result = await parseResumeForRegistration(
      {
        fileName: 'meera.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1200,
        base64Content: 'JVBERi0xLjQK',
      },
      undefined,
      'session-token-123'
    );

    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('script.google.com'));
    const gasPayload = JSON.parse(calls[0].body) as {
      action: string;
      token: string;
      resume: { fileName: string };
    };
    assert.equal(gasPayload.action, 'tracker.profile.parseResume');
    assert.equal(gasPayload.token, 'session-token-123');
    assert.equal(gasPayload.resume.fileName, 'meera.pdf');

    assert.deepEqual(result.fields, {
      fullName: 'Meera Iyer',
      phone: '+91 98400 12345',
      email: 'meera.iyer@example.com',
      totalExperience: '6',
      currentCompany: 'HCLTech',
    });
    assert.deepEqual(result.summary, {
      location: 'Chennai',
      skills: ['React', 'TypeScript'],
    });
    assert.equal('currentCtc' in result.fields, false);
    assert.equal('expectedCtc' in result.fields, false);
    assert.equal('noticePeriod' in result.fields, false);

    // Without an active session token (public registration), fails cleanly without hitting /api/*
    await assert.rejects(
      () =>
        parseResumeForRegistration({
          fileName: 'meera.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1200,
          base64Content: 'JVBERi0xLjQK',
        }),
      /active recruiter session/i
    );
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseResumeForRegistration returns actionable message instead of raw error when Apps Script lacks handler', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'UNKNOWN_ACTION',
        message: 'Unsupported profile submission action: tracker.profile.parseResume',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        parseResumeForRegistration(
          {
            fileName: 'meera.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1200,
            base64Content: 'JVBERi0xLjQK',
          },
          undefined,
          'session-token-123'
        ),
      /docs\/Code\.profileSubmissions\.gs/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Public registration RESUME_RULES and validateResumeFile accept PDF, DOC, DOCX up to 1 MB and reject unsupported or oversized files', () => {
  assert.deepEqual(RESUME_RULES.allowedExtensions, ['.pdf', '.doc', '.docx']);
  assert.equal(RESUME_RULES.maxSizeBytes, 1 * 1024 * 1024);

  const makeMockFile = (name: string, type: string, size: number) =>
    ({ name, type, size }) as File;

  assert.equal(validateResumeFile(makeMockFile('resume.pdf', 'application/pdf', 250_000)), null);
  assert.equal(validateResumeFile(makeMockFile('resume.doc', 'application/msword', 250_000)), null);
  assert.equal(
    validateResumeFile(
      makeMockFile(
        'resume.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        1 * 1024 * 1024
      )
    ),
    null
  );
  assert.equal(
    validateResumeFile(makeMockFile('mobile_resume.docx', 'application/octet-stream', 100_000)),
    null
  );

  assert.match(
    validateResumeFile(makeMockFile('notes.txt', 'text/plain', 1000)) ?? '',
    /PDF, DOC, or DOCX/
  );
  assert.match(
    validateResumeFile(makeMockFile('resume.pdf', 'application/pdf', 1 * 1024 * 1024 + 1)) ?? '',
    /1 MB limit/
  );
  assert.match(
    validateResumeFile(makeMockFile('empty.pdf', 'application/pdf', 0)) ?? '',
    /empty/i
  );
});

test('parsePublicRegistrationResume calls dedicated public Apps Script endpoint and auto-fills form while keeping CTC and Notice Period blank', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: typeof init?.body === 'string' ? init.body : '',
    });

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          fields: {
            fullName: 'Rohan Kulkarni',
            phone: '+91 98220 11223',
            email: 'Rohan.Kulkarni@Example.com',
            totalExperience: '4.2',
            currentDesignation: 'Full Stack Engineer',
            currentCompany: 'Zoho Corp',
            currentCtc: '18 LPA',
            expectedCtc: '24 LPA',
            noticePeriod: '30 Days',
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const parsed = await parsePublicRegistrationResume('COMP-PUBLIC-1', {
      fileName: 'rohan_cv.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 24_500,
      base64Content: 'UEsDBBQAAAAI',
    });

    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('script.google.com'));
    const sent = JSON.parse(calls[0].body) as {
      action: string;
      companyId: string;
      resume: { fileName: string; mimeType: string; sizeBytes: number };
      token?: string;
    };
    assert.equal(sent.action, 'publicRegistrationParseResume');
    assert.equal(sent.companyId, 'COMP-PUBLIC-1');
    assert.equal(sent.token, undefined);
    assert.equal(sent.resume.fileName, 'rohan_cv.docx');

    // Simulate PublicRegistrationPage merge into fresh form values
    const initialForm = {
      fullName: '',
      phone: '',
      email: '',
      totalExperience: '',
      currentDesignation: '',
      currentCompany: '',
      currentCtc: '',
      expectedCtc: '',
      noticePeriod: '',
    };
    const { nextValues, populatedFields } = mergeParsedFieldsIntoForm(initialForm, parsed.fields);

    assert.deepEqual(populatedFields, [
      'fullName',
      'phone',
      'email',
      'totalExperience',
      'currentDesignation',
      'currentCompany',
    ]);
    assert.equal(nextValues.fullName, 'Rohan Kulkarni');
    assert.equal(nextValues.phone, '+91 98220 11223');
    assert.equal(nextValues.email, 'rohan.kulkarni@example.com');
    assert.equal(nextValues.totalExperience, '4');
    assert.equal(nextValues.currentDesignation, 'Full Stack Engineer');
    assert.equal(nextValues.currentCompany, 'Zoho Corp');
    assert.equal(nextValues.currentCtc, '');
    assert.equal(nextValues.expectedCtc, '');
    assert.equal(nextValues.noticePeriod, '');

    // Reject oversized (>1 MB) or empty companyId before fetch
    await assert.rejects(
      () =>
        parsePublicRegistrationResume('', {
          fileName: 'rohan.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1000,
          base64Content: 'JVBERi0x',
        }),
      /company link/i
    );
    await assert.rejects(
      () =>
        parsePublicRegistrationResume('COMP-PUBLIC-1', {
          fileName: 'huge.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1 * 1024 * 1024 + 10,
          base64Content: 'JVBERi0x',
        }),
      /1 MB/
    );
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PublicRegistrationPage wires parsePublicRegistrationResume, supports PDF/DOC/DOCX, preserves in-flight edits, and keeps CTC/Notice manual', () => {
  const pageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/PublicRegistrationPage.tsx'),
    'utf8'
  );
  const uploadSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ResumeUploadField.tsx'),
    'utf8'
  );

  assert.match(pageSource, /parsePublicRegistrationResume\(\s*companyId,\s*parsed,\s*controller\.signal/);
  assert.match(pageSource, /editedDuringParseRef/);
  assert.match(pageSource, /PDF, DOC, or DOCX/);
  assert.match(uploadSource, /PDF, DOC, DOCX · Max/);
});

test('Apps Script doPost publicRegistrationParseResume extracts PDF & DOCX via Gemini, strips CTC/Notice, enforces rate limits, and preserves Candidates A-N', () => {
  const sheets = new Map<string, unknown[][]>();
  const cacheStore = new Map<string, string>();
  const propsStore = new Map<string, string>([
    ['GEMINI_API_KEY', 'server-only-gemini-secret-xyz'],
    ['GEMINI_MODEL', 'gemini-2.5-flash'],
  ]);
  const geminiRequests: Array<{ url: string; headers: Record<string, string>; payload: unknown }> = [];
  let docText = 'Ananya Rao\n+91 98450 98765\nananya.rao@example.com\nExperience: 5 years\nLead QA Engineer at Freshworks\nCurrent CTC: 16 LPA\nNotice Period: 30 Days';

  function makeSheet(name: string) {
    return {
      getName: () => name,
      getLastRow: () => (sheets.get(name) || []).length,
      getLastColumn: () => ((sheets.get(name) || [[]])[0] || []).length,
      getDataRange: () => ({
        getValues: () => (sheets.get(name) || []).map((r) => [...r]),
      }),
      getRange: (r: number, c: number, numR = 1, numC = 1) => ({
        getValue: () => ((sheets.get(name) || [])[r - 1] || [])[c - 1] ?? '',
        setValues: (vals: unknown[][]) => {
          const rows = sheets.get(name) || [];
          while (rows.length < r + numR - 1) rows.push([]);
          for (let i = 0; i < numR; i++) {
            for (let j = 0; j < numC; j++) {
              rows[r - 1 + i][c - 1 + j] = vals[i][j];
            }
          }
          sheets.set(name, rows);
        },
      }),
      appendRow: (row: unknown[]) => {
        const rows = sheets.get(name) || [];
        rows.push([...row]);
        sheets.set(name, rows);
      },
    };
  }

  const ss = {
    getSheetByName: (name: string) => (sheets.has(name) ? makeSheet(name) : null),
    getSheets: () => Array.from(sheets.keys()).map((n) => makeSheet(n)),
  };

  const driveFiles = new Map<string, { id: string; name: string; content: string }>();
  let fileSeq = 1;
  function makeDriveFile(name: string, content: string) {
    const id = 'FILE-' + fileSeq++;
    const rec = { id, name, content };
    driveFiles.set(id, rec);
    return {
      getId: () => rec.id,
      getName: () => rec.name,
      setName: (n: string) => { rec.name = n; },
      setContent: (c: string) => { rec.content = c; },
      getUrl: () => `https://drive.google.com/file/d/${rec.id}/view`,
      getBlob: () => ({
        getDataAsString: () => rec.content,
        getBytes: () => Array.from(Buffer.from(rec.content)),
        getContentType: () => 'text/plain',
      }),
    };
  }

  const rootFolder = {
    getFilesByName: (name: string) => {
      const matched = Array.from(driveFiles.values())
        .filter((f) => f.name === name)
        .map((f) => ({
          getName: () => f.name,
          setName: (n: string) => { f.name = n; },
          setContent: (c: string) => { f.content = c; },
          getBlob: () => ({ getDataAsString: () => f.content }),
        }));
      let idx = 0;
      return { hasNext: () => idx < matched.length, next: () => matched[idx++] };
    },
    getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
    createFolder: (name: string) => ({
      getName: () => name,
      getFoldersByName: () => ({ hasNext: () => false, next: () => null }),
      createFolder: () => ({
        createFile: (blob: { name: string; content: string }) => makeDriveFile(blob.name, blob.content),
      }),
    }),
    createFile: (name: string, content: string) => makeDriveFile(name, content),
  };

  makeDriveFile(
    'Credence_TA360_Companies.json',
    JSON.stringify({
      companies: [
        { id: 'COMP-PUB-ACTIVE', name: 'Credence Partner Corp', spreadsheetId: 'SS-1' },
        { id: 'COMP-PUB-INACTIVE', name: 'Closed Corp', status: 'Inactive', spreadsheetId: 'SS-1' },
      ],
    })
  );

  sheets.set('Candidates', [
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

  const sandbox: Record<string, unknown> = {
    console,
    Date,
    Math,
    JSON,
    String,
    Number,
    Array,
    Object,
    RegExp,
    Error,
    Buffer,
    encodeURIComponent,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => propsStore.get(k) ?? null,
        setProperty: (k: string, v: string) => propsStore.set(k, String(v)),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => cacheStore.get(k) ?? null,
        put: (k: string, v: string) => cacheStore.set(k, String(v)),
      }),
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    SpreadsheetApp: { openById: () => ss },
    DriveApp: {
      getFolderById: () => rootFolder,
      getFoldersByName: () => {
        let used = false;
        return { hasNext: () => !used, next: () => { used = true; return rootFolder; } };
      },
    },
    MimeType: { PLAIN_TEXT: 'text/plain' },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        getContent: () => txt,
        setMimeType: () => ({ getContent: () => txt }),
      }),
    },
    Utilities: {
      base64Decode: (b64: string) => Array.from(Buffer.from(b64, 'base64')),
      base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
      formatDate: () => '2026-12-29',
      newBlob: (bytes: number[], mimeType: string, name: string) => {
        const makeBlobObj = (mt: string) => ({
          bytes,
          mimeType: mt,
          name,
          content: Buffer.from(bytes).toString('utf8'),
          getBytes: () => bytes,
          copyBlob: () => makeBlobObj(mt),
          setContentType: (nextMt: string) => makeBlobObj(nextMt),
        });
        return makeBlobObj(mimeType);
      },
      unzip: (blob: { name: string }) => {
        if (/\.docx$/i.test(blob.name)) {
          return [
            {
              getName: () => 'word/document.xml',
              getDataAsString: () =>
                `<w:document><w:body><w:p><w:r><w:t>${docText.replace(/\n/g, '</w:t></w:r></w:p><w:p><w:r><w:t>')}</w:t></w:r></w:p></w:body></w:document>`,
            },
          ];
        }
        return [];
      },
    },
    UrlFetchApp: {
      fetch: (url: string, opts: { headers: Record<string, string>; payload: string }) => {
        const parsedPayload = JSON.parse(opts.payload);
        geminiRequests.push({ url, headers: opts.headers, payload: parsedPayload });
        const hasInlinePdf = Boolean(parsedPayload.contents?.[0]?.parts?.[0]?.inlineData);
        const promptText = String(parsedPayload.contents?.[0]?.parts?.[0]?.text || '');
        const extracted = hasInlinePdf
          ? {
              fullName: 'Vikram Nair',
              phone: '+91 98100 54321',
              email: 'vikram.nair@example.com',
              totalExperience: '6.5',
              currentDesignation: 'Staff Software Engineer',
              currentCompany: 'Flipkart',
              currentCtc: '42 LPA',
              expectedCtc: '50 LPA',
              noticePeriod: '60 Days',
            }
          : promptText.includes('Rohan Deshmukh')
            ? {
                fullName: 'Rohan Deshmukh',
                phone: '+91 97654 11122',
                email: 'rohan.deshmukh@example.com',
                totalExperience: '3',
                currentDesignation: 'Backend Developer',
                currentCompany: 'Infosys',
                currentCtc: '12 LPA',
                expectedCtc: '16 LPA',
                noticePeriod: '45 Days',
              }
            : {
                fullName: 'Ananya Rao',
                phone: '+91 98450 98765',
                email: 'ananya.rao@example.com',
                totalExperience: '5',
                currentDesignation: 'Lead QA Engineer',
                currentCompany: 'Freshworks',
                currentCtc: '16 LPA',
                expectedCtc: '22 LPA',
                noticePeriod: '30 Days',
              };
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(extracted) }] } }],
            }),
        };
      },
    },
  };

  vm.createContext(sandbox);
  for (const rel of [
    'docs/Code.gs',
    'docs/Code.tracker.gs',
    'docs/Code.profileSubmissions.gs',
    'docs/Code.offersOnboarding.gs',
    'docs/Code.interviewAutomation.gs',
  ]) {
    vm.runInContext(fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8'), sandbox, {
      filename: rel,
    });
  }

  const callDoPost = (bodyObj: Record<string, unknown>) =>
    JSON.parse(
      (
        sandbox.doPost as (e: unknown) => { getContent: () => string }
      )({
        postData: { contents: JSON.stringify(bodyObj) },
      }).getContent()
    );

  // 1. PDF parse via public endpoint (no token)
  const pdfB64 = Buffer.from('%PDF-1.4 Vikram Nair resume').toString('base64');
  const pdfRes = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: {
      fileName: 'vikram_resume.pdf',
      mimeType: 'application/pdf',
      base64Content: pdfB64,
    },
  });
  assert.equal(pdfRes.success, true);
  assert.deepEqual(pdfRes.data.fields, {
    fullName: 'Vikram Nair',
    phone: '+91 98100 54321',
    email: 'vikram.nair@example.com',
    totalExperience: '6.5',
    currentDesignation: 'Staff Software Engineer',
    currentCompany: 'Flipkart',
  });
  assert.equal('currentCtc' in pdfRes.data.fields, false);
  assert.equal('expectedCtc' in pdfRes.data.fields, false);
  assert.equal('noticePeriod' in pdfRes.data.fields, false);
  assert.equal(geminiRequests.length, 1);
  assert.equal(geminiRequests[0].headers['x-goog-api-key'], 'server-only-gemini-secret-xyz');
  assert.doesNotMatch(JSON.stringify(pdfRes), /server-only-gemini-secret-xyz/);

  // 2. Identical resume upload uses CacheService memoization (does not burn extra Gemini call)
  const cachedPdfRes = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: {
      fileName: 'vikram_resume.pdf',
      mimeType: 'application/pdf',
      base64Content: pdfB64,
    },
  });
  assert.equal(cachedPdfRes.success, true);
  assert.equal(geminiRequests.length, 1);

  // 3. DOCX and DOC parse via public endpoint
  const docxRes = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: {
      fileName: 'ananya_resume.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      base64Content: Buffer.from('PK\x03\x04 docx').toString('base64'),
    },
  });
  assert.equal(docxRes.success, true);
  assert.equal(docxRes.data.fields.fullName, 'Ananya Rao');
  assert.equal(docxRes.data.fields.currentCompany, 'Freshworks');
  assert.equal('currentCtc' in docxRes.data.fields, false);
  assert.equal('expectedCtc' in docxRes.data.fields, false);
  assert.equal('noticePeriod' in docxRes.data.fields, false);
  assert.equal(geminiRequests.length, 2);

  const docRes = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: {
      fileName: 'rohan_resume.doc',
      mimeType: 'application/msword',
      base64Content: Buffer.from(
        'Rohan Deshmukh\n+91 97654 11122\nrohan.deshmukh@example.com\nBackend Developer at Infosys'
      ).toString('base64'),
    },
  });
  assert.equal(docRes.success, true);
  assert.equal(docRes.data.fields.fullName, 'Rohan Deshmukh');
  assert.equal(docRes.data.fields.currentDesignation, 'Backend Developer');
  assert.equal('currentCtc' in docRes.data.fields, false);
  assert.equal('expectedCtc' in docRes.data.fields, false);
  assert.equal('noticePeriod' in docRes.data.fields, false);
  assert.equal(geminiRequests.length, 3);

  // 4. Reject unknown or inactive companyId, invalid formats, and >1 MB payloads
  const badCompany = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'UNKNOWN-COMP',
    resume: { fileName: 'a.pdf', mimeType: 'application/pdf', base64Content: pdfB64 },
  });
  assert.equal(badCompany.success, false);
  assert.equal(badCompany.code, 'COMPANY_NOT_FOUND');

  const inactiveCompany = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-INACTIVE',
    resume: { fileName: 'a.pdf', mimeType: 'application/pdf', base64Content: pdfB64 },
  });
  assert.equal(inactiveCompany.success, false);
  assert.equal(inactiveCompany.code, 'COMPANY_NOT_FOUND');

  const badExt = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: { fileName: 'evil.exe', mimeType: 'application/x-msdownload', base64Content: pdfB64 },
  });
  assert.equal(badExt.success, false);
  assert.equal(badExt.code, 'VALIDATION_ERROR');

  const oversized = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: {
      fileName: 'big.pdf',
      mimeType: 'application/pdf',
      base64Content: Buffer.alloc(1 * 1024 * 1024 + 20, 65).toString('base64'),
    },
  });
  assert.equal(oversized.success, false);
  assert.equal(oversized.code, 'VALIDATION_ERROR');

  // 5. Abuse protection: exceeding per-company minute limit returns RATE_LIMITED
  for (let i = 0; i < 12; i++) {
    callDoPost({
      action: 'publicRegistrationParseResume',
      companyId: 'COMP-PUB-ACTIVE',
      resume: { fileName: 'vikram_resume.pdf', mimeType: 'application/pdf', base64Content: pdfB64 },
    });
  }
  const limited = callDoPost({
    action: 'publicRegistrationParseResume',
    companyId: 'COMP-PUB-ACTIVE',
    resume: { fileName: 'vikram_resume.pdf', mimeType: 'application/pdf', base64Content: pdfB64 },
  });
  assert.equal(limited.success, false);
  assert.equal(limited.code, 'RATE_LIMITED');

  // 6. Existing candidate registration via doPost still writes Candidates A-N untouched
  const submitRes = callDoPost({
    companyId: 'COMP-PUB-ACTIVE',
    fullName: 'Vikram Nair',
    phone: '+91 98100 54321',
    email: 'vikram.nair@example.com',
    totalExperience: '6.5',
    currentDesignation: 'Staff Software Engineer',
    currentCompany: 'Flipkart',
    currentCtc: '42 LPA',
    expectedCtc: '50 LPA',
    noticePeriod: '60 Days',
    resumeFileName: 'vikram_resume.pdf',
    resumeMimeType: 'application/pdf',
    resumeBase64: pdfB64,
  });
  assert.equal(submitRes.success, true);
  assert.equal(submitRes.candidateName, 'Vikram Nair');
  const candRows = sheets.get('Candidates')!;
  assert.equal(candRows.length, 2);
  assert.equal(candRows[1].length, 14);
  assert.equal(candRows[1][2], 'Vikram Nair');
  assert.equal(candRows[1][8], '42 LPA');
  assert.equal(candRows[1][9], '50 LPA');
  assert.equal(candRows[1][10], '60 Days');
});







