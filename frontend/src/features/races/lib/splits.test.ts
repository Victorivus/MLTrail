import { describe, expect, it } from "vitest";

import {
  adjustedElapsed,
  displayMatrix,
  hasWaveStarts,
  lastPassage,
  legPace,
  type CourseGeometry,
} from "./splits";

// Start line at km 0, then 10 km with 500 m of climb, then 5 km more with no climb.
const geometry: CourseGeometry = { distanceKm: [0, 10, 15], gainM: [0, 500, 500] };

// Runner 0: official start; runner 1: second wave, 15 min later, missing the finish.
const splits = [
  [0, 900],
  [3600, 6300],
  [5400, null],
];
const runners = { wave_offset_seconds: [null, 900] };

describe("adjustedElapsed", () => {
  it("keeps the official time unless real time is asked for", () => {
    expect(adjustedElapsed(6300, 900, false)).toBe(6300);
    expect(adjustedElapsed(6300, 900, true)).toBe(5400);
    expect(adjustedElapsed(6300, null, true)).toBe(6300);
    expect(adjustedElapsed(null, 900, true)).toBeNull();
  });
});

describe("legPace", () => {
  it("divides the leg time by its length", () => {
    // 3600 s over 10 km
    expect(legPace(splits, geometry, 0, 1, { normalised: false })).toBe(360);
    // 1800 s over 5 km
    expect(legPace(splits, geometry, 0, 2, { normalised: false })).toBe(360);
  });

  it("counts 100 m of climb as one extra km when normalised", () => {
    // 3600 s over 10 km + 500 m / 100 = 15 effort-km
    expect(legPace(splits, geometry, 0, 1, { normalised: true })).toBe(240);
    // no climb on the last leg: same as the plain pace
    expect(legPace(splits, geometry, 0, 2, { normalised: true })).toBe(360);
  });

  it("has no pace at a km-0 start line or next to a missing passage", () => {
    expect(legPace(splits, geometry, 0, 0, { normalised: false })).toBeNull();
    expect(legPace(splits, geometry, 1, 2, { normalised: false })).toBeNull();
  });

  it("starts the first leg at the runner's own start in real time", () => {
    const noStartLine: CourseGeometry = { distanceKm: [10], gainM: [0] };
    const firstLeg = [[6300]];
    expect(legPace(firstLeg, noStartLine, 0, 0, { normalised: false })).toBe(630);
    expect(legPace(firstLeg, noStartLine, 0, 0, { normalised: false, startSeconds: 900 })).toBe(
      540,
    );
  });

  it("ignores descent and refuses legs going backwards", () => {
    const downhill: CourseGeometry = { distanceKm: [0, 10], gainM: [500, 400] };
    expect(legPace([[0], [3000]], downhill, 0, 1, { normalised: true })).toBe(300);
    expect(legPace([[100], [50]], downhill, 0, 1, { normalised: false })).toBeNull();
  });

  it("can't normalise without the climb", () => {
    const unknownGain: CourseGeometry = { distanceKm: [0, 10], gainM: [0, null] };
    expect(legPace([[0], [3000]], unknownGain, 0, 1, { normalised: true })).toBeNull();
    expect(legPace([[0], [3000]], unknownGain, 0, 1, { normalised: false })).toBe(300);
  });
});

describe("displayMatrix", () => {
  const results = { splits, runners: runners as never };
  const startMs = Date.parse("2025-08-29T16:00:00Z");

  it("shows official elapsed times", () => {
    expect(displayMatrix(results, geometry, { mode: "elapsed", realTime: false, startMs })).toEqual(
      splits,
    );
  });

  it("subtracts the wave offset in real time", () => {
    expect(displayMatrix(results, geometry, { mode: "elapsed", realTime: true, startMs })).toEqual([
      [0, 0],
      [3600, 5400],
      [5400, null],
    ]);
  });

  it("turns elapsed times into instants for the time of day, whatever the wave", () => {
    const matrix = displayMatrix(results, geometry, { mode: "clock", realTime: true, startMs });
    expect(matrix[1]?.[1]).toBe(startMs + 6300 * 1000);
    expect(
      displayMatrix(results, geometry, { mode: "clock", realTime: false, startMs: null })[1]?.[1],
    ).toBeNull();
  });

  it("computes leg paces and effort paces", () => {
    expect(displayMatrix(results, geometry, { mode: "pace", realTime: false, startMs })).toEqual([
      [null, null],
      [360, 540],
      [360, null],
    ]);
    expect(
      displayMatrix(results, geometry, { mode: "effort", realTime: false, startMs })[1],
    ).toEqual([240, 360]);
  });
});

describe("hasWaveStarts / lastPassage", () => {
  it("detects later waves", () => {
    expect(hasWaveStarts({ runners: runners as never })).toBe(true);
    expect(hasWaveStarts({ runners: { wave_offset_seconds: [null, 0] } as never })).toBe(false);
  });

  it("finds the last timed control point", () => {
    expect(lastPassage(splits, 0)).toBe(2);
    expect(lastPassage(splits, 1)).toBe(1);
    expect(lastPassage([[null], [null]], 0)).toBeNull();
  });
});
