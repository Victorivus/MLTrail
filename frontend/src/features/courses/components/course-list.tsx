import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, LoaderCircleIcon, MountainIcon, Trash2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CourseSummary } from "@/lib/api/schema";
import { formatDateTime, formatDistance, formatElevation, formatRelativeTime } from "@/lib/format";

import { DeleteCourseDialog } from "./delete-course-dialog";

function DemBadge({ status }: { status: string }) {
  const { t } = useTranslation("courses");
  if (status === "pending") {
    return (
      <Badge variant="muted">
        <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" aria-hidden />
        {t("dem.pending")}
      </Badge>
    );
  }
  if (status === "unavailable") return <Badge variant="outline">{t("dem.unavailable")}</Badge>;
  return null;
}

function CourseRow({
  course,
  onDeleted,
}: {
  course: CourseSummary;
  onDeleted: (name: string) => void;
}) {
  const { t } = useTranslation("courses");
  return (
    <li className="group relative flex items-center gap-4 px-4 py-4 transition-colors hover:bg-subtle sm:px-5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
        <MountainIcon className="size-5" aria-hidden strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            to="/courses/$courseId"
            params={{ courseId: course.id }}
            className="truncate font-medium after:absolute after:inset-0 after:content-[''] group-has-[a:focus-visible]:after:rounded-lg group-has-[a:focus-visible]:after:outline-2 group-has-[a:focus-visible]:after:outline-ring focus-visible:outline-none"
          >
            {course.name}
          </Link>
          <DemBadge status={course.dem_status} />
        </p>
        <p className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.8125rem] text-muted-foreground">
          <span>{formatDistance(course.distance_km)}</span>
          <span>
            <span className="sr-only">{t("detail.stats.gain")} </span>
            <span aria-hidden>↗ </span>
            {formatElevation(course.gain_m)}
          </span>
          <span>
            <span className="sr-only">{t("detail.stats.loss")} </span>
            <span aria-hidden>↘ </span>
            {formatElevation(course.loss_m)}
          </span>
          <span title={formatDateTime(course.created_at)}>
            {t("list.added", { date: formatRelativeTime(course.created_at) })}
          </span>
        </p>
      </div>
      <DeleteCourseDialog
        course={course}
        onDeleted={() => onDeleted(course.name)}
        trigger={
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative z-10 text-muted-foreground hover:text-destructive"
            aria-label={t("list.deleteLabel", { name: course.name })}
            title={t("list.delete")}
          >
            <Trash2Icon aria-hidden />
          </Button>
        }
      />
      <ChevronRightIcon
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </li>
  );
}

export function CourseList({
  courses,
  onDeleted,
}: {
  courses: CourseSummary[];
  onDeleted: (name: string) => void;
}) {
  const { t } = useTranslation("courses");
  return (
    <ul
      className="divide-y overflow-hidden rounded-xl border bg-card"
      aria-label={t("list.count", { count: courses.length })}
    >
      {courses.map((course) => (
        <CourseRow key={course.id} course={course} onDeleted={onDeleted} />
      ))}
    </ul>
  );
}
