import { afterEach, describe, expect, it, vi } from "vitest";

import { applyTheme, readStoredTheme, storeTheme, THEME_STORAGE_KEY } from "./theme";

describe("theme storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("round-trips an explicit choice and forgets 'system'", () => {
    storeTheme("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(readStoredTheme()).toBe("dark");
    storeTheme("system");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(readStoredTheme()).toBe("system");
  });

  it("ignores junk values", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(readStoredTheme()).toBe("system");
  });

  it("survives storage that throws (private mode, blocked site data)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(readStoredTheme()).toBe("system");
    expect(() => {
      storeTheme("dark");
    }).not.toThrow();
  });

  it("applies the class and color-scheme", () => {
    applyTheme("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    applyTheme("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });
});
