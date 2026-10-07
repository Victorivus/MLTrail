import type { ModelOut as Model, ModelStatus } from "@/lib/api/schema";

/** Statuses the worker may still change; the UI polls while a model is in one. */
export function isInFlight(status: ModelStatus | undefined): boolean {
  return status === "queued" || status === "running";
}

/**
 * Trained with ML libraries the app no longer runs (spec 03): it can't be
 * loaded safely, so it can't predict until retrained. The API reports it as
 * `status: "stale"` or as a succeeded model that isn't usable.
 */
export function isStale(model: Model): boolean {
  return model.status === "stale" || (model.status === "succeeded" && !model.is_usable);
}

/** A version the user can switch to ("Use this version"). */
export function canActivate(model: Model): boolean {
  return model.status === "succeeded" && model.is_usable && !model.is_active;
}

export interface ModelMetrics {
  holdoutMaeSeconds: number | null;
  holdoutR2: number | null;
  nTrain: number | null;
  nTest: number | null;
  durationSeconds: number | null;
}

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** The metrics object is free-form JSON in the contract; read the known keys defensively. */
export function readMetrics(model: Pick<Model, "metrics">): ModelMetrics {
  const metrics = model.metrics ?? {};
  return {
    holdoutMaeSeconds: num(metrics.holdout_mae_seconds),
    holdoutR2: num(metrics.holdout_r2),
    nTrain: num(metrics.n_train),
    nTest: num(metrics.n_test),
    durationSeconds: num(metrics.duration_seconds),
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
