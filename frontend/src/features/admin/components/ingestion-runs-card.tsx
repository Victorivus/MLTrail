import { Link } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  DatabaseIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { IngestionRunOut as IngestionRun } from "@/lib/api/schema";
import { formatCount, formatDateTime, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useCancelIngestionRun, useIngestionRuns } from "../api";

type Look = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "cancelling";

const LOOKS = {
  queued: { icon: CircleDashedIcon, tone: "bg-muted text-muted-foreground", badge: "outline" },
  running: {
    icon: LoaderCircleIcon,
    tone: "bg-primary-soft text-primary-soft-foreground",
    badge: "default",
  },
  cancelling: {
    icon: LoaderCircleIcon,
    tone: "bg-muted text-muted-foreground",
    badge: "muted",
  },
  succeeded: {
    icon: CircleCheckIcon,
    tone: "bg-primary-soft text-primary-soft-foreground",
    badge: "default",
  },
  failed: {
    icon: CircleAlertIcon,
    tone: "bg-destructive/10 text-destructive",
    badge: "accent",
  },
  cancelled: { icon: CircleSlashIcon, tone: "bg-muted text-muted-foreground", badge: "muted" },
} as const;

function lookOf(run: IngestionRun): Look {
  if (run.status === "running" && run.cancel_requested) return "cancelling";
  return run.status;
}

function isActive(run: IngestionRun): boolean {
  return run.status === "queued" || run.status === "running";
}

/** "utmb 2024 · ccc", "race #12": what the run works on, from its parameters. */
function useScope(run: IngestionRun): string {
  const { t } = useTranslation("admin");
  const params = run.params;
  switch (run.kind) {
    case "import_race":
      return `${String(params.event_code)} ${String(params.year)} · ${String(params.race_code)}`;
    case "backfill_categories":
      return t("ingestion.runs.params.race", { id: String(params.race_id) });
    case "sync_catalog":
      return params.probe_current_year === false
        ? t("ingestion.runs.params.noProbe")
        : t("ingestion.runs.params.probe");
  }
}

function raceIdOf(run: IngestionRun): number | undefined {
  const fromResult = run.result?.race_id;
  if (typeof fromResult === "number") return fromResult;
  const fromParams = run.params.race_id;
  return typeof fromParams === "number" ? fromParams : undefined;
}

function CancelButton({
  run,
  cancelling,
  onCancel,
}: {
  run: IngestionRun;
  cancelling: boolean;
  onCancel: (run: IngestionRun) => void;
}) {
  const { t } = useTranslation("admin");
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-destructive"
          disabled={cancelling || run.cancel_requested}
          aria-label={t("ingestion.runs.cancelLabel", { id: run.id })}
        >
          {t("ingestion.runs.cancel")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("ingestion.runs.cancelTitle", { id: run.id })}</AlertDialogTitle>
          <AlertDialogDescription>
            {run.status === "queued"
              ? t("ingestion.runs.cancelQueued")
              : t("ingestion.runs.cancelRunning")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline">{t("ingestion.runs.cancelKeep")}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant="destructive" onClick={() => onCancel(run)}>
              {t("ingestion.runs.cancelConfirm")}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RunProgress({ run }: { run: IngestionRun }) {
  const { t } = useTranslation("admin");
  if (run.status !== "running") return null;
  const percent = run.progress === null ? null : Math.round(run.progress * 100);
  return (
    <div
      role="progressbar"
      aria-label={t("ingestion.runs.progressLabel", { id: run.id })}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      aria-valuetext={
        percent === null
          ? (run.message ?? undefined)
          : `${t("ingestion.runs.percent", { percent })}: ${run.message ?? ""}`
      }
      className="mt-2 h-1.5 max-w-md overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none",
          percent === null && "w-1/6 animate-pulse bg-primary/60 motion-reduce:animate-none",
        )}
        style={percent === null ? undefined : { width: `${Math.max(3, percent)}%` }}
      />
    </div>
  );
}

