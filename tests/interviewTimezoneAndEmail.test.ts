import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  formatDateKeyInTimeZone,
  formatDateTimeRangeInTimeZone,
  formatWallClockIsoNoOffset,
  localDateTimeInTimeZoneToUtcIso,
  utcIsoToLocalDateTimeInput,
} from '../src/utils/interviewTime';

test('interviewTime converts 29 Dec 2026 8:00 AM Asia/Kolkata accurately without double conversion', () => {
  const utcIso = localDateTimeInTimeZoneToUtcIso('2026-12-29T08:00', 'Asia/Kolkata');
  assert.equal(utcIso, '2026-12-29T02:30:00.000Z');

  // Round-trip back into datetime-local input in Asia/Kolkata
  assert.equal(utcIsoToLocalDateTimeInput(utcIso!, 'Asia/Kolkata'), '2026-12-29T08:00');
  // Same instant formatted in America/Los_Angeles (PST UTC-8) is Dec 28, 6:30 PM
  assert.equal(utcIsoToLocalDateTimeInput(utcIso!, 'America/Los_Angeles'), '2026-12-28T18:30');
  // Wall-clock format for Google Calendar / Microsoft Graph payloads
  assert.equal(formatWallClockIsoNoOffset(utcIso!, 'Asia/Kolkata'), '2026-12-29T08:00:00');

  const endIso = new Date(Date.parse(utcIso!) + 45 * 60000).toISOString();
  const formatted = formatDateTimeRangeInTimeZone(utcIso!, endIso, 'Asia/Kolkata');
  assert.match(formatted, /Dec 29, 2026/);
  assert.match(formatted, /8:00 AM/);
  assert.match(formatted, /8:45 AM/);
  assert.match(formatted, /\(Asia\/Kolkata\)/);
});

test('interviewTime keeps early-morning Asia/Kolkata date on Dec 29 instead of shifting to UTC Dec 28', () => {
  const utcIso = localDateTimeInTimeZoneToUtcIso('2026-12-29T03:00', 'Asia/Kolkata');
  assert.equal(utcIso, '2026-12-28T21:30:00.000Z');
  assert.equal(formatDateKeyInTimeZone(utcIso!, 'Asia/Kolkata'), '2026-12-29');
  assert.equal(formatDateKeyInTimeZone(utcIso!, 'UTC'), '2026-12-28');
});

test('interviewTime handles DST transitions accurately for America/New_York', () => {
  // Winter (EST, UTC-5)
  const estUtc = localDateTimeInTimeZoneToUtcIso('2026-12-29T09:00', 'America/New_York');
  assert.equal(estUtc, '2026-12-29T14:00:00.000Z');
  assert.equal(utcIsoToLocalDateTimeInput(estUtc!, 'America/New_York'), '2026-12-29T09:00');

  // Summer (EDT, UTC-4)
  const edtUtc = localDateTimeInTimeZoneToUtcIso('2026-07-15T09:00', 'America/New_York');
  assert.equal(edtUtc, '2026-07-15T13:00:00.000Z');
  assert.equal(utcIsoToLocalDateTimeInput(edtUtc!, 'America/New_York'), '2026-07-15T09:00');
});

