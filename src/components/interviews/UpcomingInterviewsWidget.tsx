import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Calendar, ExternalLink, Video } from 'lucide-react';
import { getWorkspaceBasePath } from '../../config/portalModules';
import { useAuth } from '../../context/AuthContext';
import { useTracker } from '../../context/TrackerContext';
import { fetchInterviewSchedules } from '../../services/interviewAutomationApi';
import type { InterviewScheduleRecord } from '../../types/interviewAutomation';
import { formatShortDateTimeInTimeZone } from '../../utils/interviewTime';
import { getMeetingStatusInfo } from '../../utils/interviewMeeting';

interface UpcomingInterviewsWidgetProps {
  mode: 'admin' | 'recruiter';
}

function formatShortDateTime(iso: string, timeZone: string): string {
  return formatShortDateTimeInTimeZone(iso, timeZone);
}

export function UpcomingInterviewsWidget({ mode }: UpcomingInterviewsWidgetProps) {
  const { token, user } = useAuth();
  const { selectedCompanyId, isCompanyReadOnly } = useTracker();
  const location = useLocation();
  const basePath = getWorkspaceBasePath(location.pathname);
  const companyScopeFilter = user?.role === 'SUPER_ADMIN' ? selectedCompanyId : undefined;
  const [schedules, setSchedules] = useState<InterviewScheduleRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchInterviewSchedules(token, undefined, companyScopeFilter)
      .then((res) => {
        if (!cancelled) {
          setSchedules(res.schedules);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSchedules([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, companyScopeFilter]);

  const upcoming = useMemo(() => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    return schedules
      .filter(
        (s) =>
          (s.scheduleStatus === 'Scheduled' || s.scheduleStatus === 'Rescheduled') &&
          Date.parse(s.startTimeIso) >= cutoff
      )
      .slice(0, 5);
  }, [schedules]);

  const targetPath = mode === 'admin' ? `${basePath}/interviews` : '/recruiter/interviews';

  return (
    <section
      aria-label="Upcoming Interviews"
      className="bg-white rounded-xl border border-slate-200 overflow-hidden"
    >
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {mode === 'admin' ? 'Upcoming Team Interviews' : 'My Upcoming Interviews'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Scheduled rounds with direct Join Meeting links
            </p>
          </div>
        </div>
        <Link
          to={targetPath}
          className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <span>Open Scheduler</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {loading ? (
        <div className="p-6 text-xs text-slate-500">Loading upcoming interviews...</div>
      ) : upcoming.length === 0 ? (
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-slate-900">No upcoming interviews scheduled</p>
            <p className="text-xs text-slate-500 mt-0.5">
              Schedule multi-round interviews with calendar availability checks and automatic Meet or Teams links.
            </p>
          </div>
          <Link
            to={targetPath}
            className="min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap"
          >
            <span>{isCompanyReadOnly ? 'View Interviews' : 'Schedule Interview'}</span>
          </Link>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {upcoming.map((item) => {
            const meetInfo = getMeetingStatusInfo(item);
            const badgeClass =
              meetInfo.status === 'pending'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : meetInfo.status === 'failed'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : 'border-blue-200 bg-blue-50 text-blue-800';
            return (
              <div
                key={item.scheduleId}
                className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {item.candidateName}
                    </p>
                    <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700">
                      {item.roundName}
                    </span>
                    <span
                      title={meetInfo.description}
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium ${badgeClass}`}
                    >
                      {meetInfo.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 font-mono">
                    {formatShortDateTime(item.startTimeIso, item.timezone)} ({item.timezone}) · Interviewer: {item.interviewerName}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {meetInfo.status === 'ready' ? (
                    <a
                      href={meetInfo.safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Video className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{meetInfo.buttonLabel}</span>
                      <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                    </a>
                  ) : (
                    <Link
                      to={targetPath}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap inline-flex items-center"
                    >
                      {isCompanyReadOnly ? 'View' : 'Manage'}
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
