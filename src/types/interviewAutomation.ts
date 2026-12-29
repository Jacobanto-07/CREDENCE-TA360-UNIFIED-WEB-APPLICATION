export type CalendarProvider = 'google' | 'microsoft';
export type ScheduleCalendarProvider = CalendarProvider | 'ics_email';
export type MeetingProvider = 'google_meet' | 'microsoft_teams' | 'custom' | 'none';
export type ScheduleStatus = 'Scheduled' | 'Rescheduled' | 'Completed' | 'Cancelled';

export type FollowupStage =
  | 'Profile Submission'
  | 'Interview Scheduling'
  | 'Interview Completion'
  | 'Offer'
  | 'Joining';

export type FollowupChannel = 'email' | 'whatsapp' | 'both';
export type MessageChannel = 'email' | 'whatsapp' | 'chatbot';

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
}

export interface ScheduleListResponse {
  schedules: InterviewScheduleRecord[];
  calendarConnection: CalendarConnectionMeta | null;
  capabilities: BackendAutomationCapabilities;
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

export interface ChatbotGroundedContext {
  submissionId: string;
  candidateName: string;
  candidateEmail: string;
  jobTitle: string;
  companyName: string;
  location: string;
  shortlistStatus: string;
  interviewStatus: string;
  selectionStatus: string;
  publicOfferStatus: string;
  onboardingStatus: string;
  joiningDate: string;
  currentStage: string;
  upcomingSchedules: Array<{
    roundName: string;
    startTimeIso: string;
    endTimeIso: string;
    timezone: string;
    meetUrl: string;
    scheduleStatus: string;
  }>;
  completedRoundsCount: number;
}

export interface ChatbotContextResponse {
  context: ChatbotGroundedContext;
  conversation: FollowupConversation;
  consent: CandidateConsent;
  messages: CommunicationLogEntry[];
}

export interface ChatbotAskResult {
  reply: string;
  escalated: boolean;
  blockedByPause: boolean;
  message?: string;
  log?: CommunicationLogEntry;
  conversation: FollowupConversation;
}
