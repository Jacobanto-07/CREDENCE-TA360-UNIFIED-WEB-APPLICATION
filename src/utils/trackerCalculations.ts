import type {
  DailySubmission,
  DailyTarget,
  DashboardSummary,
  DatePerformanceRow,
  HiringRequirement,
  RecruiterPerformanceRow,
  RequirementPerformanceRow,
  TrackerState,
  TrackerUser,
} from '../types/tracker';

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentMonthPrefix(): string {
  return getTodayIsoDate().slice(0, 7);
}

export function getWeekDateBounds(anchorDateStr: string): { start: string; end: string } {
  const parsed = new Date(`${anchorDateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    const today = getTodayIsoDate();
    return { start: today, end: today };
  }
  const dayOfWeek = parsed.getDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(parsed);
  monday.setDate(parsed.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  return { start: fmt(monday), end: fmt(sunday) };
}

export function calculateAchievementPct(submitted: number, target: number): number {
  if (!Number.isFinite(target) || target <= 0) return 0;
  return Math.round((Math.max(0, submitted) / target) * 1000) / 10;
}

export function calculatePending(submitted: number, target: number): number {
  return Math.max(0, target - submitted);
}

export function isDateInRange(
  dateStr: string,
  mode: 'daily' | 'weekly' | 'monthly',
  anchorDate: string,
  monthStr: string
): boolean {
  if (mode === 'daily') {
    return dateStr === anchorDate;
  }
  if (mode === 'monthly') {
    return dateStr.startsWith(monthStr);
  }
  const { start, end } = getWeekDateBounds(anchorDate);
  return dateStr >= start && dateStr <= end;
}

/**
 * Deduplicate targets by (targetDate, recruiterId, requirementId) keeping latest updated record
 * so accidental duplicate rows in Google Sheets never inflate assigned targets.
 */
export function dedupeTargets(targets: DailyTarget[]): DailyTarget[] {
  const map = new Map<string, DailyTarget>();
  for (const t of targets) {
    const key = `${t.targetDate}::${t.recruiterId}::${t.requirementId}`;
    const existing = map.get(key);
    if (!existing || t.updatedAt >= existing.updatedAt) {
      map.set(key, t);
    }
  }
  return Array.from(map.values());
}

/**
 * Deduplicate submissions by (submissionDate, recruiterId, requirementId) keeping latest updated record
 * so duplicate submissions never inflate counts.
 */
export function dedupeSubmissions(submissions: DailySubmission[]): DailySubmission[] {
  const map = new Map<string, DailySubmission>();
  for (const s of submissions) {
    const key = `${s.submissionDate}::${s.recruiterId}::${s.requirementId}`;
    const existing = map.get(key);
    if (!existing || s.updatedAt >= existing.updatedAt) {
      map.set(key, s);
    }
  }
  return Array.from(map.values());
}

export function computeDashboardSummary(
  state: TrackerState,
  dateStr: string = getTodayIsoDate()
): DashboardSummary {
  const activeRequirements = state.requirements.filter((r) => r.status === 'Open');
  const activeRecruiters = state.users.filter(
    (u) => u.role === 'Recruiter' && u.status === 'Active'
  );

  const uniqueTargets = dedupeTargets(state.targets).filter(
    (t) => t.targetDate === dateStr
  );
  const uniqueSubmissions = dedupeSubmissions(state.submissions).filter(
    (s) => s.submissionDate === dateStr
  );

  const todayTarget = uniqueTargets.reduce((sum, t) => sum + Math.max(0, t.dailyTarget), 0);
  const todaySubmitted = uniqueSubmissions.reduce(
    (sum, s) => sum + Math.max(0, s.profilesSubmitted),
    0
  );
  const todayPending = calculatePending(todaySubmitted, todayTarget);

  return {
    activeRequirementsCount: activeRequirements.length,
    activeRecruitersCount: activeRecruiters.length,
    todayTarget,
    todaySubmitted,
    todayPending,
    overallAchievementPct: calculateAchievementPct(todaySubmitted, todayTarget),
  };
}

export function computeRecruiterPerformance(
  state: TrackerState,
  mode: 'daily' | 'weekly' | 'monthly',
  anchorDate: string,
  monthStr: string,
  scopedRecruiterId?: string
): RecruiterPerformanceRow[] {
  const recruiters = state.users.filter(
    (u) =>
      u.role === 'Recruiter' &&
      (!scopedRecruiterId || u.userId === scopedRecruiterId)
  );

  const targets = dedupeTargets(state.targets).filter((t) =>
    isDateInRange(t.targetDate, mode, anchorDate, monthStr)
  );
  const submissions = dedupeSubmissions(state.submissions).filter((s) =>
    isDateInRange(s.submissionDate, mode, anchorDate, monthStr)
  );

  return recruiters.map((recruiter) => {
    const assignedCount = state.requirements.filter(
      (r) => r.status === 'Open' && r.assignedRecruiterIds.includes(recruiter.userId)
    ).length;

    const target = targets
      .filter((t) => t.recruiterId === recruiter.userId)
      .reduce((sum, t) => sum + Math.max(0, t.dailyTarget), 0);

    const submitted = submissions
      .filter((s) => s.recruiterId === recruiter.userId)
      .reduce((sum, s) => sum + Math.max(0, s.profilesSubmitted), 0);

    return {
      recruiterId: recruiter.userId,
      recruiterName: recruiter.name,
      recruiterEmail: recruiter.email,
      assignedRequirementsCount: assignedCount,
      target,
      submitted,
      pending: calculatePending(submitted, target),
      achievementPct: calculateAchievementPct(submitted, target),
    };
  });
}

export function computeRequirementPerformance(
  state: TrackerState,
  mode: 'daily' | 'weekly' | 'monthly',
  anchorDate: string,
  monthStr: string,
  scopedRecruiterId?: string
): RequirementPerformanceRow[] {
  const userNameMap = new Map<string, string>(
    state.users.map((u) => [u.userId, u.name])
  );

  const requirements = scopedRecruiterId
    ? state.requirements.filter((r) =>
        r.assignedRecruiterIds.includes(scopedRecruiterId)
      )
    : state.requirements;

  const targets = dedupeTargets(state.targets).filter(
    (t) =>
      isDateInRange(t.targetDate, mode, anchorDate, monthStr) &&
      (!scopedRecruiterId || t.recruiterId === scopedRecruiterId)
  );
  const submissions = dedupeSubmissions(state.submissions).filter(
    (s) =>
      isDateInRange(s.submissionDate, mode, anchorDate, monthStr) &&
      (!scopedRecruiterId || s.recruiterId === scopedRecruiterId)
  );

  return requirements.map((req: HiringRequirement) => {
    const target = targets
      .filter((t) => t.requirementId === req.requirementId)
      .reduce((sum, t) => sum + Math.max(0, t.dailyTarget), 0);

    const submitted = submissions
      .filter((s) => s.requirementId === req.requirementId)
      .reduce((sum, s) => sum + Math.max(0, s.profilesSubmitted), 0);

    const assignedNames = req.assignedRecruiterIds
      .map((id) => userNameMap.get(id) ?? id)
      .filter(Boolean);

    return {
      requirementId: req.requirementId,
      jobTitle: req.jobTitle,
      department: req.department,
      location: req.location,
      openings: req.openings,
      priority: req.priority,
      status: req.status,
      assignedRecruiterNames: assignedNames,
      target,
      submitted,
      pending: calculatePending(submitted, target),
      achievementPct: calculateAchievementPct(submitted, target),
    };
  });
}

export function computeDateBreakdown(
  state: TrackerState,
  mode: 'daily' | 'weekly' | 'monthly',
  anchorDate: string,
  monthStr: string,
  scopedRecruiterId?: string
): DatePerformanceRow[] {
  const targets = dedupeTargets(state.targets).filter(
    (t) =>
      isDateInRange(t.targetDate, mode, anchorDate, monthStr) &&
      (!scopedRecruiterId || t.recruiterId === scopedRecruiterId)
  );
  const submissions = dedupeSubmissions(state.submissions).filter(
    (s) =>
      isDateInRange(s.submissionDate, mode, anchorDate, monthStr) &&
      (!scopedRecruiterId || s.recruiterId === scopedRecruiterId)
  );

  const dateMap = new Map<string, { target: number; submitted: number }>();

  for (const t of targets) {
    const bucket = dateMap.get(t.targetDate) ?? { target: 0, submitted: 0 };
    bucket.target += Math.max(0, t.dailyTarget);
    dateMap.set(t.targetDate, bucket);
  }
  for (const s of submissions) {
    const bucket = dateMap.get(s.submissionDate) ?? { target: 0, submitted: 0 };
    bucket.submitted += Math.max(0, s.profilesSubmitted);
    dateMap.set(s.submissionDate, bucket);
  }

  return Array.from(dateMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, sums]) => ({
      date,
      target: sums.target,
      submitted: sums.submitted,
      pending: calculatePending(sums.submitted, sums.target),
      achievementPct: calculateAchievementPct(sums.submitted, sums.target),
    }));
}

export function getActiveRecruiters(users: TrackerUser[]): TrackerUser[] {
  return users.filter((u) => u.role === 'Recruiter' && u.status === 'Active');
}
