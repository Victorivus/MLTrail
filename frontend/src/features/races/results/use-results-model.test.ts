import { describe, expect, it } from "vitest";

import { cellFormatter } from "./use-results-model";

describe("cellFormatter", () => {
  const start = Date.parse("2025-08-29T16:00:00Z"); // 18:00 in Paris

  it("formats elapsed times and paces", () => {
    expect(cellFormatter("elapsed", start, "Europe/Paris")(99_665)).toEqual({
      text: "27:41:05",
      day: 0,
    });
    expect(cellFormatter("pace", start, "Europe/Paris")(412.4).text).toBe("6:52");
    expect(cellFormatter("effort", start, "Europe/Paris")(null).text).toBe("–");
  });

  it("shows the time of day in the race's zone, with the day rollover", () => {
    const format = cellFormatter("clock", start, "Europe/Paris");
    expect(format(start + 2490 * 1000)).toEqual({ text: "18:41:30", day: 0 });
    expect(format(start + 99_665 * 1000)).toEqual({ text: "21:41:05", day: 1 });
  });

  it("renders wall-clock races (no zone) as UTC", () => {
    const wallClock = Date.parse("2025-10-04T05:00:00Z");
    expect(cellFormatter("clock", wallClock, "UTC")(wallClock + 3600_000).text).toBe("06:00:00");
  });
});
