import { describe, expect, it } from "vitest";

import { formatBytes } from "./bytes";
import {
  formatClock,
  pacingRows,
  parseStartTime,
  slugify,
  timeOfDay,
  toCsv,
  waypointAt,
} from "./pacing";

describe("start time and time of day", () => {
  it("parses HH:MM", () => {
    expect(parseStartTime("06:30")).toBe(390);
    expect(parseStartTime("23:59")).toBe(1439);
    expect(parseStartTime("24:00")).toBeUndefined();
    expect(parseStartTime("6:30")).toBeUndefined();
    expect(parseStartTime(null)).toBeUndefined();
  });

  it("rolls over midnight and counts the days", () => {
    expect(timeOfDay(22 * 60, 3 * 3600)).toEqual({ minutes: 60, dayOffset: 1 });
    expect(timeOfDay(6 * 60, 30 * 60)).toEqual({ minutes: 390, dayOffset: 0 });
    expect(timeOfDay(0, 49 * 3600)).toEqual({ minutes: 60, dayOffset: 2 });
  });

  it("formats a clock time in the locale", () => {
    expect(formatClock(390, "en-GB")).toBe("06:30");
  });
});

describe("pacingRows", () => {
  const segments = [
    { from_km: 0, to_km: 10, dist_km: 10, gain_m: 500, loss_m: 0 },
    { from_km: 10, to_km: 25, dist_km: 15, gain_m: 100, loss_m: 600 },
  ];
  const waypoints = [{ km: 10.05, name: "Col" }];

  it("adds pace, cumulative time and time of day once predicted", () => {
    const rows = pacingRows(segments, [3600, 5400], waypoints, 7 * 60);
    expect(rows[0]).toMatchObject({
      toName: "Col",
      paceSecondsPerKm: 360,
      cumulativeSeconds: 3600,
      clock: { minutes: 480, dayOffset: 0 },
    });
    expect(rows[1]).toMatchObject({
      toName: undefined,
      paceSecondsPerKm: 360,
      cumulativeSeconds: 9000,
      clock: { minutes: 570, dayOffset: 0 },
    });
  });

  it("leaves the time columns empty before predicting", () => {
    const rows = pacingRows(segments, null, waypoints, 0);
    expect(rows.map((row) => row.seconds)).toEqual([null, null]);
    expect(rows[1]?.clock).toBeNull();
  });

  it("names a segment end only from a nearby, named waypoint", () => {
    expect(waypointAt([{ km: 10.3, name: "Far" }], 10)).toBeUndefined();
    expect(waypointAt([{ km: 10.1, name: " " }], 10)).toBeUndefined();
    expect(
      waypointAt(
        [
          { km: 9.9, name: "A" },
          { km: 10.02, name: "B" },
        ],
        10,
      )?.name,
    ).toBe("B");
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and newlines, and defuses formulas in text", () => {
    expect(toCsv([["a,b", 'say "hi"', "=SUM(A1)", -5, "ok"]])).toBe(
      '"a,b","say ""hi""",\'=SUM(A1),-5,ok\r\n',
    );
  });

  it("makes safe file names", () => {
    expect(slugify("Travessa d'Andorra — 2026!")).toBe("travessa-d-andorra-2026");
    expect(slugify("***")).toBe("course");
  });

  it("formats file sizes", () => {
    expect(formatBytes(512 * 1024, "en")).toBe("512 kB");
    expect(formatBytes(12.4 * 1024 * 1024, "en")).toBe("12 MB");
    expect(formatBytes(1.5 * 1024 * 1024, "en")).toBe("1.5 MB");
  });
});
