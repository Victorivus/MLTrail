import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const Route = createFileRoute("/_app/me/model")({
  component: ModelPage,
});

function ModelPage() {
  const { t } = useTranslation("pages");
  return <PlaceholderPage title={t("model.title")} description={t("model.description")} />;
}
