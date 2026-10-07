import { describe, expect, it } from "vitest";

import { gradeClass, gradeRuns, gradients } from "./gradient";
import {
  buildProfile,
  evenCuts,
  fillElevations,
  interp,
  nearestIndex,
  normalizeCuts,
  profileTotals,
  segmentStats,
} from "./profile";
import { elevationRange, kmToX, plotBox, xToKm } from "./profile-geometry";

describe("buildProfile (port of domain/gpx.py build_profile)", () => {
  const dist = [0, 1, 2, 3, 4, 5];

  it("books every change above the threshold", () => {
    const profile = buildProfile(dist, [100, 110, 105, 130, 120, 140], 3);
    expect(profile.gain).toEqual([0, 10, 10, 35, 35, 55]);
    expect(profile.loss).toEqual([0, 0, 5, 5, 15, 15]);
  });

  it("ignores wiggles within the hysteresis and books them once they add up", () => {
    // +2, +2, +2 from the reference: nothing until the total passes 5 m.
    const profile = buildProfile(dist, [100, 102, 104, 106, 104, 100], 5);
    expect(profile.gain).toEqual([0, 0, 0, 6, 6, 6]);
    expect(profile.loss).toEqual([0, 0, 0, 0, 0, 6]);
  });

  it("is exactly the raw sums with no smoothing", () => {
    const profile = buildProfile(dist, [10, 11, 10, 12, 11, 13], 0);
    expect(profile.gain.at(-1)).toBe(5);
    expect(profile.loss.at(-1)).toBe(2);
  });

  it("reuses the last known elevation for gaps, and starts from the first known one", () => {
    const profile = buildProfile(dist, [null, 100, null, null, 120, 110], 3);
    expect(profile.gain).toEqual([0, 0, 0, 0, 20, 20]);
    expect(profile.loss).toEqual([0, 0, 0, 0, 0, 10]);
  });

  it("stays flat without any elevation", () => {
    const profile = buildProfile(dist, [null, null, null, null, null, null], 3);
    expect(profile.gain.every((value) => value === 0)).toBe(true);
    expect(profileTotals(dist, [null, null, null, null, null, null], 3)).toBeNull();
  });

  it("totals round to whole metres", () => {
    expect(profileTotals(dist, [100, 110.4, 105, 130.2, 120, 140.6], 3)).toEqual({
      gain_m: 56,
      loss_m: 16,
    });
  });
});

describe("interp and nearestIndex", () => {
  it("interpolates linearly and clamps at the ends", () => {
    expect(interp([0, 1, 2], [0, 10, 30], 1.5)).toBe(20);
    expect(interp([0, 1, 2], [0, 10, 30], -1)).toBe(0);
    expect(interp([0, 1, 2], [0, 10, 30], 9)).toBe(30);
    expect(interp([], [], 1)).toBe(0);
  });

  it("finds the nearest point", () => {
    expect(nearestIndex([0, 1, 2, 3], 1.4)).toBe(1);
    expect(nearestIndex([0, 1, 2, 3], 1.6)).toBe(2);
    expect(nearestIndex([0, 1, 2, 3], 10)).toBe(3);
  });
});

describe("normalizeCuts and evenCuts", () => {
  it("sorts, drops cuts near the ends and too close to each other, rounds to the metre", () => {
    expect(normalizeCuts([5.00049, 0.1, 9.95, 2, 2.1, 7], 10)).toEqual([2, 5, 7]);
  });

  it("splits every N km without a sliver at the finish", () => {
    expect(evenCuts(20, 5)).toEqual([5, 10, 15]);
    expect(evenCuts(20.5, 5)).toEqual([5, 10, 15, 20]);
    expect(evenCuts(20.1, 5)).toEqual([5, 10, 15]);
    expect(evenCuts(20.05, 5)).toEqual([5, 10, 15]);
    expect(evenCuts(20, 0)).toEqual([]);
  });
});

describe("segmentStats", () => {
  it("interpolates cumulative D+/D- at the split distances", () => {
    const profile = buildProfile([0, 1, 2, 3, 4], [100, 200, 300, 200, 100], 0);
    const segments = segmentStats(profile, [1.5]);
    expect(segments).toEqual([
      { index: 0, from_km: 0, to_km: 1.5, dist_km: 1.5, gain_m: 150, loss_m: 0 },
      { index: 1, from_km: 1.5, to_km: 4, dist_km: 2.5, gain_m: 50, loss_m: 200 },
    ]);
  });

  it("is one segment without splits", () => {
    const profile = buildProfile([0, 1], [0, 50], 0);
    expect(segmentStats(profile, [])).toHaveLength(1);
  });
});

describe("fillElevations", () => {
  it("fills leading gaps with the first value and later ones with the last", () => {
    expect(fillElevations([null, 5, null, 7, null])).toEqual([5, 5, 5, 7, 7]);
    expect(fillElevations([null, null])).toBeNull();
  });
});

describe("gradients", () => {
  it("measures the slope over a centred window, in percent", () => {
    const dist = [0, 0.1, 0.2, 0.3, 0.4];
    const grades = gradients(dist, [0, 10, 20, 30, 40], 0.2);
    expect(grades[2]).toBeCloseTo(10);
    expect(grades[0]).toBeCloseTo(10);
  });

  it("classes absolute gradients and merges runs", () => {
    expect([0, 4.9, 5, -12, 19.9, 25, -45].map(gradeClass)).toEqual([0, 0, 1, 2, 3, 4, 5]);
    expect(gradeRuns([0, 1, 2, 12, 12, 12])).toEqual([
      { start: 0, end: 2, gradeClass: 0 },
      { start: 2, end: 3, gradeClass: 1 },
      { start: 3, end: 5, gradeClass: 2 },
    ]);
  });
});

describe("profile geometry", () => {
  it("maps km to x and back inside the plot box", () => {
    const box = plotBox(576, 300);
    expect(kmToX(0, 50, box)).toBe(box.left);
    expect(kmToX(50, 50, box)).toBe(box.left + box.width);
    expect(xToKm(kmToX(12.5, 50, box), 50, box)).toBeCloseTo(12.5);
    expect(xToKm(-20, 50, box)).toBe(0);
  });

  it("rounds the elevation range to a step", () => {
    expect(elevationRange([[1042, 2554]])).toEqual([800, 2800]);
    expect(elevationRange([null])).toEqual([0, 1000]);
  });
});
