import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, MapIcon, RouteIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { formatDistance, formatElevation, formatRelativeTime } from "@/lib/format";

import { useRecentCourses } from "../api";
import { ListCard, ListRow } from "./list-card";

const SHOWN = 3;

export function CoursesCard() {
  const { t } = useTranslation("home");
  const courses = useRecentCourses(SHOWN);
  const hasCourses = (courses.data?.length ?? 0) > 0;

  return (
    <ListCard
      title={t("courses.title")}
      viewAll={
        hasCourses
          ? { label: t("courses.viewAll"), to: "/prediction", search: { tab: "gpx" } }
          : undefined
      }
    >
      {courses.isPending ? (
        <div className="px-3">
          <LoadingAnnouncement />
          <ListSkeleton rows={2} />
        </div>
      ) : courses.isError ? (
        <ErrorState
          error={courses.error}
          compact
          onRetry={() => void courses.refetch()}
          retrying={courses.isFetching}
        />
      ) : courses.data.length === 0 ? (
        <EmptyState
          icon={MapIcon}
          title={t("courses.emptyTitle")}
          description={t("courses.emptyBody")}
          className="flex-1 py-8"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/prediction" search={{ tab: "gpx" }}>
                {t("courses.cta")}
                <ArrowRightIcon aria-hidden />
              </Link>
            </Button>
          }
        />
      ) : (
        <ul aria-label={t("courses.listLabel")}>
          {courses.data.map((course) => (
            <ListRow
              key={course.id}
              icon={<RouteIcon className="size-4" aria-hidden />}
              renderLink={(className) => (
                <Link
                  to="/courses/$courseId"
                  params={{ courseId: course.id }}
                  className={className}
                >
                  {course.name}
                </Link>
              )}
              subtitle={
                <span className="num">
                  {formatDistance(course.distance_km)}
                  {course.gain_m !== null ? (
                    <>
                      <span aria-hidden> · </span>
                      {formatElevation(course.gain_m, { signed: true })}
                    </>
                  ) : null}
                  <span aria-hidden> · </span>
                  {t("courses.updated", { time: formatRelativeTime(course.updated_at) })}
                </span>
              }
            />
          ))}
        </ul>
      )}
    </ListCard>
  );
}