function createSchedulerGasHarness(opts?: {
  provider?: 'google' | 'microsoft' | 'none';
  remainingQuota?: number;
  mailAppError?: string;
  gmailAppError?: string;
}) {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const sentMailApp: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  const sentGmailApp: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  const externalRequests: Array<{ url: string; method: string; body: any }> = [];

  scriptProps.set('AUTH_HMAC_SECRET', 'test-secret-tz-email');
  const provider = opts?.provider ?? 'google';
  if (provider !== 'none') {
    scriptProps.set(
      'CAL_TOKEN_REC-1',
      JSON.stringify({
        provider,
        accountEmail: 'rec1@company.com',
        accessToken: 'tok-access',
        refreshToken: 'tok-refresh',
        expiresAtMs: Date.now() + 3600_000,
      })
    );
  }

  function makeSheet(name: string) {
    if (!sheets.has(name)) sheets.set(name, []);
    const getRows = () => sheets.get(name)!;
    return {
      getName: () => name,
      getDataRange: () => ({ getValues: () => getRows().map((r) => [...r]) }),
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

  let idSeq = 1;
  const sandbox: Record<string, any> = {
    Intl,
    DEFAULT_COMPANY_ID: 'COMP-1',
    TRACKER_SHEET_NAMES: { USERS: 'Users', REQUIREMENTS: 'Requirements' },
    TRACKER_HEADERS: {
      USERS: ['userId', 'name', 'email', 'role', 'status', 'companyId'],
      REQUIREMENTS: ['requirementId', 'jobTitle', 'companyName', 'status', 'assignedRecruiterIds', 'companyId'],
    },
    PROFILE_SHEET_NAMES: { SUBMISSIONS: 'Profile_Submissions' },
    PROFILE_HEADERS: {
      SUBMISSIONS: [
        'submissionId', 'requirementId', 'recruiterId', 'candidateName', 'mobile', 'email',
        'totalExperience', 'currentCompany', 'currentCtc', 'expectedCtc', 'noticePeriod',
        'resumeFileName', 'resumeFileId', 'resumeUrl', 'remarks', 'shortlistStatus',
        'interviewStatus', 'selectionStatus', 'offerStatus', 'doj', 'sourceRegistrationId',
        'createdAt', 'updatedAt', 'updatedBy', 'location', 'companyId',
      ],
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
        setProperty: (k: string, v: string) => scriptProps.set(k, v),
        deleteProperty: (k: string) => scriptProps.delete(k),
      }),
    },
    Utilities: {
      newBlob: (content: string, mimeType: string, name: string) => ({
        _content: content,
        mimeType,
        name,
        getDataAsString: () => content,
      }),
      getUuid: () => `uuid-${idSeq++}`,
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _content: txt,
        setMimeType() { return this; },
        getContent() { return this._content; },
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => opts?.remainingQuota ?? 95,
      sendEmail: (msg: any) => {
        if (opts?.mailAppError) {
          throw new Error(opts.mailAppError);
        }
        sentMailApp.push({
          to: msg.to,
          subject: msg.subject,
          body: msg.body,
          htmlBody: msg.htmlBody,
          icsContent: msg.attachments?.[0]?.getDataAsString?.(),
        });
      },
    },
    GmailApp: {
      sendEmail: (to: string, subject: string, body: string, extra?: any) => {
        if (opts?.gmailAppError) {
          throw new Error(opts.gmailAppError);
        }
        sentGmailApp.push({
          to,
          subject,
          body,
          htmlBody: extra?.htmlBody,
          icsContent: extra?.attachments?.[0]?.getDataAsString?.(),
        });
      },
    },
    UrlFetchApp: {
      fetch: (url: string, init: any) => {
        const parsedBody = init?.payload ? JSON.parse(init.payload) : null;
        externalRequests.push({ url, method: init?.method || 'get', body: parsedBody });
        if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                id: 'gcal-ev-29',
                htmlLink: 'https://calendar.google.com/event?eid=29',
                hangoutLink: 'https://meet.google.com/ist-meet-29',
              }),
          };
        }
        if (url.includes('graph.microsoft.com/v1.0/me/events')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                id: 'ms-ev-29',
                webLink: 'https://outlook.office.com/calendar/item/29',
                onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/ist-29' },
              }),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      },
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
    readRequirementsRows_: () => [
      {
        requirementId: 'REQ-1',
        jobTitle: 'Senior Engineer',
        companyName: 'Credence Labs',
        status: 'Open',
        assignedRecruiterIds: ['REC-1'],
        companyId: 'COMP-1',
      },
    ],
    findRequirementById_: (reqs: any[], id: string) => reqs.find((r) => r.requirementId === id) || null,
    readProfileSubmissionRows_: () => [
      {
        submissionId: 'SUB-1',
        requirementId: 'REQ-1',
        recruiterId: 'REC-1',
        candidateName: 'Priya Nair',
        mobile: '9876543210',
        email: 'priya.candidate@example.com',
        shortlistStatus: 'Shortlisted',
        interviewStatus: 'Pending',
        selectionStatus: 'Pending',
        offerStatus: 'Pending',
        doj: '',
        companyId: 'COMP-1',
      },
    ],
    findProfileIndexById_: (profiles: any[], id: string) => profiles.findIndex((p) => p.submissionId === id),
    normalizeEmail_: (v: string) => String(v || '').trim().toLowerCase(),
    isValidEmail_: (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim()),
    sanitizeCell_: (v: unknown) => String(v ?? ''),
    unescapeCell_: (v: unknown) => String(v ?? ''),
    normalizeTimestamp_: (v: unknown) => String(v ?? ''),
    formatActorLabel_: (auth: any) => auth.name || auth.email,
    generateTrackerId_: (prefix: string) => `${prefix}-${idSeq++}`,
    trackerError_: (code: string, message: string) => {
      const e: any = new Error(message);
      e.trackerCode = code;
      return e;
    },
    enforceRecordCompanyAccess_: () => undefined,
    isRecruiterRole_: (r: string) => r === 'RECRUITER' || r === 'Recruiter',
  };

  vm.createContext(sandbox);
  const code = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.interviewAutomation.gs'),
    'utf8'
  );
  vm.runInContext(code, sandbox, { filename: 'Code.interviewAutomation.gs' });

  // Seed Calendar_Connections_Meta when provider !== 'none'
  if (provider !== 'none') {
    sandbox.setupInterviewAutomationSheets_(ss);
    const meta = ss.getSheetByName('Calendar_Connections_Meta');
    if (!meta) throw new Error('Calendar_Connections_Meta sheet missing');
    meta.appendRow([
      'CON-1', 'REC-1', 'rec1@company.com', provider, 'rec1@company.com', 'Rec One',
      'Connected', '', new Date(Date.now() + 3600_000).toISOString(),
      new Date().toISOString(), new Date().toISOString(), 'COMP-1',
    ]);
  }

  const auth = {
    userId: 'REC-1',
    name: 'Rec One',
    email: 'rec1@company.com',
    role: 'RECRUITER',
    companyId: 'COMP-1',
  };

  return { sandbox, auth, sheets, sentMailApp, sentGmailApp, externalRequests };
}

