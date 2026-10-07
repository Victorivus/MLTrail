import { describe, expect, it } from "vitest";

import {
  MISSING,
  formatApproxDuration,
  formatDate,
  formatDateTime,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPace,
  formatRelativeTime,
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
