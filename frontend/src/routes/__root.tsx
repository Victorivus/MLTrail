import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";

import { ErrorState } from "@/components/states/error-state";
import { NotFound } from "@/components/states/not-found";
import type { RouterContext } from "@/lib/router-context";

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: () => <NotFound fullPage />,
  errorComponent: RootError,
});

/** Errors that escape every route (e.g. /me failing with a 500): full page, reload to retry. */
function RootError({ error }: { error: unknown }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </div>
  );
}
