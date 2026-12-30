import type {
  InterviewScheduleRecord,
  MeetLinkStatus,
} from '../types/interviewAutomation';

export function isSafeMeetingUrl(url: string | undefined | null): boolean {
  const s = String(url ?? '').trim();
  if (!s) return false;
  return /^https?:\/\/\S+$/i.test(s);
}

export function isGoogleMeetUrl(url: string | undefined | null): boolean {
  return /^https:\/\/meet\.google\.com\//i.test(String(url ?? '').trim());
}

export function getMeetingProviderLabel(
  provider: string | undefined | null,
  meetUrl?: string | null
): string {
  if (provider === 'google_meet' || isGoogleMeetUrl(meetUrl)) return 'Google Meet';
  if (provider === 'google_meet_pending') return 'Google Meet (Pending)';
  if (provider === 'google_meet_failed') return 'Google Meet (Failed)';
  if (provider === 'microsoft_teams') return 'Microsoft Teams';
  if (provider === 'custom') return 'Video Link';
  return 'ICS Invite';
}

export interface MeetingStatusInfo {
  status: MeetLinkStatus;
  label: string;
  buttonLabel: string;
  description: string;
  safeUrl: string;
}

export function getMeetingStatusInfo(
  schedule: Pick<
    InterviewScheduleRecord,
    'meetUrl' | 'meetingProvider' | 'meetStatus' | 'meetError' | 'calendarProvider'
  >
): MeetingStatusInfo {
  const trimmedUrl = String(schedule.meetUrl ?? '').trim();
  const safeUrl = isSafeMeetingUrl(trimmedUrl) ? trimmedUrl : '';

  if (safeUrl) {
    const label = getMeetingProviderLabel(schedule.meetingProvider, safeUrl);
    return {
      status: 'ready',
      label,
      buttonLabel: label === 'Video Link' ? 'Join Meeting' : label,
      description: `Join via ${label}`,
      safeUrl,
    };
  }

  if (
    schedule.meetStatus === 'pending' ||
    schedule.meetingProvider === 'google_meet_pending'
  ) {
    return {
      status: 'pending',
      label: 'Google Meet Pending',
      buttonLabel: 'Google Meet Pending',
      description:
        schedule.meetError ||
        'Google Meet link generation is still pending in Google Calendar. Refresh or reschedule shortly.',
      safeUrl: '',
    };
  }

  if (
    schedule.meetStatus === 'failed' ||
    schedule.meetingProvider === 'google_meet_failed'
  ) {
    return {
      status: 'failed',
      label: 'Google Meet Failed',
      buttonLabel: 'Google Meet Failed',
      description:
        schedule.meetError ||
        'Google Meet link could not be generated automatically. Check the connected Google Calendar account and permissions, then reschedule to retry.',
      safeUrl: '',
    };
  }

  return {
    status: 'not_configured',
    label: schedule.calendarProvider === 'google' ? 'No Meet Link' : 'ICS Invite',
    buttonLabel: '',
    description:
      'No video link attached. Connect Google Calendar or Outlook to generate one automatically.',
    safeUrl: '',
  };
}
