/**
 * My results and models: the only place that talks to /api/me/* and
 * /api/results/search. Components use these hooks, never the client directly.
 */
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import { isApiError } from "@/lib/api/errors";
import type {
  ManualResultIn,
  ManualResultPatch,
  ModelOut as Model,
  MyResult,
  MyResults,
  SearchHit,
} from "@/lib/api/schema";
import { formatApproxDuration } from "@/lib/format";
import { toast } from "@/lib/toast";

import { isInFlight, readMetrics, sortModels } from "./model-status";

export const meKeys = {
  all: ["me"] as const,
  results: ["me", "results"] as const,
  suggestions: ["me", "results", "suggestions"] as const,
  models: ["me", "models"] as const,
  model: (id: string) => ["me", "models", "detail", id] as const,
  search: (q: string) => ["results", "search", q] as const,
};

/** Spec 06: names are searched from 2 characters. */
export const MIN_SEARCH_LENGTH = 2;
export const SEARCH_LIMIT = 25;
/** Spec 06: poll a training every 2 s while it is queued or running. */
export const TRAINING_POLL_MS = 2000;

const PROBLEM_TRAINING_IN_FLIGHT = "/training-in-flight";
const PROBLEM_STALE_MODEL = "/stale-model";

export function isTrainingInFlightError(error: unknown): boolean {
  return (
    isApiError(error) && error.status === 409 && error.type.endsWith(PROBLEM_TRAINING_IN_FLIGHT)
  );
}

/** The model a 409 training-in-flight points at (the one already queued or running). */
export function inFlightModelIdOf(error: unknown): string | undefined {
  if (!isApiError(error) || !isTrainingInFlightError(error)) return undefined;
  const id = error.extra.model_id;
  return typeof id === "string" ? id : undefined;
}

export function isStaleModelError(error: unknown): boolean {
  return isApiError(error) && error.status === 409 && error.type.endsWith(PROBLEM_STALE_MODEL);
}

// ---------------------------------------------------------------- results

export function useMyResults() {
  const api = useApi();
  return useQuery({
    queryKey: meKeys.results,
    queryFn: () => unwrap(api.GET("/api/me/results")),
  });
}

/** Unclaimed results under the same name as the user's claims. */
export function useResultSuggestions() {
  const api = useApi();
  return useQuery({
    queryKey: meKeys.suggestions,
    queryFn: async () => (await unwrap(api.GET("/api/me/results/suggestions"))).items,
  });
}

/** "Not me": hides a suggestion for good (search still finds it). Optimistic. */
export function useDismissSuggestion() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (resultId: number) => {
      await unwrap(
        api.POST("/api/me/results/suggestions/{result_id}/dismiss", {
          params: { path: { result_id: resultId } },
        }),
      );
    },
    onMutate: async (resultId) => {
      await queryClient.cancelQueries({ queryKey: meKeys.suggestions });
      const previous = queryClient.getQueryData<SearchHit[]>(meKeys.suggestions);
      if (previous) {
        queryClient.setQueryData(
          meKeys.suggestions,
          previous.filter((item) => item.result_id !== resultId),
        );
      }
      return () => queryClient.setQueryData(meKeys.suggestions, previous);
    },
    onError: (_error, _id, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.suggestions }),
  });
}

