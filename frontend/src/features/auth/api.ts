/**
 * Auth data access: the only place that talks to /api/auth/* and
 * /api/invites/*. Components use these hooks, never the client directly.
 */
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { unwrap, type ApiClient } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import { isApiError } from "@/lib/api/errors";
import type {
  InviteAcceptance as AcceptInviteRequest,
  PasswordChange as ChangePasswordRequest,
  LoginRequest,
  Me,
  SessionOut as Session,
} from "@/lib/api/schema";

export const authKeys = {
  all: ["auth"] as const,
  me: ["auth", "me"] as const,
  sessions: ["auth", "sessions"] as const,
};

/** The current user, or null when nobody is logged in (401 is an answer here, not an error). */
export async function fetchMe(api: ApiClient): Promise<Me | null> {
  try {
    return await unwrap(api.GET("/api/auth/me"));
  } catch (error) {
    if (isApiError(error) && error.status === 401) return null;
    throw error;
  }
}

export function meQueryOptions(api: ApiClient) {
  // The client is one per app instance, not an input to the result: keep it out of the key.
  // eslint-disable-next-line @tanstack/query/exhaustive-deps
  return queryOptions({
    queryKey: authKeys.me,
    queryFn: () => fetchMe(api),
    staleTime: 5 * 60_000,
  });
}

/**
 * Forgets everything the previous user loaded (spec 07: the next person on
 * this browser must see nothing) and records that nobody is logged in.
 */
export function resetSession(queryClient: QueryClient): void {
  void queryClient.cancelQueries();
  queryClient.clear();
  queryClient.setQueryData<Me | null>(authKeys.me, null);
}

/** Refetches /me after the server set a new session cookie, dropping any other user's data. */
async function startSession(queryClient: QueryClient, api: ApiClient): Promise<void> {
  queryClient.removeQueries();
  await queryClient.query(meQueryOptions(api));
}

export function useMe() {
  return useQuery(meQueryOptions(useApi()));
}

/** The logged-in user inside authenticated routes (null only during logout). */
export function useCurrentUser(): Me | null {
  return useMe().data ?? null;
}

export function useLogin() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => {
      await unwrap(api.POST("/api/auth/login", { body }));
    },
    onSuccess: () => startSession(queryClient, api),
  });
}

export function useLogout() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async () => {
      try {
        await unwrap(api.POST("/api/auth/logout"));
      } catch (error) {
        // Already logged out on the server: that's the outcome we wanted.
        if (!(isApiError(error) && error.status === 401)) throw error;
      }
    },
    // Even if the request failed (offline), wipe this browser's copy of the data.
    onSettled: async () => {
      resetSession(queryClient);
      await navigate({ to: "/login", replace: true });
    },
  });
}

export function useAcceptInvite(token: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: AcceptInviteRequest) => {
      await unwrap(api.POST("/api/invites/{token}/accept", { params: { path: { token } }, body }));
    },
    onSuccess: () => startSession(queryClient, api),
  });
}

export function useChangePassword() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ChangePasswordRequest) => {
      await unwrap(api.POST("/api/auth/password", { body }));
    },
    // The server revokes the other sessions on a password change.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}

function sortSessions(items: Session[]): Session[] {
  return [...items].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.last_seen_at.localeCompare(a.last_seen_at),
  );
}

export function useSessions() {
  const api = useApi();
  return useQuery({
    queryKey: authKeys.sessions,
    queryFn: async () => sortSessions((await unwrap(api.GET("/api/auth/sessions"))).items),
  });
}

export function useRevokeSession() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      await unwrap(
        api.DELETE("/api/auth/sessions/{session_id}", {
          params: { path: { session_id: sessionId } },
        }),
      );
    },
    onSuccess: (_data, sessionId) => {
      queryClient.setQueryData<Session[]>(authKeys.sessions, (old) =>
        old?.filter((session) => session.id !== sessionId),
      );
      return queryClient.invalidateQueries({ queryKey: authKeys.sessions });
    },
  });
}

export function useRevokeOtherSessions() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await unwrap(api.DELETE("/api/auth/sessions", { params: { query: { others: true } } }));
    },
    onSuccess: () => {
      queryClient.setQueryData<Session[]>(authKeys.sessions, (old) =>
        old?.filter((session) => session.current),
      );
      return queryClient.invalidateQueries({ queryKey: authKeys.sessions });
    },
  });
}
