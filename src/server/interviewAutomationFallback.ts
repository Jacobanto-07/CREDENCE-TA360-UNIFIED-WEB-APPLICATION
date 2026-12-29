import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import type {
  AvailabilityCheckResult,
  AvailabilityConflict,
  BackendAutomationCapabilities,
  CalendarConnectionMeta,
  CandidateConsent,
  ChatbotAskResult,
  ChatbotContextResponse,
  ChatbotGroundedContext,
  CommunicationLogEntry,
  ExternalBusySlot,
  FollowupConversation,
  FollowupOverviewResponse,
  FollowupRule,
  FollowupStage,
  InterviewScheduleRecord,
  MessageChannel,
} from '../types/interviewAutomation.ts';
import {
  formatDateTimeRangeInTimeZone,
  formatWallClockIsoNoOffset,
  localDateTimeInTimeZoneToUtcIso,
} from '../utils/interviewTime.ts';

export interface VerifiedTrackerActor {
  userId: string;
  name: string;
  email: string;
  role: 'SUPER_ADMIN' | 'Admin' | 'Manager' | 'Recruiter';
  companyId?: string;
  managerId?: string;
  phase2Complete?: boolean;
}

interface StoredCalendarTokens {
  provider: 'google' | 'microsoft';
  accountEmail: string;
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  updatedAt: string;
}

interface PersistedFallbackState {
  calendarMeta: CalendarConnectionMeta[];
  schedules: InterviewScheduleRecord[];
  rules: FollowupRule[];
  consents: CandidateConsent[];
  conversations: FollowupConversation[];
  logs: CommunicationLogEntry[];
}

interface ProfileRecord {
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  candidateName: string;
  mobile: string;
  email: string;
  location?: string;
  shortlistStatus?: string;
  interviewStatus?: string;
  selectionStatus?: string;
  offerStatus?: string;
  doj?: string;
  createdAt?: string;
  updatedAt?: string;
  companyId?: string;
}

interface RequirementRecord {
  requirementId: string;
  jobTitle: string;
  companyName?: string;
  location?: string;
  companyId?: string;
}

interface OfferRecord {
  submissionId: string;
  offerStatus?: string;
  joiningDate?: string;
}

interface OnboardingRecord {
  submissionId: string;
  onboardingStatus?: string;
  actualJoiningDate?: string;
}

export class FallbackDispatchError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FallbackDispatchError';
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_RULES: Array<Omit<FollowupRule, 'updatedAt' | 'updatedBy'>> = [
  {
    ruleId: 'RULE-PROFILE-SUB',
    stage: 'Profile Submission',
    delayMinutes: 0,
    channel: 'email',
    enabled: true,
    subjectTemplate: 'Application Received — {{jobTitle}} at {{companyName}}',
    templateText:
      'Hi {{candidateName}}, your profile for {{jobTitle}} has been submitted with {{companyName}}. Our recruiting team will keep you updated on next steps.',
  },
  {
    ruleId: 'RULE-INT-SCHED',
    stage: 'Interview Scheduling',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Interview Reminder — {{roundName}} for {{jobTitle}}',
    templateText:
      'Hi {{candidateName}}, your {{roundName}} interview for {{jobTitle}} is scheduled on {{interviewTime}}.{{#meetUrl}} Join link: {{meetUrl}}{{/meetUrl}}',
  },
  {
    ruleId: 'RULE-INT-COMP',
    stage: 'Interview Completion',
    delayMinutes: 60,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Thank You for Interviewing — {{jobTitle}}',
    templateText:
      'Hi {{candidateName}}, thank you for completing your {{roundName}} interview for {{jobTitle}}. Our hiring team is reviewing next steps and will share verified updates soon.',
  },
  {
    ruleId: 'RULE-OFFER',
    stage: 'Offer',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Offer Update — {{jobTitle}} at {{companyName}}',
    templateText:
      'Hi {{candidateName}}, your offer for {{jobTitle}} has been issued. Please review the details shared by HR and let us know if you have any onboarding questions.',
  },
  {
    ruleId: 'RULE-JOINING',
    stage: 'Joining',
    delayMinutes: 0,
    channel: 'both',
    enabled: true,
    subjectTemplate: 'Welcome & Joining Details — {{companyName}}',
    templateText:
      'Hi {{candidateName}}, we look forward to welcoming you to {{companyName}} for {{jobTitle}}. Joining date recorded: {{joiningDate}}. Reply anytime with joining questions.',
  },
];

function resolveDataDir(customDir?: string): string {
  return customDir ? path.resolve(customDir) : path.resolve(process.cwd(), '.data');
}

function getStateFile(dataDir?: string): string {
  return path.join(resolveDataDir(dataDir), 'interview-automation-state.json');
}

function getTokensFile(dataDir?: string): string {
  return path.join(resolveDataDir(dataDir), 'interview-automation-tokens.json');
}

let storeMutex: Promise<unknown> = Promise.resolve();