/** Name search; `q` should already be debounced. Disabled below 2 characters. */
export function useResultSearch(q: string) {
  const api = useApi();
  const term = q.trim();
  return useQuery({
    queryKey: meKeys.search(term),
    queryFn: async ({ signal }) =>
      (
        await unwrap(
          api.GET("/api/results/search", {
            params: { query: { q: term, limit: SEARCH_LIMIT } },
            signal,
          }),
        )
      ).items,
    enabled: term.length >= MIN_SEARCH_LENGTH,
    // Keep the previous hits on screen while the next query loads: no flicker per keystroke.
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** A claimed result as it will look once the server confirms it (for the optimistic update). */
function claimFromHit(hit: SearchHit): MyResult {
  return {
    result_id: hit.result_id,
    include_in_training: true,
    added_at: new Date().toISOString(),
    surname: hit.surname,
    name: hit.name,
    bib: hit.bib,
    status: hit.status,
    finish_seconds: hit.finish_seconds,
    position: hit.position,
    // Not in a search hit; the refetch after the claim brings them.
    sex_position: null,
    category_position: null,
    sex_finishers: null,
    category_finishers: null,
    event: hit.event,
    race_id: hit.race_id,
    race_name: hit.race_name,
    race_start_at: hit.race_start_at,
    distance_km: hit.distance_km,
    elevation_gain_m: hit.elevation_gain_m,
    // Unknown until the server answers; the refetch after the claim fills it in.
    finishers: 0,
    source: "livetrail",
  };
}

/** Optimistically edits the cached claims; returns a rollback. */
async function editResults(
  queryClient: QueryClient,
  edit: (items: MyResult[]) => MyResult[],
): Promise<() => void> {
  await queryClient.cancelQueries({ queryKey: meKeys.results });
  const previous = queryClient.getQueryData<MyResults>(meKeys.results);
  if (previous) {
    queryClient.setQueryData<MyResults>(meKeys.results, {
      ...previous,
      items: edit(previous.items),
    });
  }
  return () => queryClient.setQueryData(meKeys.results, previous);
}

export function useClaimResult() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (hit: SearchHit) => {
      await unwrap(api.POST("/api/me/results", { body: { result_ids: [hit.result_id] } }));
    },
    onMutate: async (hit) => {
      await queryClient.cancelQueries({ queryKey: meKeys.suggestions });
      const suggested = queryClient.getQueryData<SearchHit[]>(meKeys.suggestions);
      if (suggested) {
        queryClient.setQueryData(
          meKeys.suggestions,
          suggested.filter((item) => item.result_id !== hit.result_id),
        );
      }
      const rollback = await editResults(queryClient, (items) =>
        items.some((item) => item.result_id === hit.result_id)
          ? items
          : [claimFromHit(hit), ...items],
      );
      return () => {
        rollback();
        queryClient.setQueryData(meKeys.suggestions, suggested);
      };
    },
    onError: (_error, _hit, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.results }),
  });
}

/** Unclaims a result; one added by hand is deleted for good. */
export function useUnclaimResult() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (resultId: number) => {
      await unwrap(
        api.DELETE("/api/me/results/{result_id}", { params: { path: { result_id: resultId } } }),
      );
    },
    onMutate: (resultId) =>
      editResults(queryClient, (items) => items.filter((item) => item.result_id !== resultId)),
    onError: (_error, _id, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.results }),
  });
}

/** Adds a result by hand, for a race MLTrail doesn't import. Only the user sees it. */
export function useAddManualResult() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualResultIn) => unwrap(api.POST("/api/me/results/manual", { body })),
    onSuccess: (added) => {
      queryClient.setQueryData<MyResults>(meKeys.results, (old) =>
        old ? { ...old, items: [added, ...old.items] } : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.results }),
  });
}

/** Changes a result the user added by hand. */
export function useEditManualResult() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ resultId, body }: { resultId: number; body: ManualResultPatch }) =>
      unwrap(
        api.PATCH("/api/me/results/manual/{result_id}", {
          params: { path: { result_id: resultId } },
          body,
        }),
      ),
    onSuccess: (edited) => {
      queryClient.setQueryData<MyResults>(meKeys.results, (old) =>
        old
          ? {
              ...old,
              items: old.items.map((item) => (item.result_id === edited.result_id ? edited : item)),
            }
          : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.results }),
  });
}

export function useSetIncludeInTraining() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ resultId, include }: { resultId: number; include: boolean }) =>
      unwrap(
        api.PATCH("/api/me/results/{result_id}", {
          params: { path: { result_id: resultId } },
          body: { include_in_training: include },
        }),
      ),
    onMutate: ({ resultId, include }) =>
      editResults(queryClient, (items) =>
        items.map((item) =>
          item.result_id === resultId ? { ...item, include_in_training: include } : item,
        ),
      ),
    onError: (_error, _vars, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.results }),
  });
}

