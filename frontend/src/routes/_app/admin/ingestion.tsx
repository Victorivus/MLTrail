import { createFileRoute } from "@tanstack/react-router";

import { IngestionPage } from "@/features/admin/ingestion-page";

export const Route = createFileRoute("/_app/admin/ingestion")({
  component: IngestionPage,
});
