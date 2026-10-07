import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const Route = createFileRoute("/_app/races/")({
  component: RacesPage,
});

function RacesPage() {
  const { t } = useTranslation("pages");
  return <PlaceholderPage title={t("races.title")} description={t("races.description")} />;
}
