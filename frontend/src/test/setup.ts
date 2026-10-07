import "@testing-library/jest-dom/vitest";
import "@/lib/i18n";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { server } from "@/mocks/node";

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  try {
    localStorage.clear();
  } catch {
    // Storage unavailable in this environment: nothing to clear.
  }
});
afterAll(() => {
  server.close();
});

// jsdom lacks these browser APIs; Radix and the theme provider use them.
const noop = (): undefined => undefined;

if (typeof window !== "undefined") {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: () => false,
    }) satisfies MediaQueryList;

  window.scrollTo = noop;
  Element.prototype.scrollIntoView = noop;
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = noop;

  globalThis.ResizeObserver = class {
    observe = noop;
    unobserve = noop;
    disconnect = noop;
  };
}