test('Google Calendar event, email text, and .ics agree on 29 Dec 2026 8:00 AM Asia/Kolkata with Meet link', () => {
  const h = createSchedulerGasHarness({ provider: 'google' });
  const res = h.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'SUB-1',
      roundName: 'Technical Round 1',
      roundNumber: 1,
      startTimeIso: '2026-12-29T02:30:00.000Z',
      endTimeIso: '2026-12-29T03:15:00.000Z',
      timezone: 'Asia/Kolkata',
      interviewerName: 'Vikram Rao',
      interviewerEmail: 'vikram@company.com',
      sendInvites: true,
    },
    h.auth,
    false
  );

  // Saved canonical UTC instant
  assert.equal(res.schedule.startTimeIso, '2026-12-29T02:30:00.000Z');
  assert.equal(res.schedule.timezone, 'Asia/Kolkata');

  // Google Calendar API received exact IST wall-clock time (no double conversion)
  const gcalCall = h.externalRequests.find((r) => r.url.includes('googleapis.com/calendar/v3/calendars/primary/events'));
  assert.ok(gcalCall);
  assert.equal(gcalCall.body.start.dateTime, '2026-12-29T08:00:00');
  assert.equal(gcalCall.body.start.timeZone, 'Asia/Kolkata');
  assert.equal(gcalCall.body.end.dateTime, '2026-12-29T08:45:00');

  // Email delivery verified + human-readable IST time + Google Meet link
  assert.equal(res.inviteDelivery.sent, true);
  assert.equal(res.inviteDelivery.providerUsed, 'MailApp');
  assert.ok(res.schedule.inviteSentAt);
  const inviteMail = h.sentMailApp.find((m) => Boolean(m.icsContent));
  assert.ok(inviteMail);
  assert.match(inviteMail.to, /priya\.candidate@example\.com/);
  assert.match(inviteMail.to, /vikram@company\.com/);
  assert.match(inviteMail.body, /Dec 29, 2026/);
  assert.match(inviteMail.body, /8:00 AM/);
  assert.match(inviteMail.body, /https:\/\/meet\.google\.com\/ist-meet-29/);
  assert.match(inviteMail.htmlBody || '', /Google Meet/);

  // .ics UTC timestamps match 29 Dec 2026 08:00-08:45 IST (02:30-03:15 UTC)
  assert.match(inviteMail.icsContent || '', /DTSTART:20261229T023000Z/);
  assert.match(inviteMail.icsContent || '', /DTEND:20261229T031500Z/);
  assert.match(inviteMail.icsContent || '', /https:\/\/meet\.google\.com\/ist-meet-29/);

  // Delivery recorded in Communication_Logs
  const commLogs = h.sheets.get('Communication_Logs') || [];
  assert.ok(commLogs.some((row) => row[12] === 'sent' && String(row[9]).includes('priya.candidate@example.com')));
});

