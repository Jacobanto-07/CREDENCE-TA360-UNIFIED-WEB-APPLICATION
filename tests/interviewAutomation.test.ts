import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

function createInterviewAutomationHarness() {
  const sheets = new Map<string, any[][]>();
  const scriptProps = new Map<string, string>();
  const sentEmails: Array<{ to: string; subject: string; body: string; htmlBody?: string; icsContent?: string }> = [];
  const fetchCalls: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
  let seq = 0;

  // Seed default properties for OAuth + WhatsApp tests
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
  };
  const PROFILE_SHEET_NAMES = { SUBMISSIONS: 'Profile_Submissions' };
  const TRACKER_SHEET_NAMES = { REQUIREMENTS: 'Requirements', USERS: 'Tracker_Users' };
  const TRACKER_HEADERS = {
    REQUIREMENTS: [
      'requirementId', 'jobTitle', 'department', 'location', 'openings',
      'assignedRecruiterIds', 'priority', 'status', 'createdAt', 'updatedAt',
      'companyName', 'experience', 'skills', 'jobDescription', 'jdSource',
    ],
    USERS: ['userId', 'name', 'email', 'role', 'status', 'createdAt'],
  };

  ensureTrackerSheet_(ss, 'Requirements', TRACKER_HEADERS.REQUIREMENTS).appendRow([
    'REQ-1', 'Full Stack Engineer', 'Engineering', 'Bengaluru', 2, 'REC-1,REC-2', 'High', 'Open',
    '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Credence Bright Labs', '4-6 yrs', 'React, Node', '', 'Manual',
  ]);

  // Candidates using custom / non-Google email providers (Yahoo, GoDaddy business domain)
  ensureTrackerSheet_(ss, 'Profile_Submissions', PROFILE_HEADERS.SUBMISSIONS).appendRow([
    'SUB-1', 'REQ-1', 'REC-1', 'Aarav Mehta', '9876543210', 'aarav.mehta@yahoo.com',
    '5 yrs', 'Acme', '12 LPA', '16 LPA', '30 days', '', '', '', '', 'Shortlisted',
    'Pending', 'Pending', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Recruiter 1', 'Bengaluru',
  ]);
  ensureTrackerSheet_(ss, 'Profile_Submissions', PROFILE_HEADERS.SUBMISSIONS).appendRow([
    'SUB-2', 'REQ-1', 'REC-2', 'Neha Kapoor', '9988776655', 'neha@custom-godaddy-domain.com',
    '6 yrs', 'Beta', '14 LPA', '18 LPA', '15 days', '', '', '', '', 'Shortlisted',
    'Pending', 'Pending', 'Pending', '', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'Recruiter 2', 'Pune',
  ]);

  let externalBusySlotsOverride: Array<{ start: string; end: string }> = [];

  const USERS_BY_TOKEN: Record<string, any> = {
    'tok-admin': { userId: 'USR-ADMIN-01', name: 'Lead Admin', email: 'director@godaddy-corp.com', role: 'Admin', status: 'Active' },
    'tok-rec1': { userId: 'REC-1', name: 'Recruiter One', email: 'rec1@outlook.com', role: 'Recruiter', status: 'Active' },
    'tok-rec2': { userId: 'REC-2', name: 'Recruiter Two', email: 'rec2@yahoo.com', role: 'Recruiter', status: 'Active' },
  };

  const sandbox: Record<string, any> = {
    PROFILE_HEADERS,
    PROFILE_SHEET_NAMES,
    TRACKER_HEADERS,
    TRACKER_SHEET_NAMES,
    getTrackerSpreadsheet_: () => ss,
    ensureTrackerSheet_,
    requireTrackerAuth_: (body: any, allowedRoles: string[]) => {
      const user = USERS_BY_TOKEN[body?.token];
      if (!user) throw Object.assign(new Error('Unauthorized'), { trackerCode: 'UNAUTHORIZED' });
      if (allowedRoles && !allowedRoles.includes(user.role)) {
        throw Object.assign(new Error('Forbidden'), { trackerCode: 'FORBIDDEN' });
      }
      return user;
    },
    trackerError_: (code: string, message: string) => Object.assign(new Error(message), { trackerCode: code }),
    trackerJsonResponse_: (payload: any) => ({ getContent: () => JSON.stringify(payload) }),
    generateTrackerId_: (prefix: string) => `${prefix}-${++seq}`,
    formatActorLabel_: (auth: any) => `${auth.name} (${auth.email})`,
    normalizeEmail_: (v: any) => String(v == null ? '' : v).trim().toLowerCase(),
    isValidEmail_: (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
    sanitizeCell_: (v: any) => String(v == null ? '' : v).trim(),
    unescapeCell_: (v: any) => String(v == null ? '' : v).trim(),
    normalizeTimestamp_: (v: any) => String(v == null ? '' : v).trim(),
    readRequirementsRows_: (sheet: any) =>
      sheet.getDataRange().getValues().slice(1).map((r: any[]) => ({
        requirementId: r[0],
        jobTitle: r[1],
        department: r[2],
        location: r[3],
        openings: r[4],
        assignedRecruiterIds: String(r[5] || '').split(','),
        priority: r[6],
        status: r[7],
        createdAt: r[8],
        updatedAt: r[9],
        companyName: r[10],
      })),
    findRequirementById_: (reqs: any[], id: string) => reqs.find((r) => r.requirementId === id) || null,
    readProfileSubmissionRows_: (sheet: any) =>
      sheet.getDataRange().getValues().slice(1).map((r: any[]) => ({
        submissionId: r[0],
        requirementId: r[1],
        recruiterId: r[2],
        candidateName: r[3],
        mobile: r[4],
        email: r[5],
        shortlistStatus: r[15],
        interviewStatus: r[16],
        selectionStatus: r[17],
        offerStatus: r[18],
        doj: r[19],
        createdAt: r[21],
        updatedAt: r[22],
        location: r[24],
      })),
    findProfileIndexById_: (rows: any[], id: string) => rows.findIndex((r) => r.submissionId === id),
    syncProfileStageFromWorkflow_: () => undefined,
    LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => scriptProps.get(k) ?? null,
        setProperty: (k: string, v: string) => scriptProps.set(k, v),
        deleteProperty: (k: string) => scriptProps.delete(k),
      }),
    },
    Utilities: {
      newBlob: (content: string, mime: string, name: string) => ({
        _content: content,
        _mime: mime,
        _name: name,
      }),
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
            getContentText: () => JSON.stringify({ value: [{ scheduleId: 'rec2@outlook.com', scheduleItems: [] }] }),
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
  const iaCode = fs.readFileSync(path.resolve('docs/Code.interviewAutomation.gs'), 'utf8');
  // Verify both Apps Script files compile cleanly with zero syntax issues
  new vm.Script(trackerCode, { filename: 'Code.tracker.gs' });
  vm.runInContext(iaCode, sandbox, { filename: 'Code.interviewAutomation.gs' });

  function callAction(action: string, payload: Record<string, unknown>) {
    const out = sandbox.dispatchInterviewAutomationAction_(action, { action, ...payload });
    return JSON.parse(out.getContent());
  }

  return {
    callAction,
    sheets,
    scriptProps,
    sentEmails,
    fetchCalls,
    setExternalBusy: (slots: Array<{ start: string; end: string }>) => {
      externalBusySlotsOverride = slots;
    },
  };
}