function withMutex<T>(fn: () => Promise<T>): Promise<T> {
  const next = storeMutex.then(fn, fn);
  storeMutex = next.catch(() => undefined);
  return next;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function cleanSingleLine(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanMultiline(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
}

function normalizeEmail(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseEmailList(raw: unknown): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[,;]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const cleaned = normalizeEmail(item);
    if (cleaned && isValidEmail(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function dedupeEmails(list: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const cleaned = normalizeEmail(item);
    if (cleaned && isValidEmail(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function normalizeIso(raw: unknown, timezone?: string): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(s)) {
    return localDateTimeInTimeZoneToUtcIso(s, timezone || 'Asia/Kolkata') || '';
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

function seedDefaultRules(): FollowupRule[] {
  const now = new Date().toISOString();
  return DEFAULT_RULES.map((r) => ({
    ...r,
    updatedAt: now,
    updatedBy: 'System Default',
  }));
}

async function readStateFile(dataDir?: string): Promise<PersistedFallbackState> {
  const dir = resolveDataDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  try {
    const raw = await fs.readFile(getStateFile(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedFallbackState>;
    const rules =
      Array.isArray(parsed.rules) && parsed.rules.length > 0 ? parsed.rules : seedDefaultRules();
    return {
      calendarMeta: Array.isArray(parsed.calendarMeta) ? parsed.calendarMeta : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      rules,
      consents: Array.isArray(parsed.consents) ? parsed.consents : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    };
  } catch {
    const initial: PersistedFallbackState = {
      calendarMeta: [],
      schedules: [],
      rules: seedDefaultRules(),
      consents: [],
      conversations: [],
      logs: [],
    };
    await writeStateFile(initial, dataDir);
    return initial;
  }
}

async function writeStateFile(state: PersistedFallbackState, dataDir?: string): Promise<void> {
  const dir = resolveDataDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  const stateFile = getStateFile(dataDir);
  const tmpPath = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmpPath, stateFile);
}

async function readTokenMap(dataDir?: string): Promise<Record<string, StoredCalendarTokens>> {
  const dir = resolveDataDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  try {
    const raw = await fs.readFile(getTokensFile(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredCalendarTokens>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeTokenMap(
  map: Record<string, StoredCalendarTokens>,
  dataDir?: string
): Promise<void> {
  const dir = resolveDataDir(dataDir);
  await fs.mkdir(dir, { recursive: true });
  const tokensFile = getTokensFile(dataDir);
  const tmpPath = `${tokensFile}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(map, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmpPath, tokensFile);
}

export function getServerAutomationCapabilities(ai: GoogleGenAI | null): BackendAutomationCapabilities {
  return {
    googleConfigured: Boolean(
      (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim() &&
        (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim()
    ),
    microsoftConfigured: Boolean(
      (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim() &&
        (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim()
    ),
    whatsappConfigured: Boolean(
      (process.env.WHATSAPP_ACCESS_TOKEN || '').trim() &&
        (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
    ),
    geminiConfigured: Boolean(ai),
  };
}

async function callGasJson<T>(
  appsScriptEndpoint: string,
  action: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; code?: string; message?: string; data?: T }> {
  const resp = await fetch(appsScriptEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({ action, ...payload }),
  });
  return (await resp.json()) as { success: boolean; code?: string; message?: string; data?: T };
}

async function fetchProfilesForActor(
  appsScriptEndpoint: string,
  token: string,
  actor: VerifiedTrackerActor
): Promise<ProfileRecord[]> {
  const res = await callGasJson<{ profiles?: ProfileRecord[] }>(
    appsScriptEndpoint,
    'tracker.profile.list',
    { token, filters: {} }
  );
  if (!res.success) {
    throw new FallbackDispatchError(
      res.code === 'UNAUTHORIZED' ? 401 : res.code === 'FORBIDDEN' ? 403 : 502,
      res.code || 'BACKEND_ERROR',
      res.message || 'Unable to fetch candidate profiles.'
    );
  }
  const list = Array.isArray(res.data?.profiles) ? res.data!.profiles : [];
  if (actor.role === 'Recruiter') {
    return list.filter((p) => p.recruiterId === actor.userId);
  }
  return list;
}

async function fetchRequirements(
  appsScriptEndpoint: string,
  token: string
): Promise<RequirementRecord[]> {
  try {
    const res = await callGasJson<{ requirements?: RequirementRecord[] }>(
      appsScriptEndpoint,
      'tracker.getState',
      { token }
    );
    if (res.success && Array.isArray(res.data?.requirements)) {
      return res.data!.requirements;
    }
  } catch {
    // Non-fatal fallback
  }
  return [];
}

async function fetchOfferAndOnboarding(
  appsScriptEndpoint: string,
  token: string,
  submissionId: string
): Promise<{ latestOffer: OfferRecord | null; onboarding: OnboardingRecord | null }> {
  try {
    const res = await callGasJson<{
      offers?: OfferRecord[];
      onboarding?: OnboardingRecord[];
    }>(appsScriptEndpoint, 'tracker.offer.getWorkspace', { token, submissionId });
    if (!res.success || !res.data) return { latestOffer: null, onboarding: null };
    const offers = Array.isArray(res.data.offers)
      ? res.data.offers.filter((o) => o.submissionId === submissionId)
      : [];
    const onbs = Array.isArray(res.data.onboarding)
      ? res.data.onboarding.filter((o) => o.submissionId === submissionId)
      : [];
    return {
      latestOffer: offers.length > 0 ? offers[offers.length - 1] : null,
      onboarding: onbs.length > 0 ? onbs[onbs.length - 1] : null,
    };
  } catch {
    return { latestOffer: null, onboarding: null };
  }
}

function getOrDefaultConsent(state: PersistedFallbackState, profile: ProfileRecord): CandidateConsent {
  const existing = state.consents.find((c) => c.submissionId === profile.submissionId);
  if (existing) return existing;
  return {
    submissionId: profile.submissionId,
    candidateEmail: normalizeEmail(profile.email),
    candidatePhone: profile.mobile || '',
    emailConsent: true,
    whatsappConsent: false,
    optedOutAt: '',
    optOutReason: '',
    source: 'Default',
    updatedAt: '',
  };
}

function ensureConversationForProfile(
  state: PersistedFallbackState,
  profile: ProfileRecord,
  stage: string
): FollowupConversation {
  const existing = state.conversations.find((c) => c.submissionId === profile.submissionId);
  const now = new Date().toISOString();
  if (existing) {
    let dirty = false;
    if (stage && existing.currentStage !== stage) {
      existing.currentStage = stage;
      dirty = true;
    }
    if (profile.email && existing.candidateEmail !== normalizeEmail(profile.email)) {
      existing.candidateEmail = normalizeEmail(profile.email);
      dirty = true;
    }
    if (profile.mobile && existing.candidatePhone !== profile.mobile) {
      existing.candidatePhone = profile.mobile;
      dirty = true;
    }
    if (dirty) existing.updatedAt = now;
    return existing;
  }

  const created: FollowupConversation = {
    conversationId: makeId('CONV'),
    submissionId: profile.submissionId,
    requirementId: profile.requirementId,
    recruiterId: profile.recruiterId,
    candidateName: profile.candidateName,
    candidateEmail: normalizeEmail(profile.email),
    candidatePhone: profile.mobile || '',
    currentStage: stage || 'Profile Submission',
    aiPaused: false,
    takenOverBy: '',
    escalated: false,
    escalationReason: '',
    lastChannel: 'email',
    lastInboundAt: '',
    lastOutboundAt: '',
    updatedAt: now,
  };
  state.conversations.push(created);
  return created;
}

function appendCommLog(
  state: PersistedFallbackState,
  entry: Omit<CommunicationLogEntry, 'messageId'>
): CommunicationLogEntry {
  const record: CommunicationLogEntry = {
    messageId: makeId('MSG'),
    ...entry,
  };
  state.logs.push(record);
  if (state.logs.length > 2000) {
    state.logs = state.logs.slice(-2000);
  }
  return record;
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  let out = String(template || '');
  out = out.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_m, key: string, inner: string) =>
    vars[key] ? inner : ''
  );
  out = out.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => (vars[key] != null ? vars[key] : ''));
  return out;
}

async function sendWhatsAppCloudMessage(
  rawPhone: string,
  messageText: string
): Promise<{ sent: boolean; messageId?: string; error?: string }> {
  const token = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneNumberId) {
    return {
      sent: false,
      error:
        'WhatsApp Business API credentials (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID) are not configured on the server.',
    };
  }

  let digits = String(rawPhone || '').replace(/\D+/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 10) {
    return { sent: false, error: 'Candidate mobile number is invalid for WhatsApp.' };
  }

  try {
    const resp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: { preview_url: false, body: String(messageText).slice(0, 4000) },
        }),
      }
    );
    const text = await resp.text();
    if (resp.ok) {
      const parsed = JSON.parse(text) as { messages?: Array<{ id?: string }> };
      return { sent: true, messageId: parsed.messages?.[0]?.id || '' };
    }
    return { sent: false, error: `WhatsApp API HTTP ${resp.status}: ${text.slice(0, 180)}` };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'WhatsApp network error.',
    };
  }
}

async function ensureValidCalendarToken(
  userId: string,
  dataDir?: string
): Promise<StoredCalendarTokens | null> {
  const tokenMap = await readTokenMap(dataDir);
  const tokens = tokenMap[userId];
  if (!tokens || !tokens.provider) return null;
  if (tokens.accessToken && tokens.expiresAtMs - Date.now() > 120_000) {
    return tokens;
  }
  if (!tokens.refreshToken) {
    return tokens.accessToken ? tokens : null;
  }

  if (tokens.provider === 'google') {
    const clientId = (
      process.env.GOOGLE_CALENDAR_CLIENT_ID ||
      process.env.GOOGLE_OAUTH_CLIENT_ID ||
      ''
    ).trim();
    const clientSecret = (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) return tokens;
    try {
      const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: tokens.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as { access_token?: string; expires_in?: number };
        tokens.accessToken = json.access_token || tokens.accessToken;
        tokens.expiresAtMs = Date.now() + (Number(json.expires_in) || 3600) * 1000;
        tokens.updatedAt = new Date().toISOString();
        tokenMap[userId] = tokens;
        await writeTokenMap(tokenMap, dataDir);
      }
    } catch {
      // Return existing token if refresh fails transiently
    }
    return tokens;
  }

  const mClientId = (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim();
  const mSecret = (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim();
  const tenant = (process.env.MICROSOFT_OAUTH_TENANT_ID || 'common').trim();
  if (!mClientId || !mSecret) return tokens;
  try {
    const resp = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: mClientId,
          client_secret: mSecret,
          refresh_token: tokens.refreshToken,
          grant_type: 'refresh_token',
          scope: 'offline_access User.Read Calendars.ReadWrite OnlineMeetings.ReadWrite',
        }),
      }
    );
    if (resp.ok) {
      const json = (await resp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      tokens.accessToken = json.access_token || tokens.accessToken;
      if (json.refresh_token) tokens.refreshToken = json.refresh_token;
      tokens.expiresAtMs = Date.now() + (Number(json.expires_in) || 3600) * 1000;
      tokens.updatedAt = new Date().toISOString();
      tokenMap[userId] = tokens;
      await writeTokenMap(tokenMap, dataDir);
    }
  } catch {
    // Keep existing token
  }
  return tokens;
}

function getUserActiveConnection(
  state: PersistedFallbackState,
  userId: string
): CalendarConnectionMeta | null {
  return (
    state.calendarMeta.find((c) => c.userId === userId && c.status === 'Connected') ?? null
  );
}

async function buildGroundedContext(
  state: PersistedFallbackState,
  appsScriptEndpoint: string,
  token: string,
  profile: ProfileRecord
): Promise<ChatbotGroundedContext> {
  const [reqs, oo] = await Promise.all([
    fetchRequirements(appsScriptEndpoint, token),
    fetchOfferAndOnboarding(appsScriptEndpoint, token, profile.submissionId),
  ]);
  const reqObj = reqs.find((r) => r.requirementId === profile.requirementId);
  const jobTitle = reqObj?.jobTitle || profile.requirementId;
  const companyName = reqObj?.companyName || 'Credence TA360';

  const schedules = state.schedules
    .filter((s) => s.submissionId === profile.submissionId)
    .sort((a, b) => a.startTimeIso.localeCompare(b.startTimeIso));

  let publicOfferStatus = 'None';
  let joiningDate = profile.doj || '';
  if (oo.latestOffer) {
    const st = oo.latestOffer.offerStatus;
    if (st === 'Sent' || st === 'Accepted' || st === 'Rejected') {
      publicOfferStatus = st;
      joiningDate = oo.onboarding?.actualJoiningDate || oo.latestOffer.joiningDate || joiningDate;
    } else {
      publicOfferStatus = 'In Review';
    }
  }

  let currentStage: FollowupStage = 'Profile Submission';
  if (oo.onboarding?.onboardingStatus === 'Joined') {
    currentStage = 'Joining';
  } else if (publicOfferStatus === 'Sent' || publicOfferStatus === 'Accepted') {
    currentStage = 'Offer';
  } else if (schedules.some((s) => s.scheduleStatus === 'Completed')) {
    currentStage = 'Interview Completion';
  } else if (
    schedules.some((s) => s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled')
  ) {
    currentStage = 'Interview Scheduling';
  }

  return {
    submissionId: profile.submissionId,
    candidateName: profile.candidateName,
    candidateEmail: profile.email,
    jobTitle,
    companyName,
    location: profile.location || reqObj?.location || '',
    shortlistStatus: profile.shortlistStatus || 'Pending',
    interviewStatus: profile.interviewStatus || 'Pending',
    selectionStatus: profile.selectionStatus || 'Pending',
    publicOfferStatus,
    onboardingStatus: oo.onboarding?.onboardingStatus || 'Pending',
    joiningDate,
    currentStage,
    upcomingSchedules: schedules
      .filter((s) => s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled')
      .map((s) => ({
        roundName: s.roundName,
        startTimeIso: s.startTimeIso,
        endTimeIso: s.endTimeIso,
        timezone: s.timezone,
        meetUrl: s.meetUrl,
        scheduleStatus: s.scheduleStatus,
      })),
    completedRoundsCount: schedules.filter((s) => s.scheduleStatus === 'Completed').length,
  };
}

function buildDeterministicReply(context: ChatbotGroundedContext, isEscalated: boolean): string {
  const parts = [
    `Hi ${context.candidateName}, here is your verified status for ${context.jobTitle} at ${context.companyName}:`,
  ];
  if (context.upcomingSchedules.length > 0) {
    const next = context.upcomingSchedules[0];
    parts.push(
      `Next interview: ${next.roundName} on ${formatDateTimeRangeInTimeZone(next.startTimeIso, next.endTimeIso, next.timezone)}${next.meetUrl ? ` — Join link: ${next.meetUrl}` : ''}.`
    );
  } else {
    parts.push(
      `Current stage: ${context.currentStage} (Shortlist: ${context.shortlistStatus}, Interview: ${context.interviewStatus}).`
    );
  }
  if (context.publicOfferStatus === 'Sent' || context.publicOfferStatus === 'Accepted') {
    parts.push(
      `Offer status: ${context.publicOfferStatus}${context.joiningDate ? ` (Joining date: ${context.joiningDate})` : ''}.`
    );
  } else {
    parts.push(
      'Selection and offer updates are currently pending official confirmation from the hiring team.'
    );
  }
  if (isEscalated) {
    parts.push('I have also flagged your question for your recruiter to follow up directly.');
  }
  return parts.join(' ');
}

function enforceAntiHallucinationGuard(replyText: string, context: ChatbotGroundedContext): string {
  const safe = String(replyText || '').trim();
  if (!safe) {
    return `Thank you for reaching out. Your application for ${context.jobTitle} is currently in the ${context.currentStage} stage, and your recruiter will share verified updates directly.`;
  }
  if (context.publicOfferStatus !== 'Sent' && context.publicOfferStatus !== 'Accepted') {
    if (
      /\b(offer letter (has been|is) (sent|issued|extended)|congratulations on your offer)\b/i.test(
        safe
      )
    ) {
      return `Your application for ${context.jobTitle} is currently at the ${context.currentStage} stage. No finalized offer update has been issued yet; your recruiter will notify you once an update is available.`;
    }
  }
  if (
    context.selectionStatus === 'Pending' &&
    /\b(you (have been|are) selected|passed the interview)\b/i.test(safe)
  ) {
    return `Your interview feedback for ${context.jobTitle} is still under review and pending an official decision. Your recruiter will share verified results as soon as they are finalized.`;
  }
  return safe;
}

async function dispatchOutboundMessage(
  state: PersistedFallbackState,
  profile: ProfileRecord,
  conv: FollowupConversation,
  opts: {
    stage: string;
    triggerKey: string;
    channel: 'email' | 'whatsapp';
    senderType: 'ai' | 'recruiter';
    senderLabel: string;
    subject: string;
    body: string;
  }
): Promise<CommunicationLogEntry> {
  const now = new Date().toISOString();
  let deliveryStatus: CommunicationLogEntry['deliveryStatus'] = 'failed';
  let externalMessageId = '';
  let errorMessage = '';
  const recipient =
    opts.channel === 'email' ? normalizeEmail(profile.email) : String(profile.mobile || '').trim();

  if (opts.channel === 'email') {
    if (!isValidEmail(recipient)) {
      errorMessage = 'Invalid candidate email address.';
    } else {
      // Server fallback records email audit cleanly; live MailApp dispatch runs once Apps Script module is deployed
      deliveryStatus = 'queued';
      errorMessage =
        'Queued in fallback log. Deploy docs/Code.interviewAutomation.gs in Apps Script for automated MailApp dispatch.';
    }
  } else {
    const waRes = await sendWhatsAppCloudMessage(recipient, opts.body);
    if (waRes.sent) {
      deliveryStatus = 'sent';
      externalMessageId = waRes.messageId || '';
    } else {
      deliveryStatus = 'failed';
      errorMessage = waRes.error || 'WhatsApp Business API send failed.';
    }
  }

  const logEntry = appendCommLog(state, {
    conversationId: conv.conversationId,
    submissionId: profile.submissionId,
    stage: opts.stage,
    triggerKey: opts.triggerKey,
    direction: 'outbound',
    channel: opts.channel,
    senderType: opts.senderType,
    senderLabel: opts.senderLabel,
    recipientAddress: recipient,
    subject: opts.channel === 'email' ? opts.subject : '',
    body: opts.body,
    deliveryStatus,
    externalMessageId,
    errorMessage,
    createdAt: now,
  });

  conv.lastChannel = opts.channel;
  conv.lastOutboundAt = now;
  conv.currentStage = opts.stage || conv.currentStage;
  conv.updatedAt = now;

  return logEntry;
}

export async function dispatchInterviewAutomationFallback(params: {
  action: string;
  body: Record<string, unknown>;
  token: string;
  actor: VerifiedTrackerActor;
  appsScriptEndpoint: string;
  ai: GoogleGenAI | null;
  dataDir?: string;
}): Promise<unknown> {
  const { action, body, token, actor, appsScriptEndpoint, ai, dataDir } = params;
  const isPhase2Ready = Boolean(actor.phase2Complete);
  const legacyCompanyFallback = isPhase2Ready ? '' : 'COMP-DEFAULT';
  const actorCompanyId =
    String(actor.companyId || legacyCompanyFallback).trim() || legacyCompanyFallback;
  const resolveRecordCompany = (rec: { companyId?: string } | null | undefined): string => {
    const raw = String(rec?.companyId || '').trim();
    return raw || legacyCompanyFallback;
  };
  const isLegacyRole = actor.role === 'Admin' || actor.role === 'Recruiter';
  if (!isPhase2Ready && (actorCompanyId !== 'COMP-DEFAULT' || !isLegacyRole)) {
    throw new FallbackDispatchError(
      403,
      'PHASE2_MIGRATION_PENDING',
      'Interview Automation fallback is restricted during Phase 1 for multi-tenant organizations until Phase 2 tenant isolation is completed.'
    );
  }
  if (actor.role !== 'SUPER_ADMIN' && !actorCompanyId) {
    throw new FallbackDispatchError(
      403,
      'FORBIDDEN',
      'Authenticated account is missing a verified organization assignment.'
    );
  }
  const capabilities = getServerAutomationCapabilities(ai);
  const actorLabel = `${actor.name} (${actor.email})`;

  return withMutex(async () => {
    const state = await readStateFile(dataDir);

    // Admin/Manager-only actions (Admin only in Phase 1; Admin/Manager/SUPER_ADMIN in Phase 2)
    if (action === 'tracker.followup.updateRule' || action === 'tracker.followup.runScheduler') {
      const canManageRules = isPhase2Ready
        ? actor.role === 'Admin' || actor.role === 'Manager' || actor.role === 'SUPER_ADMIN'
        : actor.role === 'Admin';
      if (!canManageRules) {
        throw new FallbackDispatchError(403, 'FORBIDDEN', 'Only Admins can perform this action.');
      }
    }

    if (action === 'tracker.calendar.getStatus') {
      const userConnections = state.calendarMeta.filter((c) => c.userId === actor.userId);
      const active =
        userConnections.find((c) => c.status === 'Connected') ?? null;
      return {
        connection: active,
        connections: userConnections,
        capabilities,
        emailInvitesSupported: true,
        loginEmail: actor.email,
      };
    }

    if (action === 'tracker.calendar.saveConnection') {
      const provider = cleanSingleLine(body.provider, 20).toLowerCase();
      if (provider !== 'google' && provider !== 'microsoft') {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Calendar provider must be "google" or "microsoft".'
        );
      }
      const accountEmail = normalizeEmail(body.accountEmail);
      if (!isValidEmail(accountEmail)) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'A valid calendar account email address is required.'
        );
      }
      const accessToken = String(body.accessToken ?? '').trim();
      const refreshToken = String(body.refreshToken ?? '').trim();
      if (!accessToken && !refreshToken) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Calendar OAuth token is required to establish connection.'
        );
      }

      const now = new Date().toISOString();
      const expiresInSec = Math.max(60, parseInt(String(body.expiresIn ?? 3600), 10) || 3600);
      const tokenExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
      let existingSame: CalendarConnectionMeta | undefined;

      for (const row of state.calendarMeta) {
        if (row.userId === actor.userId) {
          if (row.provider === provider) {
            existingSame = row;
          } else if (row.status === 'Connected') {
            row.status = 'Disconnected';
            row.updatedAt = now;
          }
        }
      }

      const record: CalendarConnectionMeta = {
        connectionId: existingSame ? existingSame.connectionId : makeId('CAL'),
        userId: actor.userId,
        userEmail: actor.email,
        provider,
        accountEmail,
        displayName: cleanSingleLine(body.displayName, 120) || actor.name,
        status: 'Connected',
        scopes: cleanSingleLine(body.scopes, 400),
        tokenExpiresAt,
        connectedAt: existingSame?.connectedAt || now,
        updatedAt: now,
      };
      if (!existingSame) {
        state.calendarMeta.push(record);
      } else {
        Object.assign(existingSame, record);
      }

      const tokenMap = await readTokenMap(dataDir);
      const prev = tokenMap[actor.userId];
      tokenMap[actor.userId] = {
        provider,
        accountEmail,
        accessToken,
        refreshToken:
          refreshToken || (prev && prev.provider === provider ? prev.refreshToken : ''),
        expiresAtMs: Date.now() + expiresInSec * 1000,
        updatedAt: now,
      };
      await writeTokenMap(tokenMap, dataDir);
      await writeStateFile(state, dataDir);
      return { connection: record };
    }

    if (action === 'tracker.calendar.disconnect') {
      const providerFilter = cleanSingleLine(body.provider, 20).toLowerCase();
      const now = new Date().toISOString();
      for (const row of state.calendarMeta) {
        if (
          row.userId === actor.userId &&
          (!providerFilter || row.provider === providerFilter)
        ) {
          row.status = 'Disconnected';
          row.updatedAt = now;
        }
      }
      const tokenMap = await readTokenMap(dataDir);
      delete tokenMap[actor.userId];
      await writeTokenMap(tokenMap, dataDir);
      await writeStateFile(state, dataDir);
      return { disconnected: true };
    }

    if (action === 'tracker.calendar.checkAvailability') {
      const timezone = cleanSingleLine(body.timezone, 64) || 'Asia/Kolkata';
      const startTimeIso = normalizeIso(body.startTimeIso, timezone);
      const endTimeIso = normalizeIso(body.endTimeIso, timezone);
      const excludeScheduleId = cleanSingleLine(body.excludeScheduleId, 80);
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const interviewerEmail = normalizeEmail(body.interviewerEmail);

      if (!startTimeIso || !endTimeIso) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Valid startTimeIso and endTimeIso are required.'
        );
      }
      const startMs = Date.parse(startTimeIso);
      const endMs = Date.parse(endTimeIso);
      if (endMs <= startMs) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'End time must be after start time.');
      }

      const internalConflicts: AvailabilityConflict[] = [];
      for (const s of state.schedules) {
        if (s.scheduleStatus === 'Cancelled') continue;
        if (excludeScheduleId && s.scheduleId === excludeScheduleId) continue;
        if (actor.role !== 'SUPER_ADMIN') {
          const schedCompany = resolveRecordCompany(s as { companyId?: string });
          if (!schedCompany || schedCompany !== actorCompanyId) continue;
        }
        const sStart = Date.parse(s.startTimeIso);
        const sEnd = Date.parse(s.endTimeIso);
        if (!Number.isFinite(sStart) || !Number.isFinite(sEnd)) continue;
        if (startMs < sEnd && endMs > sStart) {
          const sameRecruiter = s.recruiterId === actor.userId;
          const sameCandidate = Boolean(submissionId && s.submissionId === submissionId);
          const sameInterviewer = Boolean(
            interviewerEmail && normalizeEmail(s.interviewerEmail) === interviewerEmail
          );
          if (sameRecruiter || sameCandidate || sameInterviewer) {
            internalConflicts.push({
              scheduleId: s.scheduleId,
              candidateName: s.candidateName,
              roundName: s.roundName,
              startTimeIso: s.startTimeIso,
              endTimeIso: s.endTimeIso,
              reason: sameCandidate
                ? 'Candidate already has an interview at this time'
                : sameInterviewer
                  ? 'Interviewer already has an interview scheduled'
                  : 'Recruiter already has an interview scheduled',
            });
          }
        }
      }

      const externalBusySlots: ExternalBusySlot[] = [];
      let providerChecked: AvailabilityCheckResult['providerChecked'] = 'ta360_internal';
      let warning = '';
      const activeConn = getUserActiveConnection(state, actor.userId);
      const tokens = activeConn ? await ensureValidCalendarToken(actor.userId, dataDir) : null;

      if (activeConn && tokens?.accessToken) {
        if (activeConn.provider === 'google') {
          providerChecked = 'google';
          try {
            const fbResp = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${tokens.accessToken}`,
              },
              body: JSON.stringify({
                timeMin: startTimeIso,
                timeMax: endTimeIso,
                items: [{ id: activeConn.accountEmail || 'primary' }],
              }),
            });
            if (!fbResp.ok) throw new Error(`HTTP ${fbResp.status}`);
            const fbJson = (await fbResp.json()) as {
              calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
            };
            const busy =
              fbJson.calendars?.[activeConn.accountEmail]?.busy ||
              fbJson.calendars?.primary?.busy ||
              [];
            for (const b of busy) {
              externalBusySlots.push({
                start: b.start,
                end: b.end,
                account: activeConn.accountEmail,
              });
            }
          } catch (err) {
            warning = `Google Calendar availability check failed: ${
              err instanceof Error ? err.message : 'Unknown error'
            }`;
          }
        } else {
          providerChecked = 'microsoft';
          try {
            const emails = [activeConn.accountEmail];
            if (interviewerEmail && interviewerEmail !== activeConn.accountEmail) {
              emails.push(interviewerEmail);
            }
            const msResp = await fetch('https://graph.microsoft.com/v1.0/me/calendar/getSchedule', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${tokens.accessToken}`,
                Prefer: `outlook.timezone="${timezone}"`,
              },
              body: JSON.stringify({
                schedules: emails,
                startTime: { dateTime: formatWallClockIsoNoOffset(startTimeIso, timezone), timeZone: timezone },
                endTime: { dateTime: formatWallClockIsoNoOffset(endTimeIso, timezone), timeZone: timezone },
                availabilityViewInterval: 30,
              }),
            });
            if (!msResp.ok) throw new Error(`HTTP ${msResp.status}`);
            const msJson = (await msResp.json()) as {
              value?: Array<{
                scheduleId?: string;
                scheduleItems?: Array<{
                  status?: string;
                  start?: { dateTime?: string };
                  end?: { dateTime?: string };
                }>;
              }>;
            };
            for (const entry of msJson.value || []) {
              for (const item of entry.scheduleItems || []) {
                const st = String(item.status || '').toLowerCase();
                if (st && st !== 'free') {
                  externalBusySlots.push({
                    start: item.start?.dateTime || startTimeIso,
                    end: item.end?.dateTime || endTimeIso,
                    account: entry.scheduleId || '',
                    status: item.status,
                  });
                }
              }
            }
          } catch (err) {
            warning = `Microsoft Outlook availability check failed: ${
              err instanceof Error ? err.message : 'Unknown error'
            }`;
          }
        }
      }

      const result: AvailabilityCheckResult = {
        available: internalConflicts.length === 0 && externalBusySlots.length === 0,
        providerChecked,
        connectedAccountEmail: activeConn?.accountEmail || '',
        internalConflicts,
        externalBusySlots,
        warning,
      };
      return result;
    }

    if (action === 'tracker.schedule.list') {
      const submissionFilter = cleanSingleLine(body.submissionId, 80);
      let schedules = [...state.schedules];
      if (actor.role !== 'SUPER_ADMIN') {
        schedules = schedules.filter((s) => {
          const schedComp = resolveRecordCompany(s as { companyId?: string });
          return Boolean(schedComp) && schedComp === actorCompanyId;
        });
      }
      if (actor.role === 'Recruiter') {
        schedules = schedules.filter((s) => s.recruiterId === actor.userId);
      }
      if (submissionFilter) {
        schedules = schedules.filter((s) => s.submissionId === submissionFilter);
      }
      schedules.sort((a, b) => a.startTimeIso.localeCompare(b.startTimeIso));
      return {
        schedules,
        calendarConnection: getUserActiveConnection(state, actor.userId),
        capabilities,
      };
    }

    if (action === 'tracker.schedule.create' || action === 'tracker.schedule.reschedule') {
      const isReschedule = action === 'tracker.schedule.reschedule';
      const scheduleId = cleanSingleLine(body.scheduleId, 80);
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const roundName = cleanSingleLine(body.roundName, 120) || 'Technical Round 1';
      const roundNumber = Math.max(1, parseInt(String(body.roundNumber ?? 1), 10) || 1);
      const timezone = cleanSingleLine(body.timezone, 64) || 'Asia/Kolkata';
      const startTimeIso = normalizeIso(body.startTimeIso, timezone);
      const endTimeIso = normalizeIso(body.endTimeIso, timezone);
      const interviewerName = cleanSingleLine(body.interviewerName, 120);
      const interviewerEmail = normalizeEmail(body.interviewerEmail);
      const extraAttendees = parseEmailList(body.attendeeEmails);
      const customMeetUrl = cleanSingleLine(body.customMeetUrl, 300);
      const notes = cleanMultiline(body.notes, 1000);
      const ignoreConflicts = Boolean(body.ignoreConflicts);

      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'Candidate submissionId is required.');
      }
      if (!startTimeIso || !endTimeIso || Date.parse(endTimeIso) <= Date.parse(startTimeIso)) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Valid interview start and end times are required.'
        );
      }
      if (!interviewerName || !isValidEmail(interviewerEmail)) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Valid interviewer name and email address are required.'
        );
      }

      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          'Candidate profile not found or outside your recruiter scope.'
        );
      }

      let existing: InterviewScheduleRecord | undefined;
      if (isReschedule) {
        existing = state.schedules.find((s) => s.scheduleId === scheduleId);
        if (!existing) {
          throw new FallbackDispatchError(404, 'NOT_FOUND', 'Interview schedule not found.');
        }
        if (actor.role !== 'SUPER_ADMIN') {
          const existComp = resolveRecordCompany(existing as { companyId?: string });
          if (!existComp || existComp !== actorCompanyId) {
            throw new FallbackDispatchError(403, 'FORBIDDEN', 'Interview schedule belongs to another organization.');
          }
        }
        if (actor.role === 'Recruiter' && existing.recruiterId !== actor.userId) {
          throw new FallbackDispatchError(
            403,
            'FORBIDDEN',
            'You can only reschedule interviews for your own candidates.'
          );
        }
      }

      if (!ignoreConflicts) {
        const sMs = Date.parse(startTimeIso);
        const eMs = Date.parse(endTimeIso);
        for (const s of state.schedules) {
          if (s.scheduleStatus === 'Cancelled') continue;
          if (existing && s.scheduleId === existing.scheduleId) continue;
          if (actor.role !== 'SUPER_ADMIN') {
            const schedCompany = resolveRecordCompany(s as { companyId?: string });
            if (!schedCompany || schedCompany !== actorCompanyId) continue;
          }
          const os = Date.parse(s.startTimeIso);
          const oe = Date.parse(s.endTimeIso);
          if (sMs < oe && eMs > os) {
            if (
              s.submissionId === submissionId ||
              normalizeEmail(s.interviewerEmail) === interviewerEmail
            ) {
              throw new FallbackDispatchError(
                409,
                'SCHEDULE_CONFLICT',
                `Slot conflicts with existing interview (${s.candidateName} — ${s.roundName}). Enable force scheduling to override.`
              );
            }
          }
        }
      }

      const reqs = await fetchRequirements(appsScriptEndpoint, token);
      const reqObj = reqs.find((r) => r.requirementId === profile.requirementId);
      const jobTitle = reqObj?.jobTitle || profile.requirementId;
      const companyName = reqObj?.companyName || 'Credence TA360';

      const allAttendees = dedupeEmails([profile.email, interviewerEmail, ...extraAttendees]);
      const activeConn = getUserActiveConnection(state, actor.userId);
      const tokens = activeConn ? await ensureValidCalendarToken(actor.userId, dataDir) : null;

      let calendarProvider: InterviewScheduleRecord['calendarProvider'] = 'ics_email';
      const organizerEmail = activeConn ? activeConn.accountEmail : actor.email;
      let externalEventId = existing?.externalEventId || '';
      let calendarEventLink = existing?.calendarEventLink || '';
      let meetUrl = customMeetUrl || existing?.meetUrl || '';
      let meetingProvider: InterviewScheduleRecord['meetingProvider'] = meetUrl
        ? 'custom'
        : 'none';

      if (activeConn && tokens?.accessToken) {
        const summaryTitle = `Interview: ${profile.candidateName} — ${jobTitle} (${roundName})`;
        const eventDesc = [
          `Candidate: ${profile.candidateName} (${profile.email})`,
          `Role: ${jobTitle}`,
          `Round: ${roundName}`,
          notes ? `Notes: ${notes}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        if (activeConn.provider === 'google') {
          calendarProvider = 'google';
          const isPatch = Boolean(existing && existing.calendarProvider === 'google' && existing.externalEventId);
          const gUrl = isPatch
            ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(existing!.externalEventId)}?conferenceDataVersion=1&sendUpdates=all`
            : 'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all';
          const gPayload: Record<string, unknown> = {
            summary: summaryTitle,
            description: eventDesc,
            start: { dateTime: formatWallClockIsoNoOffset(startTimeIso, timezone), timeZone: timezone },
            end: { dateTime: formatWallClockIsoNoOffset(endTimeIso, timezone), timeZone: timezone },
            attendees: allAttendees.map((email) => ({ email })),
          };
          if (!isPatch) {
            gPayload.conferenceData = {
              createRequest: {
                requestId: makeId('MEET'),
                conferenceSolutionKey: { type: 'hangoutsMeet' },
              },
            };
          }
          const gResp = await fetch(gUrl, {
            method: isPatch ? 'PATCH' : 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokens.accessToken}`,
            },
            body: JSON.stringify(gPayload),
          });
          if (gResp.ok) {
            const gJson = (await gResp.json()) as {
              id?: string;
              htmlLink?: string;
              hangoutLink?: string;
              conferenceData?: { entryPoints?: Array<{ uri?: string }> };
            };
            externalEventId = gJson.id || externalEventId;
            calendarEventLink = gJson.htmlLink || calendarEventLink;
            const confUrl =
              gJson.hangoutLink || gJson.conferenceData?.entryPoints?.[0]?.uri || '';
            if (confUrl) {
              meetUrl = confUrl;
              meetingProvider = 'google_meet';
            }
          }
        } else {
          calendarProvider = 'microsoft';
          const isPatch = Boolean(
            existing && existing.calendarProvider === 'microsoft' && existing.externalEventId
          );
          const mUrl = isPatch
            ? `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(existing!.externalEventId)}`
            : 'https://graph.microsoft.com/v1.0/me/events';
          const mResp = await fetch(mUrl, {
            method: isPatch ? 'PATCH' : 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokens.accessToken}`,
            },
            body: JSON.stringify({
              subject: summaryTitle,
              body: { contentType: 'Text', content: eventDesc },
              start: { dateTime: formatWallClockIsoNoOffset(startTimeIso, timezone), timeZone: timezone },
              end: { dateTime: formatWallClockIsoNoOffset(endTimeIso, timezone), timeZone: timezone },
              attendees: allAttendees.map((email) => ({
                emailAddress: { address: email },
                type: 'required',
              })),
              isOnlineMeeting: true,
              onlineMeetingProvider: 'teamsForBusiness',
            }),
          });
          if (mResp.ok) {
            const mJson = (await mResp.json()) as {
              id?: string;
              webLink?: string;
              onlineMeeting?: { joinUrl?: string };
            };
            externalEventId = mJson.id || externalEventId;
            calendarEventLink = mJson.webLink || calendarEventLink;
            if (mJson.onlineMeeting?.joinUrl) {
              meetUrl = mJson.onlineMeeting.joinUrl;
              meetingProvider = 'microsoft_teams';
            }
          }
        }
      }

      const resolvedScheduleCompany =
        String((existing as { companyId?: string } | undefined)?.companyId || '').trim() ||
        String(profile.companyId || '').trim() ||
        (actor.role !== 'SUPER_ADMIN' ? actorCompanyId : legacyCompanyFallback);
      if (isPhase2Ready && !resolvedScheduleCompany) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Candidate profile is missing a verified companyId.'
        );
      }

      const now = new Date().toISOString();
      const record: InterviewScheduleRecord = {
        scheduleId: existing ? existing.scheduleId : makeId('SCH'),
        submissionId: profile.submissionId,
        requirementId: profile.requirementId,
        recruiterId: profile.recruiterId,
        candidateName: profile.candidateName,
        candidateEmail: normalizeEmail(profile.email),
        candidatePhone: profile.mobile || '',
        roundName,
        roundNumber,
        startTimeIso,
        endTimeIso,
        timezone,
        calendarProvider,
        organizerEmail,
        interviewerName,
        interviewerEmail,
        attendeeEmails: extraAttendees.join(', '),
        externalEventId,
        calendarEventLink,
        meetingProvider,
        meetUrl,
        scheduleStatus: existing ? 'Rescheduled' : 'Scheduled',
        inviteSentAt: '',
        icsUid:
          existing?.icsUid || `ta360-${makeId('ICS').toLowerCase()}@credenceta360`,
        icsSequence: existing ? Math.max(0, Number(existing.icsSequence || 0)) + 1 : 0,
        notes,
        linkedInterviewId: existing?.linkedInterviewId || '',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        updatedBy: actorLabel,
        companyId: resolvedScheduleCompany,
      } as InterviewScheduleRecord;

      if (existing) {
        Object.assign(existing, record);
      } else {
        state.schedules.push(record);
      }

      ensureConversationForProfile(state, profile, 'Interview Scheduling');
      await writeStateFile(state, dataDir);
      const sendInvites = body.sendInvites !== false;
      const inviteDelivery = sendInvites
        ? {
            sent: false,
            recipients: allAttendees,
            providerUsed: 'none' as const,
            remainingQuota: null,
            method: 'REQUEST' as const,
            error:
              'Email invitations are sent by Google Apps Script MailApp. Deploy the latest docs/Code.interviewAutomation.gs to dispatch .ics email invitations.',
          }
        : undefined;
      return { schedule: record, companyName, jobTitle, inviteDelivery };
    }

    if (action === 'tracker.schedule.cancel') {
      const schedId = cleanSingleLine(body.scheduleId, 80);
      const reason =
        cleanSingleLine(body.reason, 400) || 'Interview cancelled by recruiting team.';
      const target = state.schedules.find((s) => s.scheduleId === schedId);
      if (!target) {
        throw new FallbackDispatchError(404, 'NOT_FOUND', `Interview schedule not found: ${schedId}`);
      }
      if (actor.role !== 'SUPER_ADMIN') {
        const targetComp = resolveRecordCompany(target as { companyId?: string });
        if (!targetComp || targetComp !== actorCompanyId) {
          throw new FallbackDispatchError(403, 'FORBIDDEN', 'Interview schedule belongs to another organization.');
        }
      }
      if (actor.role === 'Recruiter' && target.recruiterId !== actor.userId) {
        throw new FallbackDispatchError(
          403,
          'FORBIDDEN',
          'You can only cancel interviews for your own candidates.'
        );
      }
      if (
        target.externalEventId &&
        (target.calendarProvider === 'google' || target.calendarProvider === 'microsoft')
      ) {
        const tokens = await ensureValidCalendarToken(actor.userId, dataDir);
        if (tokens?.accessToken) {
          try {
            const url =
              target.calendarProvider === 'google'
                ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(target.externalEventId)}?sendUpdates=all`
                : `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(target.externalEventId)}`;
            await fetch(url, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${tokens.accessToken}` },
            });
          } catch {
            // Proceed even if remote event already removed
          }
        }
      }
      target.scheduleStatus = 'Cancelled';
      target.icsSequence = Math.max(0, Number(target.icsSequence || 0)) + 1;
      target.notes = [target.notes, `Cancellation reason: ${reason}`].filter(Boolean).join('\n');
      target.updatedAt = new Date().toISOString();
      target.updatedBy = actorLabel;
      await writeStateFile(state, dataDir);
      return {
        schedule: target,
        inviteDelivery: {
          sent: false,
          recipients: dedupeEmails([
            target.candidateEmail,
            target.interviewerEmail,
            ...parseEmailList(target.attendeeEmails),
          ]),
          providerUsed: 'none' as const,
          remainingQuota: null,
          method: 'CANCEL' as const,
          error:
            'Cancellation email invitations are sent by Google Apps Script MailApp. Deploy the latest docs/Code.interviewAutomation.gs to dispatch .ics cancellation emails.',
        },
      };
    }

    if (action === 'tracker.schedule.complete') {
      const schedId = cleanSingleLine(body.scheduleId, 80);
      const target = state.schedules.find((s) => s.scheduleId === schedId);
      if (!target) {
        throw new FallbackDispatchError(404, 'NOT_FOUND', 'Interview schedule not found.');
      }
      if (actor.role !== 'SUPER_ADMIN') {
        const targetComp = resolveRecordCompany(target as { companyId?: string });
        if (!targetComp || targetComp !== actorCompanyId) {
          throw new FallbackDispatchError(403, 'FORBIDDEN', 'Interview schedule belongs to another organization.');
        }
      }
      if (actor.role === 'Recruiter' && target.recruiterId !== actor.userId) {
        throw new FallbackDispatchError(
          403,
          'FORBIDDEN',
          'You can only update interviews for your own candidates.'
        );
      }
      target.scheduleStatus = 'Completed';
      target.updatedAt = new Date().toISOString();
      target.updatedBy = actorLabel;
      await writeStateFile(state, dataDir);
      return { schedule: target };
    }

    if (action === 'tracker.followup.overview') {
      let rules = [...state.rules];
      let consents = [...state.consents];
      let conversations = [...state.conversations];
      let logs = [...state.logs];

      if (actor.role !== 'SUPER_ADMIN') {
        rules = rules.filter((r) => {
          const ruleComp = resolveRecordCompany(r as { companyId?: string });
          return Boolean(ruleComp) && ruleComp === actorCompanyId;
        });
      }

      if (actor.role !== 'SUPER_ADMIN') {
        const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
        const allowedSubIds = new Set(profiles.map((p) => p.submissionId));
        conversations = conversations.filter((c) => allowedSubIds.has(c.submissionId));
        consents = consents.filter((c) => allowedSubIds.has(c.submissionId));
        logs = logs.filter((l) => allowedSubIds.has(l.submissionId));
      }

      const submissionFilter = cleanSingleLine(body.submissionId, 80);
      if (submissionFilter) {
        conversations = conversations.filter((c) => c.submissionId === submissionFilter);
        logs = logs.filter((l) => l.submissionId === submissionFilter);
      }

      logs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      conversations.sort((a, b) =>
        String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      );

      const response: FollowupOverviewResponse = {
        rules,
        consents,
        conversations,
        logs: logs.slice(0, 300),
        capabilities,
      };
      return response;
    }

    if (action === 'tracker.followup.updateRule') {
      const ruleId = cleanSingleLine(body.ruleId, 80);
      if (!ruleId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'ruleId is required.');
      }
      const requestedCompanyId = cleanSingleLine(body.companyId, 80);
      if (
        actor.role !== 'SUPER_ADMIN' &&
        requestedCompanyId &&
        requestedCompanyId !== actorCompanyId
      ) {
        throw new FallbackDispatchError(
          403,
          'FORBIDDEN',
          'You do not have permission to access another organization.'
        );
      }
      const matchingRules = state.rules.filter((r) => r.ruleId === ruleId);
      if (matchingRules.length === 0) {
        throw new FallbackDispatchError(404, 'NOT_FOUND', `Follow-up rule not found: ${ruleId}`);
      }
      let target: FollowupRule | undefined;
      if (actor.role === 'SUPER_ADMIN') {
        if (
          requestedCompanyId &&
          requestedCompanyId !== 'ALL' &&
          requestedCompanyId !== 'PLATFORM'
        ) {
          target = matchingRules.find(
            (r) => resolveRecordCompany(r as { companyId?: string }) === requestedCompanyId
          );
          if (!target) {
            throw new FallbackDispatchError(
              404,
              'NOT_FOUND',
              `Follow-up rule ${ruleId} not found for organization ${requestedCompanyId}.`
            );
          }
        } else if (matchingRules.length > 1) {
          throw new FallbackDispatchError(
            400,
            'VALIDATION_ERROR',
            'companyId is required when updating a rule shared across multiple organizations.'
          );
        } else {
          target = matchingRules[0];
        }
      } else {
        target = matchingRules.find(
          (r) => resolveRecordCompany(r as { companyId?: string }) === actorCompanyId
        );
        if (!target) {
          throw new FallbackDispatchError(403, 'FORBIDDEN', 'Forbidden: follow-up rule belongs to another organization.');
        }
      }
      const channel = cleanSingleLine(body.channel || target.channel, 20).toLowerCase();
      if (channel !== 'email' && channel !== 'whatsapp' && channel !== 'both') {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Channel must be email, whatsapp, or both.'
        );
      }
      target.delayMinutes = Math.max(
        0,
        Math.min(43200, parseInt(String(body.delayMinutes ?? target.delayMinutes), 10) || 0)
      );
      target.channel = channel;
      if (body.enabled !== undefined) target.enabled = Boolean(body.enabled);
      if (body.subjectTemplate !== undefined) {
        target.subjectTemplate =
          cleanSingleLine(body.subjectTemplate, 200) || target.subjectTemplate;
      }
      if (body.templateText !== undefined) {
        target.templateText = cleanMultiline(body.templateText, 2000) || target.templateText;
      }
      target.updatedAt = new Date().toISOString();
      target.updatedBy = actorLabel;
      await writeStateFile(state, dataDir);
      return { rule: target };
    }

    if (action === 'tracker.followup.setConsent') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'submissionId is required.');
      }
      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }

      const existing = state.consents.find((c) => c.submissionId === submissionId);
      const now = new Date().toISOString();
      const emailConsent =
        body.emailConsent !== undefined
          ? Boolean(body.emailConsent)
          : existing
            ? existing.emailConsent
            : true;
      const whatsappConsent =
        body.whatsappConsent !== undefined
          ? Boolean(body.whatsappConsent)
          : existing
            ? existing.whatsappConsent
            : false;

      const record: CandidateConsent = {
        submissionId: profile.submissionId,
        candidateEmail: normalizeEmail(profile.email),
        candidatePhone: profile.mobile || '',
        emailConsent,
        whatsappConsent,
        optedOutAt: !emailConsent && !whatsappConsent ? now : '',
        optOutReason: cleanSingleLine(body.optOutReason, 300),
        source: cleanSingleLine(body.source, 100) || actorLabel,
        updatedAt: now,
      };
      if (existing) {
        Object.assign(existing, record);
      } else {
        state.consents.push(record);
      }
      await writeStateFile(state, dataDir);
      return { consent: record };
    }

    if (action === 'tracker.followup.sendManual') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const channel = cleanSingleLine(body.channel || 'email', 20).toLowerCase();
      const messageText = cleanMultiline(body.message, 2500);
      const subject = cleanSingleLine(body.subject, 200) || 'Recruitment Update — Credence TA360';
      const stage = cleanSingleLine(body.stage, 60) || 'General';

      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'submissionId is required.');
      }
      if (!messageText) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'Message text is required.');
      }
      if (channel !== 'email' && channel !== 'whatsapp') {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Channel must be email or whatsapp.'
        );
      }

      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }
      const consent = getOrDefaultConsent(state, profile);
      if (channel === 'email' && !consent.emailConsent) {
        throw new FallbackDispatchError(
          400,
          'CONSENT_REQUIRED',
          'Candidate has opted out of Email follow-ups.'
        );
      }
      if (channel === 'whatsapp' && !consent.whatsappConsent) {
        throw new FallbackDispatchError(
          400,
          'CONSENT_REQUIRED',
          'Candidate WhatsApp opt-in consent is not enabled.'
        );
      }

      const conv = ensureConversationForProfile(state, profile, stage);
      const log = await dispatchOutboundMessage(state, profile, conv, {
        stage,
        triggerKey: `MANUAL::${submissionId}::${makeId('MSG')}`,
        channel,
        senderType: 'recruiter',
        senderLabel: actorLabel,
        subject,
        body: messageText,
      });
      await writeStateFile(state, dataDir);
      return { log, conversation: conv };
    }

    if (action === 'tracker.followup.runScheduler') {
      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const reqs = await fetchRequirements(appsScriptEndpoint, token);
      const nowMs = Date.now();
      let evaluated = 0;
      let dispatched = 0;

      for (const rule of state.rules) {
        if (!rule.enabled) continue;
        const ruleComp = resolveRecordCompany(rule as { companyId?: string });
        if (!ruleComp) continue;
        if (actor.role !== 'SUPER_ADMIN' && ruleComp !== actorCompanyId) continue;
        const delayMs = Math.max(0, Number(rule.delayMinutes || 0)) * 60_000;

        for (const p of profiles) {
          const profComp = String(p.companyId || '').trim() || legacyCompanyFallback;
          if (!profComp || profComp !== ruleComp) continue;
          let anchorId = '';
          let anchorMs = Number.NaN;
          let matchedSched: InterviewScheduleRecord | undefined;

          if (rule.stage === 'Profile Submission') {
            anchorId = p.submissionId;
            anchorMs = Date.parse(p.createdAt || '');
          } else if (rule.stage === 'Interview Scheduling') {
            matchedSched = [...state.schedules]
              .reverse()
              .find(
                (s) =>
                  s.submissionId === p.submissionId &&
                  (s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled')
              );
            if (matchedSched) {
              anchorId = `${matchedSched.scheduleId}-v${matchedSched.icsSequence}`;
              anchorMs = Date.parse(matchedSched.updatedAt || matchedSched.createdAt || '');
            }
          } else if (rule.stage === 'Interview Completion') {
            matchedSched = [...state.schedules]
              .reverse()
              .find((s) => s.submissionId === p.submissionId && s.scheduleStatus === 'Completed');
            if (matchedSched) {
              anchorId = matchedSched.scheduleId;
              anchorMs = Date.parse(matchedSched.updatedAt || '');
            }
          } else if (rule.stage === 'Offer' && p.offerStatus === 'Offered') {
            anchorId = `OFFER-${p.submissionId}`;
            anchorMs = Date.parse(p.updatedAt || '');
          } else if (rule.stage === 'Joining' && p.doj) {
            anchorId = `JOIN-${p.submissionId}-${p.doj}`;
            anchorMs = Date.parse(p.updatedAt || '');
          }

          if (!anchorId || !Number.isFinite(anchorMs)) continue;
          if (nowMs - anchorMs < delayMs) continue;

          evaluated += 1;
          const conv = ensureConversationForProfile(state, p, rule.stage);
          if (conv.aiPaused || conv.takenOverBy) continue;

          const consent = getOrDefaultConsent(state, p);
          const reqObj = reqs.find((r) => r.requirementId === p.requirementId);
          const vars: Record<string, string> = {
            candidateName: p.candidateName,
            jobTitle: reqObj?.jobTitle || p.requirementId,
            companyName: reqObj?.companyName || 'Credence TA360',
            roundName: matchedSched?.roundName || 'Interview',
            interviewTime: matchedSched
              ? formatDateTimeRangeInTimeZone(matchedSched.startTimeIso, matchedSched.endTimeIso, matchedSched.timezone)
              : '',
            meetUrl: matchedSched?.meetUrl || '',
            joiningDate: p.doj || 'TBD',
          };
          const subject = renderTemplate(rule.subjectTemplate, vars);
          const msgBody = renderTemplate(rule.templateText, vars);
          const channels: Array<'email' | 'whatsapp'> =
            rule.channel === 'both' ? ['email', 'whatsapp'] : [rule.channel];

          for (const ch of channels) {
            const triggerKey = `${p.submissionId}::${rule.stage}::${rule.ruleId}::${anchorId}::${ch}`;
            if (state.logs.some((l) => l.triggerKey === triggerKey)) continue;

            if (
              (ch === 'email' && !consent.emailConsent) ||
              (ch === 'whatsapp' && !consent.whatsappConsent)
            ) {
              appendCommLog(state, {
                conversationId: conv.conversationId,
                submissionId: p.submissionId,
                stage: rule.stage,
                triggerKey,
                direction: 'outbound',
                channel: ch,
                senderType: 'ai',
                senderLabel: actorLabel,
                recipientAddress: ch === 'email' ? p.email : p.mobile,
                subject: ch === 'email' ? subject : '',
                body: msgBody,
                deliveryStatus: 'skipped_no_consent',
                externalMessageId: '',
                errorMessage:
                  ch === 'whatsapp' ? 'WhatsApp consent not enabled' : 'Email opted out',
                createdAt: new Date().toISOString(),
              });
              continue;
            }

            const resLog = await dispatchOutboundMessage(state, p, conv, {
              stage: rule.stage,
              triggerKey,
              channel: ch,
              senderType: 'ai',
              senderLabel: actorLabel,
              subject,
              body: msgBody,
            });
            if (
              resLog.deliveryStatus === 'sent' ||
              resLog.deliveryStatus === 'delivered' ||
              resLog.deliveryStatus === 'queued'
            ) {
              dispatched += 1;
            }
          }
        }
      }

      await writeStateFile(state, dataDir);
      return {
        evaluated,
        dispatched,
        executedAt: new Date(nowMs).toISOString(),
      };
    }

    if (action === 'tracker.chatbot.getContext') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'submissionId is required.');
      }
      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }
      const context = await buildGroundedContext(state, appsScriptEndpoint, token, profile);
      const conversation = ensureConversationForProfile(state, profile, context.currentStage);
      const consent = getOrDefaultConsent(state, profile);
      const messages = state.logs
        .filter((l) => l.submissionId === submissionId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      await writeStateFile(state, dataDir);
      const out: ChatbotContextResponse = {
        context,
        conversation,
        consent,
        messages,
      };
      return out;
    }

    if (action === 'tracker.chatbot.control') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const controlAction = cleanSingleLine(body.controlAction, 40);
      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'submissionId is required.');
      }
      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }
      const conv = ensureConversationForProfile(state, profile, '');
      if (controlAction === 'pause') {
        conv.aiPaused = true;
      } else if (controlAction === 'resume') {
        conv.aiPaused = false;
        conv.takenOverBy = '';
      } else if (controlAction === 'takeover') {
        conv.aiPaused = true;
        conv.takenOverBy = actorLabel;
      } else if (controlAction === 'escalate') {
        conv.escalated = true;
        conv.escalationReason =
          cleanSingleLine(body.reason, 300) || 'Escalated for recruiter review';
      } else if (controlAction === 'resolve_escalation') {
        conv.escalated = false;
        conv.escalationReason = '';
      } else {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          `Unsupported controlAction: ${controlAction}`
        );
      }
      conv.updatedAt = new Date().toISOString();
      await writeStateFile(state, dataDir);
      return { conversation: conv };
    }

    if (action === 'tracker.chatbot.ask') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const question = cleanMultiline(body.question, 1500);
      const channelRaw = cleanSingleLine(body.channel || 'chatbot', 20).toLowerCase();
      const channel: MessageChannel =
        channelRaw === 'email' || channelRaw === 'whatsapp' ? channelRaw : 'chatbot';
      const sendToCandidate = Boolean(body.sendToCandidate);

      if (!submissionId) {
        throw new FallbackDispatchError(400, 'VALIDATION_ERROR', 'submissionId is required.');
      }
      if (!question) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'Candidate question is required.'
        );
      }

      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }

      const context = await buildGroundedContext(state, appsScriptEndpoint, token, profile);
      const conv = ensureConversationForProfile(state, profile, context.currentStage);
      const now = new Date().toISOString();

      appendCommLog(state, {
        conversationId: conv.conversationId,
        submissionId: profile.submissionId,
        stage: context.currentStage,
        triggerKey: `CHAT-IN::${profile.submissionId}::${makeId('Q')}`,
        direction: 'inbound',
        channel,
        senderType: 'candidate',
        senderLabel: profile.candidateName,
        recipientAddress: 'TA360 AI Chatbot',
        subject: '',
        body: question,
        deliveryStatus: 'delivered',
        externalMessageId: '',
        errorMessage: '',
        createdAt: now,
      });
      conv.lastInboundAt = now;
      conv.lastChannel = channel;

      if (/^\s*(stop|unsubscribe|opt\s*out)\s*$/i.test(question)) {
        const existingConsent = state.consents.find((c) => c.submissionId === submissionId);
        const optConsent: CandidateConsent = {
          submissionId: profile.submissionId,
          candidateEmail: normalizeEmail(profile.email),
          candidatePhone: profile.mobile || '',
          emailConsent: false,
          whatsappConsent: false,
          optedOutAt: now,
          optOutReason: 'Candidate requested opt-out in chat',
          source: 'Candidate Chat',
          updatedAt: now,
        };
        if (existingConsent) Object.assign(existingConsent, optConsent);
        else state.consents.push(optConsent);

        const optMsg =
          'You have been opted out from automated follow-up notifications. You can contact your recruiter directly anytime.';
        appendCommLog(state, {
          conversationId: conv.conversationId,
          submissionId: profile.submissionId,
          stage: context.currentStage,
          triggerKey: `CHAT-OPT::${makeId('A')}`,
          direction: 'outbound',
          channel: 'chatbot',
          senderType: 'system',
          senderLabel: 'TA360 Consent Guard',
          recipientAddress: profile.email,
          subject: '',
          body: optMsg,
          deliveryStatus: 'delivered',
          externalMessageId: '',
          errorMessage: '',
          createdAt: new Date().toISOString(),
        });
        conv.updatedAt = new Date().toISOString();
        await writeStateFile(state, dataDir);
        return {
          reply: optMsg,
          escalated: false,
          blockedByPause: false,
          conversation: conv,
        } satisfies ChatbotAskResult;
      }

      if (conv.aiPaused || conv.takenOverBy) {
        conv.updatedAt = now;
        await writeStateFile(state, dataDir);
        return {
          reply: '',
          escalated: conv.escalated,
          blockedByPause: true,
          message: `AI automation is paused${conv.takenOverBy ? ` (taken over by ${conv.takenOverBy})` : ''}. Message logged for manual recruiter reply.`,
          conversation: conv,
        } satisfies ChatbotAskResult;
      }

      const shouldEscalate = /\b(human|recruiter|manager|salary|ctc|negotiate|complaint|escalate|urgent)\b/i.test(
        question
      );
      if (shouldEscalate) {
        conv.escalated = true;
        conv.escalationReason = `Candidate query requires recruiter follow-up: "${question.slice(0, 140)}"`;
      }

      let rawReply = cleanMultiline(body.aiReplyOverride, 2500);
      if (!rawReply && ai) {
        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-helium',
            system_instruction:
              'You are the Credence TA360 recruitment follow-up assistant. ' +
              'Answer strictly and ONLY from the VERIFIED_TA360_RECORD JSON provided. ' +
              'CRITICAL RULES: Never invent, guess, or promise interview results, feedback, selection outcomes, dates, or offer updates. ' +
              'Only state an offer as sent or accepted if publicOfferStatus is "Sent" or "Accepted". ' +
              'If selectionStatus is "Pending" or information is missing, politely state it is currently under review and will be shared by the recruiter once finalized. ' +
              'Keep replies concise (2-4 plain-text sentences).',
            input: `VERIFIED_TA360_RECORD:\n${JSON.stringify(context)}\n\nCANDIDATE QUESTION:\n${question}`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          });
          rawReply = (interaction.output_text ?? '').trim();
        } catch {
          rawReply = '';
        }
      }
      if (!rawReply) {
        rawReply = buildDeterministicReply(context, shouldEscalate);
      }

      const replyText = enforceAntiHallucinationGuard(rawReply, context);
      const deliveryChannel: MessageChannel =
        sendToCandidate && (channel === 'email' || channel === 'whatsapp') ? channel : 'chatbot';

      let outLog: CommunicationLogEntry;
      if (deliveryChannel === 'email' || deliveryChannel === 'whatsapp') {
        const consent = getOrDefaultConsent(state, profile);
        if (
          (deliveryChannel === 'email' && !consent.emailConsent) ||
          (deliveryChannel === 'whatsapp' && !consent.whatsappConsent)
        ) {
          throw new FallbackDispatchError(
            400,
            'CONSENT_REQUIRED',
            `Candidate ${deliveryChannel} opt-in consent is not enabled.`
          );
        }
        outLog = await dispatchOutboundMessage(state, profile, conv, {
          stage: context.currentStage,
          triggerKey: `CHAT-OUT::${profile.submissionId}::${makeId('R')}`,
          channel: deliveryChannel,
          senderType: 'ai',
          senderLabel: 'Credence TA360 AI',
          subject: `Re: Your Application — ${context.jobTitle}`,
          body: replyText,
        });
      } else {
        outLog = appendCommLog(state, {
          conversationId: conv.conversationId,
          submissionId: profile.submissionId,
          stage: context.currentStage,
          triggerKey: `CHAT-OUT::${profile.submissionId}::${makeId('R')}`,
          direction: 'outbound',
          channel: 'chatbot',
          senderType: 'ai',
          senderLabel: 'Credence TA360 AI',
          recipientAddress: profile.email,
          subject: '',
          body: replyText,
          deliveryStatus: 'delivered',
          externalMessageId: '',
          errorMessage: '',
          createdAt: new Date().toISOString(),
        });
      }

      conv.lastOutboundAt = new Date().toISOString();
      conv.updatedAt = conv.lastOutboundAt;
      await writeStateFile(state, dataDir);

      return {
        reply: replyText,
        escalated: conv.escalated,
        blockedByPause: false,
        log: outLog,
        conversation: conv,
      } satisfies ChatbotAskResult;
    }

    if (action === 'tracker.chatbot.inboundWebhook') {
      const submissionId = cleanSingleLine(body.submissionId, 80);
      const message = cleanMultiline(body.message, 2000);
      const channelRaw = cleanSingleLine(body.channel || 'chatbot', 20).toLowerCase();
      const channel: MessageChannel =
        channelRaw === 'email' || channelRaw === 'whatsapp' ? channelRaw : 'chatbot';
      if (!submissionId || !message) {
        throw new FallbackDispatchError(
          400,
          'VALIDATION_ERROR',
          'submissionId and message are required.'
        );
      }
      const profiles = await fetchProfilesForActor(appsScriptEndpoint, token, actor);
      const profile = profiles.find((p) => p.submissionId === submissionId);
      if (!profile) {
        throw new FallbackDispatchError(
          404,
          'NOT_FOUND',
          `Candidate profile not found: ${submissionId}`
        );
      }
      const conv = ensureConversationForProfile(state, profile, '');
      const now = new Date().toISOString();
      const log = appendCommLog(state, {
        conversationId: conv.conversationId,
        submissionId: profile.submissionId,
        stage: conv.currentStage || 'General',
        triggerKey: `INBOUND::${profile.submissionId}::${makeId('INB')}`,
        direction: 'inbound',
        channel,
        senderType: 'candidate',
        senderLabel: profile.candidateName,
        recipientAddress: 'TA360',
        subject: '',
        body: message,
        deliveryStatus: 'delivered',
        externalMessageId: cleanSingleLine(body.externalMessageId, 120),
        errorMessage: '',
        createdAt: now,
      });
      conv.lastInboundAt = now;
      conv.lastChannel = channel;
      conv.updatedAt = now;
      await writeStateFile(state, dataDir);
      return { log, conversation: conv };
    }

    throw new FallbackDispatchError(
      400,
      'UNKNOWN_ACTION',
      `Unsupported interview automation action: ${action}`
    );
  });
}
