/**
 * The one place durations, paces, distances, elevations and dates become
 * text (docs/refactor/10-guidelines.md). The API sends raw units (seconds,
 * km, m, ISO 8601 UTC); everything is formatted here with Intl in the active
 * locale. Render the results inside a `.num` / `tabular-nums` element.
 */
import i18next from "i18next";

/** Shown for missing values (null, undefined, NaN). */
export const MISSING = "–";

type Num = number | null | undefined;

function activeLocale(): string {
  return i18next.resolvedLanguage ?? (i18next.language || "en");
}

const formatters = new Map<string, Intl.NumberFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

function isPresent(value: Num): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const clockFormatters = new Map<string, { plain: Intl.NumberFormat; two: Intl.NumberFormat }>();

/** The two digit formatters `clock` needs, cached per locale (it runs once per table cell). */
function clockFormats(locale: string) {
  let pair = clockFormatters.get(locale);
  if (!pair) {
    pair = {
      plain: numberFormat(locale, { useGrouping: false }),
      two: numberFormat(locale, { useGrouping: false, minimumIntegerDigits: 2 }),
    };
    clockFormatters.set(locale, pair);
  }
  return pair;
}

/** H:MM:SS from whole seconds; the hours part is unbounded ("27:41:05"). */
function clock(totalSeconds: number, locale: string, withHours: boolean): string {
  const sign = totalSeconds < 0 ? "-" : "";
  const abs = Math.abs(Math.round(totalSeconds));
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const seconds = abs % 60;
  const { plain, two } = clockFormats(locale);
  if (!withHours) {
    return `${sign}${plain.format(hours * 60 + minutes)}:${two.format(seconds)}`;
  }
  return `${sign}${plain.format(hours)}:${two.format(minutes)}:${two.format(seconds)}`;
}

/** Elapsed time as H:MM:SS, e.g. 99665 → "27:41:05". */
export function formatDuration(seconds: Num, locale: string = activeLocale()): string {
  return isPresent(seconds) ? clock(seconds, locale, true) : MISSING;
}

/** Pace as M:SS /km, e.g. 412.4 → "6:52 /km". */
export function formatPace(secondsPerKm: Num, locale: string = activeLocale()): string {
  if (!isPresent(secondsPerKm) || secondsPerKm < 0) return MISSING;
  return `${clock(secondsPerKm, locale, false)} /km`;
}

/**
 * A rounded, human duration for prose, e.g. 1094 → "18 min", 4500 → "1 hr 15 min",
 * 42 → "42 sec". Used where an exact clock time would be false precision
 * (model error margins, typical durations).
 */
export function formatApproxDuration(seconds: Num, locale: string = activeLocale()): string {
  if (!isPresent(seconds)) return MISSING;
  const abs = Math.round(Math.abs(seconds));
  const unit = (value: number, name: "second" | "minute" | "hour") =>
    numberFormat(locale, {
      style: "unit",
      unit: name,
      unitDisplay: "short",
      maximumFractionDigits: 0,
    }).format(value);
  if (abs < 60) return unit(abs, "second");
  const totalMinutes = Math.round(abs / 60);
  if (totalMinutes < 60) return unit(totalMinutes, "minute");
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? unit(hours, "hour") : `${unit(hours, "hour")} ${unit(minutes, "minute")}`;
}

export interface DistanceOptions {
  /** Decimal places (default 1). */
  fractionDigits?: number;
}

