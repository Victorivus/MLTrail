/** The field's percentiles along the course, as the charts and comparisons use them. */
import type { ControlPointOut, Quantiles, RaceStats } from "@/lib/api/schema";

export interface FieldPoint {
  point: ControlPointOut;
  km: number;
  runners: number;
  elapsed: Quantiles;
  pace: Quantiles | null;
}

/** Control points with a distance and elapsed-time percentiles, in course order. */
export function fieldPoints(points: readonly ControlPointOut[], stats: RaceStats): FieldPoint[] {
  const byId = new Map(stats.control_points.map((cp) => [cp.control_point_id, cp]));
  const out: FieldPoint[] = [];
  for (const point of points) {
    const cp = byId.get(point.id);
    if (!cp?.elapsed_seconds || point.distance_km === null) continue;
    out.push({
      point,
      km: point.distance_km,
      runners: cp.runners,
      elapsed: cp.elapsed_seconds,
      pace: cp.pace_seconds_per_km,
    });
  }
  return out;
}

/** The field's median elapsed time at any km, interpolated linearly between control points. */
export function medianAt(field: readonly FieldPoint[], km: number): number | null {
  if (field.length === 0) return null;
  const first = field[0];
  if (first && km <= first.km) return first.km === km ? first.elapsed.p50 : null;
  for (let i = 1; i < field.length; i += 1) {
    const a = field[i - 1];
    const b = field[i];
    if (!a || !b) continue;
    if (km <= b.km) {
      if (b.km === a.km) return b.elapsed.p50;
      const t = (km - a.km) / (b.km - a.km);
      return a.elapsed.p50 + t * (b.elapsed.p50 - a.elapsed.p50);
    }
  }
  return null;
}

/** How many finishers were faster than `seconds` (0-based rank among finish times). */
export function rankAmong(finishSeconds: readonly (number | null)[], seconds: number): number {
  let faster = 0;
  for (const value of finishSeconds) if (value !== null && value < seconds) faster += 1;
  return faster;
}
