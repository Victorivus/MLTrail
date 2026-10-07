/**
 * MSW handlers for the auth contract, typed from the generated OpenAPI schema:
 * openapi-msw checks paths, params and request bodies, and `response(status)`
 * only accepts status codes and bodies the contract declares.
 * Shared by the tests (src/test/render-app.tsx) and the dev mock (src/mocks/browser.ts).
 *
 * Magic inputs, to exercise the error paths by hand:
 *   login password "wrong"          → 401
 *   login username "ratelimited"    → 429 with Retry-After: 90
 *   login username "boom"           → 500 with a request id
 *   invite token "expired"          → 404;  username "taken" → 409
 */
import { delay, HttpResponse } from "msw";
import { createOpenApiHttp } from "openapi-msw";

import type { Problem, paths } from "@/lib/api/schema";

import type { MockState } from "./state";

const http = createOpenApiHttp<paths>();

const PROBLEM = { headers: { "Content-Type": "application/problem+json" } };

function problem(status: number, title: string, extra: Partial<Problem> = {}): Problem {
  return {
    type: "about:blank",
    title,
    status,
    request_id: `req-${Math.random().toString(16).slice(2, 10)}`,
    ...extra,
  };
}

export interface HandlerOptions {
  /** Artificial latency, so skeletons are visible in the dev mock. */
  latencyMs?: number;
}

export function createHandlers(state: MockState, { latencyMs = 0 }: HandlerOptions = {}) {
  async function track(request: Request) {
    const url = new URL(request.url);
    state.calls.push({
      method: request.method,
      path: url.pathname,
      search: url.search,
      csrf: request.headers.get("X-CSRF-Token"),
    });
    if (latencyMs > 0) await delay(latencyMs);
  }

  const csrfOk = (request: Request) => request.headers.get("X-CSRF-Token") === state.me.csrf_token;
  const notAuthenticated = problem(401, "Not authenticated");
  const badCsrf = problem(403, "CSRF token missing or invalid");

  return [
    http.get("/api/auth/me", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      return response(200).json(state.me);
    }),

    http.post("/api/auth/login", async ({ request, response }) => {
      await track(request);
      const body = await request.json();
      if (body.username === "ratelimited") {
        return response(429).json(problem(429, "Too many login attempts"), {
          headers: { ...PROBLEM.headers, "Retry-After": "90" },
        });
      }
      if (body.username === "boom") {
        // Undeclared in the contract on purpose: any endpoint can fail with a 500.
        return response.untyped(
          HttpResponse.json(problem(500, "Internal Server Error"), { status: 500, ...PROBLEM }),
        );
      }
      if (body.password === "wrong") {
        return response(401).json(problem(401, "Invalid username or password"), PROBLEM);
      }
      state.loggedIn = true;
      state.me = { ...state.me, username: body.username };
      return response(204).empty();
    }),

    http.post("/api/auth/logout", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      if (!csrfOk(request)) return response(403).json(badCsrf, PROBLEM);
      state.loggedIn = false;
      return response(204).empty();
    }),

    http.post("/api/auth/password", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      if (!csrfOk(request)) return response(403).json(badCsrf, PROBLEM);
      const body = await request.json();
      if (body.current_password !== state.password) {
        return response(400).json(problem(400, "Current password is incorrect"), PROBLEM);
      }
      if (Array.from(body.new_password).length < 12) {
        return response(422).json(
          problem(422, "The request is invalid.", {
            errors: [{ loc: ["body", "new_password"], msg: "Use at least 12 characters." }],
          }),
          PROBLEM,
        );
      }
      state.password = body.new_password;
      state.sessions = state.sessions.filter((session) => session.current);
      return response(204).empty();
    }),

    http.get("/api/auth/sessions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      return response(200).json({ items: state.sessions });
    }),

    http.delete("/api/auth/sessions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      if (!csrfOk(request)) return response(403).json(badCsrf, PROBLEM);
      state.sessions = state.sessions.filter((session) => session.current);
      return response(204).empty();
    }),

    http.delete("/api/auth/sessions/{session_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response(401).json(notAuthenticated, PROBLEM);
      if (!csrfOk(request)) return response(403).json(badCsrf, PROBLEM);
      if (!state.sessions.some((session) => session.id === params.session_id)) {
        return response(404).json(problem(404, "Not Found"), PROBLEM);
      }
      state.sessions = state.sessions.filter((session) => session.id !== params.session_id);
      return response(204).empty();
    }),

    http.post("/api/invites/{token}/accept", async ({ request, params, response }) => {
      await track(request);
      const body = await request.json();
      if (params.token === "expired") {
        return response(404).json(problem(404, "Invite not found"), PROBLEM);
      }
      if (body.username === "taken") {
        return response(409).json(problem(409, "Username already taken"), PROBLEM);
      }
      if (Array.from(body.password).length < 12) {
        return response(422).json(
          problem(422, "The request is invalid.", {
            errors: [{ loc: ["body", "password"], msg: "Use at least 12 characters." }],
          }),
          PROBLEM,
        );
      }
      state.loggedIn = true;
      state.me = { ...state.me, username: body.username, role: "user" };
      return response(204).empty();
    }),
  ];
}
