export type TrackerRole = 'SUPER_ADMIN' | 'ADMIN_MANAGER' | 'RECRUITER';
export type UpsertUserRole = 'SUPER_ADMIN' | 'Admin' | 'Manager' | 'Recruiter';
export type UserStatus = 'Active' | 'Inactive';
export type CompanyStatus = 'Active' | 'Inactive';
export type RequirementPriority = 'High' | 'Medium' | 'Low';
export type RequirementStatus = 'Open' | 'On Hold' | 'Closed';

export interface CompanyRecord {
  companyId: string;
  companyName: string;
  status: CompanyStatus;
  createdAt?: string;
  updatedAt?: string;
  primaryAdminEmail?: string;
  domain?: string;
  recruiterName?: string;
  recruiterRole?: string;
  companyWebsite?: string;
  interviewDateTime?: string;
  poc1Name?: string;
  poc1Email?: string;
  poc1Contact?: string;
  poc2Name?: string;
  poc2Email?: string;
  poc2Contact?: string;
  officeWorkingDays?: string;
  officeOpeningTime?: string;
  officeClosingTime?: string;
  notes?: string;
  folderId?: string;
  spreadsheetId?: string;
  resumesFolderId?: string;
  offersFolderId?: string;
  onboardingDocsFolderId?: string;
  backupsFolderId?: string;
  legacyCompanyId?: string;
  logoFileId?: string;
  logoMimeType?: string;
  logoFileName?: string;
  logoDataUri?: string;
}

export interface PlatformSettingRecord {
  settingKey: string;
  settingValue: string;
  description?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface TrackerUser {
  userId: string;
  name: string;
  email: string;
  role: TrackerRole | UpsertUserRole;
  storedRole?: string;
  displayRole?: string;
  status: UserStatus;
  createdAt: string;
  companyId?: string;
  managerId?: string;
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
  companyId?: string;
}

export interface DailyTarget {
  targetId: string;
  targetDate: string; // YYYY-MM-DD
  recruiterId: string;
  requirementId: string;
  dailyTarget: number;
  updatedBy: string;
  updatedAt: string;
  companyId?: string;
}

export interface MonthlyTarget {
  targetId: string;
  recruiterId: string;
  targetMonth: number; // 1–12
  targetYear: number;  // e.g. 2026
  monthlyTarget: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  companyId?: string;
}

export interface DailySubmission {
  submissionId: string;
  submissionDate: string; // YYYY-MM-DD
  recruiterId: string;
  requirementId: string;
  profilesSubmitted: number;
  notes: string;
  updatedAt: string;
  companyId?: string;
}

export interface TrackerState {
  companies?: CompanyRecord[];
  activeCompanyId?: string | null;
  users: TrackerUser[];
  requirements: HiringRequirement[];
  targets: DailyTarget[];
  monthlyTargets: MonthlyTarget[];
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

export interface RecruiterMonthlyPerformanceRow {
  recruiterId: string;
  recruiterName: string;
  recruiterEmail: string;
  targetId: string | null;
  targetMonth: number;
  targetYear: number;
  monthlyTarget: number | null;
  hasTarget: boolean;
  actualSubmitted: number;
  remainingTarget: number;
  achievementPct: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface MonthlyTeamSummary {
  totalMonthlyTarget: number;
  totalActualSubmitted: number;
  totalRemaining: number;
  overallAchievementPct: number;
  assignedCount: number;
  totalRecruiters: number;
}
