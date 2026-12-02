import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  CheckIcon,
  CloudAlertIcon,
  CloudIcon,
  LoaderCircleIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useId, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDistance, formatElevation } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useUpdateCourse } from "../api";
import { useEditor } from "../editor/context";
import { DeleteCourseDialog } from "./delete-course-dialog";

function SaveIndicator() {
  const { t } = useTranslation("courses");
  const { saveStatus, retrySave } = useEditor();
  const icon = {
    saved: <CheckIcon className="size-3.5" aria-hidden />,
    unsaved: <CloudIcon className="size-3.5" aria-hidden />,
    saving: (
      <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
    ),
    error: <CloudAlertIcon className="size-3.5" aria-hidden />,
  }[saveStatus];
  return (
    <div className="flex items-center gap-2 text-xs" role="status">
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium",
          saveStatus === "error"
            ? "bg-destructive-soft text-destructive"
            : saveStatus === "saved"
              ? "text-muted-foreground"
              : "bg-muted text-muted-foreground",
        )}
      >
        {icon}
        {t(`save.${saveStatus}`)}
      </span>
      {saveStatus === "error" ? (
        <Button variant="outline" size="sm" className="h-7" onClick={retrySave}>
          {t("save.retry")}
        </Button>
      ) : null}
    </div>
  );
}

function RenameForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("courses");
  const { course } = useEditor();
  const rename = useUpdateCourse(course.id);
  const [name, setName] = useState(course.name);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > 100) {
      setError(t("detail.renameError"));
      return;
    }
    if (trimmed === course.name) {
      onDone();
      return;
    }
    rename.mutate(
      { name: trimmed },
      {
        onSuccess: onDone,
        onError: (failure) => {
          setError(failure.message || t("detail.renameError"));
        },
      },
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-start gap-2" noValidate>
      <div className="grid min-w-0 flex-1 gap-1">
        <label htmlFor={id} className="sr-only">
          {t("detail.renameLabel")}
        </label>
        <Input
          id={id}
          value={name}
          maxLength={100}
          // The user just asked to rename: put them in the field.
          autoFocus
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onDone();
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-10 text-lg font-semibold sm:max-w-xl"
        />
        {error ? (
          <p id={`${id}-error`} className="text-[0.8125rem] text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" disabled={rename.isPending}>
        <CheckIcon aria-hidden />
        {t("detail.renameSave")}
      </Button>
      <Button type="button" variant="ghost" onClick={onDone}>
        <XIcon aria-hidden />
        {t("detail.renameCancel")}
      </Button>
    </form>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 text-base font-semibold tracking-tight sm:text-lg">{value}</dd>
    </div>
  );
}

/** Back link, editable name, save state, delete, and the course's key numbers. */
export function CourseHeader() {
  const { t } = useTranslation("courses");
  const navigate = useNavigate();
  const { course, totalKm, source, totals, elevation, splits } = useEditor();
  const [renaming, setRenaming] = useState(false);
  const active = totals[source];
  const highest = elevation ? Math.max(...elevation) : null;
  const lowest = elevation ? Math.min(...elevation) : null;

  return (
    <header className="space-y-5">
      <Link
        to="/prediction"
        search={{ tab: "gpx" }}
        className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" aria-hidden />
        {t("detail.back")}
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="mb-1.5 text-xs font-semibold tracking-[0.14em] text-terracotta uppercase">
            {t("detail.eyebrow")}
          </p>
          {renaming ? (
            <RenameForm onDone={() => setRenaming(false)} />
          ) : (
            <div className="flex items-center gap-1">
              <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words sm:text-[1.75rem]">
                {course.name}
              </h1>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground"
                onClick={() => setRenaming(true)}
                aria-label={t("detail.rename")}
                title={t("detail.rename")}
              >
                <PencilIcon aria-hidden />
              </Button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:pt-6">
          <SaveIndicator />
          <DeleteCourseDialog
            course={course}
            onDeleted={() =>
              void navigate({ to: "/prediction", search: { tab: "gpx" }, replace: true })
            }
            trigger={
              <Button variant="destructive-outline" size="sm">
                <Trash2Icon aria-hidden />
                <span className="sr-only sm:not-sr-only">{t("detail.delete")}</span>
              </Button>
            }
          />
        </div>
      </div>
      <dl
        aria-label={t("detail.stats.label")}
        className="grid grid-cols-3 gap-x-4 gap-y-3 rounded-xl border bg-card px-5 py-4 sm:grid-cols-6"
      >
        <Stat label={t("detail.stats.distance")} value={formatDistance(totalKm)} />
        <Stat label={t("detail.stats.gain")} value={formatElevation(active?.gain_m)} />
        <Stat label={t("detail.stats.loss")} value={formatElevation(active?.loss_m)} />
        <Stat label={t("detail.stats.highest")} value={formatElevation(highest)} />
        <Stat label={t("detail.stats.lowest")} value={formatElevation(lowest)} />
        <Stat label={t("detail.stats.segments")} value={String(splits.present.length + 1)} />
      </dl>
    </header>
  );
}