// ---------------------------------------------------------------- models

export function useModels() {
  const api = useApi();
  return useQuery({
    queryKey: meKeys.models,
    queryFn: async () => sortModels((await unwrap(api.GET("/api/me/models"))).items),
  });
}

function replaceInList(queryClient: QueryClient, model: Model) {
  queryClient.setQueryData<Model[]>(meKeys.models, (old) =>
    old?.map((item) => (item.id === model.id ? model : item)),
  );
}

/** Tells the user a training ended, wherever they are in the app. */
function useAnnounceTrainingEnd() {
  const { t } = useTranslation("me");
  return (model: Model) => {
    if (model.status === "succeeded") {
      const mae = readMetrics(model).holdoutMaeSeconds;
      toast({
        variant: "success",
        title: t("toast.succeeded.title"),
        ...(mae === null
          ? {}
          : { description: t("toast.succeeded.body", { margin: formatApproxDuration(mae) }) }),
        action: { label: t("toast.view"), to: "/me/model" },
      });
    } else if (model.status === "failed") {
      toast({
        variant: "destructive",
        title: t("toast.failed.title"),
        description: model.error ?? t("toast.failed.body"),
        action: { label: t("toast.view"), to: "/me/model" },
      });
    }
    // A cancellation was the user's own doing, on the page they're on: no toast.
  };
}

/**
 * One model, polled every 2 s while it is queued or running and not after.
 * Each poll also refreshes that model in the version list; when it reaches a
 * final state the list is refetched (activation moves the "active" flag) and
 * the user gets a toast. Mounted by the app-wide TrainingWatcher, so this
 * keeps going across navigation; any page can read the same query.
 */
export function useModelProgress(modelId: string | undefined) {
  const api = useApi();
  const announce = useAnnounceTrainingEnd();
  const id = modelId ?? "";
  return useQuery({
    queryKey: meKeys.model(id),
    queryFn: async ({ signal, client: queryClient }) => {
      const previous =
        queryClient.getQueryData<Model>(meKeys.model(id)) ??
        queryClient.getQueryData<Model[]>(meKeys.models)?.find((item) => item.id === id);
      const model = await unwrap(
        api.GET("/api/me/models/{model_id}", { params: { path: { model_id: id } }, signal }),
      );
      replaceInList(queryClient, model);
      if (previous && isInFlight(previous.status) && !isInFlight(model.status)) {
        announce(model);
        void queryClient.invalidateQueries({ queryKey: meKeys.models, exact: true });
      }
      return model;
    },
    enabled: modelId !== undefined,
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data && isInFlight(query.state.data.status) ? TRAINING_POLL_MS : false,
  });
}

export function useStartTraining() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/api/me/models")),
    // 202 → the new queued model; 409 in-flight → the one already running (its id
    // is in the problem: inFlightModelIdOf). Either way the list now has an
    // in-flight model, which the progress card follows.
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.models, exact: true }),
  });
}

export function useActivateModel() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (modelId: string) =>
      unwrap(
        api.POST("/api/me/models/{model_id}/activate", {
          params: { path: { model_id: modelId } },
        }),
      ),
    onSuccess: (model) => {
      queryClient.setQueryData<Model[]>(meKeys.models, (old) =>
        old?.map((item) => (item.id === model.id ? model : { ...item, is_active: false })),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKeys.models, exact: true }),
  });
}

/** Cancels a queued/running training, or deletes a kept version (never the active one). */
export function useDeleteModel() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (model: Model) => {
      await unwrap(
        api.DELETE("/api/me/models/{model_id}", { params: { path: { model_id: model.id } } }),
      );
    },
    onSuccess: (_data, model) => {
      if (!isInFlight(model.status)) {
        queryClient.setQueryData<Model[]>(meKeys.models, (old) =>
          old?.filter((item) => item.id !== model.id),
        );
      }
    },
    onSettled: (_data, _error, model) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: meKeys.models, exact: true }),
        queryClient.invalidateQueries({ queryKey: meKeys.model(model.id) }),
      ]),
  });
}