test('Microsoft Graph receives exact IST wall-clock time (no Z-strip bug) and Teams link in email', () => {
  const h = createSchedulerGasHarness({ provider: 'microsoft' });
  const res = h.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'SUB-1',
      roundName: 'Managerial Round',
      roundNumber: 2,
      // Zone-less wall-clock input directly to backend also converts accurately in Asia/Kolkata
      startTimeIso: '2026-12-29T08:00',
      endTimeIso: '2026-12-29T08:45',
      timezone: 'Asia/Kolkata',
      interviewerName: 'Ananya Sen',
      interviewerEmail: 'ananya@outlook.com',
      sendInvites: true,
    },
    h.auth,
    false
  );

  assert.equal(res.schedule.startTimeIso, '2026-12-29T02:30:00.000Z');
  const msCall = h.externalRequests.find((r) => r.url.includes('graph.microsoft.com/v1.0/me/events'));
  assert.ok(msCall);
  assert.equal(msCall.body.start.dateTime, '2026-12-29T08:00:00');
  assert.equal(msCall.body.start.timeZone, 'Asia/Kolkata');
  assert.equal(msCall.body.end.dateTime, '2026-12-29T08:45:00');
  const inviteMail = h.sentMailApp.find((m) => Boolean(m.icsContent));
  assert.ok(inviteMail);
  assert.match(inviteMail.body, /Microsoft Teams: https:\/\/teams\.microsoft\.com\/l\/meetup-join\/ist-29/);
});

test('Email invitation handles exhausted quota, GmailApp fallback, and auth failure honestly without false sent state', () => {
  // 1. Quota exhausted -> sent: false, inviteSentAt empty, failure logged
  const quotaH = createSchedulerGasHarness({ provider: 'none', remainingQuota: 0 });
  const qRes = quotaH.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'SUB-1',
      roundName: 'Screening',
      roundNumber: 1,
      startTimeIso: '2026-12-29T02:30:00.000Z',
      endTimeIso: '2026-12-29T03:00:00.000Z',
      timezone: 'Asia/Kolkata',
      interviewerName: 'HR',
      interviewerEmail: 'hr@company.com',
      sendInvites: true,
    },
    quotaH.auth,
    false
  );
  assert.equal(qRes.inviteDelivery.sent, false);
  assert.equal(qRes.schedule.inviteSentAt, '');
  assert.match(qRes.inviteDelivery.error, /quota exhausted/i);
  assert.equal(quotaH.sentMailApp.length, 0);
  const qLogs = quotaH.sheets.get('Communication_Logs') || [];
  assert.ok(qLogs.some((row) => row[12] === 'failed' && String(row[14]).includes('quota exhausted')));

  // 2. MailApp transient error -> GmailApp fallback succeeds
  const fbH = createSchedulerGasHarness({
    provider: 'none',
    mailAppError: 'Service invoked too briefly; transient MailApp failure',
  });
  const fbRes = fbH.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'SUB-1',
      roundName: 'Screening',
      roundNumber: 1,
      startTimeIso: '2026-12-29T02:30:00.000Z',
      endTimeIso: '2026-12-29T03:00:00.000Z',
      timezone: 'Asia/Kolkata',
      interviewerName: 'HR',
      interviewerEmail: 'hr@company.com',
      sendInvites: true,
    },
    fbH.auth,
    false
  );
  assert.equal(fbRes.inviteDelivery.sent, true);
  assert.equal(fbRes.inviteDelivery.providerUsed, 'GmailApp');
  assert.ok(fbRes.schedule.inviteSentAt);
  const fbInviteMail = fbH.sentGmailApp.find((m) => Boolean(m.icsContent));
  assert.ok(fbInviteMail);
  assert.ok(fbH.sentGmailApp.length >= 1);

  // 3. Authorization failure across both -> clear permission message + sent: false
  const authH = createSchedulerGasHarness({
    provider: 'none',
    mailAppError: 'Exception: You do not have permission to call MailApp.sendEmail.',
    gmailAppError: 'Exception: You do not have permission to call GmailApp.sendEmail.',
  });
  const aRes = authH.sandbox.handleIaCreateOrRescheduleSchedule_(
    {
      submissionId: 'SUB-1',
      roundName: 'Screening',
      roundNumber: 1,
      startTimeIso: '2026-12-29T02:30:00.000Z',
      endTimeIso: '2026-12-29T03:00:00.000Z',
      timezone: 'Asia/Kolkata',
      interviewerName: 'HR',
      interviewerEmail: 'hr@company.com',
      sendInvites: true,
    },
    authH.auth,
    false
  );
  assert.equal(aRes.inviteDelivery.sent, false);
  assert.equal(aRes.schedule.inviteSentAt, '');
  assert.match(aRes.inviteDelivery.error, /Email permission is not authorized/i);
});

