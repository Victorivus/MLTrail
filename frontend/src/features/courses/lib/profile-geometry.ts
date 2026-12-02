/**
 * The profile chart's plot area, shared by the ECharts canvas (which draws
 * it) and the HTML overlay on top (which handles hover, clicks and split
 * dragging). Both use the same fixed grid and axis ranges, so a km maps to the
 * same pixel in each without asking ECharts.
 */

export const PROFILE_GRID = { left: 60, right: 16, top: 30, bottom: 44 } as const;
/** The gradient strip between the plot and the x-axis labels. */
export const GRADE_STRIP = { gap: 4, height: 7 } as const;

export interface PlotBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function plotBox(width: number, height: number): PlotBox {
  return {
    left: PROFILE_GRID.left,
    top: PROFILE_GRID.top,
    width: Math.max(0, width - PROFILE_GRID.left - PROFILE_GRID.right),
    height: Math.max(0, height - PROFILE_GRID.top - PROFILE_GRID.bottom),
  };
}

/**
 * A y range with some headroom, on a round step (100, 200 or 500 m) so the
 * axis labels land on the ends of the range.
 */
export function elevationRange(series: readonly (readonly number[] | null)[]): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const values of series) {
    for (const value of values ?? []) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1000];
  const span = Math.max(100, max - min);
  const step = span > 1600 ? 500 : span > 600 ? 200 : 100;
  return [
    Math.floor((min - span * 0.04) / step) * step,
    Math.ceil((max + span * 0.04) / step) * step,
  ];
}

export function kmToX(km: number, totalKm: number, box: PlotBox): number {
  return totalKm > 0 ? box.left + (km / totalKm) * box.width : box.left;
}

/** Distance under an x offset in the overlay, clamped to the course. */
export function xToKm(x: number, totalKm: number, box: PlotBox): number {
  if (box.width <= 0) return 0;
  return Math.min(totalKm, Math.max(0, ((x - box.left) / box.width) * totalKm));
}

export function eleToY(ele: number, [min, max]: [number, number], box: PlotBox): number {
  return max > min ? box.top + (1 - (ele - min) / (max - min)) * box.height : box.top + box.height;
}
