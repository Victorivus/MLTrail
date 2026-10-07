/**
 * Catalog data access for the races area: events, races, results, stats,
 * objective and predictions. Components use these hooks, never the client.
 */
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useQuery,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";

import { unwrap, type ApiClient } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import { isApiError } from "@/lib/api/errors";

export const EVENTS_PAGE_SIZE = 12;

export const raceKeys = {
  all: ["races"] as const,
  events: (q: string, year: number | undefined) => ["races", "events", { q, year }] as const,
  years: ["races", "years"] as const,
  event: (eventId: number) => ["races", "event", eventId] as const,
  race: (raceId: number) => ["races", "race", raceId] as const,
  results: (raceId: number) => ["races", "race", raceId, "results"] as const,
  stats: (raceId: number) => ["races", "race", raceId, "stats"] as const,
  objective: (raceId: number, finishSeconds: number) =>
    ["races", "race", raceId, "objective", finishSeconds] as const,
  prediction: (raceId: number) => ["races", "race", raceId, "prediction"] as const,
  lookup: (event: string, year: number, race: string) =>
    ["races", "lookup", { event, year, race }] as const,
  myResults: ["me", "results"] as const,
};

export function eventsQueryOptions(api: ApiClient, q: string, year: number | undefined) {
  // The API wants at least 2 characters; shorter queries list everything.
  const search = q.trim().length >= 2 ? q.trim() : "";
  return infiniteQueryOptions({
    queryKey: raceKeys.events(search, year),
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        api.GET("/api/events", {
          params: {
            query: {
              ...(search ? { q: search } : {}),
              ...(year ? { year } : {}),
              limit: EVENTS_PAGE_SIZE,
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
          signal,
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    staleTime: 5 * 60_000,
  });
}

export function useEvents(q: string, year: number | undefined) {
  return useInfiniteQuery({
    ...eventsQueryOptions(useApi(), q, year),
    placeholderData: keepPreviousData,
  });
}

export function eventQueryOptions(api: ApiClient, eventId: number) {
  return queryOptions({
    queryKey: raceKeys.event(eventId),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/events/{event_id}", { params: { path: { event_id: eventId } }, signal }),
      ),
    staleTime: 5 * 60_000,
  });
}

/** Years that have events, newest first, with how many events each. */
export function useEventYears() {
  const api = useApi();
  return useQuery({
    queryKey: raceKeys.years,
    queryFn: async ({ signal }) => (await unwrap(api.GET("/api/events/years", { signal }))).items,
    staleTime: 10 * 60_000,
  });
}

export function useEvent(eventId: number, enabled = true) {
  return useQuery({ ...eventQueryOptions(useApi(), eventId), enabled });
}

/** Race metadata rarely changes; results only after a re-import. */
const CATALOG_STALE_MS = 10 * 60_000;

export function raceQueryOptions(api: ApiClient, raceId: number) {
  return queryOptions({
    queryKey: raceKeys.race(raceId),
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/races/{race_id}", { params: { path: { race_id: raceId } }, signal })),
    staleTime: CATALOG_STALE_MS,
  });
}

export function raceResultsQueryOptions(api: ApiClient, raceId: number) {
  return queryOptions({
    queryKey: raceKeys.results(raceId),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/races/{race_id}/results", { params: { path: { race_id: raceId } }, signal }),
      ),
    staleTime: CATALOG_STALE_MS,
  });
}

export function raceStatsQueryOptions(api: ApiClient, raceId: number) {
  return queryOptions({
    queryKey: raceKeys.stats(raceId),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/races/{race_id}/stats", { params: { path: { race_id: raceId } }, signal }),
      ),
    staleTime: CATALOG_STALE_MS,
  });
}

export function useRace(raceId: number) {
  return useQuery(raceQueryOptions(useApi(), raceId));
}

export function useRaceResults(raceId: number) {
  return useQuery(raceResultsQueryOptions(useApi(), raceId));
}

export function useRaceStats(raceId: number) {
  return useQuery(raceStatsQueryOptions(useApi(), raceId));
}

/** Prefetch failures are shown by the page's own query later, not here. */
function ignore(): undefined {
  return undefined;
}

/** Warms the cache for a race page (hovering a race link, or the route loader). */
export function prefetchRace(queryClient: QueryClient, api: ApiClient, raceId: number): void {
  queryClient.query(raceQueryOptions(api, raceId)).catch(ignore);
  queryClient.query(raceResultsQueryOptions(api, raceId)).catch(ignore);
}

/**
 * Target splits for a finish time. A POST, but a pure computation: it is cached
 * per finish time like a query, so the objective in the URL survives reloads.
 */
export function useObjective(raceId: number, finishSeconds: number | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: raceKeys.objective(raceId, finishSeconds ?? 0),
    queryFn: ({ signal }) =>
      unwrap(
        api.POST("/api/races/{race_id}/objective", {
          params: { path: { race_id: raceId } },
          body: { finish_seconds: finishSeconds ?? 0 },
          signal,
        }),
      ),
    enabled: finishSeconds !== undefined,
    staleTime: CATALOG_STALE_MS,
  });
}

/** The user's model's prediction for this race (also a pure POST computation). */
export function usePrediction(raceId: number) {
  const api = useApi();
  return useQuery({
    queryKey: raceKeys.prediction(raceId),
    queryFn: ({ signal }) =>
      unwrap(api.POST("/api/predictions", { body: { race_id: raceId }, signal })),
    staleTime: 60_000,
  });
}

export type ModelProblem = "no-active-model" | "stale-model";

/** Which "train your model" call to action a prediction error calls for, if any. */
export function modelProblem(error: unknown): ModelProblem | null {
  if (!isApiError(error) || error.status !== 409) return null;
  if (error.type.endsWith("/no-active-model")) return "no-active-model";
  if (error.type.endsWith("/stale-model")) return "stale-model";
  return null;
}

export function useRaceLookup(event: string, year: number, race: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: raceKeys.lookup(event, year, race),
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/races/lookup", { params: { query: { event, year, race } }, signal })),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * The user's claimed results (owned by the "me" area; read here only to
 * highlight their row). Failures are ignored: the table works without it.
 */
export function useMyResultIds(raceId: number): ReadonlySet<number> {
  const api = useApi();
  const query = useQuery({
    queryKey: raceKeys.myResults,
    queryFn: ({ signal }) => unwrap(api.GET("/api/me/results", { signal })),
    staleTime: 60_000,
    retry: false,
  });
  const items = query.data?.items;
  return useMemo(
    () =>
      items
        ? new Set(items.filter((item) => item.race_id === raceId).map((item) => item.result_id))
        : EMPTY,
    [items, raceId],
  );
}

const EMPTY: ReadonlySet<number> = new Set<number>();
