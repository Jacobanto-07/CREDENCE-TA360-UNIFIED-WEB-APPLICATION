import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarRange,
  CheckCircle2,
  Pencil,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import type { MonthlyTarget } from '../../types/tracker';
import {
  MONTH_NAMES,
  calculateAchievementPct,
  calculatePending,
  computeMonthlyRecruiterTargets,
  computeMonthlyTeamSummary,
  dedupeMonthlyTargets,
  dedupeSubmissions,
  formatMonthYearLabel,
  getActiveRecruiters,
  getCurrentMonthYear,
  toMonthPrefix,
} from '../../utils/trackerCalculations';

interface TargetTableRow {
  key: string;
  targetId: string | null;
  recruiterId: string;
  recruiterName: string;
  recruiterEmail: string;
  targetMonth: number;
  targetYear: number;
  monthlyTarget: number | null;
  hasTarget: boolean;
  actualSubmitted: number;
  remainingTarget: number;
  achievementPct: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

function formatUpdatedTimestamp(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function validatePositiveWholeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1) return null;
  return num;
}

export function AdminMonthlyTargetsPage() {
  const { user } = useAuth();
  const { state, saveMonthlyTarget, editMonthlyTarget } = useTracker();
  const current = useMemo(() => getCurrentMonthYear(), []);
  const formSectionRef = useRef<HTMLElement | null>(null);

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = current.year - 2; y <= current.year + 2; y += 1) {
      years.push(y);
    }
    return years;
  }, [current.year]);

  const activeRecruiters = useMemo(
    () => getActiveRecruiters(state.users),
    [state.users]
  );

  const userMap = useMemo(
    () => new Map(state.users.map((u) => [u.userId, u])),
    [state.users]
  );

  const allMonthlyTargets = useMemo(
    () => dedupeMonthlyTargets(state.monthlyTargets ?? []),
    [state.monthlyTargets]
  );

  const allSubmissions = useMemo(
    () => dedupeSubmissions(state.submissions),
    [state.submissions]
  );

  // Form state
  const [editingTargetId, setEditingTargetId] = useState<string | null>(null);
  const [recruiterId, setRecruiterId] = useState<string>('');
  const [targetMonth, setTargetMonth] = useState<number>(current.month);
  const [targetYear, setTargetYear] = useState<number>(current.year);
  const [monthlyTargetInput, setMonthlyTargetInput] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Filter state
  const [filterMonth, setFilterMonth] = useState<string>(String(current.month));
  const [filterYear, setFilterYear] = useState<string>(String(current.year));
  const [filterRecruiterId, setFilterRecruiterId] = useState<string>('all');

  useEffect(() => {
    document.title = 'Monthly Targets — Admin Portal | Credence TA360';
  }, []);

  useEffect(() => {
    if (!editingTargetId && !recruiterId && activeRecruiters.length > 0) {
      setRecruiterId(activeRecruiters[0].userId);
    }
  }, [editingTargetId, recruiterId, activeRecruiters]);

  const selectableRecruiters = useMemo(() => {
    if (!editingTargetId || !recruiterId) return activeRecruiters;
    if (activeRecruiters.some((r) => r.userId === recruiterId)) {
      return activeRecruiters;
    }
    const existingUser = userMap.get(recruiterId);
    return existingUser ? [existingUser, ...activeRecruiters] : activeRecruiters;
  }, [activeRecruiters, editingTargetId, recruiterId, userMap]);

  const matchingExistingTarget = useMemo<MonthlyTarget | null>(() => {
    if (!recruiterId) return null;
    return (
      allMonthlyTargets.find(
        (t) =>
          t.recruiterId === recruiterId &&
          t.targetMonth === targetMonth &&
          t.targetYear === targetYear
      ) ?? null
    );
  }, [allMonthlyTargets, recruiterId, targetMonth, targetYear]);

  const isDuplicateConflict =
    matchingExistingTarget !== null &&
    (!editingTargetId || matchingExistingTarget.targetId !== editingTargetId);

  const filterYearsWithData = useMemo(() => {
    const set = new Set<number>(yearOptions);
    for (const t of allMonthlyTargets) {
      if (t.targetYear) set.add(t.targetYear);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [yearOptions, allMonthlyTargets]);

  const isSpecificPeriod = filterMonth !== 'all' && filterYear !== 'all';

  const tableRows = useMemo<TargetTableRow[]>(() => {
    if (isSpecificPeriod) {
      const m = Number(filterMonth);
      const y = Number(filterYear);
      const computed = computeMonthlyRecruiterTargets(
        state,
        m,
        y,
        filterRecruiterId === 'all' ? undefined : filterRecruiterId
      );
      return computed
        .filter((row) => {
          if (row.hasTarget) return true;
          const u = userMap.get(row.recruiterId);
          return !u || u.status === 'Active';
        })
        .map((row) => ({
          key: row.targetId ?? `${row.recruiterId}::${y}::${m}`,
          targetId: row.targetId,
          recruiterId: row.recruiterId,
          recruiterName: row.recruiterName,
          recruiterEmail: row.recruiterEmail,
          targetMonth: row.targetMonth,
          targetYear: row.targetYear,
          monthlyTarget: row.monthlyTarget,
          hasTarget: row.hasTarget,
          actualSubmitted: row.actualSubmitted,
          remainingTarget: row.remainingTarget,
          achievementPct: row.achievementPct,
          updatedBy: row.updatedBy,
          updatedAt: row.updatedAt,
        }))
        .sort((a, b) => a.recruiterName.localeCompare(b.recruiterName));
    }

    const filtered = allMonthlyTargets.filter((t) => {
      if (filterMonth !== 'all' && t.targetMonth !== Number(filterMonth)) {
        return false;
      }
      if (filterYear !== 'all' && t.targetYear !== Number(filterYear)) {
        return false;
      }
      if (filterRecruiterId !== 'all' && t.recruiterId !== filterRecruiterId) {
        return false;
      }
      return true;
    });

    return filtered
      .map((t) => {
        const u = userMap.get(t.recruiterId);
        const prefix = toMonthPrefix(t.targetMonth, t.targetYear);
        const actualSubmitted = allSubmissions
          .filter(
            (s) =>
              s.recruiterId === t.recruiterId &&
              s.submissionDate.startsWith(prefix)
          )
          .reduce((sum, s) => sum + Math.max(0, s.profilesSubmitted), 0);

        return {
          key: t.targetId,
          targetId: t.targetId,
          recruiterId: t.recruiterId,
          recruiterName: u?.name ?? t.recruiterId,
          recruiterEmail: u?.email ?? '',
          targetMonth: t.targetMonth,
          targetYear: t.targetYear,
          monthlyTarget: t.monthlyTarget,
          hasTarget: t.monthlyTarget > 0,
          actualSubmitted,
          remainingTarget: calculatePending(actualSubmitted, t.monthlyTarget),
          achievementPct: calculateAchievementPct(actualSubmitted, t.monthlyTarget),
          updatedBy: t.updatedBy || null,
          updatedAt: t.updatedAt || null,
        };
      })
      .sort((a, b) => {
        if (b.targetYear !== a.targetYear) return b.targetYear - a.targetYear;
        if (b.targetMonth !== a.targetMonth) return b.targetMonth - a.targetMonth;
        return a.recruiterName.localeCompare(b.recruiterName);
      });
  }, [
    isSpecificPeriod,
    filterMonth,
    filterYear,
    filterRecruiterId,
    state,
    allMonthlyTargets,
    allSubmissions,
    userMap,
  ]);

  const periodTeamSummary = useMemo(() => {
    if (!isSpecificPeriod) return null;
    const rowsForSummary = tableRows.map((row) => ({
      recruiterId: row.recruiterId,
      recruiterName: row.recruiterName,
      recruiterEmail: row.recruiterEmail,
      targetId: row.targetId,
      targetMonth: row.targetMonth,
      targetYear: row.targetYear,
      monthlyTarget: row.monthlyTarget,
      hasTarget: row.hasTarget,
      actualSubmitted: row.actualSubmitted,
      remainingTarget: row.remainingTarget,
      achievementPct: row.achievementPct,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy,
    }));
    return computeMonthlyTeamSummary(rowsForSummary);
  }, [isSpecificPeriod, tableRows]);

  function startEditRow(row: TargetTableRow) {
    setFeedback(null);
    setRecruiterId(row.recruiterId);
    setTargetMonth(row.targetMonth);
    setTargetYear(row.targetYear);
    if (row.hasTarget && row.targetId && row.monthlyTarget !== null) {
      setEditingTargetId(row.targetId);
      setMonthlyTargetInput(String(row.monthlyTarget));
    } else {
      setEditingTargetId(null);
      setMonthlyTargetInput('');
    }
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function startEditExisting(target: MonthlyTarget) {
    setFeedback(null);
    setEditingTargetId(target.targetId);
    setRecruiterId(target.recruiterId);
    setTargetMonth(target.targetMonth);
    setTargetYear(target.targetYear);
    setMonthlyTargetInput(String(target.monthlyTarget));
  }

  function resetForm() {
    setEditingTargetId(null);
    setMonthlyTargetInput('');
    setFeedback(null);
  }

  function resetFilters() {
    setFilterMonth(String(current.month));
    setFilterYear(String(current.year));
    setFilterRecruiterId('all');
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    if (!recruiterId) {
      setFeedback({
        type: 'error',
        text: 'Select a recruiter before saving a monthly target.',
      });
      return;
    }

    const validatedTarget = validatePositiveWholeNumber(monthlyTargetInput);
    if (validatedTarget === null) {
      setFeedback({
        type: 'error',
        text: 'Monthly target must be a positive whole number (1 or higher).',
      });
      return;
    }

    if (isDuplicateConflict) {
      const label = formatMonthYearLabel(targetMonth, targetYear);
      const name = userMap.get(recruiterId)?.name ?? 'this recruiter';
      setFeedback({
        type: 'error',
        text: `A monthly target already exists for ${name} in ${label}. Use Edit Existing to update it.`,
      });
      return;
    }

    setSaving(true);
    try {
      const label = formatMonthYearLabel(targetMonth, targetYear);
      if (editingTargetId) {
        await editMonthlyTarget({
          targetId: editingTargetId,
          recruiterId,
          targetMonth,
          targetYear,
          monthlyTarget: validatedTarget,
          updatedBy: user?.id ?? 'Admin',
        });
        setFeedback({
          type: 'success',
          text: `Monthly target updated to ${validatedTarget} profiles for ${label}.`,
        });
        setEditingTargetId(null);
        setMonthlyTargetInput('');
      } else {
        await saveMonthlyTarget({
          recruiterId,
          targetMonth,
          targetYear,
          monthlyTarget: validatedTarget,
          createOnly: true,
          updatedBy: user?.id ?? 'Admin',
        });
        setFeedback({
          type: 'success',
          text: `Monthly target of ${validatedTarget} profiles saved for ${label}.`,
        });
        setMonthlyTargetInput('');
      }
      setFilterMonth(String(targetMonth));
      setFilterYear(String(targetYear));
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Unable to save monthly target.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Quota Allocation</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight mt-1">
            Monthly Recruiter Targets
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Assign one overall monthly profile target per recruiter and month. Daily targets remain managed separately.
          </p>
        </div>

        <Link
          to="/admin/targets"
          className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto transition-colors"
        >
          <span>Manage Daily Targets</span>
        </Link>
      </div>

      {/* Create / Edit Form */}
      <section
        ref={formSectionRef}
        aria-label="Set monthly recruiter target"
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6"
      >
        <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {editingTargetId ? 'Edit Monthly Target' : 'Assign Monthly Target'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Each recruiter can have one unique monthly target for a given month and year.
            </p>
          </div>
          {editingTargetId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 self-start sm:self-auto"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {isDuplicateConflict && matchingExistingTarget && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                A target of{' '}
                <strong className="font-mono tabular-nums">
                  {matchingExistingTarget.monthlyTarget}
                </strong>{' '}
                profiles is already assigned for{' '}
                <strong>{userMap.get(recruiterId)?.name ?? recruiterId}</strong> in{' '}
                <strong>{formatMonthYearLabel(targetMonth, targetYear)}</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => startEditExisting(matchingExistingTarget)}
              className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-900 hover:bg-amber-800 text-white text-xs font-medium whitespace-nowrap self-start sm:self-auto"
            >
              Edit Existing Target
            </button>
          </div>
        )}

        {selectableRecruiters.length === 0 ? (
          <div className="mt-5 text-xs text-slate-600 flex flex-wrap items-center gap-3">
            <span>Add an active recruiter first before assigning monthly targets.</span>
            <Link
              to="/admin/recruiters"
              className="font-medium text-blue-700 hover:underline"
            >
              Go to Recruiters
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end"
          >
            <div>
              <label
                htmlFor="monthly-target-recruiter"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Recruiter
              </label>
              <select
                id="monthly-target-recruiter"
                value={recruiterId}
                onChange={(e) => setRecruiterId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {selectableRecruiters.map((r) => (
                  <option key={r.userId} value={r.userId}>
                    {r.name}
                    {r.status !== 'Active' ? ' (Inactive)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="monthly-target-month"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Month
              </label>
              <select
                id="monthly-target-month"
                value={targetMonth}
                onChange={(e) => setTargetMonth(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="monthly-target-year"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Year
              </label>
              <select
                id="monthly-target-year"
                value={targetYear}
                onChange={(e) => setTargetYear(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="monthly-target-value"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Monthly Target (Profiles)
              </label>
              <input
                id="monthly-target-value"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                required
                placeholder="e.g. 60"
                value={monthlyTargetInput}
                onChange={(e) => setMonthlyTargetInput(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <button
              type="submit"
              disabled={saving || isDuplicateConflict}
              className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <CalendarRange className="h-4 w-4" aria-hidden="true" />
              <span>
                {saving
                  ? 'Saving...'
                  : editingTargetId
                    ? 'Update Target'
                    : 'Save Target'}
              </span>
            </button>
          </form>
        )}
      </section>

      {/* Period Summary Strip when a specific month & year are selected */}
      {isSpecificPeriod && periodTeamSummary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500">Team Monthly Target</p>
            <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
              {periodTeamSummary.totalMonthlyTarget}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500">Actual Submitted</p>
            <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1.5">
              {periodTeamSummary.totalActualSubmitted}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500">Remaining</p>
            <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1.5">
              {periodTeamSummary.totalRemaining}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500">Achievement</p>
            <p className="font-mono text-2xl font-semibold text-blue-700 tabular-nums mt-1.5">
              {periodTeamSummary.totalMonthlyTarget > 0
                ? `${periodTeamSummary.overallAchievementPct.toFixed(1)}%`
                : '—'}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 col-span-2 lg:col-span-1">
            <p className="text-xs font-medium text-slate-500">Targets Assigned</p>
            <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
              {periodTeamSummary.assignedCount} / {periodTeamSummary.totalRecruiters}
            </p>
          </div>
        </div>
      )}

      {/* Assigned Monthly Targets Table + Filters */}
      <section
        aria-label="Assigned monthly recruiter targets"
        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {isSpecificPeriod
                ? `Recruiter Targets — ${formatMonthYearLabel(
                    Number(filterMonth),
                    Number(filterYear)
                  )}`
                : 'Assigned Monthly Targets'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {tableRows.length} {tableRows.length === 1 ? 'record' : 'records'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="filter-month" className="sr-only">
              Filter by month
            </label>
            <select
              id="filter-month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Months</option>
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={String(idx + 1)}>
                  {name}
                </option>
              ))}
            </select>

            <label htmlFor="filter-year" className="sr-only">
              Filter by year
            </label>
            <select
              id="filter-year"
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Years</option>
              {filterYearsWithData.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>

            <label htmlFor="filter-recruiter" className="sr-only">
              Filter by recruiter
            </label>
            <select
              id="filter-recruiter"
              value={filterRecruiterId}
              onChange={(e) => setFilterRecruiterId(e.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              <option value="all">All Recruiters</option>
              {state.users
                .filter((u) => u.role === 'Recruiter')
                .map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name}
                    {u.status !== 'Active' ? ' (Inactive)' : ''}
                  </option>
                ))}
            </select>

            {(filterMonth !== String(current.month) ||
              filterYear !== String(current.year) ||
              filterRecruiterId !== 'all') && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {tableRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No monthly targets match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Recruiter</th>
                  <th className="py-3 px-4">Month / Year</th>
                  <th className="py-3 px-4 text-right">Monthly Target</th>
                  <th className="py-3 px-4 text-right">Actual Submitted</th>
                  <th className="py-3 px-4 text-right">Remaining</th>
                  <th className="py-3 px-4 text-right">Achievement %</th>
                  <th className="py-3 px-4">Last Updated</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {tableRows.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6">
                      <p className="font-medium text-slate-900">
                        {row.recruiterName}
                      </p>
                      {row.recruiterEmail && (
                        <p className="text-xs text-slate-500">
                          {row.recruiterEmail}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {formatMonthYearLabel(row.targetMonth, row.targetYear)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {row.hasTarget && row.monthlyTarget !== null ? (
                        row.monthlyTarget
                      ) : (
                        <span className="font-sans text-xs text-slate-400">
                          Not assigned
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {row.actualSubmitted}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-amber-700">
                      {row.hasTarget ? row.remainingTarget : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.hasTarget ? `${row.achievementPct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {row.hasTarget ? (
                        <span>
                          {formatUpdatedTimestamp(row.updatedAt)}
                          {row.updatedBy ? ` · ${row.updatedBy}` : ''}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => startEditRow(row)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                          row.hasTarget
                            ? 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                            : 'border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-800'
                        }`}
                      >
                        {row.hasTarget ? (
                          <>
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Set Target</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
