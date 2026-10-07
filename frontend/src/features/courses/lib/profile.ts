/**
 * Client-side elevation maths for a course profile, so D+/D- per segment can be
 * shown (and updated live while splits move or the smoothing changes) before
 * asking the server for a prediction.
 *
 * `buildProfile`, `normalizeCuts`, `evenCuts` and `segmentStats` port
 * backend/src/mltrail/domain/gpx.py (build_profile, normalize_cuts, even_cuts)
 * and domain/features.py (profile_segments). The server runs them on the dense
 * track (a point every 25 m), the client on the downsampled profile (≤ 2,000
 * points), so totals can differ by a few metres; the prediction response is
 * the authority. Unlike the backend, loss is a positive number here, as in
 * the API.
 */

export type ElevationSource = "dem" | "gpx";
export const ELEVATION_SOURCES: readonly ElevationSource[] = ["dem", "gpx"];

/** The server drops splits closer than this to each other or to the start/finish. */
export const MIN_SPLIT_GAP_KM = 0.2;
export const MAX_SPLITS = 200;
export const SMOOTHING_MIN_M = 0;
export const SMOOTHING_MAX_M = 50;

export function parseElevationSource(value: unknown): ElevationSource | undefined {
  return value === "dem" || value === "gpx" ? value : undefined;
}

export interface CumulativeProfile {
  dist: number[];
  /** Cumulative ascent, metres (≥ 0). */
  gain: number[];
  /** Cumulative descent, metres (≥ 0). */
  loss: number[];
}

export function hasElevation(eles: readonly (number | null)[]): boolean {
  return eles.some((ele) => ele !== null);
}

/**
 * Cumulative D+/D- with a hysteresis of `smoothingM` metres: changes smaller
 * than the threshold are not booked (raw elevation is noisy and counting every
 * wiggle inflates D+). Points without elevation reuse the last known value;
 * with no elevation at all, gain and loss stay 0.
 */
export function buildProfile(
  dist: readonly number[],
  eles: readonly (number | null)[],
  smoothingM: number,
): CumulativeProfile {
  const gainCumul = [0];
  const lossCumul = [0];
  let ref = eles.find((ele): ele is number => ele !== null) ?? null;
  let last = ref;
  let gain = 0;
  let loss = 0;

  for (let i = 1; i < dist.length; i++) {
    const ele = eles[i] ?? last;
    if (ele === null || ref === null) {
      gainCumul.push(gain);
      lossCumul.push(loss);
      if (ele !== null) ref = last = ele;
      continue;
    }
    const diff = ele - ref;
    if (diff > smoothingM) {
      gain += diff;
      ref = ele;
    } else if (diff < -smoothingM) {
      loss -= diff;
      ref = ele;
    }
    last = ele;
    gainCumul.push(gain);
    lossCumul.push(loss);
  }
  return {
    dist: [...dist],
    gain: gainCumul.slice(0, dist.length),
    loss: lossCumul.slice(0, dist.length),
  };
}

export interface ElevationTotals {
  gain_m: number;
  loss_m: number;
}

/** Whole-course D+/D- for one source, or null when that source has no elevation. */
export function profileTotals(
  dist: readonly number[],
  eles: readonly (number | null)[],
  smoothingM: number,
): ElevationTotals | null {
  if (!hasElevation(eles)) return null;
  const profile = buildProfile(dist, eles, smoothingM);
  return {
    gain_m: Math.round(profile.gain.at(-1) ?? 0),
    loss_m: Math.round(profile.loss.at(-1) ?? 0),
  };
}

/** Linear interpolation of `ys` at `x` over sorted `xs`, clamped at the ends. */
export function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  const first = xs[0] ?? 0;
  const lastX = xs[n - 1] ?? 0;
  if (x <= first) return ys[0] ?? 0;
  if (x >= lastX) return ys[n - 1] ?? 0;
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] ?? 0) <= x) lo = mid;
    else hi = mid;
  }
  const x0 = xs[lo] ?? 0;
  const x1 = xs[hi] ?? 0;
  const y0 = ys[lo] ?? 0;
  const y1 = ys[hi] ?? 0;
  if (x1 === x0) return y0;
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** Index of the profile point nearest to `km` (binary search over sorted distances). */
export function nearestIndex(dist: readonly number[], km: number): number {
  const n = dist.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((dist[mid] ?? 0) < km) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs((dist[lo - 1] ?? 0) - km) <= Math.abs((dist[lo] ?? 0) - km)) return lo - 1;
  return lo;
}

/** Interior split distances, sorted, without points within `tolKm` of each other or of the ends. */
export function normalizeCuts(
  cuts: readonly number[],
  totalKm: number,
  tolKm: number = MIN_SPLIT_GAP_KM,
): number[] {
  const cleaned: number[] = [];
  for (const cut of [...cuts].sort((a, b) => a - b)) {
    if (!Number.isFinite(cut) || cut <= tolKm || cut >= totalKm - tolKm) continue;
    const previous = cleaned.at(-1);
    if (previous !== undefined && cut - previous < tolKm) continue;
    cleaned.push(roundKm(cut));
  }
  return cleaned;
}

/** Interior split distances every `stepKm` kilometres. */
export function evenCuts(totalKm: number, stepKm: number): number[] {
  if (!(stepKm > 0) || !(totalKm > 0)) return [];
  const cuts: number[] = [];
  for (let k = 1; k * stepKm < totalKm - 1e-9 && cuts.length <= MAX_SPLITS; k++) {
    cuts.push(roundKm(k * stepKm));
  }
  return normalizeCuts(cuts, totalKm, Math.min(MIN_SPLIT_GAP_KM, stepKm / 4)).slice(0, MAX_SPLITS);
}

/** Splits are stored to the metre, like the server. */
export function roundKm(km: number): number {
  return Math.round(km * 1000) / 1000;
}

export interface SegmentStats {
  index: number;
  from_km: number;
  to_km: number;
  dist_km: number;
  gain_m: number;
  loss_m: number;
}

/** One row per segment between start, the splits and the finish, with D+/D- interpolated. */
export function segmentStats(
  profile: CumulativeProfile,
  boundaries: readonly number[],
): SegmentStats[] {
  const total = profile.dist.at(-1) ?? 0;
  if (total <= 0) return [];
  const edges = [0, ...normalizeCuts(boundaries, total), total];
  const rows: SegmentStats[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i] ?? 0;
    const b = edges[i + 1] ?? 0;
    rows.push({
      index: i,
      from_km: a,
      to_km: b,
      dist_km: b - a,
      gain_m: Math.round(
        interp(profile.dist, profile.gain, b) - interp(profile.dist, profile.gain, a),
      ),
      loss_m: Math.round(
        interp(profile.dist, profile.loss, b) - interp(profile.dist, profile.loss, a),
      ),
    });
  }
  return rows;
}

/** Elevations with gaps filled: leading gaps take the first known value, later ones the last. */
export function fillElevations(eles: readonly (number | null)[]): number[] | null {
  const first = eles.find((ele): ele is number => ele !== null);
  if (first === undefined) return null;
  let last = first;
  return eles.map((ele) => {
    if (ele !== null) last = ele;
    return last;
  });
}