/** Distance in km, e.g. 42.195 → "42.2 km". */
export function formatDistance(
  km: Num,
  { fractionDigits = 1 }: DistanceOptions = {},
  locale: string = activeLocale(),
): string {
  if (!isPresent(km)) return MISSING;
  return numberFormat(locale, {
    style: "unit",
    unit: "kilometer",
    unitDisplay: "short",
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(km);
}

export interface ElevationOptions {
  /** Always show the sign, for gain/loss ("+2,450 m"). */
  signed?: boolean;
}

/** Elevation (or D+/D-) in whole metres, e.g. 2450 → "2,450 m". */
export function formatElevation(
  m: Num,
  { signed = false }: ElevationOptions = {},
  locale: string = activeLocale(),
): string {
  if (!isPresent(m)) return MISSING;
  return numberFormat(locale, {
    style: "unit",
    unit: "meter",
    unitDisplay: "short",
    maximumFractionDigits: 0,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(m);
}

/** A timestamp in the user's time zone, e.g. "7 Oct 2026, 14:05". */
export function formatDateTime(iso: string | null | undefined, locale: string = activeLocale()) {
  if (!iso) return MISSING;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return MISSING;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** A calendar date in the user's time zone, e.g. "7 Oct 2026". */
export function formatDate(iso: string | null | undefined, locale: string = activeLocale()) {
  if (!iso) return MISSING;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return MISSING;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["second", 60],
  ["minute", 60],
  ["hour", 24],
  ["day", 7],
  ["week", 4.345],
  ["month", 12],
  ["year", Number.POSITIVE_INFINITY],
];

/** Relative to now, e.g. "5 minutes ago", "now". */
export function formatRelativeTime(
  iso: string | null | undefined,
  now: number = Date.now(),
  locale: string = activeLocale(),
): string {
  if (!iso) return MISSING;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return MISSING;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  let value = (time - now) / 1000;
  if (Math.abs(value) < 45) return rtf.format(0, "second");
  for (const [unit, size] of RELATIVE_STEPS) {
    if (Math.abs(value) < size) return rtf.format(Math.round(value), unit);
    value /= size;
  }
  return MISSING;
}

/** Pace as M:SS without the unit, for columns whose header names it, e.g. 412.4 → "6:52". */
export function formatPaceClock(secondsPerKm: Num, locale: string = activeLocale()): string {
  if (!isPresent(secondsPerKm) || secondsPerKm < 0) return MISSING;
  return clock(secondsPerKm, locale, false);
}

/** A signed gap between two durations, e.g. 4980 → "+1:23:00", -300 → "-0:05:00". */
export function formatDurationDelta(seconds: Num, locale: string = activeLocale()): string {
  if (!isPresent(seconds)) return MISSING;
  const rounded = Math.round(seconds);
  return rounded > 0 ? `+${clock(rounded, locale, true)}` : clock(rounded, locale, true);
}

/** A whole count with grouping, e.g. 2034 → "2,034". */
export function formatCount(value: Num, locale: string = activeLocale()): string {
  if (!isPresent(value)) return MISSING;
  return numberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

export interface TimeOfDayOptions {
  /** IANA zone; defaults to the browser's. Pass "UTC" for wall-clock times stored as UTC. */
  timeZone?: string | undefined;
  /** Include seconds (default true). */
  seconds?: boolean;
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = dateTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    dateTimeFormatters.set(key, formatter);
  }
  return formatter;
}

/**
 * A wall-clock time from seconds since local midnight, e.g. 67290 → "18:41:30".
 * Cheaper than formatTimeOfDay for thousands of cells that share one zone offset.
 */
export function formatClockTime(secondsOfDay: Num, locale: string = activeLocale()): string {
  if (!isPresent(secondsOfDay)) return MISSING;
  const total = ((Math.round(secondsOfDay) % 86_400) + 86_400) % 86_400;
  const { two } = clockFormats(locale);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${two.format(hours)}:${two.format(minutes)}:${two.format(total % 60)}`;
}

const timeOfDayFormatters = new Map<string, Intl.DateTimeFormat>();

/** 24-hour clock time of an instant (epoch milliseconds), e.g. "18:42:05". */
export function formatTimeOfDay(
  epochMs: Num,
  { timeZone, seconds = true }: TimeOfDayOptions = {},
  locale: string = activeLocale(),
): string {
  if (!isPresent(epochMs)) return MISSING;
  // Called per table cell: look the formatter up by a cheap key.
  const key = `${locale}|${timeZone ?? ""}|${seconds ? "s" : ""}`;
  let formatter = timeOfDayFormatters.get(key);
  if (!formatter) {
    formatter = dateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      ...(seconds ? { second: "2-digit" } : {}),
      hourCycle: "h23",
      ...(timeZone ? { timeZone } : {}),
    });
    timeOfDayFormatters.set(key, formatter);
  }
  return formatter.format(epochMs);
}

/**
 * Weekday, date and (unless `time: false`) time in a given zone, e.g.
 * "Fri, Aug 29, 2025, 18:00" or "Fri, Aug 29, 2025".
 */
export function formatZonedDateTime(
  iso: string | null | undefined,
  timeZone: string | undefined,
  { time: withTime = true }: { time?: boolean } = {},
  locale: string = activeLocale(),
): string {
  if (!iso) return MISSING;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return MISSING;
  return dateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
    ...(timeZone ? { timeZone } : {}),
  }).format(time);
}
