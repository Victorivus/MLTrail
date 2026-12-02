import { describe, expect, it } from "vitest";

import type { RaceResults } from "@/lib/api/schema";

import { buildRunnerRows, distinctValues, filterRows, foldText, hasFilters } from "./rows";

const results: Pick<RaceResults, "runners" | "splits"> = {
  runners: {
    id: [11, 12, 13, 14],
    bib: ["1", "205", "3042", "77"],
    surname: ["GARCÍA", "Müller", "Dupont", null],
    name: ["José", "Zoë", "Jean", "Ana"],
    sex: ["M", "F", "M", "F"],
    category: ["SEM", "V1F", "V2M", "SEF"],
    position: [1, 2, null, null],
    sex_position: [1, 1, null, null],
    category_position: [1, 1, null, null],
    status: ["finished", "finished", "dnf", "dns"],
    finish_seconds: [80_000, 90_000, null, null],
    wave_offset_seconds: [null, null, 900, null],
  },
  splits: [
    [0, 0, 900, null],
    [40_000, 45_000, 50_000, null],
    [80_000, 90_000, null, null],
  ],
};

const rows = buildRunnerRows(results);

describe("buildRunnerRows", () => {
  it("turns columns into rows, with the last timed point", () => {
    expect(rows).toHaveLength(4);
    expect(rows[2]).toMatchObject({
      id: 13,
      bib: "3042",
      status: "dnf",
      waveOffset: 900,
      lastPoint: 1,
    });
    expect(rows[3]?.lastPoint).toBeNull();
    expect(rows[3]?.surname).toBe("");
  });
});

describe("filterRows", () => {
  it("matches names without accents, in any order, and bibs", () => {
    expect(filterRows(rows, { query: "garcia" }).map((r) => r.id)).toEqual([11]);
    expect(filterRows(rows, { query: "zoe muller" }).map((r) => r.id)).toEqual([12]);
    expect(filterRows(rows, { query: "Jean DUPONT" }).map((r) => r.id)).toEqual([13]);
    expect(filterRows(rows, { query: "3042" }).map((r) => r.id)).toEqual([13]);
    expect(filterRows(rows, { query: "nobody" })).toEqual([]);
  });

  it("combines sex, category and status", () => {
    expect(filterRows(rows, { sex: "F" }).map((r) => r.id)).toEqual([12, 14]);
    expect(filterRows(rows, { sex: "F", status: "finished" }).map((r) => r.id)).toEqual([12]);
    expect(filterRows(rows, { category: "V2M" }).map((r) => r.id)).toEqual([13]);
    expect(filterRows(rows, {})).toHaveLength(4);
  });

  it("knows when a filter is set", () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ query: "  " })).toBe(false);
    expect(hasFilters({ status: "dnf" })).toBe(true);
  });
});

describe("helpers", () => {
  it("folds accents and case", () => {
    expect(foldText("  Müller GARCÍA Ñandú ")).toBe("muller garcia nandu");
  });

  it("lists distinct values for menus", () => {
    expect(distinctValues(rows, (r) => r.sex)).toEqual(["F", "M"]);
  });
});
