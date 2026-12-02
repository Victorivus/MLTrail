/**
 * What the My results profile shows, derived from the claimed results: the runner's name,
 * the headline totals, the skyline of races and the year groups. Pure, so it is unit-tested.
 */
import type { MyResult } from "@/lib/api/schema";

const EVEREST_M = 8849;

/** "NÀCHER CASTELLET" → "Nàcher Castellet"; words already in mixed case are kept. */
function displayCase(text: string): string {
  return text
    .split(/(\s+|-)/)
    .map((word) =>
      word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase()
        ? word.charAt(0) + word.slice(1).toLowerCase()
        : word,
    )
    .join("");
}

/** The name the runner races under most often, given name first; null without a full name. */
export function profileName(items: readonly MyResult[]): string | null {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.name || !item.surname) continue;
    const name = `${displayCase(item.name.trim())} ${displayCase(item.surname.trim())}`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function finished(item: MyResult): item is MyResult & { finish_seconds: number } {
  return item.status === "finished" && item.finish_seconds !== null;
}

/** Share of the finishers at or ahead of this position, as a whole percent (at least 1). */
export function topPercent(item: Pick<MyResult, "position" | "finishers">): number | null {
  if (item.position === null || item.finishers <= 0) return null;
  return Math.min(100, Math.max(1, Math.ceil((item.position / item.finishers) * 100)));
}

export interface ProfileTotals {
  finishes: number;
  climbedM: number;
  everests: number;
  km: number;
  hoursOnFeet: number;
  /** The best finish relative to the field, with how many finished behind across all races. */
  best: { item: MyResult; top: number } | null;
  behind: number;
}

export function profileTotals(items: readonly MyResult[]): ProfileTotals {
  const done = items.filter(finished);
  const climbedM = done.reduce((sum, item) => sum + (item.elevation_gain_m ?? 0), 0);
  let best: ProfileTotals["best"] = null;
  let bestShare = Number.POSITIVE_INFINITY;
  let behind = 0;
  for (const item of done) {
    const top = topPercent(item);
    if (top === null || item.position === null) continue;
    behind += Math.max(0, item.finishers - item.position);
    // Compare exact shares: 33/540 beats 56/863 though both round to "top 7%".
    const share = item.position / item.finishers;
    if (share < bestShare) {
      bestShare = share;
      best = { item, top };
    }
  }
  return {
    finishes: done.length,
    climbedM,
    everests: climbedM / EVEREST_M,
    km: done.reduce((sum, item) => sum + (item.distance_km ?? 0), 0),
    hoursOnFeet: Math.round(done.reduce((sum, item) => sum + item.finish_seconds, 0) / 3600),
    best,
    behind,
  };
}

/** The race's calendar year: its start (wall clock, stored as UTC), else the edition's. */
export function raceYear(item: Pick<MyResult, "race_start_at" | "event">): number {
  return item.race_start_at ? new Date(item.race_start_at).getUTCFullYear() : item.event.year;
}

export interface YearGroup {
  year: number;
  items: MyResult[];
}

/** Newest year first, keeping the API's order (newest race first) within a year. */
export function groupByYear(items: readonly MyResult[]): YearGroup[] {
  const groups: YearGroup[] = [];
  for (const item of items) {
    const year = raceYear(item);
    const group = groups.find((g) => g.year === year);
    if (group) group.items.push(item);
    else groups.push({ year, items: [item] });
  }
  return groups.sort((a, b) => b.year - a.year);
}

export interface Peak {
  resultId: number;
  label: string;
  year: number;
  /** Polygon points in a 1000 × 200 box; the base sits on y = 200. */
  points: string;
  shoulder: string;
  /** Apex, as percentages of the box, for the HTML label. */
  leftPct: number;
  heightPct: number;
}

/**
 * One mountain per finished race, oldest first: width ∝ distance, height ∝ climb, so the
 * skyline is the runner's racing history at a glance.
 */
export function skyline(items: readonly MyResult[]): Peak[] {
  const races = items
    .filter(
      (item): item is MyResult & { distance_km: number; elevation_gain_m: number } =>
        finished(item) &&
        item.distance_km !== null &&
        item.distance_km > 0 &&
        item.elevation_gain_m !== null,
    )
    .sort(
      (a, b) =>
        raceYear(a) - raceYear(b) || (a.race_start_at ?? "").localeCompare(b.race_start_at ?? ""),
    );
  const totalKm = races.reduce((sum, item) => sum + item.distance_km, 0);
  const maxGain = Math.max(1, ...races.map((item) => item.elevation_gain_m));
  let start = 0;
  return races.map((item) => {
    const width = (item.distance_km / totalKm) * 1000;
    const x0 = start;
    start += width;
    const apex = x0 + width / 2;
    const height = Math.max(18, (item.elevation_gain_m / maxGain) * 165);
    const f = (n: number) => n.toFixed(1);
    return {
      resultId: item.result_id,
      label: item.race_name,
      year: raceYear(item),
      points: `${f(x0 - width * 0.35)},200 ${f(apex)},${f(200 - height)} ${f(x0 + width * 1.35)},200`,
      shoulder: `${f(x0 - width * 0.6)},200 ${f(apex + width * 0.2)},${f(200 - height * 0.7 - 14)} ${f(x0 + width * 1.7)},200`,
      leftPct: apex / 10,
      heightPct: (height / 200) * 100,
    };
  });
}
