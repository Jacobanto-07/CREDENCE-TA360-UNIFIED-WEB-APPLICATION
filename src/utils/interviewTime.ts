/**
 * Timezone-safe interview date/time utilities.
 *
 * All wall-clock inputs from `<input type="datetime-local">` are interpreted
 * strictly inside the selected IANA timezone (e.g. `Asia/Kolkata`), never in
 * the browser's or server's local timezone. Stored timestamps remain canonical
 * UTC ISO-8601 strings (`...Z`).
 */

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

export function resolveSafeTimeZone(timeZone?: string): string {
  const candidate = (timeZone || 'Asia/Kolkata').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

interface WallClockParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

function extractWallClockParts(utcMs: number, timeZone: string): WallClockParts {
  const tz = resolveSafeTimeZone(timeZone);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour,
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

/**
 * Returns the offset in milliseconds such that:
 *   wallClockAsUtcMs - utcMs === offsetMs
 * Example: for Asia/Kolkata (+05:30), returns +19_800_000.
 */
export function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = extractWallClockParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const wholeSecondsUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - wholeSecondsUtc;
}

/**
 * Converts a zone-less `YYYY-MM-DDTHH:mm` (or `:ss`) wall-clock string
 * interpreted in `timeZone` into a canonical UTC ISO-8601 string.
 *
 * Example:
 *   localDateTimeInTimeZoneToUtcIso('2026-12-29T08:00', 'Asia/Kolkata')
 *   => '2026-12-29T02:30:00.000Z'
 */
export function localDateTimeInTimeZoneToUtcIso(
  localDateTimeStr: string,
  timeZone: string
): string | null {
  const trimmed = (localDateTimeStr || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || '0');

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const checkDate = new Date(wallAsUtcMs);
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const tz = resolveSafeTimeZone(timeZone);
  // Two-pass offset refinement handles DST transitions accurately.
  const firstOffset = getTimeZoneOffsetMs(wallAsUtcMs, tz);
  const firstGuess = wallAsUtcMs - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(firstGuess, tz);
  const exactUtcMs = wallAsUtcMs - secondOffset;

  return new Date(exactUtcMs).toISOString();
}

/**
 * Converts a canonical UTC ISO-8601 timestamp into `YYYY-MM-DDTHH:mm`
 * wall-clock format in `timeZone` (for `<input type="datetime-local">`).
 *
 * Example:
 *   utcIsoToLocalDateTimeInput('2026-12-29T02:30:00.000Z', 'Asia/Kolkata')
 *   => '2026-12-29T08:00'
 */
export function utcIsoToLocalDateTimeInput(iso: string, timeZone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const p = extractWallClockParts(ms, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Converts a canonical UTC ISO-8601 timestamp into `YYYY-MM-DDTHH:mm:ss`
 * wall-clock format in `timeZone` with no trailing `Z` or offset.
 * Used for Google Calendar / Microsoft Graph `dateTime` + `timeZone` payloads.
 */
export function formatWallClockIsoNoOffset(iso: string, timeZone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const p = extractWallClockParts(ms, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/**
 * Returns `YYYY-MM-DD` for a canonical UTC ISO timestamp strictly inside `timeZone`.
 */
export function formatDateKeyInTimeZone(iso: string, timeZone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const p = extractWallClockParts(ms, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/**
 * Returns `YYYY-MM-DD` using the Date object's local calendar fields (never UTC shift).
 */
export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatTimeInTimeZone(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const tz = resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

export function formatShortDateTimeInTimeZone(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const tz = resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

export function formatDateTimeRangeInTimeZone(
  startIso: string,
  endIso: string,
  timeZone: string
): string {
  const s = new Date(startIso);
  if (Number.isNaN(s.getTime())) return startIso;
  const tz = resolveSafeTimeZone(timeZone);
  const startStr = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(s);
  const e = new Date(endIso);
  const endStr = Number.isNaN(e.getTime())
    ? ''
    : new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: 'numeric',
        minute: '2-digit',
      }).format(e);
  return `${startStr}${endStr ? ` – ${endStr}` : ''} (${tz})`;
}

/**
 * Returns a default tomorrow top-of-hour `YYYY-MM-DDTHH:mm` value inside `timeZone`.
 */
export function defaultStartLocalInTimeZone(timeZone: string): string {
  const nowPlusDay = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const p = extractWallClockParts(nowPlusDay.getTime(), timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:00`;
}