test('Per-recruiter Calendar connections keep OAuth tokens strictly out of Sheets and API responses, and generate Meet & Teams links', () => {
  const h = createInterviewAutomationHarness();

  // Recruiter 1 (login rec1@outlook.com) connects Google Calendar independently
  const saveG = h.callAction('tracker.calendar.saveConnection', {
    token: 'tok-rec1',
    provider: 'google',
    accountEmail: 'rec1.work@gmail.com',
    accessToken: 'secret-g-access',
    refreshToken: 'secret-g-refresh',
    expiresIn: 3600,
  });
  assert.equal(saveG.success, true);

  // Recruiter 2 (login rec2@yahoo.com) connects Microsoft Outlook independently
  const saveM = h.callAction('tracker.calendar.saveConnection', {
    token: 'tok-rec2',
    provider: 'microsoft',
    accountEmail: 'rec2@outlook.com',
    accessToken: 'secret-m-access',
    refreshToken: 'secret-m-refresh',
    expiresIn: 3600,
  });
  assert.equal(saveM.success, true);

  // Verify Script Properties hold tokens and Sheets + getStatus never expose tokens
  assert.ok(h.scriptProps.get('CAL_TOKEN_REC-1')?.includes('secret-g-access'));
  const status1 = h.callAction('tracker.calendar.getStatus', { token: 'tok-rec1' });
  assert.equal(status1.data.connection.provider, 'google');
  assert.equal(status1.data.loginEmail, 'rec1@outlook.com');
  assert.equal(JSON.stringify(status1).includes('secret-g-access'), false);
  assert.equal(JSON.stringify(h.sheets.get('Calendar_Connections_Meta')).includes('secret-g'), false);

  // Recruiter 1 schedules interview for SUB-1 (Yahoo candidate) + GoDaddy interviewer email -> auto Google Meet + universal ICS invite
  const sched1 = h.callAction('tracker.schedule.create', {
    token: 'tok-rec1',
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
    token: 'tok-rec2',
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
    token: 'tok-rec1',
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
    token: 'tok-rec1',
    startTimeIso: '2027-03-01T09:30:00.000Z',
    endTimeIso: '2027-03-01T10:30:00.000Z',
    timezone: 'UTC',
    submissionId: 'SUB-1',
    interviewerEmail: 'priya@company.com',
  });
  assert.equal(conflictCheck.data.available, false);
  assert.ok(conflictCheck.data.internalConflicts.length >= 1);

  // Recruiter 2 CANNOT list, reschedule, or cancel Recruiter 1's interview; Admin sees all
  const rec2List = h.callAction('tracker.schedule.list', { token: 'tok-rec2' });
  assert.equal(rec2List.data.schedules.length, 0);
  const rec2Resched = h.callAction('tracker.schedule.reschedule', {
    token: 'tok-rec2',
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

  const adminList = h.callAction('tracker.schedule.list', { token: 'tok-admin' });
  assert.equal(adminList.data.schedules.length, 1);

  // Recruiter 1 reschedules -> SEQUENCE increments to 1
  const resched = h.callAction('tracker.schedule.reschedule', {
    token: 'tok-rec1',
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
    token: 'tok-rec1',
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
  const run1 = h.callAction('tracker.followup.runScheduler', { token: 'tok-admin' });
  assert.equal(run1.success, true);
  assert.equal(run1.data.dispatched, 2); // SUB-1 and SUB-2

  const run2 = h.callAction('tracker.followup.runScheduler', { token: 'tok-admin' });
  assert.equal(run2.success, true);
  assert.equal(run2.data.dispatched, 0); // Deduplicated!

  // Manual WhatsApp fails cleanly until WhatsApp consent is granted
  const noWaConsent = h.callAction('tracker.followup.sendManual', {
    token: 'tok-rec1',
    submissionId: 'SUB-1',
    channel: 'whatsapp',
    message: 'Reminder for your interview.',
  });
  assert.equal(noWaConsent.success, false);
  assert.equal(noWaConsent.code, 'CONSENT_REQUIRED');

  // Grant WhatsApp consent and send -> hits Meta Graph API and logs sent
  const consentRes = h.callAction('tracker.followup.setConsent', {
    token: 'tok-rec1',
    submissionId: 'SUB-1',
    emailConsent: true,
    whatsappConsent: true,
  });
  assert.equal(consentRes.data.consent.whatsappConsent, true);

  const waSent = h.callAction('tracker.followup.sendManual', {
    token: 'tok-rec1',
    submissionId: 'SUB-1',
    channel: 'whatsapp',
    message: 'Hi Aarav, please join on time.',
  });
  assert.equal(waSent.success, true);
  assert.equal(waSent.data.log.deliveryStatus, 'sent');
  assert.ok(h.fetchCalls.some((c) => c.url.includes('graph.facebook.com/v21.0/123456789/messages')));

  // Anti-hallucination guard rejects fabricated offer claims when offer is not Sent
  const askSalary = h.callAction('tracker.chatbot.ask', {
    token: 'tok-rec1',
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
    token: 'tok-rec1',
    submissionId: 'SUB-1',
    controlAction: 'takeover',
  });
  assert.equal(takeover.data.conversation.aiPaused, true);

  const blockedAsk = h.callAction('tracker.chatbot.ask', {
    token: 'tok-rec1',
    submissionId: 'SUB-1',
    question: 'Hello?',
    channel: 'chatbot',
  });
  assert.equal(blockedAsk.data.blockedByPause, true);
  assert.equal(blockedAsk.data.reply, '');
});
