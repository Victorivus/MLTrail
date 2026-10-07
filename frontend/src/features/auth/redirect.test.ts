import { describe, expect, it } from "vitest";

import { safeRedirect } from "./redirect";

describe("safeRedirect", () => {
  it.each(["/", "/settings", "/races/42?tab=charts", "/courses/7#map", "/me/results?q=garcia"])(
    "keeps the in-app path %s",
    (path) => {
      expect(safeRedirect(path)).toBe(path);
    },
  );

  it.each([
    undefined,
    null,
    42,
    "",
    "settings",
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example",
    "javascript:alert(1)",
    "/\u0000//evil.example",
    "/login",
    "/login?redirect=/settings",
    "/invite/abc",
  ])("falls back for %s", (value) => {
    expect(safeRedirect(value)).toBe("/");
  });
});
