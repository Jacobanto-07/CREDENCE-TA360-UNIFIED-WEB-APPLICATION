import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  fetchCalendarStatus,
  fetchFollowupOverview,
} from '../src/services/interviewAutomationApi';
import { TrackerApiError } from '../src/services/trackerApi';
import { getMeetingStatusInfo, isSafeMeetingUrl } from '../src/utils/interviewMeeting';

function createInterviewAutomationHarness() {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  const fetchCalls: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
  let externalBusySlotsOverride: Array<{ start: string; end: string }> = [];

  scriptProps.set('AUTH_HMAC_SECRET', 'test-hmac-secret-interview-automation');
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_ID', 'g-client');
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_SECRET', 'g-secret');
  scriptProps.set('MICROSOFT_OAUTH_CLIENT_ID', 'm-client');
  scriptProps.set('MICROSOFT_OAUTH_CLIENT_SECRET', 'm-secret');
  scriptProps.set('WHATSAPP_ACCESS_TOKEN', 'wa-token-test');
  scriptProps.set('WHATSAPP_PHONE_NUMBER_ID', '123456789');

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
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: () => ss,
      flush: () => undefined,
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
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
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
        const icsAtt = Array.isArray(opts.attachments) ? opts.attachments[0] : null;
        sentEmails.push({
          to: opts.to,
          subject: opts.subject,
          body: opts.body,
          htmlBody: opts.htmlBody,
          icsContent: icsAtt ? icsAtt._content : undefined,
        });
      },
    },
    UrlFetchApp: {
      fetch: (url: string, opts: any) => {
        fetchCalls.push({
          url,
          method: opts?.method || 'get',
          body: opts?.payload || '',
          headers: opts?.headers || {},
        });
        if (url.includes('googleapis.com/calendar/v3/freeBusy')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                calendars: { primary: { busy: externalBusySlotsOverride } },
              }),
          };
        }
        if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
          if (opts?.method === 'delete') {
            return { getResponseCode: () => 204, getContentText: () => '' };
          }
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                id: 'gcal-evt-999',
                htmlLink: 'https://calendar.google.com/event?eid=999',
                hangoutLink: 'https://meet.google.com/abc-defg-hij',
              }),
          };
        }
        if (url.includes('graph.microsoft.com/v1.0/me/calendar/getSchedule')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({ value: [{ scheduleId: 'rec2@outlook.com', scheduleItems: [] }] }),
          };
        }
        if (url.includes('graph.microsoft.com/v1.0/me/events')) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                id: 'ms-evt-888',
                webLink: 'https://outlook.office.com/calendar/item/888',
                onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/888' },
              }),
          };
        }
        if (url.includes('graph.facebook.com/v21.0/')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ messages: [{ id: 'wamid.HBg123' }] }),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '{}' };
      },
    },
  };

  vm.createContext(sandbox);
  const trackerCode = fs.readFileSync(path.resolve('docs/Code.tracker.gs'), 'utf8');
  const profileCode = fs.readFileSync(path.resolve('docs/Code.profileSubmissions.gs'), 'utf8');
  const iaCode = fs.readFileSync(path.resolve('docs/Code.interviewAutomation.gs'), 'utf8');
  vm.runInContext(trackerCode, sandbox, { filename: 'Code.tracker.gs' });
  vm.runInContext(profileCode, sandbox, { filename: 'Code.profileSubmissions.gs' });
  vm.runInContext(iaCode, sandbox, { filename: 'Code.interviewAutomation.gs' });

  // Seed Tracker_Users, Requirements, and Profile_Submissions via real sheet helpers from Code.tracker.gs
  const usersSheet = sandbox.ensureTrackerSheet_(ss, 'Tracker_Users', sandbox.TRACKER_HEADERS.USERS);
  usersSheet.appendRow([
    'USR-ADMIN-01', 'Lead Admin', 'director@godaddy-corp.com', 'Admin', 'Active', '2026-12-01T00:00:00.000Z',
  ]);
  usersSheet.appendRow([
    'REC-1', 'Recruiter One', 'rec1@outlook.com', 'Recruiter', 'Active', '2026-12-01T00:00:00.000Z',
  ]);
  usersSheet.appendRow([
    'REC-2', 'Recruiter Two', 'rec2@yahoo.com', 'Recruiter', 'Active', '2026-12-01T00:00:00.000Z',
  ]);

  const reqSheet = sandbox.ensureTrackerSheet_(ss, 'Requirements', sandbox.TRACKER_HEADERS.REQUIREMENTS);
  reqSheet.appendRow([
    'REQ-1', 'Full Stack Engineer', 'Engineering', 'Bengaluru', 2, 'REC-1,REC-2', 'High', 'Open',
    '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Credence Bright Labs', '4-6 yrs', 'React, Node', '', 'Manual',
  ]);

  const profSheet = sandbox.ensureTrackerSheet_(ss, 'Profile_Submissions', sandbox.PROFILE_HEADERS.SUBMISSIONS);
  profSheet.appendRow([
    'SUB-1', 'REQ-1', 'REC-1', 'Aarav Mehta', '9876543210', 'aarav.mehta@yahoo.com',
    '5 yrs', 'Acme', '12 LPA', '16 LPA', '30 days', '', '', '', '', 'Shortlisted',
    'Pending', 'Pending', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Recruiter 1', 'Bengaluru',
  ]);
  profSheet.appendRow([
    'SUB-2', 'REQ-1', 'REC-2', 'Neha Kapoor', '9988776655', 'neha@custom-godaddy-domain.com',
    '6 yrs', 'Beta', '14 LPA', '18 LPA', '15 days', '', '', '', '', 'Shortlisted',
    'Pending', 'Pending', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Recruiter 2', 'Pune',
  ]);

  const secret = sandbox.getAuthHmacSecret_();
  const tokens = {
    admin: sandbox.mintSessionToken_(
      { userId: 'USR-ADMIN-01', email: 'director@godaddy-corp.com', role: 'Admin' },
      secret
    ).token,
    rec1: sandbox.mintSessionToken_(
      { userId: 'REC-1', email: 'rec1@outlook.com', role: 'Recruiter' },
      secret
    ).token,
    rec2: sandbox.mintSessionToken_(
      { userId: 'REC-2', email: 'rec2@yahoo.com', role: 'Recruiter' },
      secret
    ).token,
  };

  function callAction(action: string, payload: Record<string, unknown>) {
    const out = sandbox.dispatchTrackerAction_({ action, ...payload });
    assert.ok(out, `dispatchTrackerAction_ should handle ${action}`);
    return JSON.parse(out.getContent());
  }

  return {
    sandbox,
    callAction,
    tokens,
    sheets,
    scriptProps,
    sentEmails,
    fetchCalls,
    setExternalBusy: (slots: Array<{ start: string; end: string }>) => {
      externalBusySlotsOverride = slots;
    },
  };
}

test('Real Apps Script dispatchTrackerAction_ handles tracker.followup.overview cleanly with RBAC & auth checks', () => {
  const h = createInterviewAutomationHarness();

  // Unauthenticated request rejected cleanly
  const unauth = h.callAction('tracker.followup.overview', {});
  assert.equal(unauth.success, false);
  assert.equal(unauth.code, 'UNAUTHORIZED');

  // Generate automated logs for SUB-1 (REC-1) and SUB-2 (REC-2)
  const runRes = h.callAction('tracker.followup.runScheduler', { token: h.tokens.admin });
  assert.equal(runRes.success, true);
  assert.equal(runRes.data.dispatched, 2);

  // Admin overview sees all 5 stage rules + both candidates' conversations/logs
  const adminOverview = h.callAction('tracker.followup.overview', { token: h.tokens.admin });
  assert.equal(adminOverview.success, true);
  assert.equal(adminOverview.data.rules.length, 5);
  assert.equal(adminOverview.data.conversations.length, 2);
  assert.equal(adminOverview.data.logs.length, 2);
  assert.ok('capabilities' in adminOverview.data);

  // Recruiter 1 sees only SUB-1 (strict RBAC isolation)
  const rec1Overview = h.callAction('tracker.followup.overview', { token: h.tokens.rec1 });
  assert.equal(rec1Overview.success, true);
  assert.equal(rec1Overview.data.rules.length, 5);
  assert.equal(rec1Overview.data.conversations.length, 1);
  assert.equal(rec1Overview.data.conversations[0].submissionId, 'SUB-1');
  assert.equal(rec1Overview.data.logs.length, 1);
  assert.equal(rec1Overview.data.logs[0].submissionId, 'SUB-1');
});

