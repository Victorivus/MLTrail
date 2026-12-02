import { describe, expect, it } from "vitest";

import {
  MISSING,
  formatApproxDuration,
  formatDate,
  formatDateTime,
  formatClockTime,
  formatCount,
  formatDistance,
  formatDuration,
  formatDurationDelta,
  formatElevation,
  formatPace,
  formatPaceClock,
  formatRelativeTime,
  formatTimeOfDay,
  formatZonedDateTime,
} from "./format";

describe("formatDuration", () => {
  it.each([
    [0, "0:00:00"],
    [59, "0:00:59"],
    [60, "0:01:00"],
    [3599, "0:59:59"],
    [3600, "1:00:00"],
    [3725, "1:02:05"],
    [86_399, "23:59:59"],
    [99_665, "27:41:05"],
    [360_000, "100:00:00"],
  ])("%d s → %s", (seconds, expected) => {
    expect(formatDuration(seconds, "en")).toBe(expected);
  });

  it("rounds fractional seconds", () => {
    expect(formatDuration(59.6, "en")).toBe("0:01:00");
    expect(formatDuration(59.4, "en")).toBe("0:00:59");
  });

  it("shows a sign for negative gaps", () => {
    expect(formatDuration(-65, "en")).toBe("-0:01:05");
  });

  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])("%s → dash", (value) => {
    expect(formatDuration(value, "en")).toBe(MISSING);
  });

  it("never groups the hours", () => {
    expect(formatDuration(3600 * 1234, "en")).toBe("1234:00:00");
  });

  it("uses the locale's digits", () => {
    expect(formatDuration(3725, "ar-EG")).toBe("١:٠٢:٠٥");
  });

  it("uses the active locale by default", () => {
    expect(formatDuration(99_665)).toBe("27:41:05");
  });
});

describe("formatPace", () => {
  it.each([
    [300, "5:00 /km"],
    [412.4, "6:52 /km"],
    [59, "0:59 /km"],
    [1500, "25:00 /km"],
    [3900, "65:00 /km"],
  ])("%d s/km → %s", (pace, expected) => {
    expect(formatPace(pace, "en")).toBe(expected);
  });

  it.each([null, undefined, Number.NaN, -1])("%s → dash", (value) => {
    expect(formatPace(value, "en")).toBe(MISSING);
  });
});

describe("formatDistance", () => {
  it("formats km with one decimal by default", () => {
    expect(formatDistance(42.195, {}, "en")).toBe("42.2 km");
    expect(formatDistance(5, {}, "en")).toBe("5.0 km");
  });

  it("honours the requested precision", () => {
    expect(formatDistance(42.195, { fractionDigits: 2 }, "en")).toBe("42.20 km");
    expect(formatDistance(128.4, { fractionDigits: 0 }, "en")).toBe("128 km");
  });

  it("uses the locale's separators", () => {
    expect(formatDistance(1234.5, {}, "en")).toBe("1,234.5 km");
    expect(formatDistance(42.2, {}, "es")).toBe("42,2 km");
  });

  it("returns a dash for missing values", () => {
    expect(formatDistance(null, {}, "en")).toBe(MISSING);
  });
});

describe("formatElevation", () => {
  it("formats whole metres", () => {
    expect(formatElevation(2450, {}, "en")).toBe("2,450 m");
    expect(formatElevation(812.6, {}, "en")).toBe("813 m");
    expect(formatElevation(0, {}, "en")).toBe("0 m");
  });

  it("can show the sign for gain and loss", () => {
    expect(formatElevation(2450, { signed: true }, "en")).toBe("+2,450 m");
    expect(formatElevation(-310, { signed: true }, "en")).toBe("-310 m");
  });

  it("returns a dash for missing values", () => {
    expect(formatElevation(undefined, {}, "en")).toBe(MISSING);
  });
});

describe("formatDateTime", () => {
  it("formats an ISO timestamp", () => {
    expect(formatDateTime("2026-10-07T12:00:00Z", "en")).toMatch(/Oct 7, 2026/);
  });

  it("returns a dash for missing or invalid input", () => {
    expect(formatDateTime(null, "en")).toBe(MISSING);
    expect(formatDateTime("not a date", "en")).toBe(MISSING);
  });
});

