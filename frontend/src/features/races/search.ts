/**
 * The race pages' URL state (docs/refactor/06-frontend.md: "the URL is the
 * state"). Kept free of heavy imports: route files load this eagerly.
 */
import type { ResultStatus } from "@/lib/api/schema";

/** The race page's views, kept in the URL (`?tab=charts`) so they can be shared and reloaded. */
export const RACE_TABS = ["results", "charts", "objective", "predict"] as const;
export type RaceTab = (typeof RACE_TABS)[number];

export const DISPLAY_MODES = ["elapsed", "clock", "pace", "effort"] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

export const CHART_SCALES = ["elapsed", "gap"] as const;
export type ChartScale = (typeof CHART_SCALES)[number];

const STATUSES: readonly ResultStatus[] = ["finished", "dnf", "dns", "dsq", "unknown"];

/** At most this many runners are compared on the charts. */
export const MAX_SELECTED = 5;

export interface RaceSearch {
  tab?: RaceTab | undefined;
  /** What the split cells show. */
  view?: DisplayMode | undefined;
  /** Subtract wave offsets (only offered when the race had wave starts). */
  real?: boolean | undefined;
  sex?: string | undefined;
  cat?: string | undefined;
  status?: ResultStatus | undefined;
  /** In-table name or bib search. */
  q?: string | undefined;
  /** Runner (result) ids compared on the charts. */
  sel?: number[] | undefined;
  /** Keep the user's own result pinned above the table. */
  pin?: boolean | undefined;
  /** Objective finish time, in seconds. */
  goal?: number | undefined;
  /** Chart y axis: elapsed time, or gap to the median. */
  scale?: ChartScale | undefined;
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((candidate) => candidate === value);
}

export function parseRaceTab(value: unknown): RaceTab | undefined {
  return oneOf(RACE_TABS, value);
}

/** Search params arrive JSON-parsed: "123" may be a number, "true" a boolean. */
function text(value: unknown, max = 100): string | undefined {
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return undefined;
  const trimmed = value.slice(0, max);
  return trimmed === "" ? undefined : trimmed;
}

function positiveInt(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number > 0 ? number : undefined;
}

function ids(value: unknown): number[] | undefined {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const unique = [...new Set(list.map(positiveInt).filter((id) => id !== undefined))];
  return unique.length > 0 ? unique.slice(0, MAX_SELECTED) : undefined;
}

export function validateRaceSearch(search: Record<string, unknown>): RaceSearch {
  return {
    tab: parseRaceTab(search.tab),
    view: oneOf(DISPLAY_MODES, search.view),
    real: search.real === true ? true : undefined,
    sex: text(search.sex, 10),
    cat: text(search.cat, 20),
    status: oneOf(STATUSES, search.status),
    q: text(search.q),
    sel: ids(search.sel),
    pin: search.pin === true ? true : undefined,
    goal: positiveInt(search.goal),
    scale: oneOf(CHART_SCALES, search.scale),
  };
}

/** Adds or removes a runner from the chart comparison (at most MAX_SELECTED, oldest dropped). */
export function toggleId(list: readonly number[] | undefined, id: number): number[] | undefined {
  const current = list ?? [];
  const next = current.includes(id)
    ? current.filter((value) => value !== id)
    : [...current, id].slice(-MAX_SELECTED);
  return next.length > 0 ? next : undefined;
}

export interface RacesSearch {
  q?: string | undefined;
  year?: number | undefined;
}

export function validateRacesSearch(search: Record<string, unknown>): RacesSearch {
  const year = positiveInt(search.year);
  return {
    q: text(search.q),
    year: year !== undefined && year >= 1990 && year <= 2100 ? year : undefined,
  };
}

export interface LegacyRaceSearch {
  event?: string | undefined;
  year?: number | undefined;
  race?: string | undefined;
}

/** Old Streamlit deep links: `/race_results?event=&year=&race=`. */
export function validateLegacySearch(search: Record<string, unknown>): LegacyRaceSearch {
  return {
    event: text(search.event),
    year: positiveInt(search.year),
    race: text(search.race),
  };
}
