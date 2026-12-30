import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Video,
} from 'lucide-react';
import type { InterviewScheduleRecord } from '../../types/interviewAutomation';
import {
  formatDateKeyInTimeZone,
  formatLocalDateKey,
  formatTimeInTimeZone,
} from '../../utils/interviewTime';
import { getMeetingStatusInfo } from '../../utils/interviewMeeting';

interface InterviewCalendarViewProps {
  schedules: InterviewScheduleRecord[];
  requirementMap: Map<string, string>;
  readOnly?: boolean;
  onScheduleClick: (schedule: InterviewScheduleRecord) => void;
  onNewSchedule: () => void;
}

type CalendarViewMode = 'month' | 'week' | 'day';

export function InterviewCalendarView({
  schedules,
  requirementMap,
  readOnly = false,
  onScheduleClick,
  onNewSchedule,
}: InterviewCalendarViewProps) {
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [currentDate, setCurrentDate] = useState(() => new Date());

  // Navigate calendar date
  function handlePrev() {
    const d = new Date(currentDate);
    if (viewMode === 'month') {
      d.setMonth(d.getMonth() - 1);
    } else if (viewMode === 'week') {
      d.setDate(d.getDate() - 7);
    } else {
      d.setDate(d.getDate() - 1);
    }
    setCurrentDate(d);
  }

  function handleNext() {
    const d = new Date(currentDate);
    if (viewMode === 'month') {
      d.setMonth(d.getMonth() + 1);
    } else if (viewMode === 'week') {
      d.setDate(d.getDate() + 7);
    } else {
      d.setDate(d.getDate() + 1);
    }
    setCurrentDate(d);
  }

  function handleToday() {
    setCurrentDate(new Date());
  }

  // Format header title
  const headerTitle = useMemo(() => {
    if (viewMode === 'month') {
      return currentDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    if (viewMode === 'week') {
      const start = new Date(currentDate);
      const day = start.getDay();
      const diff = start.getDate() - day + (day === 0 ? -6 : 1); // Monday start
      start.setDate(diff);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      return `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
    return currentDate.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }, [currentDate, viewMode]);

  // Month grid calculation
  const monthDays = useMemo(() => {
    if (viewMode !== 'month') return [];
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDayIndex = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days: { dateStr: string; dayNum: number; isCurrentMonth: boolean }[] = [];

    // Padding from previous month (Monday start: Sunday = 6)
    const paddingCount = firstDayIndex === 0 ? 6 : firstDayIndex - 1;
    for (let i = paddingCount - 1; i >= 0; i--) {
      const dNum = daysInPrevMonth - i;
      const prevDate = new Date(year, month - 1, dNum);
      days.push({
        dateStr: formatLocalDateKey(prevDate),
        dayNum: dNum,
        isCurrentMonth: false,
      });
    }

    // Current month days
    for (let i = 1; i <= daysInMonth; i++) {
      const currDate = new Date(year, month, i);
      days.push({
        dateStr: formatLocalDateKey(currDate),
        dayNum: i,
        isCurrentMonth: true,
      });
    }

    // Tail padding to fill 35 or 42 cells
    const totalCells = days.length <= 35 ? 35 : 42;
    const remaining = totalCells - days.length;
    for (let i = 1; i <= remaining; i++) {
      const nextDate = new Date(year, month + 1, i);
      days.push({
        dateStr: formatLocalDateKey(nextDate),
        dayNum: i,
        isCurrentMonth: false,
      });
    }

    return days;
  }, [currentDate, viewMode]);

  // Week days calculation (Monday to Sunday)
  const weekDays = useMemo(() => {
    if (viewMode !== 'week') return [];
    const start = new Date(currentDate);
    const day = start.getDay();
    const diff = start.getDate() - day + (day === 0 ? -6 : 1);
    start.setDate(diff);

    const days: { dateStr: string; label: string; dateObj: Date }[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      days.push({
        dateStr: formatLocalDateKey(d),
        label: d.toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' }),
        dateObj: d,
      });
    }
    return days;
  }, [currentDate, viewMode]);

  // Helper to map schedules to date strings strictly inside each interview's own timezone
  const schedulesByDate = useMemo(() => {
    const map = new Map<string, InterviewScheduleRecord[]>();
    for (const s of schedules) {
      const datePart = formatDateKeyInTimeZone(s.startTimeIso, s.timezone);
      if (!datePart) continue;
      const list = map.get(datePart) || [];
      list.push(s);
      map.set(datePart, list);
    }
    return map;
  }, [schedules]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
      {/* Calendar Header Control Bar */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handlePrev}
              className="p-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700"
              aria-label="Previous period"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleToday}
              className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Today
            </button>
            <button
              type="button"
              onClick={handleNext}
              className="p-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700"
              aria-label="Next period"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 min-w-[200px]">
            {headerTitle}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50 text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                viewMode === 'month' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => setViewMode('week')}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                viewMode === 'week' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Week
            </button>
            <button
              type="button"
              onClick={() => setViewMode('day')}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                viewMode === 'day' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Day
            </button>
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={onNewSchedule}
              className="px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Schedule</span>
            </button>
          )}
        </div>
      </div>

      {/* MONTH VIEW */}
      {viewMode === 'month' && (
        <div>
          {/* Day of week headers */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-semibold text-slate-600 py-2">
            <span>Mon</span>
            <span>Tue</span>
            <span>Wed</span>
            <span>Thu</span>
            <span>Fri</span>
            <span>Sat</span>
            <span>Sun</span>
          </div>

          <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-slate-200 bg-slate-200">
            {monthDays.map((cell, idx) => {
              const daySchedules = schedulesByDate.get(cell.dateStr) || [];
              const isToday = cell.dateStr === formatLocalDateKey(new Date());

              return (
                <div
                  key={`${cell.dateStr}-${idx}`}
                  className={`min-h-[110px] bg-white p-2 flex flex-col gap-1.5 ${
                    cell.isCurrentMonth ? 'bg-white' : 'bg-slate-50/60 text-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-medium h-6 w-6 rounded-full inline-flex items-center justify-center ${
                        isToday
                          ? 'bg-blue-700 text-white font-bold'
                          : cell.isCurrentMonth
                          ? 'text-slate-800'
                          : 'text-slate-400'
                      }`}
                    >
                      {cell.dayNum}
                    </span>
                    {daySchedules.length > 0 && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-mono font-medium">
                        {daySchedules.length} intv
                      </span>
                    )}
                  </div>

                  <div className="flex-1 space-y-1 overflow-y-auto max-h-[88px]">
                    {daySchedules.map((s) => {
                      const isActive = s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled';
                      const timeStr = formatTimeInTimeZone(s.startTimeIso, s.timezone);
                      return (
                        <button
                          key={s.scheduleId}
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            if (!readOnly) onScheduleClick(s);
                          }}
                          className={`w-full text-left p-1.5 rounded text-[11px] border transition-all truncate block ${
                            isActive
                              ? `border-blue-200 bg-blue-50/90 ${readOnly ? 'cursor-default' : 'hover:bg-blue-100'} text-blue-900 font-medium`
                              : s.scheduleStatus === 'Completed'
                              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-900'
                              : 'border-slate-200 bg-slate-100 text-slate-600 line-through'
                          }`}
                        >
                          <div className="font-semibold truncate">
                            {timeStr} · {s.candidateName}
                          </div>
                          <div className="text-[10px] text-slate-600 truncate">
                            {s.roundName} ({requirementMap.get(s.requirementId) || s.roundName})
                          </div>
                          {(() => {
                            const info = getMeetingStatusInfo(s);
                            if (info.status === 'ready') {
                              return (
                                <div className="text-[10px] text-blue-700 font-medium flex items-center gap-1 mt-0.5 truncate">
                                  <Video className="h-2.5 w-2.5 shrink-0" />
                                  <span className="truncate">{info.label}</span>
                                </div>
                              );
                            }
                            if (info.status === 'pending') {
                              return (
                                <div className="text-[10px] text-amber-700 font-medium mt-0.5 truncate">
                                  Meet Pending
                                </div>
                              );
                            }
                            if (info.status === 'failed') {
                              return (
                                <div className="text-[10px] text-red-700 font-medium mt-0.5 truncate">
                                  Meet Failed
                                </div>
                              );
                            }
                            return null;
                          })()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* WEEK VIEW */}
      {viewMode === 'week' && (
        <div className="grid grid-cols-1 sm:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-200">
          {weekDays.map((wd) => {
            const daySchedules = schedulesByDate.get(wd.dateStr) || [];
            const isToday = wd.dateStr === formatLocalDateKey(new Date());

            return (
              <div key={wd.dateStr} className="bg-white p-3 min-h-[360px] flex flex-col gap-2">
                <div className={`p-2 rounded-lg text-center ${isToday ? 'bg-blue-700 text-white' : 'bg-slate-50 text-slate-800'}`}>
                  <p className="text-xs font-semibold">{wd.label}</p>
                  <p className="text-[10px] opacity-80">{daySchedules.length} interviews</p>
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto">
                  {daySchedules.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-6">No interviews</p>
                  ) : (
                    daySchedules.map((s) => {
                      const timeStr = formatTimeInTimeZone(s.startTimeIso, s.timezone);
                      return (
                        <button
                          key={s.scheduleId}
                          type="button"
                          disabled={readOnly}
                          onClick={() => {
                            if (!readOnly) onScheduleClick(s);
                          }}
                          className={`w-full text-left p-2 rounded-lg border border-blue-200 bg-blue-50/70 ${readOnly ? 'cursor-default' : 'hover:bg-blue-100'} text-xs space-y-1`}
                        >
                          <div className="flex items-center justify-between text-blue-900 font-semibold">
                            <span>{timeStr}</span>
                            {(() => {
                              const info = getMeetingStatusInfo(s);
                              if (info.status === 'ready') {
                                return <Video className="h-3 w-3 text-blue-700" aria-label={info.label} />;
                              }
                              if (info.status === 'pending') {
                                return <span className="text-[9px] font-semibold text-amber-700">Pending</span>;
                              }
                              if (info.status === 'failed') {
                                return <span className="text-[9px] font-semibold text-red-700">Failed</span>;
                              }
                              return null;
                            })()}
                          </div>
                          <p className="text-slate-900 font-medium truncate">{s.candidateName}</p>
                          <p className="text-[11px] text-slate-600 truncate">{s.roundName}</p>
                          <p className="text-[10px] text-slate-500 font-mono">Interviewer: {s.interviewerName}</p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* DAY VIEW */}
      {viewMode === 'day' && (
        <div className="p-5 space-y-3">
          {(() => {
            const dateStr = formatLocalDateKey(currentDate);
            const daySchedules = schedulesByDate.get(dateStr) || [];

            return (
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Schedule for {currentDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                    </h3>
                    <p className="text-xs text-slate-500">{daySchedules.length} interview(s) booked on this day</p>
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={onNewSchedule}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
                    >
                      Schedule Interview
                    </button>
                  )}
                </div>

                {daySchedules.length === 0 ? (
                  <div className="p-12 text-center space-y-2 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                    <p className="text-sm font-medium text-slate-700">No interviews scheduled for this date</p>
                    {!readOnly && (
                      <p className="text-xs text-slate-500">Click Schedule Interview to book a slot with availability checks.</p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {daySchedules.map((s) => {
                      const startTime = formatTimeInTimeZone(s.startTimeIso, s.timezone);
                      const endTime = formatTimeInTimeZone(s.endTimeIso, s.timezone);

                      return (
                        <div
                          key={s.scheduleId}
                          onClick={() => {
                            if (!readOnly) onScheduleClick(s);
                          }}
                          className={`p-4 rounded-xl border border-slate-200 bg-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                            readOnly ? '' : 'hover:border-blue-300 cursor-pointer'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-mono text-xs font-semibold">
                                {startTime} – {endTime} ({s.timezone})
                              </span>
                              <span className="px-2 py-0.5 rounded border border-slate-200 text-xs font-medium text-slate-700">
                                {s.roundName}
                              </span>
                              <span className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-medium">
                                {s.scheduleStatus}
                              </span>
                            </div>
                            <h4 className="font-display text-base font-semibold text-slate-900">{s.candidateName}</h4>
                            <p className="text-xs text-slate-600">
                              Role: <strong className="text-slate-800">{requirementMap.get(s.requirementId) || s.requirementId}</strong> · Interviewer: <strong className="text-slate-800">{s.interviewerName}</strong> ({s.interviewerEmail})
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {(() => {
                              const isActive =
                                s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled';
                              if (!isActive) return null;
                              const info = getMeetingStatusInfo(s);
                              if (info.status === 'ready') {
                                return (
                                  <a
                                    href={info.safeUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
                                  >
                                    <Video className="h-3.5 w-3.5" />
                                    <span>{info.buttonLabel}</span>
                                  </a>
                                );
                              }
                              if (info.status === 'pending') {
                                return (
                                  <span
                                    title={info.description}
                                    className="px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-medium"
                                  >
                                    {info.label}
                                  </span>
                                );
                              }
                              if (info.status === 'failed') {
                                return (
                                  <span
                                    title={info.description}
                                    className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 text-[11px] font-medium"
                                  >
                                    {info.label}
                                  </span>
                                );
                              }
                              return null;
                            })()}
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onScheduleClick(s);
                                }}
                                className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                              >
                                Details / Reschedule
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
