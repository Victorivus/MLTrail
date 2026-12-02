import { createFileRoute } from "@tanstack/react-router";

import { ModelPage } from "@/features/me/model-page";

export const Route = createFileRoute("/_app/me/model")({
  component: ModelPage,
});