function Counters({ run }: { run: IngestionRun }) {
  const { t } = useTranslation("admin");
  const entries = Object.entries(run.counters);
  if (entries.length === 0) return null;
  return (
    <div role="group" aria-label={t("ingestion.runs.countersLabel", { id: run.id })}>
      <dl className="mt-2 flex flex-wrap gap-1.5">
        {entries.map(([name, value]) => (
          // The number reads first on screen; the term still comes first in the markup.
          <div
            key={name}
            className="flex flex-row-reverse items-baseline gap-1 rounded-md bg-muted px-2 py-0.5 text-xs"
          >
            <dt className="text-muted-foreground">
              {t(`ingestion.runs.counters.${name}`, { defaultValue: name.replaceAll("_", " ") })}
            </dt>
            <dd className="num font-semibold">{formatCount(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RunRow({
  run,
  now,
  cancelling,
  onCancel,
}: {
  run: IngestionRun;
  now: number;
  cancelling: boolean;
  onCancel: (run: IngestionRun) => void;
}) {
  const { t } = useTranslation("admin");
  const look = lookOf(run);
  const { icon: Icon, tone, badge } = LOOKS[look];
  const scope = useScope(run);
  const raceId = raceIdOf(run);
  const queued = run.created_by
    ? t("ingestion.runs.queuedBy", {
        time: formatRelativeTime(run.created_at, now),
        username: run.created_by,
      })
    : t("ingestion.runs.queuedByWorker", { time: formatRelativeTime(run.created_at, now) });

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 py-4 first:pt-0 last:pb-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}>
        <Icon
          className={cn("size-4", look === "running" && "animate-spin motion-reduce:animate-none")}
          aria-hidden
        />
      </span>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          <span className="num text-muted-foreground">#{run.id}</span>
          <span>{t(`ingestion.runs.kind.${run.kind}`)}</span>
          <span className="truncate font-normal text-muted-foreground">{scope}</span>
          <Badge variant={badge}>{t(`ingestion.runs.status.${look}`)}</Badge>
        </p>
        <p className="num mt-0.5 text-[0.8125rem] text-muted-foreground">
          <time dateTime={run.created_at} title={formatDateTime(run.created_at)}>
            {queued}
          </time>
          {run.finished_at ? (
            <>
              <span aria-hidden> · </span>
              <time dateTime={run.finished_at} title={formatDateTime(run.finished_at)}>
                {t("ingestion.runs.finished", { time: formatRelativeTime(run.finished_at, now) })}
              </time>
            </>
          ) : null}
          {run.attempts > 1 ? (
            <>
              <span aria-hidden> · </span>
              {t("ingestion.runs.attempt", { count: run.attempts })}
            </>
          ) : null}
        </p>
        {run.message && run.status !== "failed" ? (
          <p className="mt-1 text-[0.8125rem]">{run.message}</p>
        ) : null}
        {run.error ? (
          <p className="mt-1 flex items-start gap-1.5 text-[0.8125rem] text-destructive">
            <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>{run.error}</span>
          </p>
        ) : null}
        <RunProgress run={run} />
        <Counters run={run} />
        {run.errors.length > 0 ? (
          <details className="mt-2 text-[0.8125rem]">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
              {t("ingestion.runs.warnings", { count: run.errors.length })}
            </summary>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {run.errors.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {run.status === "succeeded" && raceId !== undefined ? (
          <Link
            to="/races/$raceId"
            params={{ raceId: String(raceId) }}
            className="mt-2 inline-block text-[0.8125rem] font-medium text-primary hover:underline"
          >
            {t("ingestion.runs.openRace")}
          </Link>
        ) : null}
      </div>
      {isActive(run) ? (
        <div className="col-start-2 sm:col-start-auto">
          <CancelButton run={run} cancelling={cancelling} onCancel={onCancel} />
        </div>
      ) : null}
    </li>
  );
}

/** The worker's recent ingestion runs; refreshes itself while any is queued or running. */
export function IngestionRunsCard() {
  const { t } = useTranslation("admin");
  const runs = useIngestionRuns();
  const cancel = useCancelIngestionRun();
  const now = runs.dataUpdatedAt;

  let body;
  if (runs.isPending) {
    body = (
      <>
        <LoadingAnnouncement />
        <ListSkeleton rows={3} />
      </>
    );
  } else if (runs.isError) {
    body = (
      <ErrorState
        error={runs.error}
        compact
        onRetry={() => void runs.refetch()}
        retrying={runs.isFetching}
      />
    );
  } else if (runs.data.items.length === 0) {
    body = (
      <EmptyState
        icon={DatabaseIcon}
        tone="muted"
        title={t("ingestion.runs.emptyTitle")}
        description={t("ingestion.runs.emptyBody")}
        className="py-8"
      />
    );
  } else {
    body = (
      <ul aria-label={t("ingestion.runs.listLabel")} className="divide-y">
        {runs.data.items.map((run) => (
          <RunRow
            key={run.id}
            run={run}
            now={now}
            cancelling={cancel.isPending && cancel.variables === run.id}
            onCancel={(target) => cancel.mutate(target.id)}
          />
        ))}
      </ul>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <DatabaseIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("ingestion.runs.title")}</CardTitle>
          <CardDescription>{t("ingestion.runs.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {cancel.error ? <ErrorState error={cancel.error} compact className="py-2" /> : null}
        {body}
      </CardContent>
    </Card>
  );
}
