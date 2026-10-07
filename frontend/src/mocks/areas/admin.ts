/**
 * Admin: users and invites. Like the API, everything here answers 404 to
 * non-admins, and an admin can't change their own role or deactivate themselves (409).
 */
import type { InviteSummary, UserOut } from "@/lib/api/schema";

import type { MockTools } from "../handlers";
import type { MockState } from "../state";

const INVITE_TTL_MS = 72 * 3_600_000;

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
