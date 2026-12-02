/**
 * Split-table math for the race views. The API sends raw elapsed seconds per
 * control point (`splits[cp][runner]`, since the official start); everything a
 * display mode shows (own-wave time, time of day, leg pace, effort pace) is
 * derived here so it can be unit-tested without rendering.
 */
import type { ControlPointOut, RaceResults } from "@/lib/api/schema";

import type { DisplayMode } from "../search";

/** Distance (km) and cumulative D+ (m) at each control point, in course order. */
export interface CourseGeometry {
  distanceKm: (number | null)[];
  gainM: (number | null)[];
}

export function courseGeometry(points: readonly ControlPointOut[]): CourseGeometry {
  return {
    distanceKm: points.map((point) => point.distance_km),
    gainM: points.map((point) => point.elevation_gain_m),
  };
}

/** One kilometre of "effort" per 100 m of climb (descent is ignored, as in the backend). */
export const METRES_OF_CLIMB_PER_EFFORT_KM = 100;

/**
 * Elapsed time at a passage: since the official start, or since the runner's
 * own wave start when `realTime` (the wave offset is subtracted).
 */
export function adjustedElapsed(
  split: number | null | undefined,
  waveOffset: number | null | undefined,
  realTime: boolean,
): number | null {
  if (split === null || split === undefined) return null;
  return realTime ? split - (waveOffset ?? 0) : split;
}

/**
 * Pace on the leg arriving at control point `k`, in seconds per km, or per
 * effort-km (km + D+/100) when `normalised`. The first leg starts at km 0 at
 * `startSeconds` (the runner's wave offset in real time, else 0). A start line
 * at km 0, a missing passage on either side, or a leg with no length has no pace.
 */
export function legPace(
  splits: readonly (readonly (number | null)[])[],
  geometry: CourseGeometry,
  runner: number,
  k: number,
  { normalised, startSeconds = 0 }: { normalised: boolean; startSeconds?: number },
): number | null {
  const here = splits[k]?.[runner];
  const km = geometry.distanceKm[k];
  if (here === null || here === undefined || km === null || km === undefined) return null;

  let fromSeconds: number;
  let fromKm: number;
  let fromGain: number | null;
  if (k === 0) {
    if (km <= 0) return null;
    fromSeconds = startSeconds;
    fromKm = 0;
    fromGain = 0;
  } else {
    const before = splits[k - 1]?.[runner];
    const beforeKm = geometry.distanceKm[k - 1];
    if (before === null || before === undefined || beforeKm === null || beforeKm === undefined) {
      return null;
    }
    fromSeconds = before;
    fromKm = beforeKm;
    fromGain = geometry.gainM[k - 1] ?? null;
  }

  const seconds = here - fromSeconds;
  const distance = km - fromKm;
  if (seconds < 0 || distance <= 0) return null;
  if (!normalised) return seconds / distance;

  const gain = geometry.gainM[k];
  if (gain === null || gain === undefined || fromGain === null) return null;
  const effort = distance + Math.max(0, gain - fromGain) / METRES_OF_CLIMB_PER_EFFORT_KM;
  return effort > 0 ? seconds / effort : null;
}

export interface DisplayOptions {
  mode: DisplayMode;
  /** Subtract each runner's wave offset (elapsed and pace modes). */
  realTime: boolean;
  /** Official start (epoch ms), for the time-of-day mode. */
  startMs: number | null;
}

/**
 * The value each cell shows, `[cp][runner]`: seconds (elapsed), epoch ms (clock)
 * or seconds per (effort-)km (pace, effort). Null where there is nothing to show.
 */
export function displayMatrix(
  results: Pick<RaceResults, "splits" | "runners">,
  geometry: CourseGeometry,
  { mode, realTime, startMs }: DisplayOptions,
): (number | null)[][] {
  const offsets = results.runners.wave_offset_seconds;
  return results.splits.map((column, k) =>
    column.map((split, runner) => {
      if (split === null) return null;
      const offset = offsets[runner] ?? null;
      switch (mode) {
        case "elapsed":
          return adjustedElapsed(split, offset, realTime);
        case "clock":
          return startMs === null ? null : startMs + split * 1000;
        case "pace":
        case "effort":
          return legPace(results.splits, geometry, runner, k, {
            normalised: mode === "effort",
            startSeconds: realTime ? (offset ?? 0) : 0,
          });
      }
    }),
  );
}

/** Whether any runner started in a later wave (the real-time toggle is only useful then). */
export function hasWaveStarts(results: Pick<RaceResults, "runners">): boolean {
  return results.runners.wave_offset_seconds.some((offset) => offset !== null && offset !== 0);
}

/** Index of the last control point the runner was timed at, or null if none. */
export function lastPassage(
  splits: readonly (readonly (number | null)[])[],
  runner: number,
): number | null {
  for (let k = splits.length - 1; k >= 0; k -= 1) {
    const value = splits[k]?.[runner];
    if (value !== null && value !== undefined) return k;
  }
  return null;
}
