import { describe, expect, it } from "vitest";

import { formatTimeOfDay } from "@/lib/format";

import {
  dayOffset,
  parseFinishTime,
  raceStartMs,
  raceTimeZone,
  validateFinishTime,
  zoneOffsetMs,
} from "./time";

describe("raceTimeZone", () => {
  it("renders wall-clock starts (no zone) as UTC", () => {
    expect(raceTimeZone({ time_zone: null })).toBe("UTC");
    expect(raceTimeZone({ time_zone: "Europe/Paris" })).toBe("Europe/Paris");
  });

  it("gives the time of day at a passage in the race's zone", () => {
    const start = raceStartMs({ start_at: "2025-08-29T16:00:00Z" });
    expect(start).not.toBeNull();
    // 27:41:05 after an 18:00 (Paris) start is 21:41:05 the next day.
    const passage = start! + 99_665 * 1000;
    expect(formatTimeOfDay(passage, { timeZone: "Europe/Paris" }, "en")).toBe("21:41:05");
    expect(dayOffset(passage, start!, zoneOffsetMs(start!, "Europe/Paris"))).toBe(1);
  });

  it("has no start without a start time", () => {
    expect(raceStartMs({ start_at: null })).toBeNull();
    expect(raceStartMs({ start_at: "garbage" })).toBeNull();
  });
});

describe("zoneOffsetMs / dayOffset", () => {
  it("knows summer and winter time", () => {
    expect(zoneOffsetMs(Date.parse("2025-08-29T16:00:00Z"), "Europe/Paris")).toBe(2 * 3600_000);
    expect(zoneOffsetMs(Date.parse("2025-01-10T16:00:00Z"), "Europe/Paris")).toBe(3600_000);
    expect(zoneOffsetMs(Date.parse("2025-01-10T16:00:00Z"), "UTC")).toBe(0);
  });

  it("counts calendar days in the race's zone", () => {
    const start = Date.parse("2025-08-29T20:00:00Z"); // 22:00 in Paris
    const offset = zoneOffsetMs(start, "Europe/Paris");
    expect(dayOffset(start + 1.5 * 3600_000, start, offset)).toBe(0); // 23:30
    expect(dayOffset(start + 2.5 * 3600_000, start, offset)).toBe(1); // 00:30 next day
    expect(dayOffset(start + 26.5 * 3600_000, start, offset)).toBe(2);
  });
});

describe("parseFinishTime", () => {
  it.each([
    ["27:30:00", 99_000],
    ["27:30", 99_000],
    ["0:45:10", 2710],
    [" 105:00:00 ", 378_000],
  ])("%s → %d s", (text, seconds) => {
    expect(parseFinishTime(text)).toBe(seconds);
  });

  it.each(["", "27", "27:3", "27:60", "27:30:75", "abc", "1:2:3", "-1:00:00", "1000:00:00"])(
    "rejects %j",
    (text) => {
      expect(parseFinishTime(text)).toBeNull();
    },
  );
});

describe("validateFinishTime", () => {
  it("explains what's wrong", () => {
    expect(validateFinishTime("  ")).toEqual({ error: "required" });
    expect(validateFinishTime("27h30")).toEqual({ error: "format" });
    expect(validateFinishTime("0:00:00")).toEqual({ error: "range" });
    expect(validateFinishTime("400:00:00")).toEqual({ error: "range" });
    expect(validateFinishTime("32:30")).toEqual({ seconds: 117_000 });
  });
});
