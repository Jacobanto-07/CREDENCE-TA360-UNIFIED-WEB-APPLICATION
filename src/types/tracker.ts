export type TrackerRole = 'Admin' | 'Recruiter';
export type UserStatus = 'Active' | 'Inactive';
export type RequirementPriority = 'High' | 'Medium' | 'Low';
export type RequirementStatus = 'Open' | 'On Hold' | 'Closed';

export interface TrackerUser {
  userId: string;
  name: string;
  email: string;
  role: TrackerRole;
  status: UserStatus;
  createdAt: string;
}

export type JdSource = 'Manual' | 'AI' | '';

export interface HiringRequirement {
  requirementId: string;
  jobTitle: string;
  department: string;
  location: string;
  openings: number;
  assignedRecruiterIds: string[];
  priority: RequirementPriority;
  status: RequirementStatus;
  createdAt: string;
  updatedAt: string;
  companyName?: string;
  experience?: string;
  skills?: string;
  jobDescription?: string;
  jdSource?: JdSource;
}

export interface DailyTarget {
  targetId: string;
  targetDate: string; // YYYY-MM-DD
  recruiterId: string;
  requirementId: string;
  dailyTarget: number;
  updatedBy: string;
  updatedAt: string;
}

export interface DailySubmission {
  submissionId: string;
  submissionDate: string; // YYYY-MM-DD
  recruiterId: string;
  requirementId: string;
  profilesSubmitted: number;
  notes: string;
  updatedAt: string;
}

export interface TrackerState {
  users: TrackerUser[];
  requirements: HiringRequirement[];
  targets: DailyTarget[];
  submissions: DailySubmission[];
}

export interface RecruiterPerformanceRow {
  recruiterId: string;
  recruiterName: string;
  recruiterEmail: string;
  assignedRequirementsCount: number;
  target: number;
  submitted: number;
  pending: number;
  achievementPct: number;
}

export interface RequirementPerformanceRow {
  requirementId: string;
  jobTitle: string;
  department: string;
  location: string;
  openings: number;
  priority: RequirementPriority;
  status: RequirementStatus;
  assignedRecruiterNames: string[];
  target: number;
  submitted: number;
  pending: number;
  achievementPct: number;
}

export interface DatePerformanceRow {
  date: string;
  target: number;
  submitted: number;
  pending: number;
  achievementPct: number;
}

export interface DashboardSummary {
  activeRequirementsCount: number;
  activeRecruitersCount: number;
  todayTarget: number;
  todaySubmitted: number;
  todayPending: number;
  overallAchievementPct: number;
}
