/**
 * Admin data access: the only place that talks to /api/admin/*. The API
 * answers 404 to non-admins; the /admin route guard hides the page too.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import type {
  BackfillRequest,
  ImportRaceRequest,
  IngestionRunList,
  IngestionRunOut as IngestionRun,
  InviteRequest,
  InviteSummary,
  SyncCatalogRequest,
  UserOut as User,
  UserUpdate,
} from "@/lib/api/schema";

export const adminKeys = {
  all: ["admin"] as const,
  users: ["admin", "users"] as const,
  invites: ["admin", "invites"] as const,
  ingestionRuns: ["admin", "ingestion-runs"] as const,
};

/** How often the runs list refreshes while a run is queued or running. */
export const INGESTION_POLL_MS = 3000;

/** Poll while the worker has something to do; stop once every run has finished. */
export function ingestionPollInterval(list: IngestionRunList | undefined): number | false {
  return list?.active ? INGESTION_POLL_MS : false;
}

/** The 50 most recent ingestion runs, newest first. */
export function useIngestionRuns() {
  const api = useApi();
  return useQuery({
    queryKey: adminKeys.ingestionRuns,
    queryFn: () =>
      unwrap(api.GET("/api/admin/ingestion-runs", { params: { query: { limit: 50 } } })),
    refetchInterval: (query) => ingestionPollInterval(query.state.data),
  });
}

export type IngestionJobRequest = SyncCatalogRequest | ImportRaceRequest | BackfillRequest;

/** Queues a job; if the same job is already queued or running, the API returns that run. */
export function useQueueIngestionRun() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: IngestionJobRequest) =>
      unwrap(api.POST("/api/admin/ingestion-runs", { body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKeys.ingestionRuns }),
  });
}

/** Cancels a queued run at once, or asks a running one to stop at its next checkpoint. */
export function useCancelIngestionRun() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: number) =>
      unwrap(
        api.DELETE("/api/admin/ingestion-runs/{run_id}", {
          params: { path: { run_id: runId } },
        }),
      ),
    onSuccess: (run) => {
      queryClient.setQueryData<IngestionRunList>(adminKeys.ingestionRuns, (old) =>
        old
          ? {
              ...old,
              items: old.items.map((item: IngestionRun) => (item.id === run.id ? run : item)),
            }
          : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKeys.ingestionRuns }),
  });
}

export function useUsers() {
  const api = useApi();
  return useQuery({
    queryKey: adminKeys.users,
    queryFn: async () =>
      (await unwrap(api.GET("/api/admin/users"))).items.toSorted((a, b) =>
        a.username.localeCompare(b.username),
      ),
  });
}

export function useUpdateUser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, update }: { userId: number; update: UserUpdate }) =>
      unwrap(
        api.PATCH("/api/admin/users/{user_id}", {
          params: { path: { user_id: userId } },
          body: update,
        }),
      ),
    onSuccess: (user) => {
      queryClient.setQueryData<User[]>(adminKeys.users, (old) =>
        old?.map((item) => (item.id === user.id ? user : item)),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKeys.users }),
  });
}

/** The token is in the response only: it is never cached, so it can't be shown twice. */
export function useCreateInvite() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: InviteRequest) => unwrap(api.POST("/api/admin/invites", { body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKeys.invites }),
  });
}

/** Invites, newest first (the list never contains tokens). */
export function useInvites() {
  const api = useApi();
  return useQuery({
    queryKey: adminKeys.invites,
    queryFn: async () => (await unwrap(api.GET("/api/admin/invites"))).items,
  });
}

/** Revokes an unused invite: its link stops working. */
export function useRevokeInvite() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (inviteId: string) => {
      await unwrap(
        api.DELETE("/api/admin/invites/{invite_id}", {
          params: { path: { invite_id: inviteId } },
        }),
      );
    },
    onSuccess: (_data, inviteId) => {
      queryClient.setQueryData<InviteSummary[]>(adminKeys.invites, (old) =>
        old?.filter((invite) => invite.id !== inviteId),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKeys.invites }),
  });
}
