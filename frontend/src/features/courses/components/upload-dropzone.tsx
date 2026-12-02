import { Link, useNavigate } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  FileUpIcon,
  InfoIcon,
  LoaderCircleIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api/errors";
import type { CourseDetail } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

import { MAX_UPLOAD_BYTES, useUploadCourse, type UploadProgress } from "../api";
import { formatBytes } from "../lib/bytes";

type Notice =
  { kind: "error"; message: string } | { kind: "duplicate"; course: CourseDetail } | null;

function useUploadErrorMessage() {
  const { t } = useTranslation("courses");
  return (error: unknown): string => {
    if (!isApiError(error)) return t("upload.errors.generic");
    if (error.status === 413) return t("upload.errors.tooLargeServer");
    if (error.status === 415) return t("upload.errors.type");
    if (error.status === 422) return error.detail ?? t("upload.errors.invalid");
    return error.detail ?? t("upload.errors.generic");
  };
}

export interface UploadDropzoneProps {
  /** Compact (one row) when there are already courses above the fold. */
  compact?: boolean;
}

/**
 * Drag and drop (or pick) a .gpx. Shows real upload progress, then opens the
 * new course; a file uploaded before points to the existing course instead.
 */
export function UploadDropzone({ compact = false }: UploadDropzoneProps) {
  const { t } = useTranslation("courses");
  const navigate = useNavigate();
  const upload = useUploadCourse();
  const errorMessage = useUploadErrorMessage();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const hintId = useId();
  const busy = upload.isPending;

  useEffect(() => () => abortRef.current?.abort(), []);

  function start(file: File) {
    setNotice(null);
    if (!file.name.toLowerCase().endsWith(".gpx")) {
      setNotice({ kind: "error", message: t("upload.errors.type") });
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setNotice({
        kind: "error",
        message: t("upload.errors.tooLarge", { size: formatBytes(file.size) }),
      });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setFileName(file.name);
    setProgress({ loaded: 0, total: file.size });
    upload.mutate(
      { file, onProgress: setProgress, signal: controller.signal },
      {
        onSuccess: ({ course, created }) => {
          if (created) {
            void navigate({ to: "/courses/$courseId", params: { courseId: course.id } });
          } else {
            setNotice({ kind: "duplicate", course });
          }
        },
        onError: (error) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setNotice({ kind: "error", message: errorMessage(error) });
        },
        onSettled: () => {
          setProgress(null);
          abortRef.current = null;
          if (inputRef.current) inputRef.current.value = "";
        },
      },
    );
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    const file = event.dataTransfer.files[0];
    if (file) start(file);
  }

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
      : 0;
  const processing = busy && percent >= 100;

  return (
    <section aria-labelledby={`${hintId}-title`} className="space-y-3">
      <h2 id={`${hintId}-title`} className="sr-only">
        {t("upload.title")}
      </h2>
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? "none" : "copy";
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
        data-dragging={dragging || undefined}
        className={cn(
          "relative flex rounded-xl border-2 border-dashed bg-card transition-colors",
          compact
            ? "flex-col items-start gap-4 px-5 py-5 sm:flex-row sm:items-center"
            : "flex-col items-center px-6 py-12 text-center",
          dragging ? "border-primary bg-primary-soft/60" : "border-border hover:border-input/50",
        )}
      >
        {busy ? (
          <div className={cn("w-full", compact ? "" : "max-w-sm")} aria-live="polite">
            <div className={cn("flex items-center gap-3", compact ? "" : "justify-center")}>
              <LoaderCircleIcon
                className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                aria-hidden
              />
              <p className="min-w-0 truncate text-sm font-medium">
                {processing ? t("upload.processing") : t("upload.uploading", { name: fileName })}
              </p>
            </div>
            <div
              role="progressbar"
              aria-label={t("upload.uploading", { name: fileName })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  "h-full rounded-full bg-primary transition-[width] duration-200",
                  processing && "animate-pulse motion-reduce:animate-none",
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="num">
                {progress
                  ? t("upload.progress", {
                      loaded: formatBytes(progress.loaded),
                      total: formatBytes(progress.total),
                    })
                  : null}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2 h-7"
                onClick={() => abortRef.current?.abort()}
              >
                <XIcon aria-hidden />
                {t("upload.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <span
              className={cn(
                "flex shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground ring-8 ring-primary/10",
                compact ? "size-10 ring-4" : "mb-4 size-12",
              )}
            >
              {dragging ? (
                <FileUpIcon className="size-6" aria-hidden strokeWidth={1.75} />
              ) : (
                <UploadIcon className="size-5" aria-hidden strokeWidth={1.75} />
              )}
            </span>
            <div className={cn("min-w-0", compact && "flex-1")}>
              <p className="text-[0.9375rem] font-semibold tracking-tight">
                {dragging ? t("upload.dropNow") : t("upload.drop")}
              </p>
              <p id={hintId} className="mt-1 text-sm text-muted-foreground">
                {t("upload.hint")}
              </p>
            </div>
            <div className={cn("flex items-center gap-3", compact ? "" : "mt-5")}>
              {compact ? null : (
                <span className="text-sm text-muted-foreground">{t("upload.or")}</span>
              )}
              <Button
                type="button"
                onClick={() => inputRef.current?.click()}
                aria-describedby={hintId}
              >
                <UploadIcon aria-hidden />
                {t("upload.choose")}
              </Button>
            </div>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".gpx,application/gpx+xml"
          className="sr-only"
          tabIndex={-1}
          aria-label={t("upload.choose")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) start(file);
          }}
        />
      </div>

      <div aria-live="polite">
        {notice?.kind === "error" ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden />
            <AlertTitle>{t("upload.errorTitle")}</AlertTitle>
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        ) : null}
        {notice?.kind === "duplicate" ? (
          <Alert>
            <InfoIcon aria-hidden />
            <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{t("upload.duplicate", { name: notice.course.name })}</span>
              <Link
                to="/courses/$courseId"
                params={{ courseId: notice.course.id }}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t("upload.openExisting")}
              </Link>
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
    </section>
  );
}
