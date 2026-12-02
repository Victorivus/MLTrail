import { createFileRoute } from "@tanstack/react-router";

import { PredictionPage } from "@/features/prediction/prediction-page";
import { validatePredictionSearch } from "@/features/prediction/search";

/** Predict a race from the catalog (the default) or an uploaded GPX course (`?tab=gpx`). */
export const Route = createFileRoute("/_app/prediction")({
  validateSearch: validatePredictionSearch,
  component: PredictionPage,
});