test('Per-recruiter Calendar connections keep OAuth tokens strictly out of Sheets and API responses, and generate Meet & Teams links', () => {
  const h = createInterviewAutomationHarness();

  // Recruiter 1 (login rec1@outlook.com) connects Google Calendar independently
  const saveG = h.callAction('tracker.calendar.saveConnection', {
    token: h.tokens.rec1,
    provider: 'google',
    accountEmail: 'rec1.work@gmail.com',
    accessToken: 'secret-g-access',
    refreshToken: 'secret-g-refresh',
    expiresIn: 3600,
  });
  assert.equal(saveG.success, true);

  // Recruiter 2 (login rec2@yahoo.com) connects Microsoft Outlook independently
  const saveM = h.callAction('tracker.calendar.saveConnection', {
    token: h.tokens.rec2,
    provider: 'microsoft',
    accountEmail: 'rec2@outlook.com',
    accessToken: 'secret-m-access',
    refreshToken: 'secret-m-refresh',
    expiresIn: 3600,
  });
  assert.equal(saveM.success, true);

  // Verify Script Properties hold tokens and Sheets + getStatus never expose tokens
  assert.ok(h.scriptProps.get('CAL_TOKEN_REC-1')?.includes('secret-g-access'));
  const status1 = h.callAction('tracker.calendar.getStatus', { token: h.tokens.rec1 });
  assert.equal(status1.data.connection.provider, 'google');
  assert.equal(status1.data.loginEmail, 'rec1@outlook.com');
  assert.equal(JSON.stringify(status1).includes('secret-g-access'), false);
  assert.equal(JSON.stringify(h.sheets.get('Calendar_Connections_Meta')).includes('secret-g'), false);

  // Recruiter 1 schedules interview for SUB-1 (Yahoo candidate) + GoDaddy interviewer email -> auto Google Meet + universal ICS invite
  const sched1 = h.callAction('tracker.schedule.create', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    roundName: 'Technical Round 1',
    roundNumber: 1,
    startTimeIso: '2027-02-10T10:00:00.000Z',
    endTimeIso: '2027-02-10T10:45:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Vikram Rao',
    interviewerEmail: 'vikram@godaddy-tech.com',
    attendeeEmails: 'panel@yahoo.com, lead@custom-domain.org',
  });
  assert.equal(sched1.success, true);
  assert.equal(sched1.data.schedule.meetingProvider, 'google_meet');
  assert.equal(sched1.data.schedule.meetUrl, 'https://meet.google.com/abc-defg-hij');
  assert.equal(sched1.data.schedule.icsSequence, 0);

  // Verify .ics email was sent to all non-Google/Microsoft email addresses
  const inviteEmail = h.sentEmails.find((e) => e.to.includes('aarav.mehta@yahoo.com'));
  assert.ok(inviteEmail);
  assert.ok(inviteEmail.to.includes('vikram@godaddy-tech.com'));
  assert.ok(inviteEmail.to.includes('panel@yahoo.com'));
  assert.ok(inviteEmail.icsContent?.includes('METHOD:REQUEST'));
  assert.ok(inviteEmail.icsContent?.includes('SEQUENCE:0'));

  // Recruiter 2 schedules interview for SUB-2 -> auto Microsoft Teams link
  const sched2 = h.callAction('tracker.schedule.create', {
    token: h.tokens.rec2,
    submissionId: 'SUB-2',
    roundName: 'Managerial Round',
    roundNumber: 2,
    startTimeIso: '2027-02-11T11:00:00.000Z',
    endTimeIso: '2027-02-11T11:45:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Ananya',
    interviewerEmail: 'ananya@outlook.com',
  });
  assert.equal(sched2.success, true);
  assert.equal(sched2.data.schedule.meetingProvider, 'microsoft_teams');
  assert.equal(sched2.data.schedule.meetUrl, 'https://teams.microsoft.com/l/meetup-join/888');
});

test('Availability check, conflict detection, reschedule sequence increment, cancellation ICS, and RBAC isolation', () => {
  const h = createInterviewAutomationHarness();

  const created = h.callAction('tracker.schedule.create', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    roundName: 'Screening',
    roundNumber: 1,
    startTimeIso: '2027-03-01T09:00:00.000Z',
    endTimeIso: '2027-03-01T10:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Priya',
    interviewerEmail: 'priya@company.com',
  });
  assert.equal(created.success, true);
  const scheduleId = created.data.schedule.scheduleId;

  // Overlapping availability check reports conflict
  const conflictCheck = h.callAction('tracker.calendar.checkAvailability', {
    token: h.tokens.rec1,
    startTimeIso: '2027-03-01T09:30:00.000Z',
    endTimeIso: '2027-03-01T10:30:00.000Z',
    timezone: 'UTC',
    submissionId: 'SUB-1',
    interviewerEmail: 'priya@company.com',
  });
  assert.equal(conflictCheck.data.available, false);
  assert.ok(conflictCheck.data.internalConflicts.length >= 1);

  // Recruiter 2 CANNOT list, reschedule, or cancel Recruiter 1's interview; Admin sees all
  const rec2List = h.callAction('tracker.schedule.list', { token: h.tokens.rec2 });
  assert.equal(rec2List.data.schedules.length, 0);
  const rec2Resched = h.callAction('tracker.schedule.reschedule', {
    token: h.tokens.rec2,
    scheduleId,
    roundName: 'Screening',
    roundNumber: 1,
    startTimeIso: '2027-03-02T09:00:00.000Z',
    endTimeIso: '2027-03-02T10:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Priya',
    interviewerEmail: 'priya@company.com',
  });
  assert.equal(rec2Resched.success, false);
  assert.equal(rec2Resched.code, 'FORBIDDEN');

  const adminList = h.callAction('tracker.schedule.list', { token: h.tokens.admin });
  assert.equal(adminList.data.schedules.length, 1);

  // Recruiter 1 reschedules -> SEQUENCE increments to 1
  const resched = h.callAction('tracker.schedule.reschedule', {
    token: h.tokens.rec1,
    scheduleId,
    roundName: 'Technical Round 1',
    roundNumber: 2,
    startTimeIso: '2027-03-02T12:00:00.000Z',
    endTimeIso: '2027-03-02T13:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Priya',
    interviewerEmail: 'priya@company.com',
  });
  assert.equal(resched.success, true);
  assert.equal(resched.data.schedule.scheduleStatus, 'Rescheduled');
  assert.equal(resched.data.schedule.icsSequence, 1);

  // Cancel sends METHOD:CANCEL
  const cancelled = h.callAction('tracker.schedule.cancel', {
    token: h.tokens.rec1,
    scheduleId,
    reason: 'Panelist unavailable',
  });
  assert.equal(cancelled.success, true);
  assert.equal(cancelled.data.schedule.scheduleStatus, 'Cancelled');
  const cancelEmail = h.sentEmails[h.sentEmails.length - 1];
  assert.ok(cancelEmail.icsContent?.includes('METHOD:CANCEL'));
});

test('Follow-up deduplication, WhatsApp consent, and direct Email/WhatsApp follow-up messages', () => {
  const h = createInterviewAutomationHarness();

  // Automated scheduler runs twice for Profile Submission — only sends ONCE (strict triggerKey dedupe)
  const run1 = h.callAction('tracker.followup.runScheduler', { token: h.tokens.admin });
  assert.equal(run1.success, true);
  assert.equal(run1.data.dispatched, 2); // SUB-1 and SUB-2

  const run2 = h.callAction('tracker.followup.runScheduler', { token: h.tokens.admin });
  assert.equal(run2.success, true);
  assert.equal(run2.data.dispatched, 0); // Deduplicated!

  // Manual WhatsApp fails cleanly until WhatsApp consent is granted
  const noWaConsent = h.callAction('tracker.followup.sendManual', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    channel: 'whatsapp',
    message: 'Reminder for your interview.',
  });
  assert.equal(noWaConsent.success, false);
  assert.equal(noWaConsent.code, 'CONSENT_REQUIRED');

  // Grant WhatsApp consent and send -> hits Meta Graph API and logs sent
  const consentRes = h.callAction('tracker.followup.setConsent', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    emailConsent: true,
    whatsappConsent: true,
  });
  assert.equal(consentRes.data.consent.whatsappConsent, true);

  const waSent = h.callAction('tracker.followup.sendManual', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    channel: 'whatsapp',
    message: 'Hi Aarav, please join on time.',
  });
  assert.equal(waSent.success, true);
  assert.equal(waSent.data.log.deliveryStatus, 'sent');
  assert.ok(h.fetchCalls.some((c) => c.url.includes('graph.facebook.com/v21.0/123456789/messages')));

  // Removed tracker.chatbot.* actions return UNKNOWN_ACTION cleanly
  const removedChatbot = h.callAction('tracker.chatbot.ask', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    question: 'Hello?',
  });
  assert.equal(removedChatbot.success, false);
  assert.equal(removedChatbot.code, 'UNKNOWN_ACTION');
});