test('Frontend scheduler and page enforce timezone-safe parsing and truthful invite status', () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/interviews/InterviewSchedulerModal.tsx'),
    'utf8'
  );
  assert.ok(modalSrc.includes('localDateTimeInTimeZoneToUtcIso(startLocal, timezone)'));
  assert.ok(!modalSrc.includes('new Date(startLocal)'));

  const pageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/shared/InterviewsAutomationPage.tsx'),
    'utf8'
  );
  assert.ok(pageSrc.includes('delivery?.sent'));
  assert.ok(pageSrc.includes('email invitations could NOT be sent'));
});

test('Audit fixes: 1 MB resume limits, zero duplicate GAS functions, retry action names, and OAuth callback route', () => {
  const regSchema = fs.readFileSync(
    path.resolve(process.cwd(), 'src/config/registrationSchema.ts'),
    'utf8'
  );
  const fileVal = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/fileValidation.ts'),
    'utf8'
  );
  const codeGs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.gs'),
    'utf8'
  );
  const profileGs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.profileSubmissions.gs'),
    'utf8'
  );
  const trackerGs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.tracker.gs'),
    'utf8'
  );
  const iaGs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.interviewAutomation.gs'),
    'utf8'
  );
  const ooGs = fs.readFileSync(
    path.resolve(process.cwd(), 'docs/Code.offersOnboarding.gs'),
    'utf8'
  );

  // 1. 1 MB resume limit everywhere
  assert.match(regSchema, /maxSizeBytes:\s*1\s*\*\s*1024\s*\*\s*1024/);
  assert.match(regSchema, /maxSizeLabel:\s*'1 MB'/);
  assert.match(fileVal, /maxSizeBytes:\s*1\s*\*\s*1024\s*\*\s*1024/);
  assert.match(fileVal, /maxSizeLabel:\s*'1 MB'/);
  assert.match(codeGs, /MAX_RESUME_BYTES\s*=\s*1\s*\*\s*1024\s*\*\s*1024/);
  assert.doesNotMatch(codeGs, /2 MB/);
  assert.match(profileGs, /PROFILE_RESUME_MAX_BYTES\s*=\s*1\s*\*\s*1024\s*\*\s*1024/);
  assert.doesNotMatch(profileGs, /exceeds the 2 MB limit|up to 2 MB/);

  // 2. Zero duplicate top-level functions across all 5 .gs files
  const seen = new Map<string, string>();
  const files: Array<[string, string]> = [
    ['Code.gs', codeGs],
    ['Code.tracker.gs', trackerGs],
    ['Code.profileSubmissions.gs', profileGs],
    ['Code.offersOnboarding.gs', ooGs],
    ['Code.interviewAutomation.gs', iaGs],
  ];
  for (const [name, src] of files) {
    const matches = src.matchAll(/^function\s+([A-Za-z0-9_]+)\s*\(/gm);
    for (const m of matches) {
      const fn = m[1];
      assert.equal(seen.has(fn), false, `Duplicate global function ${fn} in ${name} and ${seen.get(fn)}`);
      seen.set(fn, name);
    }
  }

  // 3. Stale retry action names corrected
  const trackerApi = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/trackerApi.ts'),
    'utf8'
  );
  assert.ok(trackerApi.includes("'tracker.company.list'"));
  assert.ok(trackerApi.includes("'tracker.settings.get'"));
  assert.ok(trackerApi.includes("'tracker.calendar.getStatus'"));
  assert.ok(trackerApi.includes("'tracker.followup.overview'"));
  assert.ok(!trackerApi.includes("'tracker.listCompanies'"));
  assert.ok(!trackerApi.includes("'tracker.interview.getCalendarStatus'"));

  // 4. OAuth callback route wired
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('path="/oauth/calendar/callback"'));
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'src/pages/OAuthCalendarCallbackPage.tsx')));
});

