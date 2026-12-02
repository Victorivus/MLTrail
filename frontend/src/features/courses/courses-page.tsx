import { CheckCircle2Icon, RouteIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useDocumentTitle } from "@/lib/use-document-title";

import { useCourses } from "./api";
import { CourseList } from "./components/course-list";
import { UploadDropzone } from "./components/upload-dropzone";

/** /courses: upload a GPX and the list of saved courses. */
export function CoursesPage() {
  const { t } = useTranslation("courses");
  useDocumentTitle(t("list.title"));
  const courses = useCourses();
  const [deleted, setDeleted] = useState<string | null>(null);
  const hasCourses = (courses.data?.length ?? 0) > 0;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t("list.eyebrow")}
        title={t("list.title")}
        description={t("list.description")}
      />

      {courses.isPending ? (
        <div className="space-y-6">
          <LoadingAnnouncement />
          <UploadDropzone compact />
          <div className="rounded-xl border bg-card px-5 py-1">
            <ListSkeleton rows={3} />
          </div>
        </div>
      ) : courses.isError ? (
        <>
          <UploadDropzone compact />
          <div className="rounded-xl border bg-card">
            <ErrorState
              error={courses.error}
              onRetry={() => void courses.refetch()}
              retrying={courses.isFetching}
            />
          </div>
        </>
      ) : hasCourses ? (
        <div className="space-y-6">
          <UploadDropzone compact />
          <section aria-labelledby="saved-courses" className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="saved-courses" className="text-base font-semibold tracking-tight">
                {t("list.heading")}
              </h2>
              <p className="num text-sm text-muted-foreground">
                {t("list.count", { count: courses.data.length })}
              </p>
            </div>
            <div aria-live="polite">
              {deleted ? (
                <Alert variant="success" className="mb-3">
                  <CheckCircle2Icon aria-hidden />
                  <AlertDescription>{t("list.deleted", { name: deleted })}</AlertDescription>
                </Alert>
              ) : null}
            </div>
            <CourseList courses={courses.data} onDeleted={setDeleted} />
          </section>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:items-stretch">
          <UploadDropzone />
          <div className="flex items-center rounded-xl border bg-card">
            <EmptyState
              icon={RouteIcon}
              tone="accent"
              headingLevel={2}
              title={t("list.empty.title")}
              description={t("list.empty.description")}
              className="w-full"
            />
          </div>
          {deleted ? (
            <Alert variant="success" className="lg:col-span-2">
              <CheckCircle2Icon aria-hidden />
              <AlertDescription>{t("list.deleted", { name: deleted })}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      )}
    </div>
  );
}
