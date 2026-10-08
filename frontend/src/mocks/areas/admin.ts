/**
 * Admin: users, invites and ingestion runs. Like the API, everything here answers 404 to
 * non-admins, and an admin can't change their own role or deactivate themselves (409).
 * Backfilling race id 999 answers 404 ("No such race").
 */
import type { IngestionRunOut, InviteSummary, UserOut } from "@/lib/api/schema";

import type { MockTools } from "../handlers";
import type { MockState } from "../state";

const INVITE_TTL_MS = 72 * 3_600_000;

// The API's patterns for LiveTrail codes (mltrail.ingestion.livetrail).
const EVENT_CODE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const RACE_CODE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}[A-Za-z0-9])?$/;
const MISSING_RACE_ID = 999;

const RUN_DEFAULTS = {
  progress: null,
  message: "Waiting for the worker",
  counters: {},
  errors: [],
  error: null,
  result: null,
  cancel_requested: false,
  attempts: 0,
  started_at: null,
  heartbeat_at: null,
  finished_at: null,
} satisfies Partial<IngestionRunOut>;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const hoursFrom = (iso: string, hours: number) =>
  new Date(Date.parse(iso) + hours * 3_600_000).toISOString();

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function createAdminHandlers(state: MockState, tools: MockTools) {
  const { http, track, csrfOk, problem, problemReply, notAuthenticated, badCsrf } = tools;

  // Newest first, like the API. Tokens are never listed: only their hash is stored.
  let invites: InviteSummary[] = [
    {
      id: "4c1d7e2a-9b3f-4e8d-a6c5-1f0e2d3c4b5a",
      email: "eva.lindqvist@example.com",
      created_at: daysAgo(1),
      expires_at: hoursFrom(daysAgo(1), 72),
      used_at: null,
    },
    {
      id: "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d",
      email: "dmitri.k@example.com",
      created_at: daysAgo(4),
      expires_at: hoursFrom(daysAgo(4), 72),
      used_at: daysAgo(3),
    },
    {
      id: "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e",
      email: "sam.okafor@example.org",
      created_at: daysAgo(12),
      expires_at: hoursFrom(daysAgo(12), 72),
      used_at: null,
    },
  ];

  let users: UserOut[] = [
    {
      id: state.me.id,
      username: state.me.username,
      email: state.me.email,
      role: "admin",
      is_active: true,
      created_at: daysAgo(210),
      last_login_at: daysAgo(0),
    },
    {
      id: 2,
      username: "alice",
      email: "alice.moreau@example.com",
      role: "user",
      is_active: true,
      created_at: daysAgo(160),
      last_login_at: daysAgo(2),
    },
    {
      id: 3,
      username: "bruno",
      email: "bruno.santos@example.org",
      role: "user",
      is_active: false,
      created_at: daysAgo(140),
      last_login_at: daysAgo(63),
    },
    {
      id: 4,
      username: "chloe",
      email: "chloe@example.net",
      role: "admin",
      is_active: true,
      created_at: daysAgo(120),
      last_login_at: daysAgo(9),
    },
    {
      id: 5,
      username: "dmitri",
      email: "dmitri.k@example.com",
      role: "user",
      is_active: true,
      created_at: daysAgo(3),
      last_login_at: null,
    },
  ];

  // Newest first: a sync in progress, a queued import, a failure and finished runs.
  let runs: IngestionRunOut[] = [
    {
      ...RUN_DEFAULTS,
      id: 41,
      kind: "import_race",
      params: { event_code: "penyagolosa", year: 2026, race_code: "csp" },
      status: "queued",
      message: null,
      created_by: null,
      created_at: minutesAgo(1),
    },
    {
      ...RUN_DEFAULTS,
      id: 40,
      kind: "sync_catalog",
      params: { probe_current_year: true },
      status: "running",
      progress: 0.42,
      message: "Checked 5 of 12 new editions",
      counters: { events: 331, editions_new: 12, races_queued: 9 },
      errors: ["hk100 2026: race code 'trail 50' is not importable."],
      attempts: 1,
      created_by: null,
      created_at: minutesAgo(6),
      started_at: minutesAgo(6),
      heartbeat_at: minutesAgo(0),
    },
    {
      ...RUN_DEFAULTS,
      id: 39,
      kind: "import_race",
      params: { event_code: "transgrancanaria", year: 2026, race_code: "kids" },
      status: "failed",
      message: "Failed",
      error: "LiveTrail has no course for transgrancanaria 2026 kids.",
      attempts: 1,
      created_by: "victor",
      created_at: minutesAgo(60 * 3),
      started_at: minutesAgo(60 * 3),
      finished_at: minutesAgo(60 * 3 - 1),
    },
    {
      ...RUN_DEFAULTS,
      id: 38,
      kind: "backfill_categories",
      params: { race_id: 2 },
      status: "succeeded",
      progress: 1,
      message: "Recovered categories for 268 of 273 runners",
      counters: { attempted: 273, updated: 268, failed: 5 },
      errors: ["Bib 1043: LiveTrail could not be reached."],
      result: { race_id: 2, aborted: false },
      attempts: 1,
      created_by: null,
      created_at: minutesAgo(60 * 20),
      started_at: minutesAgo(60 * 20),
      finished_at: minutesAgo(60 * 19),
    },
    {
      ...RUN_DEFAULTS,
      id: 37,
      kind: "import_race",
      params: { event_code: "utmb", year: 2026, race_code: "ccc" },
      status: "succeeded",
      progress: 1,
      message: "Imported 2148 results (1873 finishers)",
      counters: { results: 2148, finishers: 1873, timing_points: 45021 },
      result: { race_id: 1, created: true },
      attempts: 1,
      created_by: "chloe",
      created_at: minutesAgo(60 * 26),
      started_at: minutesAgo(60 * 26),
      finished_at: minutesAgo(60 * 26 - 1),
    },
  ];

  /** Auth, admin role (404 otherwise, as the API does) and, for writes, CSRF. */
  function guard(request: Request, write: boolean) {
    if (!state.loggedIn) return problemReply(401, notAuthenticated);
    if (state.me.role !== "admin") return problemReply(404, problem(404, "Not Found"));
    if (write && !csrfOk(request)) return problemReply(403, badCsrf);
    return null;
  }

  return [
    http.get("/api/admin/users", async ({ request, response }) => {
      await track(request);
      const refused = guard(request, false);
      if (refused) return response.untyped(refused);
      return response(200).json({ items: users });
    }),

    http.patch("/api/admin/users/{user_id}", async ({ request, params, response }) => {
      await track(request);
      const refused = guard(request, true);
      if (refused) return response.untyped(refused);
      const id = Number(params.user_id);
      const user = users.find((item) => item.id === id);
      if (!user) return response.untyped(problemReply(404, problem(404, "No such user.")));
      if (id === state.me.id) {
        return response.untyped(
          problemReply(
            409,
            problem(409, "You can't change your own role or deactivate yourself.", {
              detail: "You can't change your own role or deactivate yourself.",
            }),
          ),
        );
      }
      const body = await request.json();
      const updated: UserOut = {
        ...user,
        role: body.role ?? user.role,
        is_active: body.is_active ?? user.is_active,
      };
      users = users.map((item) => (item.id === id ? updated : item));
      return response(200).json(updated);
    }),

    http.post("/api/admin/invites", async ({ request, response }) => {
      await track(request);
      const refused = guard(request, true);
      if (refused) return response.untyped(refused);
      const body = await request.json();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
        return response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["body", "email"], msg: "Enter a valid email address." }],
            }),
          ),
        );
      }
      const token = randomToken();
      const createdAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
      invites = [
        {
          id: crypto.randomUUID(),
          email: body.email,
          created_at: createdAt,
          expires_at: expiresAt,
          used_at: null,
        },
        ...invites,
      ];
      return response(201).json({ token, path: `/invite/${token}`, expires_at: expiresAt });
    }),

    http.get("/api/admin/invites", async ({ request, response }) => {
      await track(request);
      const refused = guard(request, false);
      if (refused) return response.untyped(refused);
      return response(200).json({ items: invites });
    }),

    http.get("/api/admin/ingestion-runs", async ({ request, response }) => {
      await track(request);
      const refused = guard(request, false);
      if (refused) return response.untyped(refused);
      const active = runs.some((run) => run.status === "queued" || run.status === "running");
      return response(200).json({ items: runs, next_cursor: null, active });
    }),

    http.get("/api/admin/ingestion-runs/{run_id}", async ({ request, params, response }) => {
      await track(request);
      const refused = guard(request, false);
      if (refused) return response.untyped(refused);
      const run = runs.find((item) => item.id === Number(params.run_id));
      if (!run) return response.untyped(problemReply(404, problem(404, "No such ingestion run.")));
      return response(200).json(run);
    }),

    http.post("/api/admin/ingestion-runs", async ({ request, response }) => {
      await track(request);
      const refused = guard(request, true);
      if (refused) return response.untyped(refused);
      const body = await request.json();
      const invalid = (field: string, msg: string) =>
        response.untyped(
          problemReply(
            422,
            problem(422, "The request is invalid.", {
              errors: [{ loc: ["body", body.kind, "params", field], msg }],
            }),
          ),
        );
      if (body.kind === "import_race") {
        if (!EVENT_CODE.test(body.params.event_code)) {
          return invalid("event_code", "String should match the LiveTrail event code pattern");
        }
        if (!RACE_CODE.test(body.params.race_code)) {
          return invalid("race_code", "String should match the LiveTrail race code pattern");
        }
      }
      if (body.kind === "backfill_categories" && body.params.race_id === MISSING_RACE_ID) {
        return response.untyped(
          problemReply(404, problem(404, "Not Found", { detail: "No such race." })),
        );
      }
      const params: Record<string, unknown> = { ...body.params };
      if (body.kind === "sync_catalog") params.probe_current_year ??= true;
      const same = runs.find(
        (run) =>
          (run.status === "queued" || run.status === "running") &&
          run.kind === body.kind &&
          JSON.stringify(run.params) === JSON.stringify(params),
      );
      if (same) return response(202).json(same);
      const run: IngestionRunOut = {
        ...RUN_DEFAULTS,
        id: Math.max(0, ...runs.map((item) => item.id)) + 1,
        kind: body.kind,
        params,
        status: "queued",
        created_by: state.me.username,
        created_at: new Date().toISOString(),
      };
      runs = [run, ...runs];
      return response(202).json(run);
    }),

    http.delete("/api/admin/ingestion-runs/{run_id}", async ({ request, params, response }) => {
      await track(request);
      const refused = guard(request, true);
      if (refused) return response.untyped(refused);
      const run = runs.find((item) => item.id === Number(params.run_id));
      if (!run) return response.untyped(problemReply(404, problem(404, "No such ingestion run.")));
      let updated: IngestionRunOut;
      if (run.status === "queued") {
        updated = {
          ...run,
          status: "cancelled",
          message: "Cancelled before it started",
          finished_at: new Date().toISOString(),
        };
      } else if (run.status === "running") {
        updated = { ...run, cancel_requested: true };
      } else {
        const detail = "This run has already finished.";
        return response.untyped(problemReply(409, problem(409, "Conflict", { detail })));
      }
      runs = runs.map((item) => (item.id === run.id ? updated : item));
      return response(200).json(updated);
    }),

    http.delete("/api/admin/invites/{invite_id}", async ({ request, params, response }) => {
      await track(request);
      const refused = guard(request, true);
      if (refused) return response.untyped(refused);
      const invite = invites.find((item) => item.id === params.invite_id);
      if (!invite) return response.untyped(problemReply(404, problem(404, "No such invite.")));
      if (invite.used_at !== null) {
        return response.untyped(
          problemReply(
            409,
            problem(409, "This invite has already been used.", {
              detail: "This invite has already been used.",
            }),
          ),
        );
      }
      invites = invites.filter((item) => item.id !== invite.id);
      return response(204).empty();
    }),
  ];
}
