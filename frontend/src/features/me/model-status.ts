import type { ModelOut as Model, ModelStatus } from "@/lib/api/schema";

/** Statuses the worker may still change; the UI polls while a model is in one. */
export function isInFlight(status: ModelStatus | undefined): boolean {
  return status === "queued" || status === "running";
}

/**
 * Trained with ML libraries the app no longer runs (spec 03): it can't be
 * loaded safely, so it can't predict until retrained.
 */
export function isStale(model: Pick<Model, "status">): boolean {
  return model.status === "stale";
}

/** A version the user can switch to ("Use this version"). */
export function canActivate(model: Model): boolean {
  return model.status === "succeeded" && !model.is_active;
}

export interface ModelMetrics {
  holdoutMaeSeconds: number | null;
  holdoutR2: number | null;
  nTrain: number | null;
  nTest: number | null;
  durationSeconds: number | null;
}

/** The hold-out metrics, absent values as null (there are none until a training succeeds). */
export function readMetrics(model: Pick<Model, "metrics">): ModelMetrics {
  const metrics = model.metrics;
  return {
    holdoutMaeSeconds: metrics?.holdout_mae_seconds ?? null,
    holdoutR2: metrics?.holdout_r2 ?? null,
    nTrain: metrics?.n_train ?? null,
    nTest: metrics?.n_test ?? null,
    durationSeconds: metrics?.duration_seconds ?? null,
  };
}

/** Newest first. */
export function sortModels(models: readonly Model[]): Model[] {
  return [...models].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** The model that predicts today, if any. */
export function activeModel(models: readonly Model[] | undefined): Model | undefined {
  return models?.find((model) => model.is_active);
}

export function inFlightModel(models: readonly Model[] | undefined): Model | undefined {
  return models?.find((model) => isInFlight(model.status));
}