test('Audit fixes: cross-tenant isolation in availability, follow-up rules, and companyId writes', () => {
  const h = createSchedulerGasHarness({ provider: 'none' });
  // Attach tenant-aware helpers matching Code.tracker.gs
  h.sandbox.resolveEffectiveCompanyScope_ = (auth: any, reqComp?: string) => {
    if (auth.role === 'SUPER_ADMIN') return reqComp || '';
    if (reqComp && reqComp !== auth.companyId) {
      const e: any = new Error('Forbidden');
      e.trackerCode = 'FORBIDDEN';
      throw e;
    }
    return auth.companyId;
  };
  h.sandbox.enforceRecordCompanyAccess_ = (auth: any, recComp: string) => {
    if (auth.role !== 'SUPER_ADMIN' && recComp !== auth.companyId) {
      const e: any = new Error('Forbidden');
      e.trackerCode = 'FORBIDDEN';
      throw e;
    }
  };

  h.sandbox.setupInterviewAutomationSheets_(h.sandbox.getTrackerSpreadsheet_());
  const schedSheet = h.sandbox.getTrackerSpreadsheet_().getSheetByName('Interview_Schedules');
  // Seed a schedule belonging to COMP-OTHER at 8:00 AM IST on 29 Dec 2026
  schedSheet.appendRow([
    'SCH-OTHER', 'SUB-OTHER', 'REQ-OTHER', 'REC-OTHER', 'Secret Other Candidate',
    'other@compb.com', '9000000000', 'Final Round', 1,
    '2026-12-29T02:30:00.000Z', '2026-12-29T03:15:00.000Z', 'Asia/Kolkata',
    'ics_email', 'hr@compb.com', 'Vikram', 'vikram@company.com', '',
    '', '', 'none', '', 'Scheduled', '', 'uid-other', 0, '', '', '', '', 'Admin', 'COMP-OTHER',
  ]);

  // Checking availability with zone-less IST wall-clock time must NOT leak COMP-OTHER conflict
  const avail = h.sandbox.handleIaCheckAvailability_(
    {
      startTimeIso: '2026-12-29T08:00',
      endTimeIso: '2026-12-29T08:45',
      timezone: 'Asia/Kolkata',
      interviewerEmail: 'vikram@company.com',
    },
    h.auth
  );
  assert.equal(avail.available, true);
  assert.equal(avail.internalConflicts.length, 0);

  // Follow-up rules: seed a rule for COMP-OTHER and verify COMP-1 cannot read or modify it
  const rulesSheet = h.sandbox.getTrackerSpreadsheet_().getSheetByName('Followup_Schedules');
  rulesSheet.appendRow([
    'RULE-OTHER-1', 'Interview Scheduling', 0, 'email', 'true', 'Other', 'Other body',
    new Date().toISOString(), 'Other Admin', 'COMP-OTHER',
  ]);
  const overview = h.sandbox.handleIaFollowupOverview_({}, h.auth);
  assert.equal(overview.rules.some((r: any) => r.ruleId === 'RULE-OTHER-1'), false);
  assert.throws(
    () => h.sandbox.handleIaUpdateFollowupRule_({ ruleId: 'RULE-OTHER-1', enabled: false }, h.auth),
    /Forbidden/
  );

  // Consent, conversation, and comm log writes must persist profile.companyId ('COMP-1'), not fallback
  const consentRes = h.sandbox.handleIaSetConsent_(
    { submissionId: 'SUB-1', emailConsent: true, whatsappConsent: false },
    h.auth
  );
  assert.equal(consentRes.consent.companyId, 'COMP-1');
  const consentRows = h.sheets.get('Candidate_Consents') || [];
  assert.equal(consentRows[consentRows.length - 1][9], 'COMP-1');
});

