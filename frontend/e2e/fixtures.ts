import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, request, type APIRequestContext, type Page } from "@playwright/test";

export const PASSWORD = "an end to end passphrase";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_USER = process.env.E2E_ADMIN_USER ?? "dev";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "dev account passphrase";

/** An API client signed in as the admin, sending the CSRF token on unsafe requests. */
export async function adminApi(): Promise<{ api: APIRequestContext; csrf: string }> {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const login = await api.post("/api/auth/login", {
    data: { username: ADMIN_USER, password: ADMIN_PASSWORD },
  });
  expect(login.status(), "admin login (set E2E_ADMIN_USER/PASSWORD)").toBe(204);
  const me = (await (await api.get("/api/auth/me")).json()) as { csrf_token: string };
  return { api, csrf: me.csrf_token };
}

export async function createInvite(email: string): Promise<string> {
  const { api, csrf } = await adminApi();
  const response = await api.post("/api/admin/invites", {
    data: { email },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(response.status()).toBe(201);
  const { path } = (await response.json()) as { path: string };
  await api.dispose();
  return path;
}

export function uniqueName(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
}

/** Accept a fresh invite in the browser; the page ends up signed in on Home. */
export async function signUp(page: Page, prefix = "e2e"): Promise<string> {
  const username = uniqueName(prefix);
  const path = await createInvite(`${username}@example.com`);
  await page.goto(path);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/$/);
  return username;
}

export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
    "axe violations",
  ).toEqual([]);
}

export const test = base;
export { expect };
