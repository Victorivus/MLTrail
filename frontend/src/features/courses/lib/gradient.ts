/**
 * Gradient along the course, in percent, and its classes for the map line and
 * the strip under the profile. Both use the same breaks and colour tokens
 * (`--course-viz-grade-0` … `--course-viz-grade-5`), so the map and the chart agree.
 */
import { interp } from "./profile";

/** Upper bounds (|gradient| %) of every class but the last. */
export const GRADE_BREAKS = [5, 10, 15, 20, 30] as const;
export const GRADE_CLASSES = GRADE_BREAKS.length + 1;

/** Class 0 (flat) … 5 (steepest) of an absolute gradient. */
export function gradeClass(gradePercent: number): number {
  const abs = Math.abs(gradePercent);
  const index = GRADE_BREAKS.findIndex((limit) => abs < limit);
  return index === -1 ? GRADE_BREAKS.length : index;
}

/**
 * Gradient (%) at each point, measured over a window of `windowKm` centred on
 * it, which smooths out the noise of point-to-point gradients.
 */
export function gradients(
  dist: readonly number[],
  eles: readonly number[],
  windowKm = 0.2,
): number[] {
  const total = dist.at(-1) ?? 0;
  const half = windowKm / 2;
  return dist.map((d) => {
    const a = Math.max(0, d - half);
    const b = Math.min(total, d + half);
    if (b - a <= 0) return 0;
    return ((interp(dist, eles, b) - interp(dist, eles, a)) / ((b - a) * 1000)) * 100;
  });
}

export interface GradeRun {
  /** First and last point index of the run (the run covers dist[start]…dist[end]). */
  start: number;
  end: number;
  gradeClass: number;
}

/** Consecutive legs of the same class merged, so the map draws a few hundred lines, not 2,000. */
export function gradeRuns(grades: readonly number[]): GradeRun[] {
  const runs: GradeRun[] = [];
  for (let i = 0; i + 1 < grades.length; i++) {
    const cls = gradeClass(((grades[i] ?? 0) + (grades[i + 1] ?? 0)) / 2);
    const current = runs.at(-1);
    if (current?.gradeClass === cls) current.end = i + 1;
    else runs.push({ start: i, end: i + 1, gradeClass: cls });
  }
  return runs;
}
