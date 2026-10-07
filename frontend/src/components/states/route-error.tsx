import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect } from "react";

import { ErrorState } from "./error-state";

/**
 * The router's error boundary for every route: shows the error with a retry
 * that re-runs the route's loaders and any failed queries.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const queryErrorResetBoundary = useQueryErrorResetBoundary();

  useEffect(() => {
    queryErrorResetBoundary.reset();
  }, [queryErrorResetBoundary]);

  return (
    <ErrorState
      error={error}
      onRetry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}

/** The same, centred on an empty page: for routes without the app shell (/login, /invite). */
export function FullPageRouteError(props: ErrorComponentProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <RouteError {...props} />
    </div>
  );
}
