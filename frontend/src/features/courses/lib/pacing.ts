/**
 * Turns segments (and, once predicted, their times) into the rows of the
 * segments table, the CSV export and the pace card: cumulative time, pace and
 * time of day from a chosen start time.
 */
import type { Waypoint } from "@/lib/api/schema";

export const DEFAULT_START_TIME = "07:00";

/** "HH:MM" (24 h) to minutes after midnight, or undefined if it isn't a valid time. */
export function parseStartTime(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return undefined;
  return Number(match[1]) * 60 + Number(match[2]);
}

export interface ClockTime {
  /** Minutes after midnight, 0–1439. */
  minutes: number;
  /** Days after the start day (0 on the start day, 1 the next morning…). */
  dayOffset: number;
}

export function timeOfDay(startMinutes: number, elapsedSeconds: number): ClockTime {
  const total = startMinutes + Math.round(elapsedSeconds / 60);
  return { minutes: ((total % 1440) + 1440) % 1440, dayOffset: Math.floor(total / 1440) };
}

/** A clock time in the user's locale ("07:42" or "7:42 AM"). */
export function formatClock(minutes: number, locale?: string): string {
  const date = new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60), minutes % 60));
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(date);
}

/** Within this distance of a segment end, a waypoint names it. */
const WAYPOINT_SNAP_KM = 0.15;

/** The waypoint at `km`, if one is close enough to name that point. */
export function waypointAt(waypoints: readonly Waypoint[], km: number): Waypoint | undefined {
  let best: Waypoint | undefined;
  for (const waypoint of waypoints) {
    const gap = Math.abs(waypoint.km - km);
    if (gap <= WAYPOINT_SNAP_KM && (!best || gap < Math.abs(best.km - km))) best = waypoint;
  }
  return best?.name.trim() ? best : undefined;
}

export interface SegmentInput {
  from_km: number;
  to_km: number;
  dist_km: number;
  gain_m: number;
  loss_m: number;
}

export interface PacingRow extends SegmentInput {
  index: number;
  /** Waypoint name at the end of the segment, if any. */
  toName: string | undefined;
  seconds: number | null;
  paceSecondsPerKm: number | null;
  cumulativeSeconds: number | null;
  clock: ClockTime | null;
}

export function pacingRows(
  segments: readonly SegmentInput[],
  seconds: readonly number[] | null,
  waypoints: readonly Waypoint[],
  startMinutes: number,
): PacingRow[] {
  let cumulative = 0;
  return segments.map((segment, index) => {
    const time = seconds?.[index] ?? null;
    if (time !== null) cumulative += time;
    return {
      ...segment,
      index,
      toName: waypointAt(waypoints, segment.to_km)?.name,
      seconds: time,
      paceSecondsPerKm: time !== null && segment.dist_km > 0 ? time / segment.dist_km : null,
      cumulativeSeconds: time !== null ? cumulative : null,
      clock: time !== null ? timeOfDay(startMinutes, cumulative) : null,
    };
  });
}

/** RFC 4180 CSV: fields with commas, quotes or newlines are quoted. CRLF line ends. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  const escape = (value: string | number) => {
    const text = String(value);
    // Neutralise spreadsheet formulas in user-controlled text (course or waypoint names).
    const safe = /^[=+\-@\t\r]/.test(text) && typeof value === "string" ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return rows.map((row) => row.map(escape).join(",")).join("\r\n") + "\r\n";
}

/** A file name from a course name: letters, digits and dashes only. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "course";
}
