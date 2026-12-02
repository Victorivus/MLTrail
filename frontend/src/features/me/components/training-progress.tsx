import { LoaderCircleIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import type { ModelOut as Model } from "@/lib/api/schema";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useDeleteModel } from "../api";

export interface TrainingProgressProps {
  model: Model;
  /** The user's start was refused because this training was already in flight. */
  joinedExisting?: boolean;
  className?: string;
}

/** Live progress of a queued/running training, with cancel. */
export function TrainingProgress({
  model,
  joinedExisting = false,
  className,
}: TrainingProgressProps) {
  const { t } = useTranslation("me");
  const cancel = useDeleteModel();
  const queued = model.status === "queued";
  // The worker stops at its next checkpoint; until then the training still runs.
  const cancelling = model.cancel_requested || cancel.isPending;
  const progress = Math.min(1, Math.max(0, model.progress ?? 0));
  const percent = Math.round(progress * 100);
  const message =
    model.progress_message ?? t(queued ? "model.progress.queued" : "model.progress.running");

  return (
    <Card className={cn("overflow-hidden", className)}>
      <CardHeader className="flex-row items-center gap-3">
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
          <LoaderCircleIcon
            className="size-[1.125rem] animate-spin [animation-duration:1.6s] motion-reduce:animate-none"
            aria-hidden
          />
        </span>
        <div className="min-w-0">
          <CardTitle>{t("model.progress.title")}</CardTitle>
          <p className="num mt-1 text-[0.8125rem] text-muted-foreground">
            {queued
              ? t("model.progress.queuedAt", { time: formatRelativeTime(model.created_at) })
              : t("model.progress.started", {
                  time: formatRelativeTime(model.started_at ?? model.created_at),
                })}
            <span aria-hidden> · </span>
            {t("model.progress.races", { count: model.training_result_count })}
          </p>
        </div>
        {model.cancel_requested ? (
          <Badge variant="muted" className="ml-auto self-start">
            {t("model.progress.cancelling")}
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {joinedExisting ? (
          <Alert>
            <AlertDescription className="col-span-2 col-start-1">
              {t("model.train.alreadyRunning")}
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-medium">{message}</span>
            <span className="num shrink-0 text-muted-foreground">
              {t("model.progress.percent", { percent })}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t("model.progress.progressLabel")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`${t("model.progress.percent", { percent })}: ${message}`}
            className="h-2.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                "h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none",
                queued && "w-1/12 animate-pulse bg-primary/60 motion-reduce:animate-none",
              )}
              style={queued ? undefined : { width: `${Math.max(4, percent)}%` }}
            />
          </div>
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">
          {model.cancel_requested
            ? t("model.progress.cancellingHint")
            : t("model.progress.leaveHint")}
        </p>
      </CardContent>
      <CardFooter className="justify-end bg-subtle/60">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive-outline" size="sm" disabled={cancelling}>
              <XIcon aria-hidden />
              {cancelling ? t("model.progress.cancelling") : t("model.progress.cancel")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("model.progress.cancelTitle")}</AlertDialogTitle>
              <AlertDialogDescription>{t("model.progress.cancelBody")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="outline">{t("model.progress.cancelKeep")}</Button>
              </AlertDialogCancel>
              <AlertDialogAction asChild>
                <Button variant="destructive" onClick={() => cancel.mutate(model)}>
                  {t("model.progress.cancelConfirm")}
                </Button>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  );
}
