import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real stack (`make dev`, served by Caddy on :8080), with the
 * imported data. Each run creates fresh users through invites, so runs don't depend on each
 * other. `E2E_ADMIN_USER` / `E2E_ADMIN_PASSWORD` name an existing admin (see e2e/README.md).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
    // Elements caught mid-fade read as low contrast to axe; reduced motion skips the fades.
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] }, grep: /@phone/ },
  ],
});
