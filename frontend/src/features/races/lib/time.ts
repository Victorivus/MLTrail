/** Race clock helpers: the race's time zone, day rollovers, and parsing typed finish times. */
import type { RaceDetail } from "@/lib/api/schema";

const DAY_MS = 86_400_000;

/**
 * The zone to render a race's times of day in. A null `time_zone` means the
 * API stored the local wall-clock time as if it were UTC, so render it as UTC.
 */
export function raceTimeZone(race: Pick<RaceDetail, "time_zone">): string {
  return race.time_zone ?? "UTC";
}

/** The official start as epoch ms, or null when the race has no start time. */
export function raceStartMs(race: Pick<RaceDetail, "start_at">): number | null {
  if (!race.start_at) return null;
  const ms = Date.parse(race.start_at);
  return Number.isNaN(ms) ? null : ms;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** How far `timeZone` is ahead of UTC at `epochMs`, in ms (Europe/Paris in summer: +2 h). */
export function zoneOffsetMs(epochMs: number, timeZone: string): number {
  let formatter = offsetFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    offsetFormatters.set(timeZone, formatter);
  }
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(epochMs)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/**
 * Calendar days between the start and `epochMs` in the race's zone: 0 on the
 * start day, 1 the next day ("+1"). Uses the zone offset at the start, which
 * is exact unless the race spans a daylight-saving change at midnight.
 */
export function dayOffset(epochMs: number, startMs: number, offsetMs: number): number {
  return Math.floor((epochMs + offsetMs) / DAY_MS) - Math.floor((startMs + offsetMs) / DAY_MS);
}

/** Longest finish time the API accepts for an objective (14 days). */
export const MAX_FINISH_SECONDS = 14 * 24 * 3600;

/**
 * Parses a typed finish time: "H:MM:SS" or "H:MM" (hours unbounded, e.g.
 * "27:30" or "105:00:00"). Returns seconds, or null if the text isn't one.
 */
export function parseFinishTime(text: string): number | null {
  const match = /^\s*(\d{1,3}):([0-5]\d)(?::([0-5]\d))?\s*$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  return hours * 3600 + minutes * 60 + seconds;
}

export type FinishTimeError = "required" | "format" | "range";

/** Validates the objective form's finish time: seconds, or which message to show. */
export function validateFinishTime(text: string): { seconds: number } | { error: FinishTimeError } {
  if (text.trim() === "") return { error: "required" };
  const seconds = parseFinishTime(text);
  if (seconds === null) return { error: "format" };
  if (seconds <= 0 || seconds > MAX_FINISH_SECONDS) return { error: "range" };
  return { seconds };
}