test('Audit fixes: Microsoft OAuth includes OnlineMeetings.ReadWrite + tenant ID and Google refresh fails loudly on 401', () => {
  const h = createSchedulerGasHarness({ provider: 'none' });
  const props = new Map<string, string>([
    ['AUTH_HMAC_SECRET', 'test-hmac-secret-123456'],
    ['GOOGLE_OAUTH_CLIENT_ID', 'g-fallback-client-id'],
    ['GOOGLE_CALENDAR_CLIENT_SECRET', 'g-secret'],
    ['MICROSOFT_OAUTH_CLIENT_ID', 'ms-client-id'],
    ['MICROSOFT_OAUTH_CLIENT_SECRET', 'ms-secret'],
    ['MICROSOFT_OAUTH_TENANT_ID', 'tenant-abc-123'],
  ]);
  const cache = new Map<string, string>();
  h.sandbox.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k: string) => props.get(k) ?? null,
      setProperty: (k: string, v: string) => props.set(k, v),
      deleteProperty: (k: string) => props.delete(k),
    }),
  };
  h.sandbox.CacheService = {
    getScriptCache: () => ({
      get: (k: string) => cache.get(k) ?? null,
      put: (k: string, v: string) => cache.set(k, v),
      remove: (k: string) => cache.delete(k),
    }),
  };
  h.sandbox.Utilities.base64EncodeWebSafe = (v: any) =>
    Buffer.isBuffer(v)
      ? v.toString('base64url')
      : Buffer.from(String(v), 'utf8').toString('base64url');
  h.sandbox.Utilities.computeHmacSha256Signature = (msg: string, key: string) => {
    return crypto.createHmac('sha256', key).update(msg).digest();
  };
  h.sandbox.Utilities.base64Decode = (b64: string) => Buffer.from(b64, 'base64');

  // GOOGLE_OAUTH_CLIENT_ID fallback now consistent in capabilities
  const caps = h.sandbox.getCalendarOAuthCapabilities_();
  assert.equal(caps.googleConfigured, true);

  // Microsoft authorize URL uses configured tenant and includes OnlineMeetings.ReadWrite + signed state
  const msAuth = h.sandbox.handleIaGetAuthorizeUrl_(
    { provider: 'microsoft', returnOrigin: 'https://app.example.com' },
    h.auth
  );
  assert.match(msAuth.authorizeUrl, /login\.microsoftonline\.com\/tenant-abc-123\/oauth2\/v2\.0\/authorize/);
  assert.match(decodeURIComponent(msAuth.authorizeUrl), /OnlineMeetings\.ReadWrite/);
  const msState = new URL(msAuth.authorizeUrl).searchParams.get('state') || '';
  assert.equal(msState.split('.').length, 2);

  // Expired Google token with 401 refresh throws OAUTH_RECONNECT_REQUIRED instead of silently returning stale token
  props.set(
    'CAL_TOKEN_REC-1',
    JSON.stringify({
      provider: 'google',
      accountEmail: 'rec1@company.com',
      accessToken: 'expired-tok',
      refreshToken: 'revoked-ref',
      expiresAtMs: Date.now() - 60_000,
    })
  );
  h.sandbox.UrlFetchApp.fetch = () => ({
    getResponseCode: () => 400,
    getContentText: () => JSON.stringify({ error: 'invalid_grant' }),
  });
  assert.throws(
    () => h.sandbox.ensureValidCalendarAccessToken_('REC-1'),
    /Reconnect (your )?Google Calendar/
  );
});
