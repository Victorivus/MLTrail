import type { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";

import { RouteError } from "@/components/states/route-error";
import { PageSkeleton } from "@/components/states/skeletons";
import { authKeys, resetSession } from "@/features/auth/api";
import { createApiClient, type ApiClient } from "@/lib/api/client";
import type { Me } from "@/lib/api/schema";
import { createQueryClient } from "@/lib/query-client";

import { routeTree } from "./routeTree.gen";

function createAppRouter(
  context: { queryClient: QueryClient; api: ApiClient },
  history?: RouterHistory,
) {
  return createRouter({
    routeTree,
    context,
    ...(history ? { history } : {}),
    defaultPreload: "intent",
    // Let TanStack Query decide freshness; the router just triggers loads.
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: PageSkeleton,
    defaultPendingMs: 300,
    defaultErrorComponent: RouteError,
    scrollRestoration: true,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}

export interface App {
  router: AppRouter;
  queryClient: QueryClient;
  api: ApiClient;
}

/**
 * Wires the query cache, the API client and the router together. The client
 * reads the CSRF token from the cached /me response and, on an unexpected
 * 401 (expired or revoked session), wipes the cache and sends the user to
 * /login with a redirect back to where they were.
 */
export function createApp({ history }: { history?: RouterHistory } = {}): App {
  const queryClient = createQueryClient();
  const holder: { router?: AppRouter } = {};

  const api = createApiClient({
    getCsrfToken: () => queryClient.getQueryData<Me | null>(authKeys.me)?.csrf_token,
    onUnauthorized: () => {
      const router = holder.router;
      if (!router) return;
      const location = router.state.location;
      if (location.pathname === "/login" || location.pathname.startsWith("/invite/")) return;
      resetSession(queryClient);
      void router.navigate({
        to: "/login",
        search: { redirect: location.href },
        replace: true,
      });
    },
  });

  const router = createAppRouter({ queryClient, api }, history);
  holder.router = router;
  return { router, queryClient, api };
}