test('fetchFollowupOverview and fetchCalendarStatus route directly to Apps Script without /api/* Express calls', async () => {
  const origFetch = globalThis.fetch;
  const seenUrls: string[] = [];

  try {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(url);
      const body = JSON.parse(String(init?.body || '{}')) as { action?: string; token?: string };
      assert.ok(url.includes('script.google.com'));

      if (body.action === 'tracker.followup.overview' && body.token === 'missing-module') {
        return new Response(
          JSON.stringify({
            success: false,
            code: 'UNKNOWN_ACTION',
            message: 'Unsupported tracker action: tracker.followup.overview',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (body.action === 'tracker.calendar.getStatus' && body.token === 'expired-tok') {
        return new Response(
          JSON.stringify({ success: false, code: 'UNAUTHORIZED', message: 'Session expired.' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            connection: null,
            connections: [],
            capabilities: {
              googleConfigured: true,
              microsoftConfigured: false,
              whatsappConfigured: false,
              geminiConfigured: false,
            },
            emailInvitesSupported: true,
            loginEmail: 'rec1@outlook.com',
            rules: [{ ruleId: 'RULE-PROFILE-SUB', stage: 'Profile Submission', delayMinutes: 0, channel: 'email', enabled: true, subjectTemplate: 'S', templateText: 'T', updatedAt: '', updatedBy: 'System' }],
            consents: [],
            conversations: [],
            logs: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const overview = await fetchFollowupOverview('tok-session-123');
    assert.equal(overview.rules.length, 1);
    assert.equal(overview.rules[0].ruleId, 'RULE-PROFILE-SUB');

    const calStatus = await fetchCalendarStatus('tok-cal');
    assert.equal(calStatus.emailInvitesSupported, true);
    assert.equal(calStatus.capabilities.googleConfigured, true);

    await assert.rejects(
      () => fetchCalendarStatus('expired-tok'),
      (err: unknown) => err instanceof TrackerApiError && err.code === 'UNAUTHORIZED'
    );

    await assert.rejects(
      () => fetchFollowupOverview('missing-module'),
      (err: unknown) => err instanceof TrackerApiError && err.code === 'MODULE_NOT_DEPLOYED'
    );

    assert.equal(seenUrls.some((u) => u.startsWith('/api/')), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Automatic Google Meet works across SUPER_ADMIN, MANAGER, and RECRUITER with per-user OAuth, tenant isolation, and safe cross-user reschedule/cancel', () => {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  const gcalRequests: Array<{ method: string; url: string; auth: string; body: any }> = [];
  let meetCounter = 0;

  scriptProps.set('AUTH_HMAC_SECRET', 'test-hmac-secret-multi-role-meet');
  scriptProps.set('PHASE2_MIGRATION_COMPLETE', 'true');
  scriptProps.set('SUPER_ADMIN_EMAIL', 'sa@credence.com');
  scriptProps.set('SUPER_ADMIN_USER_ID', 'SA-1');
  scriptProps.set('SUPER_ADMIN_BOOTSTRAP_STATE', JSON.stringify({ consumed: true, email: 'sa@credence.com', userId: 'SA-1' }));
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_ID', 'g-client-id');
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_SECRET', 'g-client-secret');
  scriptProps.set('MICROSOFT_OAUTH_CLIENT_ID', 'm-client-id');
  scriptProps.set('MICROSOFT_OAUTH_CLIENT_SECRET', 'm-client-secret');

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
            for (let c = 0; c < numCols; c++) data[targetRow][col - 1 + c] = vals[r][c];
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
      appendRow: (row: any[]) => getRows().push([...row]),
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
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, flush: () => undefined },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _content: txt,
        setMimeType: function () { return this; },
        getContent: function () { return this._content; },
      }),
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => scriptCache.get(k) ?? null,
        put: (k: string, v: string) => scriptCache.set(k, v),
        remove: (k: string) => scriptCache.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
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
      base64DecodeWebSafe: (b64: string) =>
        Array.from(Buffer.from(String(b64).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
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
        const icsAtt = Array.isArray(opts.attachments) ? opts.attachments[0] : null;
        sentEmails.push({
          to: opts.to,
          subject: opts.subject,
          body: opts.body,
          htmlBody: opts.htmlBody,
          icsContent: icsAtt ? icsAtt._content : undefined,
        });
      },
    },
    UrlFetchApp: {
      fetch: (url: string, opts: any) => {
        const method = String(opts?.method || 'get').toUpperCase();
        const auth = String(opts?.headers?.Authorization || '');
        const parsedBody = opts?.payload ? JSON.parse(opts.payload) : null;
        if (url.includes('googleapis.com/calendar/v3/freeBusy')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ calendars: { primary: { busy: [] } } }),
          };
        }
        if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
          gcalRequests.push({ method, url, auth, body: parsedBody });
          if (method === 'DELETE') return { getResponseCode: () => 204, getContentText: () => '' };
          meetCounter += 1;
          const id = method === 'PATCH'
            ? decodeURIComponent(url.split('/events/')[1].split('?')[0])
            : `gcal-role-evt-${meetCounter}`;
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              id,
              htmlLink: `https://calendar.google.com/event?eid=${id}`,
              hangoutLink: `https://meet.google.com/aaa-bbb${meetCounter}-ccc`,
            }),
          };
        }
        if (url.includes('graph.microsoft.com/v1.0/me/events')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              id: 'ms-role-evt-1',
              webLink: 'https://outlook.office.com/calendar/item/role-1',
              onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/role-1' },
            }),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '{}' };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.tracker.gs'), 'utf8'), sandbox, { filename: 'Code.tracker.gs' });
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.profileSubmissions.gs'), 'utf8'), sandbox, { filename: 'Code.profileSubmissions.gs' });
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.interviewAutomation.gs'), 'utf8'), sandbox, { filename: 'Code.interviewAutomation.gs' });

  const now = '2026-12-01T00:00:00.000Z';
  const compSheet = sandbox.ensureTrackerSheet_(ss, 'Tracker_Companies', sandbox.TRACKER_HEADERS.COMPANIES);
  compSheet.appendRow(['PLATFORM', 'Credence Platform', 'Active', 'sa@credence.com', 'credence.com', '', now, now, 'SYSTEM']);
  compSheet.appendRow(['COMP-A', 'Alpha Corp', 'Active', 'mgr.a@alpha.com', 'alpha.com', '', now, now, 'SA-1']);
  compSheet.appendRow(['COMP-B', 'Beta Corp', 'Active', 'admin.b@beta.com', 'beta.com', '', now, now, 'SA-1']);

  const usersSheet = sandbox.ensureTrackerSheet_(ss, 'Tracker_Users', sandbox.TRACKER_HEADERS.USERS);
  usersSheet.appendRow(['SA-1', 'Super Admin', 'sa@credence.com', 'SUPER_ADMIN', 'Active', now, 'PLATFORM', '', now, 'SYSTEM']);
  usersSheet.appendRow(['MGR-A', 'Alpha Manager', 'mgr.a@alpha.com', 'MANAGER', 'Active', now, 'COMP-A', '', now, 'SA-1']);
  usersSheet.appendRow(['ADM-B', 'Beta Admin', 'admin.b@beta.com', 'Admin', 'Active', now, 'COMP-B', '', now, 'SA-1']);
  usersSheet.appendRow(['REC-A1', 'Recruiter A1', 'rec.a1@alpha.com', 'RECRUITER', 'Active', now, 'COMP-A', 'MGR-A', now, 'MGR-A']);
  usersSheet.appendRow(['REC-A2', 'Recruiter A2', 'rec.a2@alpha.com', 'Recruiter', 'Active', now, 'COMP-A', 'MGR-A', now, 'MGR-A']);

  const reqSheet = sandbox.ensureTrackerSheet_(ss, 'Requirements', sandbox.TRACKER_HEADERS.REQUIREMENTS);
  reqSheet.appendRow(['REQ-A', 'Backend Lead', 'Eng', 'Remote', 1, 'REC-A1,REC-A2', 'High', 'Open', now, now, 'Alpha Corp', '6 yrs', 'Node', '', 'Manual', 'COMP-A']);
  reqSheet.appendRow(['REQ-B', 'Data Engineer', 'Data', 'Pune', 1, '', 'High', 'Open', now, now, 'Beta Corp', '5 yrs', 'SQL', '', 'Manual', 'COMP-B']);

  const profSheet = sandbox.ensureTrackerSheet_(ss, 'Profile_Submissions', sandbox.PROFILE_HEADERS.SUBMISSIONS);
  profSheet.appendRow(['SUB-A1', 'REQ-A', 'REC-A1', 'Kiran Rao', '9000000001', 'kiran@example.com', '6 yrs', 'X', '15', '20', '30d', '', '', '', '', 'Shortlisted', 'Pending', 'Pending', 'Pending', '', '', now, now, 'Recruiter A1', 'Remote', 'COMP-A']);
  profSheet.appendRow(['SUB-A2', 'REQ-A', 'REC-A2', 'Mira Sen', '9000000002', 'mira@example.com', '5 yrs', 'Y', '14', '18', '15d', '', '', '', '', 'Shortlisted', 'Pending', 'Pending', 'Pending', '', '', now, now, 'Recruiter A2', 'Remote', 'COMP-A']);
  profSheet.appendRow(['SUB-B1', 'REQ-B', 'ADM-B', 'Rohan Das', '9000000003', 'rohan@example.com', '7 yrs', 'Z', '18', '24', '30d', '', '', '', '', 'Shortlisted', 'Pending', 'Pending', 'Pending', '', '', now, now, 'Beta Admin', 'Pune', 'COMP-B']);

  const secret = sandbox.getAuthHmacSecret_();
  const tok = {
    sa: sandbox.mintSessionToken_({ userId: 'SA-1', email: 'sa@credence.com', role: 'SUPER_ADMIN', companyId: 'PLATFORM' }, secret).token,
    mgrA: sandbox.mintSessionToken_({ userId: 'MGR-A', email: 'mgr.a@alpha.com', role: 'MANAGER', companyId: 'COMP-A' }, secret).token,
    admB: sandbox.mintSessionToken_({ userId: 'ADM-B', email: 'admin.b@beta.com', role: 'Admin', companyId: 'COMP-B' }, secret).token,
    recA1: sandbox.mintSessionToken_({ userId: 'REC-A1', email: 'rec.a1@alpha.com', role: 'RECRUITER', companyId: 'COMP-A' }, secret).token,
    recA2: sandbox.mintSessionToken_({ userId: 'REC-A2', email: 'rec.a2@alpha.com', role: 'Recruiter', companyId: 'COMP-A' }, secret).token,
  };

  const call = (action: string, payload: Record<string, unknown>) =>
    JSON.parse(sandbox.dispatchTrackerAction_({ action, ...payload }).getContent());

  // 1. Each role connects its own Google Calendar independently
  const saConnRes = call('tracker.calendar.saveConnection', {
    token: tok.sa, provider: 'google', accountEmail: 'sa.cal@gmail.com', accessToken: 'tok-sa-g', refreshToken: 'ref-sa', expiresIn: 3600,
  });
  assert.equal(saConnRes.success, true, JSON.stringify(saConnRes));
  assert.equal(call('tracker.calendar.saveConnection', {
    token: tok.mgrA, provider: 'google', accountEmail: 'mgr.a.cal@gmail.com', accessToken: 'tok-mgr-g', refreshToken: 'ref-mgr', expiresIn: 3600,
  }).success, true);
  assert.equal(call('tracker.calendar.saveConnection', {
    token: tok.recA1, provider: 'google', accountEmail: 'rec.a1.cal@gmail.com', accessToken: 'tok-rec1-g', refreshToken: 'ref-rec1', expiresIn: 3600,
  }).success, true);
  assert.equal(call('tracker.calendar.saveConnection', {
    token: tok.admB, provider: 'microsoft', accountEmail: 'admin.b@outlook.com', accessToken: 'tok-admb-ms', refreshToken: 'ref-admb', expiresIn: 3600,
  }).success, true);

  // Verify per-user Script Properties & companyId persisted in Calendar_Connections_Meta
  assert.ok(scriptProps.get('CAL_TOKEN_SA-1')?.includes('tok-sa-g'));
  assert.ok(scriptProps.get('CAL_TOKEN_MGR-A')?.includes('tok-mgr-g'));
  assert.ok(scriptProps.get('CAL_TOKEN_REC-A1')?.includes('tok-rec1-g'));
  assert.equal(scriptProps.get('CAL_TOKEN_REC-A2'), undefined);
  const metaRows = sheets.get('Calendar_Connections_Meta') || [];
  assert.equal(JSON.stringify(metaRows).includes('tok-sa-g'), false);
  const saMeta = metaRows.find((r) => r[1] === 'SA-1');
  const mgrMeta = metaRows.find((r) => r[1] === 'MGR-A');
  const recMeta = metaRows.find((r) => r[1] === 'REC-A1');
  assert.equal(saMeta?.[11], 'PLATFORM');
  assert.equal(mgrMeta?.[11], 'COMP-A');
  assert.equal(recMeta?.[11], 'COMP-A');

  // 2. RECRUITER (uppercase role) schedules own candidate -> Google Meet + email + .ics
  const rSched = call('tracker.schedule.create', {
    token: tok.recA1,
    submissionId: 'SUB-A1',
    roundName: 'Screening',
    roundNumber: 1,
    startTimeIso: '2027-04-01T09:00:00.000Z',
    endTimeIso: '2027-04-01T09:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel One',
    interviewerEmail: 'panel1@alpha.com',
  });
  assert.equal(rSched.success, true);
  assert.equal(rSched.data.schedule.meetingProvider, 'google_meet');
  assert.equal(rSched.data.schedule.organizerEmail, 'rec.a1.cal@gmail.com');
  const rEmail = [...sentEmails].reverse().find((e) => e.icsContent && e.to.includes('kiran@example.com'));
  assert.ok(rEmail);
  assert.ok(rEmail.body.includes(rSched.data.schedule.meetUrl));
  assert.ok(rEmail.icsContent?.includes(rSched.data.schedule.meetUrl));
  assert.equal(gcalRequests[gcalRequests.length - 1].auth, 'Bearer tok-rec1-g');
  assert.equal(gcalRequests[gcalRequests.length - 1].body.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');

  // RECRUITER cannot schedule another recruiter's candidate
  const rForbidden = call('tracker.schedule.create', {
    token: tok.recA1,
    submissionId: 'SUB-A2',
    roundName: 'Screening',
    roundNumber: 1,
    startTimeIso: '2027-04-01T11:00:00.000Z',
    endTimeIso: '2027-04-01T11:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel One',
    interviewerEmail: 'panel1@alpha.com',
  });
  assert.equal(rForbidden.success, false);
  assert.equal(rForbidden.code, 'FORBIDDEN');

  // 3. MANAGER (COMP-A) reschedules REC-A1's Google-booked interview using MANAGER's own Google account
  // Must POST a NEW event on MGR-A's calendar instead of PATCHing REC-A1's externalEventId
  const beforeReschedCalls = gcalRequests.length;
  const mResched = call('tracker.schedule.reschedule', {
    token: tok.mgrA,
    scheduleId: rSched.data.schedule.scheduleId,
    roundName: 'Technical Round 1',
    roundNumber: 2,
    startTimeIso: '2027-04-02T10:00:00.000Z',
    endTimeIso: '2027-04-02T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Lead',
    interviewerEmail: 'lead@alpha.com',
  });
  assert.equal(mResched.success, true);
  assert.equal(gcalRequests.length, beforeReschedCalls + 1);
  assert.equal(gcalRequests[gcalRequests.length - 1].method, 'POST');
  assert.equal(gcalRequests[gcalRequests.length - 1].auth, 'Bearer tok-mgr-g');
  assert.notEqual(mResched.data.schedule.externalEventId, rSched.data.schedule.externalEventId);
  assert.notEqual(mResched.data.schedule.meetUrl, rSched.data.schedule.meetUrl);
  assert.equal(mResched.data.schedule.organizerEmail, 'mgr.a.cal@gmail.com');

  // Organizer conflict check warns MGR-A on overlapping slot even though recruiterId is REC-A1
  const mgrConflict = call('tracker.calendar.checkAvailability', {
    token: tok.mgrA,
    startTimeIso: '2027-04-02T10:15:00.000Z',
    endTimeIso: '2027-04-02T11:00:00.000Z',
    timezone: 'UTC',
  });
  assert.equal(mgrConflict.data.available, false);
  assert.ok(mgrConflict.data.internalConflicts.some((c: any) => c.scheduleId === rSched.data.schedule.scheduleId));

  // MANAGER (COMP-A) cannot schedule for COMP-B
  const mCrossTenant = call('tracker.schedule.create', {
    token: tok.mgrA,
    submissionId: 'SUB-B1',
    roundName: 'Screening',
    roundNumber: 1,
    startTimeIso: '2027-04-03T10:00:00.000Z',
    endTimeIso: '2027-04-03T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Beta Lead',
    interviewerEmail: 'lead@beta.com',
  });
  assert.equal(mCrossTenant.success, false);
  assert.equal(mCrossTenant.code, 'FORBIDDEN');

  // 4. SUPER_ADMIN (PLATFORM) schedules across companies using own Google Calendar
  const saSched = call('tracker.schedule.create', {
    token: tok.sa,
    submissionId: 'SUB-B1',
    roundName: 'Executive Final',
    roundNumber: 3,
    startTimeIso: '2027-04-04T14:00:00.000Z',
    endTimeIso: '2027-04-04T14:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'VP Data',
    interviewerEmail: 'vp@beta.com',
  });
  assert.equal(saSched.success, true);
  assert.equal(saSched.data.schedule.meetingProvider, 'google_meet');
  assert.equal(saSched.data.schedule.organizerEmail, 'sa.cal@gmail.com');
  assert.equal(saSched.data.schedule.companyId, 'COMP-B');
  assert.equal(gcalRequests[gcalRequests.length - 1].auth, 'Bearer tok-sa-g');

  // 5. Cross-user cancel skips remote DELETE on wrong calendar while cancelling in TA360 + sending METHOD:CANCEL
  const callsBeforeCrossCancel = gcalRequests.length;
  const saCancelMgr = call('tracker.schedule.cancel', {
    token: tok.sa,
    scheduleId: mResched.data.schedule.scheduleId,
    reason: 'Rescheduled offline',
  });
  assert.equal(saCancelMgr.success, true);
  assert.equal(saCancelMgr.data.schedule.scheduleStatus, 'Cancelled');
  assert.equal(gcalRequests.length, callsBeforeCrossCancel);
  const cancelIcs = [...sentEmails].reverse().find((e) => e.icsContent?.includes('METHOD:CANCEL'));
  assert.ok(cancelIcs);

  // Owner (SA-1) cancelling own Google-booked event DOES send DELETE
  const saCancelOwn = call('tracker.schedule.cancel', {
    token: tok.sa,
    scheduleId: saSched.data.schedule.scheduleId,
    reason: 'Role closed',
  });
  assert.equal(saCancelOwn.success, true);
  assert.equal(gcalRequests[gcalRequests.length - 1].method, 'DELETE');
  assert.equal(gcalRequests[gcalRequests.length - 1].auth, 'Bearer tok-sa-g');

  // 6. Microsoft Teams (ADM-B) and .ics fallback (REC-A2 with no connected calendar) remain intact
  const msSched = call('tracker.schedule.create', {
    token: tok.admB,
    submissionId: 'SUB-B1',
    roundName: 'Teams Round',
    roundNumber: 1,
    startTimeIso: '2027-04-05T10:00:00.000Z',
    endTimeIso: '2027-04-05T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Beta Eng',
    interviewerEmail: 'eng@beta.com',
  });
  assert.equal(msSched.success, true);
  assert.equal(msSched.data.schedule.meetingProvider, 'microsoft_teams');

  const masterFallbackSched = call('tracker.schedule.create', {
    token: tok.recA2,
    submissionId: 'SUB-A2',
    roundName: 'Phone Screen',
    roundNumber: 1,
    startTimeIso: '2027-04-06T10:00:00.000Z',
    endTimeIso: '2027-04-06T10:30:00.000Z',
    timezone: 'UTC',
    interviewerName: 'HR Team',
    interviewerEmail: 'hr@alpha.com',
  });
  assert.equal(masterFallbackSched.success, true);
  assert.equal(masterFallbackSched.data.schedule.calendarProvider, 'google');
  assert.equal(masterFallbackSched.data.schedule.meetingProvider, 'google_meet');
  assert.equal(masterFallbackSched.data.schedule.meetStatus, 'ready');
  assert.equal(gcalRequests[gcalRequests.length - 1].auth, 'Bearer tok-sa-g');
  assert.ok(gcalRequests[gcalRequests.length - 1].url.includes('conferenceDataVersion=1'));
  const masterFallbackEmail = [...sentEmails].reverse().find((e) => e.icsContent && e.to.includes('mira@example.com'));
  assert.ok(masterFallbackEmail?.body.includes(masterFallbackSched.data.schedule.meetUrl));
  assert.ok(masterFallbackEmail?.icsContent?.includes(masterFallbackSched.data.schedule.meetUrl));
  assert.ok(masterFallbackEmail?.icsContent?.includes('METHOD:REQUEST'));

  // External tenant sees masterCalendarAvailable=true with masked email
  const recA2CalStatus = call('tracker.calendar.getStatus', { token: tok.recA2 });
  assert.equal(recA2CalStatus.success, true);
  assert.equal(recA2CalStatus.data.masterCalendarAvailable, true);
  assert.equal(recA2CalStatus.data.effectiveCalendarProvider, 'google');
  assert.equal(recA2CalStatus.data.effectiveCalendarLabel, 'Connected Master Google Calendar');
  assert.equal(JSON.stringify(recA2CalStatus.data).includes('sa.cal@gmail.com'), false);
});

test('Interview Automation works without PHASE2_MIGRATION_COMPLETE, polls pending Meet, handles API failures honestly, and never invents fake URLs', () => {
  const sheets = new Map<string, any[][]>();
  const tenantSheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const scriptCache = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  let gcalMode: 'ok' | 'pending_then_ready' | 'pending_forever' | 'failure_status' | 'http_500' = 'ok';
  let getPollCount = 0;

  // Deliberately DO NOT set PHASE2_MIGRATION_COMPLETE
  scriptProps.set('AUTH_HMAC_SECRET', 'test-hmac-secret-meet-edge-cases');
  scriptProps.set('SUPER_ADMIN_EMAIL', 'sa@credence.com');
  scriptProps.set('SUPER_ADMIN_USER_ID', 'SA-1');
  scriptProps.set('SUPER_ADMIN_BOOTSTRAP_STATE', JSON.stringify({ consumed: true, email: 'sa@credence.com', userId: 'SA-1' }));
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_ID', 'g-client-id');
  scriptProps.set('GOOGLE_CALENDAR_CLIENT_SECRET', 'g-client-secret');

  function createSpreadsheetMock(store: Map<string, any[][]>, id: string) {
    function makeSheet(name: string) {
      if (!store.has(name)) store.set(name, []);
      const getRows = () => store.get(name)!;
      return {
        getName: () => name,
        getDataRange: () => ({ getValues: () => getRows().map((r) => [...r]) }),
        getRange: (row: number, col: number, numRows: number, numCols: number) => ({
          setValues: (vals: any[][]) => {
            const data = getRows();
            for (let r = 0; r < numRows; r++) {
              const targetRow = row - 1 + r;
              while (data.length <= targetRow) data.push([]);
              for (let c = 0; c < numCols; c++) data[targetRow][col - 1 + c] = vals[r][c];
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
        appendRow: (row: any[]) => getRows().push([...row]),
        setFrozenRows: () => undefined,
        getLastRow: () => getRows().length,
        getLastColumn: () => (getRows()[0] ? getRows()[0].length : 0),
      };
    }
    return {
      getId: () => id,
      getSheetByName: (name: string) => (store.has(name) ? makeSheet(name) : null),
      insertSheet: (name: string) => {
        store.set(name, []);
        return makeSheet(name);
      },
    };
  }

  const masterSs = createSpreadsheetMock(sheets, 'SS-MASTER');
  const clientSs = createSpreadsheetMock(tenantSheets, 'SS-COMP-B');

  const sandbox: Record<string, any> = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => masterSs,
      openById: (id: string) => (id === 'SS-COMP-B' ? clientSs : masterSs),
      flush: () => undefined,
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt: string) => ({
        _content: txt,
        setMimeType: function () { return this; },
        getContent: function () { return this._content; },
      }),
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => scriptCache.get(k) ?? null,
        put: (k: string, v: string) => scriptCache.set(k, v),
        remove: (k: string) => scriptCache.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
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
      base64DecodeWebSafe: (b64: string) =>
        Array.from(Buffer.from(String(b64).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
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
        const icsAtt = Array.isArray(opts.attachments) ? opts.attachments[0] : null;
        sentEmails.push({
          to: opts.to,
          subject: opts.subject,
          body: opts.body,
          htmlBody: opts.htmlBody,
          icsContent: icsAtt ? icsAtt._content : undefined,
        });
      },
    },
    UrlFetchApp: {
      fetch: (url: string, opts: any) => {
        const method = String(opts?.method || 'get').toUpperCase();
        if (url.includes('googleapis.com/calendar/v3/freeBusy')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ calendars: { primary: { busy: [] } } }),
          };
        }
        if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
          if (method === 'GET') {
            getPollCount += 1;
            if (gcalMode === 'pending_then_ready') {
              return {
                getResponseCode: () => 200,
                getContentText: () => JSON.stringify({
                  id: 'evt-poll-ok',
                  htmlLink: 'https://calendar.google.com/event?eid=poll-ok',
                  conferenceData: {
                    createStatus: { statusCode: 'success' },
                    entryPoints: [
                      { entryPointType: 'video', uri: 'https://meet.google.com/pol-led1-xyz' },
                    ],
                  },
                }),
              };
            }
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify({
                id: 'evt-poll-still',
                conferenceData: { createStatus: { statusCode: 'pending' } },
              }),
            };
          }
          if (gcalMode === 'http_500') {
            return { getResponseCode: () => 500, getContentText: () => 'Internal backend failure' };
          }
          if (gcalMode === 'pending_then_ready' || gcalMode === 'pending_forever') {
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify({
                id: gcalMode === 'pending_then_ready' ? 'evt-poll-ok' : 'evt-poll-still',
                htmlLink: 'https://calendar.google.com/event?eid=pending',
                conferenceData: { createStatus: { statusCode: 'pending' } },
              }),
            };
          }
          if (gcalMode === 'failure_status') {
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify({
                id: 'evt-fail',
                htmlLink: 'https://calendar.google.com/event?eid=fail',
                conferenceData: {
                  createStatus: { statusCode: 'failure' },
                  entryPoints: [{ entryPointType: 'more', uri: 'https://tel.meet/not-a-video' }],
                },
              }),
            };
          }
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              id: 'evt-tenant-1',
              htmlLink: 'https://calendar.google.com/event?eid=tenant1',
              hangoutLink: 'https://meet.google.com/xyz-uvwx-rst',
            }),
          };
        }
        return { getResponseCode: () => 404, getContentText: () => '{}' };
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.tracker.gs'), 'utf8'), sandbox, { filename: 'Code.tracker.gs' });
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.profileSubmissions.gs'), 'utf8'), sandbox, { filename: 'Code.profileSubmissions.gs' });
  vm.runInContext(fs.readFileSync(path.resolve('docs/Code.interviewAutomation.gs'), 'utf8'), sandbox, { filename: 'Code.interviewAutomation.gs' });

  const now = '2026-12-01T00:00:00.000Z';
  const compSheet = sandbox.ensureTrackerSheet_(masterSs, 'Tracker_Companies', sandbox.TRACKER_HEADERS.COMPANIES);
  compSheet.appendRow(['PLATFORM', 'Credence Platform', 'Active', 'sa@credence.com', 'credence.com', '', now, now, 'SYSTEM']);
  compSheet.appendRow(['COMP-B', 'Beta Client', 'Active', 'admin@beta.com', 'beta.com', '', now, now, 'SA-1']);

  const wsSheet = sandbox.ensureTrackerSheet_(masterSs, 'Tracker_Client_Workspaces', sandbox.TRACKER_HEADERS.CLIENT_WORKSPACES);
  wsSheet.appendRow(['COMP-B', 'Beta Client', 'Provisioned', 'FOLDER-B', 'SS-COMP-B', 'RESUMES-B', 'OFFERS-B', 'DOCS-B', 'BACKUPS-B', '', '', '', '', '', now, 'SA-1']);

  const usersSheet = sandbox.ensureTrackerSheet_(masterSs, 'Tracker_Users', sandbox.TRACKER_HEADERS.USERS);
  usersSheet.appendRow(['SA-1', 'Super Admin', 'sa@credence.com', 'SUPER_ADMIN', 'Active', now, 'PLATFORM', '', now, 'SYSTEM']);
  usersSheet.appendRow(['ADM-B', 'Beta Admin', 'admin@beta.com', 'Admin', 'Active', now, 'COMP-B', '', now, 'SA-1']);

  // Seed requirement & candidate strictly inside COMP-B's dedicated spreadsheet
  const reqSheetB = sandbox.ensureTrackerSheet_(clientSs, 'Requirements', sandbox.TRACKER_HEADERS.REQUIREMENTS);
  reqSheetB.appendRow(['REQ-B1', 'Cloud Architect', 'Eng', 'Remote', 1, '', 'High', 'Open', now, now, 'Beta Client', '8 yrs', 'GCP', '', 'Manual', 'COMP-B']);
  const profSheetB = sandbox.ensureTrackerSheet_(clientSs, 'Profile_Submissions', sandbox.PROFILE_HEADERS.SUBMISSIONS);
  profSheetB.appendRow(['SUB-B1', 'REQ-B1', 'ADM-B', 'Sana Khan', '9000000010', 'sana@candidate.com', '8 yrs', 'X', '20', '28', '30d', '', '', '', '', 'Shortlisted', 'Pending', 'Pending', 'Pending', '', '', now, now, 'Beta Admin', 'Remote', 'COMP-B']);

  const secret = sandbox.getAuthHmacSecret_();
  const saTok = sandbox.mintSessionToken_({ userId: 'SA-1', email: 'sa@credence.com', role: 'SUPER_ADMIN', companyId: 'PLATFORM' }, secret).token;
  const admBTok = sandbox.mintSessionToken_({ userId: 'ADM-B', email: 'admin@beta.com', role: 'Admin', companyId: 'COMP-B' }, secret).token;
  const call = (action: string, payload: Record<string, unknown>) =>
    JSON.parse(sandbox.dispatchTrackerAction_({ action, ...payload }).getContent());

  // SUPER_ADMIN connects Google Calendar on master spreadsheet
  assert.equal(call('tracker.calendar.saveConnection', {
    token: saTok, provider: 'google', accountEmail: 'sa@gmail.com', accessToken: 'tok-sa', refreshToken: 'ref-sa', expiresIn: 3600,
  }).success, true);

  // 1. Works WITHOUT PHASE2_MIGRATION_COMPLETE across separate client spreadsheet using master Google Calendar
  const created = call('tracker.schedule.create', {
    token: saTok,
    companyId: 'COMP-B',
    submissionId: 'SUB-B1',
    roundName: 'Architecture Round',
    roundNumber: 1,
    startTimeIso: '2027-05-01T10:00:00.000Z',
    endTimeIso: '2027-05-01T11:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Lead',
    interviewerEmail: 'panel@beta.com',
  });
  assert.equal(created.success, true, JSON.stringify(created));
  assert.equal(created.data.meetStatus, 'ready');
  assert.equal(created.data.schedule.meetUrl, 'https://meet.google.com/xyz-uvwx-rst');
  assert.equal(created.data.schedule.meetingProvider, 'google_meet');

  // Identical Meet link in email to BOTH candidate and interviewer
  const inv = sentEmails[sentEmails.length - 1];
  assert.ok(inv.to.includes('sana@candidate.com'));
  assert.ok(inv.to.includes('panel@beta.com'));
  assert.ok(inv.body.includes('https://meet.google.com/xyz-uvwx-rst'));
  assert.ok(inv.htmlBody?.includes('href="https://meet.google.com/xyz-uvwx-rst"'));
  assert.ok(inv.icsContent?.includes('https://meet.google.com/xyz-uvwx-rst'));

  // Persists after reload for both SUPER_ADMIN and COMP-B Admin (and blocks unauthorized cross-tenant companyId)
  const listB = call('tracker.schedule.list', { token: admBTok });
  assert.equal(listB.success, true);
  assert.equal(listB.data.schedules.length, 1);
  assert.equal(listB.data.schedules[0].meetUrl, 'https://meet.google.com/xyz-uvwx-rst');
  assert.equal(listB.data.schedules[0].meetStatus, 'ready');
  assert.equal(call('tracker.schedule.list', { token: admBTok, companyId: 'COMP-DEFAULT' }).code, 'FORBIDDEN');

  // 2. Pending conference creation polls once and resolves real link
  gcalMode = 'pending_then_ready';
  const polled = call('tracker.schedule.create', {
    token: saTok,
    companyId: 'COMP-B',
    submissionId: 'SUB-B1',
    roundName: 'Poll Round',
    roundNumber: 2,
    startTimeIso: '2027-05-02T10:00:00.000Z',
    endTimeIso: '2027-05-02T11:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Two',
    interviewerEmail: 'panel2@beta.com',
  });
  assert.equal(polled.success, true);
  assert.equal(getPollCount, 1);
  assert.equal(polled.data.meetStatus, 'ready');
  assert.equal(polled.data.schedule.meetUrl, 'https://meet.google.com/pol-led1-xyz');

  // 3. Still pending returns meetStatus='pending' and empty meetUrl (never fake!)
  gcalMode = 'pending_forever';
  const pending = call('tracker.schedule.create', {
    token: saTok,
    companyId: 'COMP-B',
    submissionId: 'SUB-B1',
    roundName: 'Pending Round',
    roundNumber: 3,
    startTimeIso: '2027-05-03T10:00:00.000Z',
    endTimeIso: '2027-05-03T11:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Three',
    interviewerEmail: 'panel3@beta.com',
  });
  assert.equal(pending.success, true);
  assert.equal(pending.data.meetStatus, 'pending');
  assert.equal(pending.data.schedule.meetUrl, '');
  assert.equal(pending.data.schedule.meetingProvider, 'google_meet_pending');
  assert.ok(sentEmails[sentEmails.length - 1].body.includes('pending'));
  assert.equal(sentEmails[sentEmails.length - 1].body.includes('meet.google.com/'), false);

  // 4. Conference failure status ignores non-video 'more' entryPoint and reports failed honestly
  gcalMode = 'failure_status';
  const failStatus = call('tracker.schedule.create', {
    token: saTok,
    companyId: 'COMP-B',
    submissionId: 'SUB-B1',
    roundName: 'Fail Status Round',
    roundNumber: 4,
    startTimeIso: '2027-05-04T10:00:00.000Z',
    endTimeIso: '2027-05-04T11:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Four',
    interviewerEmail: 'panel4@beta.com',
  });
  assert.equal(failStatus.success, true);
  assert.equal(failStatus.data.meetStatus, 'failed');
  assert.equal(failStatus.data.schedule.meetUrl, '');
  assert.equal(failStatus.data.schedule.meetingProvider, 'google_meet_failed');

  // 5. HTTP 500 from Google Calendar API reports failed honestly with no fake Meet link
  gcalMode = 'http_500';
  const httpFail = call('tracker.schedule.create', {
    token: saTok,
    companyId: 'COMP-B',
    submissionId: 'SUB-B1',
    roundName: 'API Fail Round',
    roundNumber: 5,
    startTimeIso: '2027-05-05T10:00:00.000Z',
    endTimeIso: '2027-05-05T11:00:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Five',
    interviewerEmail: 'panel5@beta.com',
  });
  assert.equal(httpFail.success, true);
  assert.equal(httpFail.data.meetStatus, 'failed');
  assert.equal(httpFail.data.schedule.meetUrl, '');
  assert.equal(httpFail.data.schedule.meetingProvider, 'google_meet_failed');
  assert.ok(httpFail.data.meetError.includes('500'));

  // 6. Frontend safe URL helper rejects javascript:/data: schemes and derives pending/failed states accurately
  assert.equal(isSafeMeetingUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMeetingUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeMeetingUrl('https://meet.google.com/abc-defg-hij'), true);
  const unsafeInfo = getMeetingStatusInfo({
    meetUrl: 'javascript:alert(1)',
    meetingProvider: 'google_meet_failed',
    calendarProvider: 'google',
  });
  assert.equal(unsafeInfo.safeUrl, '');
  assert.equal(unsafeInfo.status, 'failed');
  const pendingInfo = getMeetingStatusInfo({
    meetUrl: '',
    meetingProvider: 'google_meet_pending',
    calendarProvider: 'google',
  });
  assert.equal(pendingInfo.status, 'pending');
  assert.equal(pendingInfo.label, 'Google Meet Pending');
});

