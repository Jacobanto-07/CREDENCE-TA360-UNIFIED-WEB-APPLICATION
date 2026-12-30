export type CalendarProvider = 'google' | 'microsoft';
export type ScheduleCalendarProvider = CalendarProvider | 'ics_email';
export type MeetingProvider =
  | 'google_meet'
  | 'google_meet_pending'
  | 'google_meet_failed'
  | 'microsoft_teams'
  | 'custom'
  | 'none';
export type MeetLinkStatus = 'ready' | 'pending' | 'failed' | 'not_configured';
export type ScheduleStatus = 'Scheduled' | 'Rescheduled' | 'Completed' | 'Cancelled';

export type FollowupStage =
  | 'Profile Submission'
  | 'Interview Scheduling'
  | 'Interview Completion'
  | 'Offer'
  | 'Joining';

export type FollowupChannel = 'email' | 'whatsapp' | 'both';
export type MessageChannel = 'email' | 'whatsapp';

export interface CalendarConnectionMeta {
  connectionId: string;
  userId: string;
  userEmail: string;
  provider: CalendarProvider;
  accountEmail: string;
  displayName: string;
  status: 'Connected' | 'Disconnected';
  scopes: string;
  tokenExpiresAt: string;
  connectedAt: string;
  updatedAt: string;
}

export interface BackendAutomationCapabilities {
  googleConfigured: boolean;
  microsoftConfigured: boolean;
  whatsappConfigured: boolean;
  geminiConfigured: boolean;
}

export interface CalendarStatusResponse {
  connection: CalendarConnectionMeta | null;
  connections: CalendarConnectionMeta[];
  capabilities: BackendAutomationCapabilities;
  emailInvitesSupported: boolean;
  loginEmail: string;
  masterCalendarAvailable?: boolean;
  effectiveCalendarProvider?: 'google' | 'microsoft' | 'none';
  effectiveCalendarLabel?: string;
}

export interface AvailabilityConflict {
  scheduleId: string;
  candidateName: string;
  roundName: string;
  startTimeIso: string;
  endTimeIso: string;
  reason: string;
}

export interface ExternalBusySlot {
  start: string;
  end: string;
  account: string;
  status?: string;
}

export interface AvailabilityCheckResult {
  available: boolean;
  providerChecked: 'ta360_internal' | 'google' | 'microsoft';
  connectedAccountEmail: string;
  internalConflicts: AvailabilityConflict[];
  externalBusySlots: ExternalBusySlot[];
  warning: string;
}

export interface InterviewScheduleRecord {
  scheduleId: string;
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  roundName: string;
  roundNumber: number;
  startTimeIso: string;
  endTimeIso: string;
  timezone: string;
  calendarProvider: ScheduleCalendarProvider;
  organizerEmail: string;
  interviewerName: string;
  interviewerEmail: string;
  attendeeEmails: string;
  externalEventId: string;
  calendarEventLink: string;
  meetingProvider: MeetingProvider;
  meetUrl: string;
  meetStatus?: MeetLinkStatus;
  meetError?: string;
  scheduleStatus: ScheduleStatus;
  inviteSentAt: string;
  icsUid: string;
  icsSequence: number;
  notes: string;
  linkedInterviewId: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface InviteDeliveryResult {
  sent: boolean;
  recipients: string[];
  providerUsed: 'MailApp' | 'GmailApp' | 'none';
  remainingQuota: number | null;
  method: 'REQUEST' | 'CANCEL';
  error: string;
}

export interface ScheduleMutationResult {
  schedule: InterviewScheduleRecord;
  inviteDelivery?: InviteDeliveryResult;
  meetStatus?: MeetLinkStatus;
  meetError?: string;
}

export interface ScheduleListResponse {
  schedules: InterviewScheduleRecord[];
  calendarConnection: CalendarConnectionMeta | null;
  capabilities: BackendAutomationCapabilities;
  masterCalendarAvailable?: boolean;
  effectiveCalendarProvider?: 'google' | 'microsoft' | 'none';
  effectiveCalendarLabel?: string;
}

export interface UpsertInterviewScheduleInput {
  scheduleId?: string;
  submissionId: string;
  roundName: string;
  roundNumber: number;
  startTimeIso: string;
  endTimeIso: string;
  timezone: string;
  interviewerName: string;
  interviewerEmail: string;
  attendeeEmails?: string;
  customMeetUrl?: string;
  notes?: string;
  ignoreConflicts?: boolean;
  sendInvites?: boolean;
  idempotencyKey?: string;
  pregeneratedEventId?: string;
  pregeneratedUseMaster?: boolean;
}

export interface GenerateMeetLinkResult {
  meetUrl: string;
  meetStatus: MeetLinkStatus;
  meetError: string;
  externalEventId: string;
  calendarEventLink: string;
  calendarProvider: ScheduleCalendarProvider;
  organizerLabel: string;
  usedMasterCalendar: boolean;
  preserved?: boolean;
  schedule?: InterviewScheduleRecord;
}

export interface FollowupRule {
  ruleId: string;
  stage: FollowupStage;
  delayMinutes: number;
  channel: FollowupChannel;
  enabled: boolean;
  subjectTemplate: string;
  templateText: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CandidateConsent {
  submissionId: string;
  candidateEmail: string;
  candidatePhone: string;
  emailConsent: boolean;
  whatsappConsent: boolean;
  optedOutAt: string;
  optOutReason: string;
  source: string;
  updatedAt: string;
}

export interface FollowupConversation {
  conversationId: string;
  submissionId: string;
  requirementId: string;
  recruiterId: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  currentStage: string;
  aiPaused: boolean;
  takenOverBy: string;
  escalated: boolean;
  escalationReason: string;
  lastChannel: string;
  lastInboundAt: string;
  lastOutboundAt: string;
  updatedAt: string;
}

export interface CommunicationLogEntry {
  messageId: string;
  conversationId: string;
  submissionId: string;
  stage: string;
  triggerKey: string;
  direction: 'inbound' | 'outbound';
  channel: MessageChannel;
  senderType: 'ai' | 'recruiter' | 'candidate' | 'system';
  senderLabel: string;
  recipientAddress: string;
  subject: string;
  body: string;
  deliveryStatus:
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'skipped_no_consent'
    | 'skipped_paused';
  externalMessageId: string;
  errorMessage: string;
  createdAt: string;
}

export interface FollowupOverviewResponse {
  rules: FollowupRule[];
  consents: CandidateConsent[];
  conversations: FollowupConversation[];
  logs: CommunicationLogEntry[];
  capabilities: BackendAutomationCapabilities;
}
