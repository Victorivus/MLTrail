import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

const route = getRouteApi("/_app/courses/$courseId");

export function CoursePage() {
  const { t } = useTranslation("pages");
  const { courseId } = route.useParams();
  return (
    <PlaceholderPage
      title={t("course.title", { id: courseId })}
      description={t("course.description")}
    />
  );
}
