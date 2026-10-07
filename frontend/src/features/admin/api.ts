/**
 * Admin data access: the only place that talks to /api/admin/*. The API
 * answers 404 to non-admins; the /admin route guard hides the page too.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import type { InviteRequest, InviteSummary, UserOut as User, UserUpdate } from "@/lib/api/schema";

export const adminKeys = {
  all: ["admin"] as const,
  users: ["admin", "users"] as const,
  invites: ["admin", "invites"] as const,
};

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
