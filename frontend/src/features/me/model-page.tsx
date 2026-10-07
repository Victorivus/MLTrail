import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/states/error-state";
import { CardSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import type { ModelOut as Model } from "@/lib/api/schema";
import { useDocumentTitle } from "@/lib/use-document-title";

import {
  inFlightModelIdOf,
  useModelProgress,
  useModels,
  useMyResults,
  useStartTraining,
} from "./api";
import { ActiveModelCard } from "./components/active-model-card";
import { TrainCard } from "./components/train-card";
import { TrainingProgress } from "./components/training-progress";
import { VersionHistory } from "./components/version-history";
import { activeModel, inFlightModel, isInFlight } from "./model-status";

const DEFAULT_MIN_TRAINING_RESULTS = 3;

/** What the live region says about the newest version; it speaks when this text changes. */
function useAnnouncement(model: Model | undefined): string {
  const { t } = useTranslation("me");
  switch (model?.status) {
    case "queued":
      return t("model.announce.queued");
    case "running":
      if (model.cancel_requested) return t("model.announce.cancelling");
      return t("model.announce.running", {
        message: model.progress_message ?? t("model.progress.running"),
      });
    case "succeeded":
      return model.is_active ? t("model.announce.succeeded") : "";
    case "failed":
      return t("model.announce.failed", { error: model.error ?? "" });
    case "cancelled":
      return t("model.announce.cancelled");
    default:
      return "";
  }
}

export function ModelPage() {
  const { t } = useTranslation("me");
  useDocumentTitle(t("model.title"));
  const models = useModels();
  const results = useMyResults();
  const start = useStartTraining();

  const inFlight = inFlightModel(models.data);
  // A 409 names the training already running: follow it straight away, even
  // before the refetched version list shows it.
  const joinedId = inFlightModelIdOf(start.error);
  // Same query the app-wide TrainingWatcher polls: reading it here adds no requests.
  const progress = useModelProgress(inFlight?.id ?? joinedId);
  const followed = progress.data ?? inFlight;
  const live = followed && isInFlight(followed.status) ? followed : undefined;
  const newest = models.data?.[0];
  const announcement = useAnnouncement(live ?? newest);

  const min = results.data?.min_training_results ?? DEFAULT_MIN_TRAINING_RESULTS;
  const selection = results.data
    ? {
        selected: results.data.items.filter((item) => item.include_in_training).length,
        min,
      }
    : undefined;
  const joinedExisting = joinedId !== undefined;
  const startTraining = () => start.mutate();

  return (
    <div className="space-y-8">
      <PageHeader title={t("model.title")} description={t("model.description")} />
      <p className="sr-only" aria-live="polite" aria-atomic>
        {announcement}
      </p>

      {models.isPending ? (
        <div className="space-y-6">
          <LoadingAnnouncement />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" aria-hidden>
            <CardSkeleton lines={4} />
            <CardSkeleton lines={3} />
          </div>
          <CardSkeleton lines={5} />
        </div>
      ) : models.isError ? (
        <ErrorState
          error={models.error}
          onRetry={() => void models.refetch()}
          retrying={models.isFetching}
        />
      ) : (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <ActiveModelCard
              model={activeModel(models.data)}
              minResults={min}
              onRetrain={live ? undefined : startTraining}
              retraining={start.isPending}
            />
            {live ? (
              <TrainingProgress model={live} joinedExisting={joinedExisting} />
            ) : (
              <TrainCard
                selection={selection}
                hasModel={models.data.some((model) => model.status === "succeeded")}
                lastFailed={newest?.status === "failed" ? newest : undefined}
                onStart={startTraining}
                starting={start.isPending}
                error={start.error && !joinedExisting ? start.error : null}
              />
            )}
          </div>
          <VersionHistory models={models.data} />
        </>
      )}
    </div>
  );
}
