import { Trash2Icon } from "lucide-react";
import { AlertDialog } from "radix-ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { Button } from "@/components/ui/button";

import { useDeleteCourse } from "../api";

export interface DeleteCourseDialogProps {
  course: { id: string; name: string };
  /** The button that opens the dialog. */
  trigger: ReactNode;
  onDeleted?: () => void;
}

/** "Delete this course?" with the destructive action spelled out and focus on "Keep it". */
export function DeleteCourseDialog({ course, trigger, onDeleted }: DeleteCourseDialogProps) {
  const { t } = useTranslation("courses");
  const remove = useDeleteCourse();

  return (
    <AlertDialog.Root
      onOpenChange={(open) => {
        if (!open) remove.reset();
      }}
    >
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-card p-6 shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
          <div className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-destructive-soft text-destructive">
              <Trash2Icon className="size-5" aria-hidden strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <AlertDialog.Title className="text-base font-semibold tracking-tight break-words">
                {t("delete.title", { name: course.name })}
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {t("delete.description")}
              </AlertDialog.Description>
            </div>
          </div>
          {remove.error ? <ErrorState error={remove.error} compact className="py-4" /> : null}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialog.Cancel asChild>
              <Button variant="outline">{t("delete.cancel")}</Button>
            </AlertDialog.Cancel>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                // mutateAsync, not mutate's callbacks: the list row (and this dialog) unmounts
                // as soon as the cache drops the course, before per-call callbacks would run.
                remove.mutateAsync(course.id).then(
                  () => onDeleted?.(),
                  () => undefined,
                );
              }}
            >
              {remove.isPending ? t("delete.deleting") : t("delete.confirm")}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
