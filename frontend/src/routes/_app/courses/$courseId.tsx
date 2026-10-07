import { createFileRoute } from "@tanstack/react-router";

import { CoursePage } from "@/features/courses/course-page";

export const Route = createFileRoute("/_app/courses/$courseId")({
  component: CoursePage,
});