test('Google Meet reschedule preserves existing link, retries with fresh requestId, persists meetStatus/meetError, and handles expired tokens without refresh token', () => {
  const h = createInterviewAutomationHarness();
  const call = h.callAction;
  const adminToken = h.tokens.admin;

  // Connect Google Calendar for Admin (master calendar)
  assert.equal(
    call('tracker.calendar.saveConnection', {
      token: adminToken,
      provider: 'google',
      accountEmail: 'master@gmail.com',
      accessToken: 'master-tok-1',
      refreshToken: 'master-ref-1',
      expiresIn: 3600,
    }).success,
    true
  );

  const gcalCalls: Array<{ url: string; method: string; body: any }> = [];
  let mode: 'create_ready' | 'patch_omits_meet' | 'create_fails' | 'create_retry_ok' = 'create_ready';

  h.sandbox.UrlFetchApp.fetch = (url: string, opts: any) => {
    const method = String(opts?.method || 'get').toUpperCase();
    const body = opts?.payload ? (() => { try { return JSON.parse(opts.payload); } catch { return opts.payload; } })() : null;
    if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
      gcalCalls.push({ url, method, body });
      if (method === 'GET') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ id: 'evt-preserve-1', htmlLink: 'https://calendar.google.com/event?eid=p1' }),
        };
      }
      if (mode === 'create_ready') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: 'evt-preserve-1',
            htmlLink: 'https://calendar.google.com/event?eid=p1',
            hangoutLink: 'https://meet.google.com/pre-serv-ed1',
          }),
        };
      }
      if (mode === 'patch_omits_meet') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: 'evt-preserve-1',
            htmlLink: 'https://calendar.google.com/event?eid=p1',
          }),
        };
      }
      if (mode === 'create_fails') {
        return {
          getResponseCode: () => 403,
          getContentText: () => JSON.stringify({ error: { message: 'Insufficient calendar permissions' } }),
        };
      }
      if (mode === 'create_retry_ok') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: 'evt-retry-2',
            htmlLink: 'https://calendar.google.com/event?eid=r2',
            hangoutLink: 'https://meet.google.com/ret-ryok-222',
          }),
        };
      }
    }
    return { getResponseCode: () => 200, getContentText: () => '{}' };
  };

  // 1. Create succeeds with Google Meet
  const created = call('tracker.schedule.create', {
    token: adminToken,
    submissionId: 'SUB-1',
    roundName: 'Tech Round 1',
    roundNumber: 1,
    startTimeIso: '2027-06-01T10:00:00.000Z',
    endTimeIso: '2027-06-01T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Lead',
    interviewerEmail: 'lead@company.com',
  });
  assert.equal(created.success, true);
  assert.equal(created.data.schedule.meetUrl, 'https://meet.google.com/pre-serv-ed1');
  assert.equal(created.data.schedule.meetStatus, 'ready');
  assert.ok(gcalCalls[0].url.includes('conferenceDataVersion=1'));

  // 2. Reschedule where Google PATCH omits hangoutLink must preserve existing Meet URL
  mode = 'patch_omits_meet';
  const resched = call('tracker.schedule.reschedule', {
    token: adminToken,
    scheduleId: created.data.schedule.scheduleId,
    roundName: 'Tech Round 1',
    roundNumber: 1,
    startTimeIso: '2027-06-02T10:00:00.000Z',
    endTimeIso: '2027-06-02T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Lead',
    interviewerEmail: 'lead@company.com',
  });
  assert.equal(resched.success, true);
  const patchCall = gcalCalls.find((c) => c.method === 'PATCH');
  assert.ok(patchCall);
  assert.ok(patchCall.url.includes('conferenceDataVersion=1'));
  assert.equal(resched.data.schedule.meetUrl, 'https://meet.google.com/pre-serv-ed1');
  assert.equal(resched.data.schedule.meetStatus, 'ready');

  // 3. Create failure (HTTP 403) persists meetStatus='failed' and meetError across list reload
  mode = 'create_fails';
  const failed = call('tracker.schedule.create', {
    token: adminToken,
    submissionId: 'SUB-2',
    roundName: 'Tech Round 2',
    roundNumber: 2,
    startTimeIso: '2027-06-03T10:00:00.000Z',
    endTimeIso: '2027-06-03T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Two',
    interviewerEmail: 'panel2@company.com',
  });
  assert.equal(failed.success, true);
  assert.equal(failed.data.meetStatus, 'failed');
  assert.equal(failed.data.schedule.meetUrl, '');
  assert.ok(failed.data.meetError.includes('403') || failed.data.meetError.toLowerCase().includes('permission'));

  const listedAfterFail = call('tracker.schedule.list', { token: adminToken });
  const persistedFail = listedAfterFail.data.schedules.find((s: any) => s.scheduleId === failed.data.schedule.scheduleId);
  assert.equal(persistedFail.meetStatus, 'failed');
  assert.ok(persistedFail.meetError.includes('403') || persistedFail.meetError.toLowerCase().includes('permission'));

  // 4. Reschedule retry after failed Meet requests conferenceData with a fresh unique requestId
  mode = 'create_retry_ok';
  const retried = call('tracker.schedule.reschedule', {
    token: adminToken,
    scheduleId: failed.data.schedule.scheduleId,
    roundName: 'Tech Round 2',
    roundNumber: 2,
    startTimeIso: '2027-06-04T10:00:00.000Z',
    endTimeIso: '2027-06-04T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'Panel Two',
    interviewerEmail: 'panel2@company.com',
  });
  assert.equal(retried.success, true);
  assert.equal(retried.data.schedule.meetStatus, 'ready');
  assert.equal(retried.data.schedule.meetUrl, 'https://meet.google.com/ret-ryok-222');
  const retryCall = gcalCalls[gcalCalls.length - 1];
  assert.equal(retryCall.body?.conferenceData?.createRequest?.conferenceSolutionKey?.type, 'hangoutsMeet');
  assert.ok(retryCall.body?.conferenceData?.createRequest?.requestId);

  // 5. Expired token without refresh token saves honest failed status + error without fake Meet URL
  h.scriptProps.set(
    'CAL_TOKEN_USR-ADMIN-01',
    JSON.stringify({
      provider: 'google',
      accountEmail: 'master@gmail.com',
      accessToken: 'expired-tok',
      refreshToken: '',
      expiresAtMs: Date.now() - 60_000,
    })
  );
  const expiredSched = call('tracker.schedule.create', {
    token: adminToken,
    submissionId: 'SUB-1',
    roundName: 'Final Round',
    roundNumber: 3,
    startTimeIso: '2027-06-05T10:00:00.000Z',
    endTimeIso: '2027-06-05T10:45:00.000Z',
    timezone: 'UTC',
    interviewerName: 'CTO',
    interviewerEmail: 'cto@company.com',
  });
  assert.equal(expiredSched.success, true);
  assert.equal(expiredSched.data.meetStatus, 'failed');
  assert.equal(expiredSched.data.schedule.meetUrl, '');
  assert.match(expiredSched.data.meetError, /expired/i);
});