describe("formatDate", () => {
  it("formats the calendar date only", () => {
    expect(formatDate("2026-10-07T12:00:00Z", "en")).toBe("Oct 7, 2026");
  });

  it("returns a dash for missing or invalid input", () => {
    expect(formatDate(undefined, "en")).toBe(MISSING);
    expect(formatDate("not a date", "en")).toBe(MISSING);
  });
});

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-10-07T12:00:00Z");

  it.each([
    ["2026-10-07T11:59:50Z", "now"],
    ["2026-10-07T11:55:00Z", "5 minutes ago"],
    ["2026-10-07T09:00:00Z", "3 hours ago"],
    ["2026-10-06T12:00:00Z", "yesterday"],
    ["2026-08-23T12:00:00Z", "last month"],
  ])("%s → %s", (iso, expected) => {
    expect(formatRelativeTime(iso, now, "en")).toBe(expected);
  });

  it("returns a dash for invalid input", () => {
    expect(formatRelativeTime("nope", now, "en")).toBe(MISSING);
  });
});

describe("formatApproxDuration", () => {
  it.each([
    [0, "0 sec"],
    [42.4, "42 sec"],
    [59.6, "1 min"],
    [1094, "18 min"],
    [3599, "1 hr"],
    [4500, "1 hr 15 min"],
    [-1094, "18 min"],
  ])("%d s → %s", (seconds, expected) => {
    expect(formatApproxDuration(seconds, "en")).toBe(expected);
  });

  it("shows missing values as a dash", () => {
    expect(formatApproxDuration(null, "en")).toBe(MISSING);
    expect(formatApproxDuration(Number.NaN, "en")).toBe(MISSING);
  });
});

describe("formatPaceClock", () => {
  it("formats M:SS without the unit", () => {
    expect(formatPaceClock(412.4, "en")).toBe("6:52");
    expect(formatPaceClock(3900, "en")).toBe("65:00");
  });

  it.each([null, Number.NaN, -5])("%s → dash", (value) => {
    expect(formatPaceClock(value, "en")).toBe(MISSING);
  });
});

describe("formatDurationDelta", () => {
  it("always shows the sign", () => {
    expect(formatDurationDelta(4980, "en")).toBe("+1:23:00");
    expect(formatDurationDelta(-300, "en")).toBe("-0:05:00");
    expect(formatDurationDelta(0, "en")).toBe("0:00:00");
  });

  it("returns a dash for missing values", () => {
    expect(formatDurationDelta(null, "en")).toBe(MISSING);
  });
});

describe("formatCount", () => {
  it("groups thousands in the locale", () => {
    expect(formatCount(2034, "en")).toBe("2,034");
    expect(formatCount(2034, "de")).toBe("2.034");
    expect(formatCount(undefined, "en")).toBe(MISSING);
  });
});

describe("formatTimeOfDay", () => {
  const instant = Date.parse("2025-08-29T16:42:05Z");

  it("formats a 24-hour clock in the given zone", () => {
    expect(formatTimeOfDay(instant, { timeZone: "Europe/Paris" }, "en")).toBe("18:42:05");
    expect(formatTimeOfDay(instant, { timeZone: "UTC" }, "en")).toBe("16:42:05");
  });

  it("can drop the seconds", () => {
    expect(formatTimeOfDay(instant, { timeZone: "UTC", seconds: false }, "en")).toBe("16:42");
  });

  it("returns a dash for missing values", () => {
    expect(formatTimeOfDay(null, {}, "en")).toBe(MISSING);
  });
});

describe("formatZonedDateTime", () => {
  it("formats the weekday, date and time in the zone", () => {
    const text = formatZonedDateTime("2025-08-29T16:00:00Z", "Europe/Paris", {}, "en");
    expect(text).toMatch(/Fri/);
    expect(text).toMatch(/Aug 29, 2025/);
    expect(text).toMatch(/18:00/);
  });

  it("can leave out the time", () => {
    expect(formatZonedDateTime("2025-08-29T23:30:00Z", "UTC", { time: false }, "en")).toBe(
      "Fri, Aug 29, 2025",
    );
  });

  it("returns a dash for missing or invalid input", () => {
    expect(formatZonedDateTime(null, "UTC", {}, "en")).toBe(MISSING);
    expect(formatZonedDateTime("nope", "UTC", {}, "en")).toBe(MISSING);
  });
});

describe("formatClockTime", () => {
  it.each([
    [0, "00:00:00"],
    [67_290, "18:41:30"],
    [86_400 + 3_661, "01:01:01"],
    [-60, "23:59:00"],
  ])("%d s → %s", (seconds, expected) => {
    expect(formatClockTime(seconds, "en")).toBe(expected);
  });

  it("returns a dash for missing values", () => {
    expect(formatClockTime(null, "en")).toBe(MISSING);
  });
});
