import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  dispatchInterviewAutomationFallback,
  FallbackDispatchError,
} from '../src/server/interviewAutomationFallback';
import {
  fetchCalendarStatus,
  fetchFollowupOverview,
} from '../src/services/interviewAutomationApi';
import { TrackerApiError } from '../src/services/trackerApi';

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

test('AI Follow-up deduplication, WhatsApp consent, takeover/pause, escalation, and anti-hallucination guard', () => {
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

  // Anti-hallucination guard rejects fabricated offer claims when offer is not Sent
  const askSalary = h.callAction('tracker.chatbot.ask', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    question: 'Can we negotiate salary? Also was my offer letter sent?',
    channel: 'chatbot',
    aiReplyOverride: 'Congratulations on your offer! Your offer letter has been sent.',
  });
  assert.equal(askSalary.success, true);
  assert.equal(askSalary.data.escalated, true); // Salary/negotiation flagged escalation
  assert.equal(askSalary.data.reply.includes('Congratulations on your offer'), false);
  assert.ok(askSalary.data.reply.includes('No finalized offer update has been issued yet'));

  // Recruiter Takeover blocks further AI replies
  const takeover = h.callAction('tracker.chatbot.control', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    controlAction: 'takeover',
  });
  assert.equal(takeover.data.conversation.aiPaused, true);

  const blockedAsk = h.callAction('tracker.chatbot.ask', {
    token: h.tokens.rec1,
    submissionId: 'SUB-1',
    question: 'Hello?',
    channel: 'chatbot',
  });
  assert.equal(blockedAsk.data.blockedByPause, true);
  assert.equal(blockedAsk.data.reply, '');
});

