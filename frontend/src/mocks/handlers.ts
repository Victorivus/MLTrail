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

import { createAdminHandlers } from "./areas/admin";
import { createCoursesHandlers } from "./areas/courses";
import { createMeHandlers } from "./areas/me";
import { createRacesHandlers } from "./areas/races";
import type { MockState } from "./state";

const http = createOpenApiHttp<paths>();

const PROBLEM = { headers: { "Content-Type": "application/problem+json" } };

/** Problems are application/problem+json, which openapi-msw's typed `.json()` doesn't model. */
function problemReply(status: number, body: Problem, headers: Record<string, string> = {}) {
  return HttpResponse.json(body, { status, headers: { ...PROBLEM.headers, ...headers } });
}

function problem(status: number, title: string, extra: Partial<Problem> = {}): Problem {
  return {
    type: "about:blank",
    title,
    status,
    request_id: `req-${Math.random().toString(16).slice(2, 10)}`,
    ...extra,
  };
}

/** What the per-area handler modules (src/mocks/areas/*) share with the auth handlers. */
export interface MockTools {
  http: typeof http;
  track: (request: Request) => Promise<void>;
  csrfOk: (request: Request) => boolean;
  problem: typeof problem;
  problemReply: typeof problemReply;
  notAuthenticated: Problem;
  badCsrf: Problem;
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
  const tools: MockTools = {
    http,
    track,
    csrfOk,
    problem,
    problemReply,
    notAuthenticated,
    badCsrf,
  };

  return [
    // One module per feature area, each with its own in-memory data.
    ...createRacesHandlers(state, tools),
    ...createMeHandlers(state, tools),
    ...createAdminHandlers(state, tools),
    ...createCoursesHandlers(state, tools),

    http.get("/api/auth/me", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      return response(200).json(state.me);
    }),

    http.post("/api/auth/login", async ({ request, response }) => {
      await track(request);
      const body = await request.json();
      if (body.username === "ratelimited") {
        return response.untyped(
          problemReply(429, problem(429, "Too many login attempts"), { "Retry-After": "90" }),
        );
      }
      if (body.username === "boom") {
        // Undeclared in the contract on purpose: any endpoint can fail with a 500.
        return response.untyped(
          HttpResponse.json(problem(500, "Internal Server Error"), { status: 500, ...PROBLEM }),
        );
      }
      if (body.password === "wrong") {
        return response.untyped(problemReply(401, problem(401, "Invalid username or password")));
      }
      state.loggedIn = true;
      state.me = { ...state.me, username: body.username };
      return response(204).empty();
    }),

    http.post("/api/auth/logout", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      state.loggedIn = false;
      return response(204).empty();
    }),

    http.post("/api/auth/password", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      const body = await request.json();
      if (body.current_password !== state.password) {
        return response.untyped(problemReply(400, problem(400, "Current password is incorrect")));
      }
      if (Array.from(body.new_password).length < 12) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["body", "new_password"], msg: "Use at least 12 characters." }],
            }),
          ),
        );
      }
      state.password = body.new_password;
      state.sessions = state.sessions.filter((session) => session.current);
      return response(204).empty();
    }),

    http.get("/api/auth/sessions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      return response(200).json({ items: state.sessions });
    }),

    http.delete("/api/auth/sessions", async ({ request, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      state.sessions = state.sessions.filter((session) => session.current);
      return response(204).empty();
    }),

    http.delete("/api/auth/sessions/{session_id}", async ({ request, params, response }) => {
      await track(request);
      if (!state.loggedIn) return response.untyped(problemReply(401, notAuthenticated));
      if (!csrfOk(request)) return response.untyped(problemReply(403, badCsrf));
      if (!state.sessions.some((session) => session.id === params.session_id)) {
        return response.untyped(problemReply(404, problem(404, "Not Found")));
      }
      state.sessions = state.sessions.filter((session) => session.id !== params.session_id);
      return response(204).empty();
    }),

    http.post("/api/invites/{token}/accept", async ({ request, params, response }) => {
      await track(request);
      const body = await request.json();
      if (params.token === "expired") {
        return response.untyped(problemReply(404, problem(404, "Invite not found")));
      }
      if (body.username === "taken") {
        return response.untyped(problemReply(409, problem(409, "Username already taken")));
      }
      if (Array.from(body.password).length < 12) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["body", "password"], msg: "Use at least 12 characters." }],
            }),
          ),
        );
      }
      state.loggedIn = true;
      state.me = { ...state.me, username: body.username, role: "user" };
      return response(204).empty();
    }),
  ];
}
