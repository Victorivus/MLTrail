import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  CircleXIcon,
  HistoryIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  Trash2Icon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ModelOut as Model } from "@/lib/api/schema";
import { formatApproxDuration, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { isStaleModelError, useActivateModel, useDeleteModel } from "../api";
import { canActivate, isInFlight, isStale, readMetrics } from "../model-status";

type Look = "active" | "queued" | "running" | "failed" | "cancelled" | "stale" | "kept";

function lookOf(model: Model): Look {
  if (model.is_active) return "active";
  if (isStale(model)) return "stale";
  if (model.status === "succeeded") return "kept";
  return model.status;
}

const LOOKS: Record<Look, { icon: LucideIcon; tone: string; spin?: boolean }> = {
  active: { icon: CircleCheckIcon, tone: "bg-primary-soft text-primary-soft-foreground" },
  kept: { icon: CircleDashedIcon, tone: "bg-muted text-muted-foreground" },
  queued: {
    icon: LoaderCircleIcon,
    tone: "bg-primary-soft text-primary-soft-foreground",
    spin: true,
  },
  running: {
    icon: LoaderCircleIcon,
    tone: "bg-primary-soft text-primary-soft-foreground",
    spin: true,
  },
  failed: { icon: CircleXIcon, tone: "bg-destructive-soft text-destructive" },
  cancelled: { icon: CircleSlashIcon, tone: "bg-muted text-muted-foreground" },
  stale: { icon: TriangleAlertIcon, tone: "bg-terracotta-soft text-terracotta-soft-foreground" },
};

const BADGE_VARIANT = {
  active: "default",
  queued: "default",
  running: "default",
  failed: "outline",
  cancelled: "muted",
  stale: "accent",
} as const;

interface RowProps {
  model: Model;
  number: number;
  onActivate: (model: Model, number: number) => void;
  activating: boolean;
  onDelete: (model: Model, number: number) => void;
  deleting: boolean;
}

function VersionRow({ model, number, onActivate, activating, onDelete, deleting }: RowProps) {
  const { t } = useTranslation("me");
  const look = lookOf(model);
  const { icon: Icon, tone, spin } = LOOKS[look];
  const mae = readMetrics(model).holdoutMaeSeconds;
  const deletable = !model.is_active && !isInFlight(model.status);
  const label = t("model.history.version", { number });

  const details: string[] = [t("model.history.races", { count: model.training_result_count })];
  if (model.status === "succeeded" || model.status === "stale") {
    if (mae !== null) details.push(t("model.history.mae", { margin: formatApproxDuration(mae) }));
  }

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-3 py-4 first:pt-1 last:pb-1 sm:items-center">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", tone)}>
        <Icon
          className={cn("size-5", spin && "animate-spin motion-reduce:animate-none")}
          aria-hidden
          strokeWidth={1.75}
        />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span>{label}</span>
          {look !== "kept" ? (
            <Badge
              variant={BADGE_VARIANT[look]}
              className={cn(look === "failed" && "border-destructive/40 text-destructive")}
            >
              {t(`model.history.badge.${look}`)}
            </Badge>
          ) : null}
        </p>
        <p className="num mt-1 text-[0.8125rem] text-muted-foreground">
          <time dateTime={model.created_at}>{formatDateTime(model.created_at)}</time>
          {details.map((detail) => (
            <span key={detail}>
              <span aria-hidden> · </span>
              {detail}
            </span>
          ))}
        </p>
        {look === "stale" ? (
          <p className="mt-1 text-[0.8125rem] text-terracotta-soft-foreground">
            {t("model.history.staleNote")}
          </p>
        ) : null}
        {look === "failed" && model.error ? (
          <p className="mt-1 text-[0.8125rem] text-destructive">{model.error}</p>
        ) : null}
      </div>
      <div className="ml-14 flex items-center gap-1 sm:ml-0">
        {canActivate(model) ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onActivate(model, number)}
            disabled={activating}
            aria-label={t("model.history.useLabel", { number })}
          >
            <RotateCcwIcon aria-hidden />
            {activating ? t("model.history.using") : t("model.history.use")}
          </Button>
        ) : null}
        {deletable ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                disabled={deleting}
                aria-label={t("model.history.deleteLabel", { number })}
              >
                <Trash2Icon aria-hidden />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("model.history.deleteTitle", { number })}</AlertDialogTitle>
                <AlertDialogDescription>{t("model.history.deleteBody")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel asChild>
                  <Button variant="outline">{t("model.history.deleteKeep")}</Button>
                </AlertDialogCancel>
                <AlertDialogAction asChild>
                  <Button variant="destructive" onClick={() => onDelete(model, number)}>
                    {t("model.history.deleteConfirm")}
                  </Button>
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </div>
    </li>
  );
}

/** Version numbers count up from the oldest version still listed. */
function numberVersions(models: readonly Model[]): Map<string, number> {
  const oldestFirst = [...models].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return new Map(oldestFirst.map((model, index) => [model.id, index + 1]));
}

export function VersionHistory({ models }: { models: readonly Model[] }) {
  const { t } = useTranslation("me");
  const activate = useActivateModel();
  const remove = useDeleteModel();
  const [notice, setNotice] = useState<string | null>(null);
  const numbers = numberVersions(models);
  const error = activate.error ?? remove.error;

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <HistoryIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("model.history.title")}</CardTitle>
          <CardDescription>{t("model.history.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div aria-live="polite">
          {notice ? (
            <Alert variant="success">
              <CircleCheckIcon aria-hidden />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        {error ? (
          isStaleModelError(error) ? (
            <Alert variant="warning" role="alert">
              <TriangleAlertIcon aria-hidden />
              <AlertDescription>{t("model.history.staleError")}</AlertDescription>
            </Alert>
          ) : (
            <ErrorState error={error} compact className="py-2" />
          )
        ) : null}
        {models.length === 0 ? (
          <EmptyState
            icon={HistoryIcon}
            tone="muted"
            title={t("model.history.emptyTitle")}
            description={t("model.history.emptyBody")}
            className="py-8"
          />
        ) : (
          <ul aria-label={t("model.history.listLabel")} className="divide-y">
            {models.map((model) => (
              <VersionRow
                key={model.id}
                model={model}
                number={numbers.get(model.id) ?? 0}
                activating={activate.isPending && activate.variables === model.id}
                deleting={remove.isPending && remove.variables.id === model.id}
                onActivate={(target, number) => {
                  setNotice(null);
                  remove.reset();
                  activate.mutate(target.id, {
                    onSuccess: () => setNotice(t("model.history.switched", { number })),
                  });
                }}
                onDelete={(target, number) => {
                  setNotice(null);
                  activate.reset();
                  remove.mutate(target, {
                    onSuccess: () => setNotice(t("model.history.deleted", { number })),
                  });
                }}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