test('Server-side fallback handler resolves tracker.followup.overview & preserves RBAC when Apps Script lacks module', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta360-ia-fallback-'));
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    if (body.action === 'tracker.profile.list') {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            profiles: [
              {
                submissionId: 'SUB-1',
                requirementId: 'REQ-1',
                recruiterId: 'REC-1',
                candidateName: 'Aarav Mehta',
                mobile: '9876543210',
                email: 'aarav@yahoo.com',
                shortlistStatus: 'Shortlisted',
                interviewStatus: 'Pending',
                selectionStatus: 'Pending',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
              {
                submissionId: 'SUB-2',
                requirementId: 'REQ-1',
                recruiterId: 'REC-2',
                candidateName: 'Neha Kapoor',
                mobile: '9988776655',
                email: 'neha@custom-domain.com',
                shortlistStatus: 'Shortlisted',
                interviewStatus: 'Pending',
                selectionStatus: 'Pending',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ success: true, data: { requirements: [], offers: [], onboarding: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // Recruiter cannot update follow-up rules (Admin-only RBAC enforced)
    await assert.rejects(
      () =>
        dispatchInterviewAutomationFallback({
          action: 'tracker.followup.updateRule',
          body: { ruleId: 'RULE-PROFILE-SUB', enabled: false },
          token: 'tok-rec1',
          actor: { userId: 'REC-1', name: 'Recruiter 1', email: 'rec1@outlook.com', role: 'Recruiter' },
          appsScriptEndpoint: 'https://example.invalid/exec',
          ai: null,
          dataDir: tmpDir,
        }),
      (err: unknown) => err instanceof FallbackDispatchError && err.code === 'FORBIDDEN'
    );

    // Trigger AI chatbot on SUB-1 and SUB-2 as Admin -> populates conversations and logs
    await dispatchInterviewAutomationFallback({
      action: 'tracker.chatbot.ask',
      body: { submissionId: 'SUB-2', question: 'Status update?', channel: 'chatbot' },
      token: 'tok-admin',
      actor: { userId: 'USR-ADMIN-01', name: 'Admin', email: 'admin@godaddy.com', role: 'Admin' },
      appsScriptEndpoint: 'https://example.invalid/exec',
      ai: null,
      dataDir: tmpDir,
    });

    // Recruiter 1 overview filters out SUB-2 and returns expected FollowupOverviewResponse fields
    const recOverview = (await dispatchInterviewAutomationFallback({
      action: 'tracker.followup.overview',
      body: {},
      token: 'tok-rec1',
      actor: { userId: 'REC-1', name: 'Recruiter 1', email: 'rec1@outlook.com', role: 'Recruiter' },
      appsScriptEndpoint: 'https://example.invalid/exec',
      ai: null,
      dataDir: tmpDir,
    })) as any;

    assert.equal(recOverview.rules.length, 5);
    assert.equal(recOverview.conversations.length, 0);

    const adminOverview = (await dispatchInterviewAutomationFallback({
      action: 'tracker.followup.overview',
      body: {},
      token: 'tok-admin',
      actor: { userId: 'USR-ADMIN-01', name: 'Admin', email: 'admin@godaddy.com', role: 'Admin' },
      appsScriptEndpoint: 'https://example.invalid/exec',
      ai: null,
      dataDir: tmpDir,
    })) as any;

    assert.equal(adminOverview.rules.length, 5);
    assert.equal(adminOverview.conversations.length, 1);
    assert.equal(adminOverview.conversations[0].submissionId, 'SUB-2');
    assert.ok(adminOverview.logs.length >= 2);
  } finally {
    globalThis.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchFollowupOverview falls back seamlessly from Apps Script UNKNOWN_ACTION to /api/interview-automation/dispatch', async () => {
  const origFetch = globalThis.fetch;
  const calls: string[] = [];

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('script.google.com')) {
      return new Response(
        JSON.stringify({
          success: false,
          code: 'UNKNOWN_ACTION',
          message: 'Unsupported tracker action: tracker.followup.overview',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/interview-automation/dispatch') {
      assert.equal((init?.headers as Record<string, string>)?.Authorization, 'Bearer tok-session-123');
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      assert.equal(parsedBody.action, 'tracker.followup.overview');
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            rules: [{ ruleId: 'RULE-PROFILE-SUB', stage: 'Profile Submission', delayMinutes: 0, channel: 'email', enabled: true, subjectTemplate: 'S', templateText: 'T', updatedAt: '', updatedBy: 'System' }],
            consents: [],
            conversations: [],
            logs: [],
            capabilities: { googleConfigured: false, microsoftConfigured: false, whatsappConfigured: false, geminiConfigured: true },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const overview = await fetchFollowupOverview('tok-session-123');
    assert.equal(overview.rules.length, 1);
    assert.equal(overview.rules[0].ruleId, 'RULE-PROFILE-SUB');
    assert.equal(overview.capabilities.geminiConfigured, true);
    assert.equal(calls.some((u) => u === '/api/interview-automation/dispatch'), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchCalendarStatus uses /api/calendar/connection-status, propagates 401, and falls back on 503', async () => {
  const origFetch = globalThis.fetch;

  try {
    // 1. Express /api/calendar/connection-status succeeds
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      assert.equal(url, '/api/calendar/connection-status');
      assert.equal((init?.headers as Record<string, string>)?.Authorization, 'Bearer tok-cal');
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            connection: {
              userId: 'REC-1',
              provider: 'google',
              accountEmail: 'rec1@gmail.com',
              displayName: 'Recruiter One',
              status: 'connected',
              connectedAt: '2026-12-27T00:00:00.000Z',
              updatedAt: '2026-12-27T00:00:00.000Z',
            },
            connections: [],
            capabilities: {
              googleConfigured: true,
              microsoftConfigured: false,
              whatsappConfigured: false,
              geminiConfigured: true,
            },
            emailInvitesSupported: true,
            loginEmail: 'rec1@outlook.com',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const okRes = await fetchCalendarStatus('tok-cal');
    assert.equal(okRes.connection?.provider, 'google');
    assert.equal(okRes.capabilities.googleConfigured, true);

    // 2. 401 is propagated immediately as TrackerApiError('UNAUTHORIZED', ...)
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ success: false, code: 'UNAUTHORIZED', message: 'Session expired.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () => fetchCalendarStatus('expired-tok'),
      (err: unknown) => err instanceof TrackerApiError && err.code === 'UNAUTHORIZED'
    );

    // 3. 503 Worker unconfigured falls back cleanly to Apps Script tracker.calendar.getStatus
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      seenUrls.push(url);
      if (url === '/api/calendar/connection-status') {
        return new Response(
          JSON.stringify({ success: false, code: 'BACKEND_UNCONFIGURED', message: 'Not configured' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/calendar/oauth/config') {
        return new Response(
          JSON.stringify({ success: false, code: 'BACKEND_UNCONFIGURED' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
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
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const fallbackRes = await fetchCalendarStatus('tok-cal');
    assert.equal(fallbackRes.emailInvitesSupported, true);
    assert.equal(fallbackRes.capabilities.googleConfigured, true);
    assert.ok(seenUrls.includes('/api/calendar/connection-status'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
