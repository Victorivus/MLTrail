import "@fontsource-variable/inter";
import "./styles/globals.css";
import "./lib/i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { createApp } from "./router";

/**
 * `VITE_MOCK_API=1 pnpm dev` serves the API from MSW in the browser (a fake
 * logged-in admin), so every screen can be viewed without the backend. The
 * import.meta.env.DEV guard drops all of it from production builds.
 */
async function enableMocking(): Promise<void> {
  if (!import.meta.env.DEV || import.meta.env.VITE_MOCK_API !== "1") return;
  const { startMockWorker } = await import("./mocks/browser");
  await startMockWorker();
}

/**
 * After a deploy, a tab opened earlier still asks for the old build's lazy chunks, which
 * are gone (404). Vite reports that as "vite:preloadError": reload once to get the new
 * build, instead of showing the error page. The flag stops a loop if the chunk is
 * missing for another reason.
 */
const RELOADED_KEY = "mltrail:chunk-reload";
window.addEventListener("vite:preloadError", (event) => {
  if (sessionStorage.getItem(RELOADED_KEY)) return;
  sessionStorage.setItem(RELOADED_KEY, "1");
  event.preventDefault();
  window.location.reload();
});
window.setTimeout(() => sessionStorage.removeItem(RELOADED_KEY), 10_000);

const container = document.getElementById("root");
if (!container) throw new Error("#root is missing from index.html");

void enableMocking().then(() => {
  createRoot(container).render(
    <StrictMode>
      <App app={createApp()} />
    </StrictMode>,
  );
});
