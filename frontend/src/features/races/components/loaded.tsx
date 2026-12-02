import type { ReactNode } from "react";

import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

import type { LoadableQuery } from "../lib/loadable";

/** Renders a query's data, or its skeleton / error with retry. */
export function Loaded<T>({
  query,
  skeleton,
  children,
}: {
  query: LoadableQuery<T>;
  skeleton: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) {
    return (
      <>
        <LoadingAnnouncement />
        {skeleton}
      </>
    );
  }
  if (query.isError || query.data === undefined) {
    return (
      <div className="rounded-xl border bg-card">
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }
  return children(query.data);
}

export function TableSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <Skeleton className="h-28 w-full rounded-xl" />
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="h-16 border-b bg-muted" />
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex h-10 items-center gap-4 border-b px-3">
            <Skeleton className="h-3 w-6" />
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-3 w-40" />
            <Skeleton className="ml-auto h-3 w-16" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="hidden h-3 w-16 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChartTabSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-[30rem] w-full rounded-xl" />
    </div>
  );
}
