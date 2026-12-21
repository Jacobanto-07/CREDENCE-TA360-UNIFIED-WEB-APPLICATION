import type { SubmissionTrackingRow } from '../../types/profileSubmission';
import { formatSubmissionDateTime } from '../../utils/profileSubmissionUtils';

interface SubmissionTrackingTableProps {
  rows: SubmissionTrackingRow[];
  userNameMap: Map<string, string>;
  title?: string;
  subtitle?: string;
}

/**
 * Compact recruiter-wise summary table with exact requested columns:
 * Submission Date & Time | Recruiter | Profiles Submitted | Shortlisted |
 * Rejected | Interviewed | Selected | Offered | DOJ
 * Intentionally omits any Candidate Name column.
 */
export function SubmissionTrackingTable({
  rows,
  userNameMap,
  title = 'Submission Tracking Summary',
  subtitle = 'Compact recruiter-wise counts calculated from actual candidate records',
}: SubmissionTrackingTableProps) {
  return (
    <section
      aria-label={title}
      className="bg-white rounded-xl border border-slate-200 overflow-hidden"
    >
      <div className="px-6 py-4 border-b border-slate-200">
        <h2 className="font-display text-base font-semibold text-slate-900">
          {title}
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
      </div>

      {rows.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          No profile submissions recorded for the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-6 whitespace-nowrap">Submission Date &amp; Time</th>
                <th className="py-3 px-4">Recruiter</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Profiles Submitted</th>
                <th className="py-3 px-4 text-right">Shortlisted</th>
                <th className="py-3 px-4 text-right">Rejected</th>
                <th className="py-3 px-4 text-right">Interviewed</th>
                <th className="py-3 px-4 text-right">Selected</th>
                <th className="py-3 px-4 text-right">Offered</th>
                <th className="py-3 px-6 text-right">DOJ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {rows.map((row) => (
                <tr
                  key={`${row.date}::${row.recruiterId}`}
                  className="hover:bg-slate-50/70"
                >
                  <td className="py-3 px-6 text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatSubmissionDateTime(row.latestSubmissionAt)}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {userNameMap.get(row.recruiterId) ?? row.recruiterId}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {row.totalSubmitted}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                    {row.shortlisted}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">
                    {row.rejected}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">
                    {row.interviewed}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-800">
                    {row.selected}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-800">
                    {row.offered}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-medium text-slate-900">
                    {row.joined}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
