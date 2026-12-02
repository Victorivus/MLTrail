import { describe, expect, it } from "vitest";

import type { MyResult } from "@/lib/api/schema";

import { groupByYear, profileName, profileTotals, skyline, topPercent } from "./profile";

function result(over: Partial<MyResult>): MyResult {
  return {
    result_id: 1,
    include_in_training: true,
    added_at: "2026-01-01T00:00:00Z",
    surname: "NÀCHER CASTELLET",
    name: "Víctor",
    bib: "1",
    status: "finished",
    finish_seconds: 3600,
    position: 10,
    event: { id: 1, code: "e", year: 2024, name: "Event", country: null },
    race_id: 1,
    race_name: "Race",
    race_start_at: "2024-07-06T05:00:00Z",
    distance_km: 30,
    elevation_gain_m: 2000,
    finishers: 100,
    sex_position: null,
    category_position: null,
    sex_finishers: null,
    category_finishers: null,
    source: "livetrail",
    ...over,
  };
}

describe("profile", () => {
  it("names the runner as they race most often, in display case", () => {
    const items = [
      result({ result_id: 1 }),
      result({ result_id: 2, surname: "Nàcher Castellet", name: "Víctor" }),
      result({ result_id: 3, surname: "NACHER", name: null }),
    ];
    expect(profileName(items)).toBe("Víctor Nàcher Castellet");
    expect(profileName([result({ name: null })])).toBeNull();
  });

  it("totals finished races only and keeps the best rank", () => {
    const totals = profileTotals([
      result({
        result_id: 1,
        position: 56,
        finishers: 863,
        elevation_gain_m: 592,
        distance_km: 15,
      }),
      result({
        result_id: 2,
        position: 33,
        finishers: 540,
        elevation_gain_m: 3414,
        distance_km: 50,
      }),
      result({ result_id: 3, status: "dnf", finish_seconds: null, position: null }),
    ]);
    expect(totals.finishes).toBe(2);
    expect(totals.climbedM).toBe(4006);
    expect(totals.km).toBe(65);
    expect(totals.hoursOnFeet).toBe(2);
    expect(totals.behind).toBe(807 + 507);
    expect(totals.best?.item.result_id).toBe(2);
    expect(totals.best?.top).toBe(7);
  });

  it("rounds the top share up and never below 1%", () => {
    expect(topPercent({ position: 1, finishers: 5000 })).toBe(1);
    expect(topPercent({ position: 203, finishers: 970 })).toBe(21);
    expect(topPercent({ position: 3, finishers: 0 })).toBeNull();
  });

  it("groups by the race's own year, newest first, falling back to the edition", () => {
    const groups = groupByYear([
      result({ result_id: 1, race_start_at: "2026-07-19T05:00:00Z" }),
      result({
        result_id: 2,
        race_start_at: null,
        event: { id: 2, code: "x", year: 2023, name: "X", country: null },
      }),
      result({ result_id: 3, race_start_at: "2026-06-13T05:00:00Z" }),
    ]);
    expect(groups.map((g) => [g.year, g.items.map((i) => i.result_id)])).toEqual([
      [2026, [1, 3]],
      [2023, [2]],
    ]);
  });

  it("draws one peak per finished race, oldest first, sized by distance and climb", () => {
    const peaks = skyline([
      result({
        result_id: 2,
        race_start_at: "2025-01-01T00:00:00Z",
        distance_km: 30,
        elevation_gain_m: 1000,
      }),
      result({
        result_id: 1,
        race_start_at: "2024-01-01T00:00:00Z",
        distance_km: 10,
        elevation_gain_m: 2000,
      }),
      result({ result_id: 3, status: "dnf", finish_seconds: null }),
    ]);
    expect(peaks.map((p) => p.resultId)).toEqual([1, 2]);
    expect(peaks[0]!.leftPct).toBeCloseTo(12.5);
    expect(peaks[0]!.heightPct).toBeGreaterThan(peaks[1]!.heightPct);
  });
});
