import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const Route = createFileRoute("/_app/courses/")({
  component: CoursesPage,
});

function CoursesPage() {
  const { t } = useTranslation("pages");
  return <PlaceholderPage title={t("courses.title")} description={t("courses.description")} />;
}
