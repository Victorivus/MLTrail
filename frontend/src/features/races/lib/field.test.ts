import { describe, expect, it } from "vitest";

import type { ControlPointOut, RaceStats } from "@/lib/api/schema";

import { fieldPoints, medianAt, rankAmong } from "./field";

const point = (id: number, km: number | null): ControlPointOut => ({
  id,
  seq: id,
  code: `cp${id}`,
  name: `CP ${id}`,
  distance_km: km,
  elevation_gain_m: 0,
  elevation_loss_m: 0,
});
const q = (p50: number) => ({ p10: p50 - 10, p25: p50 - 5, p50, p75: p50 + 5, p90: p50 + 10 });

const points = [point(1, 0), point(2, 10), point(3, null), point(4, 20)];
const stats: RaceStats = {
  race_id: 1,
  finishers: 3,
  control_points: [
    { control_point_id: 1, runners: 3, elapsed_seconds: q(0), pace_seconds_per_km: null },
    { control_point_id: 2, runners: 3, elapsed_seconds: q(3000), pace_seconds_per_km: q(300) },
    { control_point_id: 3, runners: 3, elapsed_seconds: q(4000), pace_seconds_per_km: null },
    { control_point_id: 4, runners: 0, elapsed_seconds: null, pace_seconds_per_km: null },
  ],
};

describe("fieldPoints", () => {
  it("keeps points with a distance and percentiles", () => {
    expect(fieldPoints(points, stats).map((f) => f.point.id)).toEqual([1, 2]);
  });
});

describe("medianAt", () => {
  const field = fieldPoints(points, stats);
  it("interpolates between control points", () => {
    expect(medianAt(field, 0)).toBe(0);
    expect(medianAt(field, 5)).toBe(1500);
    expect(medianAt(field, 10)).toBe(3000);
  });

  it("doesn't extrapolate", () => {
    expect(medianAt(field, 12)).toBeNull();
    expect(medianAt([], 5)).toBeNull();
  });
});

describe("rankAmong", () => {
  it("counts faster finishers", () => {
    expect(rankAmong([100, 200, null, 300], 250)).toBe(2);
    expect(rankAmong([100, 200], 50)).toBe(0);
  });
});
