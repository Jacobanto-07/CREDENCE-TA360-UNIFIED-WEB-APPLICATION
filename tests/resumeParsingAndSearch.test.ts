import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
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
import { parseResumeForRegistration } from '../src/services/resumeParsingApi.ts';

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
  const serverSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server.ts'),
    'utf8'
  );
  const registrationPage = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/PublicRegistrationPage.tsx'),
    'utf8'
  );

  // Route /api/registration/parse-resume through the 4mb parser before the 256kb limit
  assert.match(serverSource, /if \(req\.path === '\/api\/registration\/parse-resume'\)\s*\{\s*resumeJsonParser/);
  assert.match(serverSource, /PAYLOAD_TOO_LARGE/);
  assert.match(serverSource, /thinking_level:\s*'minimal'/);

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

  const serverSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server.ts'),
    'utf8'
  );
  assert.match(serverSource, /utf16le/);
  assert.match(serverSource, /\{\\\\rtf/);
  assert.match(modalSource, /parseResumeForRegistration\(\s*attachment,\s*controller\.signal,\s*token\s*\)/);
  assert.match(gsSource, /action === 'tracker\.profile\.parseResume'/);
  assert.match(gsSource, /function handleProfileParseResume_/);
  assert.match(gsSource, /inlineData:/);
  assert.match(gsSource, /forbiddenPattern = \/\(ctc\|salary/);
});

test('parseResumeForRegistration falls back to Apps Script tracker.profile.parseResume when /api/registration/parse-resume returns 404 API route not found', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, body });

    if (url === '/api/registration/parse-resume') {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'NOT_FOUND',
          message: 'API route not found.',
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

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

    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, '/api/registration/parse-resume');
    const gasPayload = JSON.parse(calls[1].body) as {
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
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseResumeForRegistration returns actionable message instead of raw API route not found when Apps Script lacks handler', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/registration/parse-resume') {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'NOT_FOUND',
          message: 'API route not found.',
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        success: false,
        code: 'UNKNOWN_ACTION',
        message: 'Unsupported profile submission action: tracker.profile.parseResume',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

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





