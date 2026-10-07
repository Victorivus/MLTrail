import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const Route = createFileRoute("/_app/me/results")({
  component: MyResultsPage,
});

function MyResultsPage() {
  const { t } = useTranslation("pages");
  return <PlaceholderPage title={t("myResults.title")} description={t("myResults.description")} />;
}
