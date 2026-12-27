import { REGISTRATION_FIELDS } from '../config/registrationSchema';
import type {
  InterviewStatus,
  OfferStatus,
  ProfileStageCounts,
  ProfileStageField,
  ProfileSubmission,
  SelectionStatus,
  ShortlistStatus,
  SubmissionTrackingRow,
} from '../types/profileSubmission';

export const SHORTLIST_STATUS_OPTIONS: ShortlistStatus[] = [
  'Pending',
  'Shortlisted',
  'Rejected',
];

export const INTERVIEW_STATUS_OPTIONS: InterviewStatus[] = [
  'Pending',
  'Interviewed',
  'Not Interviewed',
];

export const SELECTION_STATUS_OPTIONS: SelectionStatus[] = [
  'Pending',
  'Selected',
  'Not Selected',
];

export const OFFER_STATUS_OPTIONS: OfferStatus[] = [
  'Pending',
  'Offered',
  'Not Offered',
];

export const STAGE_FIELD_LABELS: Record<ProfileStageField, string> = {
  shortlistStatus: 'Shortlist Status',
  interviewStatus: 'Interview Status',
  selectionStatus: 'Selection Status',
  offerStatus: 'Offer Status',
  doj: 'DOJ',
};

export const NOTICE_PERIOD_OPTIONS =
  REGISTRATION_FIELDS.find((f) => f.id === 'noticePeriod')?.options ?? [
    { label: 'Immediate / Available Now', value: 'Immediate' },
    { label: '15 Days or Less', value: '15 Days' },
    { label: '30 Days', value: '30 Days' },
    { label: '45 Days', value: '45 Days' },
    { label: '60 Days', value: '60 Days' },
    { label: '90 Days', value: '90 Days' },
    { label: 'Serving Notice Period', value: 'Serving Notice' },
  ];

export function computeProfileStageCounts(
  profiles: ProfileSubmission[]
): ProfileStageCounts {
  let shortlisted = 0;
  let rejected = 0;
  let interviewed = 0;
  let selected = 0;
  let offered = 0;
  let joined = 0;

  for (const p of profiles) {
    if (p.shortlistStatus === 'Shortlisted') shortlisted += 1;
    if (p.shortlistStatus === 'Rejected') rejected += 1;
    if (p.interviewStatus === 'Interviewed') interviewed += 1;
    if (p.selectionStatus === 'Selected') selected += 1;
    if (p.offerStatus === 'Offered') offered += 1;
    if (p.doj && p.doj.trim() !== '') joined += 1;
  }

  return {
    totalSubmitted: profiles.length,
    shortlisted,
    rejected,
    interviewed,
    selected,
    offered,
    joined,
  };
}

export function buildSubmissionTrackingRows(
  profiles: ProfileSubmission[]
): SubmissionTrackingRow[] {
  const buckets = new Map<
    string,
    { date: string; recruiterId: string; latestSubmissionAt: string; items: ProfileSubmission[] }
  >();

  for (const p of profiles) {
    const date = (p.createdAt || '').slice(0, 10) || 'Unknown';
    const key = `${date}::${p.recruiterId}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        date,
        recruiterId: p.recruiterId,
        latestSubmissionAt: p.createdAt,
        items: [p],
      });
    } else {
      existing.items.push(p);
      if ((p.createdAt || '') > existing.latestSubmissionAt) {
        existing.latestSubmissionAt = p.createdAt;
      }
    }
  }

  return Array.from(buckets.values())
    .map((bucket) => ({
      date: bucket.date,
      latestSubmissionAt: bucket.latestSubmissionAt,
      recruiterId: bucket.recruiterId,
      ...computeProfileStageCounts(bucket.items),
    }))
    .sort((a, b) => b.latestSubmissionAt.localeCompare(a.latestSubmissionAt));
}

export function formatSubmissionDateTime(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getStageStatusClass(status: string): string {
  switch (status) {
    case 'Shortlisted':
    case 'Interviewed':
    case 'Selected':
    case 'Offered':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Rejected':
    case 'Not Interviewed':
    case 'Not Selected':
    case 'Not Offered':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function getStageFilterValueOptions(
  stageField: ProfileStageField | ''
): string[] {
  switch (stageField) {
    case 'shortlistStatus':
      return SHORTLIST_STATUS_OPTIONS;
    case 'interviewStatus':
      return INTERVIEW_STATUS_OPTIONS;
    case 'selectionStatus':
      return SELECTION_STATUS_OPTIONS;
    case 'offerStatus':
      return OFFER_STATUS_OPTIONS;
    case 'doj':
      return ['Joined', 'Pending'];
    default:
      return [];
  }
}

export function displayOrDash(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const text = String(value).trim();
  return text ? text : '-';
}

export function formatCompactDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const trimmed = String(iso).trim();
  if (!trimmed) return '-';
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  });
}

export function formatExperienceCompact(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const text = String(value).trim();
  if (!text) return '-';
  if (/yrs?|years?/i.test(text)) return text;
  const num = Number(text);
  if (Number.isFinite(num)) {
    return `${num} yrs`;
  }
  return text;
}

export function parseNumericValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

export function parseNoticeDays(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = String(raw).trim().toLowerCase();
  if (!text) return null;
  if (text.includes('immediate') || text.includes('available now')) return 0;
  const num = parseNumericValue(text);
  if (num === null) return null;
  if (text.includes('month')) return Math.round(num * 30);
  if (text.includes('week')) return Math.round(num * 7);
  return Math.round(num);
}

export function getDriveViewUrl(
  resumeUrl: string | null | undefined,
  resumeFileId?: string | null
): string | null {
  const url = String(resumeUrl || '').trim();
  if (isSafeHttpUrl(url)) {
    return url;
  }
  const safeId = String(resumeFileId || '').trim();
  if (safeId && /^[A-Za-z0-9_-]{10,120}$/.test(safeId)) {
    return `https://drive.google.com/file/d/${encodeURIComponent(safeId)}/view`;
  }
  return null;
}

export function getDriveDownloadUrl(
  resumeUrl: string | null | undefined,
  resumeFileId?: string | null
): string | null {
  const safeId = String(resumeFileId || '').trim();
  if (safeId && /^[A-Za-z0-9_-]{10,120}$/.test(safeId)) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(safeId)}`;
  }
  const url = String(resumeUrl || '').trim();
  if (!isSafeHttpUrl(url)) return null;
  const fileMatch = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,120})/);
  if (fileMatch && fileMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileMatch[1])}`;
  }
  return url;
}

export function sortCandidateMatches<
  T extends { matchScore: number; totalExperience: string }
>(matches: T[], sortBy: 'relevance' | 'experience'): T[] {
  const copy = [...matches];
  copy.sort((a, b) => {
    if (sortBy === 'experience') {
      const expA = parseNumericValue(a.totalExperience) ?? -1;
      const expB = parseNumericValue(b.totalExperience) ?? -1;
      if (expB !== expA) return expB - expA;
      return b.matchScore - a.matchScore;
    }
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    const expA = parseNumericValue(a.totalExperience) ?? -1;
    const expB = parseNumericValue(b.totalExperience) ?? -1;
    return expB - expA;
  });
  return copy;
}

