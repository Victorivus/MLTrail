import { useModelProgress, useModels } from "./api";
import { inFlightModel } from "./model-status";

/**
 * Follows a queued/running training from anywhere in the app, so polling (and
 * the "model ready" toast) survives navigation; after a reload the version
 * list is fetched again and polling resumes. Renders nothing.
 */
export function TrainingWatcher() {
  const models = useModels();
  useModelProgress(inFlightModel(models.data)?.id);
  return null;
}
