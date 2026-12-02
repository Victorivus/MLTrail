import { useTranslation } from "react-i18next";

import { useDocumentTitle } from "@/lib/use-document-title";

import { IngestionActionsCard } from "./components/ingestion-actions-card";
import { IngestionRunsCard } from "./components/ingestion-runs-card";

/** /admin/ingestion: queue LiveTrail jobs and follow the worker's runs. */
export function IngestionPage() {
  const { t } = useTranslation("admin");
  useDocumentTitle(t("ingestion.title"));

  return (
    <div className="space-y-6">
      <IngestionActionsCard />
      <IngestionRunsCard />
    </div>
  );
}
