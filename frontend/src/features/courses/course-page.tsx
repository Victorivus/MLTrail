import "./course-viz.css";

import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/lib/api/errors";
import type { CourseDetail } from "@/lib/api/schema";
import { useDocumentTitle } from "@/lib/use-document-title";

import { useCourse } from "./api";
import { CourseHeader } from "./components/course-header";
import { ElevationPanel } from "./components/elevation-panel";
import { GradeLegend } from "./components/grade-legend";
import { ProfilePanel } from "./components/profile-panel";
import { SegmentsPanel } from "./components/segments-panel";
import { CourseEditorContext } from "./editor/context";
import { useCourseEditor } from "./editor/use-course-editor";

const CourseMap = lazy(() => import("./components/course-map"));
const route = getRouteApi("/_app/courses/$courseId");

function MapSkeleton() {
  const { t } = useTranslation("courses");
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-muted">
      <Skeleton className="absolute inset-0 rounded-none" />
      <span className="relative text-sm text-muted-foreground">{t("map.loading")}</span>
    </div>
  );
}

function CourseSkeleton() {
  return (
    <div className="space-y-6">
      <LoadingAnnouncement />
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]" aria-hidden>
        <Skeleton className="h-[340px] rounded-xl sm:h-[440px]" />
        <Skeleton className="h-[440px] rounded-xl" />
      </div>
      <Skeleton className="h-96 rounded-xl" aria-hidden />
    </div>
  );
}

/** Says once (to screen readers) that the terrain model finished while the page was open. */
function useDemReadyAnnouncement(status: string): string {
  const { t } = useTranslation("courses");
  const previous = useRef(status);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (previous.current === "pending" && status === "ready") {
      setMessage(t("detail.demReadyAnnouncement"));
    }
    previous.current = status;
  }, [status, t]);
  return message;
}

function CourseEditorView({ course }: { course: CourseDetail }) {
  const { t } = useTranslation("courses");
  const editor = useCourseEditor(course);
  const announcement = useDemReadyAnnouncement(course.dem_status);
  useDocumentTitle(course.name);

  return (
    <CourseEditorContext value={editor}>
      <div className="space-y-6">
        <CourseHeader />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="overflow-hidden" role="region" aria-label={t("map.label")}>
            <div className="relative h-[320px] sm:h-[420px] lg:min-h-[420px] lg:flex-1">
              <Suspense fallback={<MapSkeleton />}>
                <CourseMap />
              </Suspense>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5">
              <span className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">
                {t("map.legend")}
              </span>
              <GradeLegend />
            </div>
          </Card>
          <ElevationPanel />
        </div>
        <ProfilePanel />
        <SegmentsPanel />
        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>
      </div>
    </CourseEditorContext>
  );
}

/** /courses/$courseId: map, profile, splits and prediction for one course. */
export function CoursePage() {
  const { t } = useTranslation("courses");
  const { courseId } = route.useParams();
  const course = useCourse(courseId);

  if (course.isPending) return <CourseSkeleton />;
  if (course.isError) {
    const missing =
      isApiError(course.error) && (course.error.status === 404 || course.error.status === 422);
    return (
      <div className="space-y-6">
        <Link
          to="/prediction"
          search={{ tab: "gpx" }}
          className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" aria-hidden />
          {t("detail.back")}
        </Link>
        <div className="rounded-xl border bg-card">
          {missing ? (
            <ErrorState error={course.error} />
          ) : (
            <ErrorState
              error={course.error}
              onRetry={() => void course.refetch()}
              retrying={course.isFetching}
            />
          )}
          {missing ? (
            <div className="-mt-8 flex justify-center pb-10">
              <Button asChild variant="outline">
                <Link to="/prediction" search={{ tab: "gpx" }}>
                  {t("detail.back")}
                </Link>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }
  // Keyed by id: another course starts with its own splits and history.
  return <CourseEditorView key={course.data.id} course={course.data} />;
}
