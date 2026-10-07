import { setupWorker } from "msw/browser";

import { createHandlers } from "./handlers";
import { createMockState } from "./state";

const SESSION_KEY = "mltrail-mock-logged-out";

function loggedOut(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function setLoggedOut(value: boolean): void {
  try {
    if (value) sessionStorage.setItem(SESSION_KEY, "1");
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Not persisted; the mock still works for this page view.
  }
}

/**
 * Dev-only: `VITE_MOCK_API=1 pnpm dev`. Starts logged in as an admin; logging
 * out (or in) survives reloads for this tab. See handlers.ts for magic inputs.
 */
export async function startMockWorker(): Promise<void> {
  const state = createMockState();
  Object.defineProperty(state, "loggedIn", {
    get: () => !loggedOut(),
    set: (value: boolean) => {
      setLoggedOut(!value);
    },
  });
  const worker = setupWorker(...createHandlers(state, { latencyMs: 450 }));
  await worker.start({ onUnhandledFrame: "bypass" });
}