test('tracker.calendar.generateMeetLink generates via master Google Calendar, reuses draft on Confirm & Notify, polls pending, persists on reschedule, and never fakes links', () => {
  const h = createInterviewAutomationHarness();
  const call = h.callAction;

  // Admin connects master Google Calendar
  assert.equal(
    call('tracker.calendar.saveConnection', {
      token: h.tokens.admin,
      provider: 'google',
      accountEmail: 'master@credence.com',
      accessToken: 'master-gen-tok',
      refreshToken: 'master-gen-ref',
      expiresIn: 3600,
    }).success,
    true
  );

  const calls: Array<{ url: string; method: string; body: any }> = [];
  let mode: 'ready' | 'pending' | 'now_ready' | 'oauth_fail' = 'ready';

  h.sandbox.UrlFetchApp.fetch = (url: string, opts: any) => {
    const method = String(opts?.method || 'get').toUpperCase();
    const body = opts?.payload
      ? (() => { try { return JSON.parse(opts.payload); } catch { return opts.payload; } })()
      : null;

    if (url.includes('googleapis.com/calendar/v3/calendars/primary/events')) {
      calls.push({ url, method, body });
      if (mode === 'oauth_fail') {
        return {
          getResponseCode: () => 401,
          getContentText: () => JSON.stringify({ error: { message: 'Invalid Credentials' } }),
        };
      }
      if (method === 'GET') {
        if (mode === 'pending') {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              id: 'draft-evt-pending',
              htmlLink: 'https://calendar.google.com/event?eid=pending',
              conferenceData: { createStatus: { statusCode: 'pending' } },
            }),
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: url.includes('draft-evt-pending') ? 'draft-evt-pending' : 'draft-evt-1',
            htmlLink: 'https://calendar.google.com/event?eid=d1',
            hangoutLink: url.includes('draft-evt-pending')
              ? 'https://meet.google.com/pol-led9-999'
              : 'https://meet.google.com/gen-real-111',
          }),
        };
      }
      if (mode === 'pending') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: 'draft-evt-pending',
            htmlLink: 'https://calendar.google.com/event?eid=pending',
            conferenceData: { createStatus: { statusCode: 'pending' } },
          }),
        };
      }
      if (method === 'PATCH') {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            id: 'draft-evt-1',
            htmlLink: 'https://calendar.google.com/event?eid=d1',
            // Omit hangoutLink on PATCH to verify verified draft Meet URL preservation
          }),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          id: 'draft-evt-1',
          htmlLink: 'https://calendar.google.com/event?eid=d1',
          hangoutLink: 'https://meet.google.com/gen-real-111',
        }),
      };
    }
    return { getResponseCode: () => 200, getContentText: () => '{}' };
  };

  // 1. Recruiter 1 (no personal calendar) clicks Generate Google Meet Link for own candidate SUB-1
  const genRes = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    roundName: 'Technical Round 1',
    startTimeIso: '2027-07-01T10:00:00.000Z',
    endTimeIso: '2027-07-01T10:45:00.000Z',
    timezone: 'Asia/Kolkata',
  });
  assert.equal(genRes.success, true);
  assert.equal(genRes.data.meetStatus, 'ready');
  assert.equal(genRes.data.meetUrl, 'https://meet.google.com/gen-real-111');
  assert.equal(genRes.data.externalEventId, 'draft-evt-1');
  assert.equal(genRes.data.usedMasterCalendar, true);
  assert.ok(calls[0].url.includes('conferenceDataVersion=1'));
  assert.ok(calls[0].url.includes('sendUpdates=none'));
  assert.equal(h.sentEmails.length, 0);

  // Recruiter 1 cannot generate Meet link for another recruiter's candidate (SUB-2)
  const forbiddenGen = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec1,
    submissionId: 'SUB-2',
    roundName: 'Technical Round 1',
  });
  assert.equal(forbiddenGen.success, false);
  assert.equal(forbiddenGen.code, 'FORBIDDEN');

  // 2. Confirm & Notify reuses the draft event (PATCH, no duplicate POST), preserves Meet URL, and emails same link
  const created = call('tracker.schedule.create', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    roundName: 'Technical Round 1',
    roundNumber: 1,
    startTimeIso: '2027-07-01T10:00:00.000Z',
    endTimeIso: '2027-07-01T10:45:00.000Z',
    timezone: 'Asia/Kolkata',
    interviewerName: 'Lead Dev',
    interviewerEmail: 'lead@company.com',
    pregeneratedEventId: genRes.data.externalEventId,
    pregeneratedUseMaster: genRes.data.usedMasterCalendar,
  });
  assert.equal(created.success, true);
  assert.equal(created.data.schedule.meetUrl, 'https://meet.google.com/gen-real-111');
  assert.equal(created.data.schedule.externalEventId, 'draft-evt-1');
  assert.equal(created.data.schedule.meetStatus, 'ready');
  const patchCalls = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patchCalls.length, 1);
  assert.ok(patchCalls[0].url.includes('sendUpdates=all'));
  const inviteEmail = h.sentEmails.find((e) => e.to.includes('aarav.mehta@yahoo.com'));
  assert.ok(inviteEmail?.body.includes('https://meet.google.com/gen-real-111'));
  assert.ok(inviteEmail?.icsContent?.includes('https://meet.google.com/gen-real-111'));

  // 3. Re-calling generateMeetLink on an existing schedule with valid Meet link preserves it immediately
  const callsBeforePreserve = calls.length;
  const preserved = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec1,
    scheduleId: created.data.schedule.scheduleId,
  });
  assert.equal(preserved.success, true);
  assert.equal(preserved.data.meetStatus, 'ready');
  assert.equal(preserved.data.preserved, true);
  assert.equal(preserved.data.meetUrl, 'https://meet.google.com/gen-real-111');
  assert.equal(calls.length, callsBeforePreserve);

  // 4. Pending generation returns pending, and retry polls the same draft event via GET until ready
  mode = 'pending';
  const pendingRes = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec2,
    submissionId: 'SUB-2',
    roundName: 'Screening',
  });
  assert.equal(pendingRes.success, true);
  assert.equal(pendingRes.data.meetStatus, 'pending');
  assert.equal(pendingRes.data.meetUrl, '');
  assert.equal(pendingRes.data.externalEventId, 'draft-evt-pending');

  mode = 'now_ready';
  const polledRes = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec2,
    submissionId: 'SUB-2',
    existingEventId: pendingRes.data.externalEventId,
    roundName: 'Screening',
  });
  assert.equal(polledRes.success, true);
  assert.equal(polledRes.data.meetStatus, 'ready');
  assert.equal(polledRes.data.meetUrl, 'https://meet.google.com/pol-led9-999');

  // 5. OAuth 401 failure returns honest failed status + actual error message and empty meetUrl
  mode = 'oauth_fail';
  const failRes = call('tracker.calendar.generateMeetLink', {
    token: h.tokens.rec2,
    submissionId: 'SUB-2',
    roundName: 'Final',
  });
  assert.equal(failRes.success, true);
  assert.equal(failRes.data.meetStatus, 'failed');
  assert.equal(failRes.data.meetUrl, '');
  assert.match(failRes.data.meetError, /401|expired|reconnect/i);
});
