import { createFileRoute } from "@tanstack/react-router";

import { CoursePage } from "@/features/courses/course-page";
import { parseStartTime } from "@/features/courses/lib/pacing";

interface CourseSearch {
  /** Race start time ("HH:MM") for the time-of-day column: shareable and kept on reload. */
  start?: string | undefined;
}

export const Route = createFileRoute("/_app/courses/$courseId")({
  validateSearch: (search: Record<string, unknown>): CourseSearch => ({
    start:
      typeof search.start === "string" && parseStartTime(search.start) !== undefined
        ? search.start
        : undefined,
  }),
  component: CoursePage,
});
