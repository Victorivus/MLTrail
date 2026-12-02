import { Link } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowRightIcon,
  RefreshCwIcon,
  RouteIcon,
  TrophyIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { TopoPattern } from "@/components/brand/topo-pattern";
import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useModelProgress, useModels, useMyResults } from "@/features/me/api";
import { activeModel, inFlightModel, isStale, readMetrics } from "@/features/me/model-status";
import type { ModelOut as Model } from "@/lib/api/schema";
import { formatApproxDuration, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

function Step({ index, icon: Icon, label }: { index: number; icon: LucideIcon; label: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className="num relative flex size-9 shrink-0 items-center justify-center rounded-full bg-card text-sm font-semibold text-primary ring-1 ring-border">
        <Icon className="size-4" aria-hidden />
        <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-terracotta text-[0.625rem] text-terracotta-foreground">
          {index}
        </span>
      </span>
      <span className="text-sm font-medium">{label}</span>
    </li>
  );
}

function Steps() {
  const { t } = useTranslation("home");
  return (
    <div>
      <h4 className="mb-3 text-xs font-semibold tracking-[0.12em] text-muted-foreground uppercase">
        {t("model.steps.label")}
      </h4>
      <ol className="grid gap-3">
        <Step index={1} icon={TrophyIcon} label={t("model.steps.claim")} />
        <Step index={2} icon={ActivityIcon} label={t("model.steps.train")} />
        <Step index={3} icon={RouteIcon} label={t("model.steps.predict")} />
      </ol>
    </div>
  );
}

function Facts({ model }: { model: Model }) {
  const { t } = useTranslation("home");
  return (
    <dl className="grid min-w-44 grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-1">
      <div>
        <dt className="text-xs text-muted-foreground">{t("model.facts.trainedOn")}</dt>
        <dd className="num mt-0.5 text-sm font-semibold">
          {t("model.facts.races", { count: model.training_result_count })}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t("model.facts.trained")}</dt>
        <dd className="num mt-0.5 text-sm font-semibold">
          {formatRelativeTime(model.finished_at ?? model.created_at)}
        </dd>
      </div>
    </dl>
  );
}

function Body({
  title,
  body,
  actions,
  aside,
  children,
}: {
  title: ReactNode;
  body: string;
  actions: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-8 px-5 pt-4 pb-6 sm:px-6 md:grid-cols-[1fr_auto] md:items-end">
      <div className="max-w-lg">
        <h3 className="text-xl font-semibold tracking-tight text-balance sm:text-2xl">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-[0.9375rem]">
          {body}
        </p>
        {children}
        <div className="mt-6 flex flex-wrap gap-2">{actions}</div>
      </div>
      {aside}
    </div>
  );
}

function TrainingBody({ model }: { model: Model }) {
  const { t } = useTranslation(["home", "me"]);
  const progress = useModelProgress(model.id);
  const live = progress.data ?? model;
  const percent = Math.round(Math.min(1, Math.max(0, live.progress ?? 0)) * 100);
  const message =
    live.progress_message ??
    t(live.status === "queued" ? "me:model.progress.queued" : "me:model.progress.running");
  return (
    <Body
      title={t("home:model.trainingTitle")}
      body={t("home:model.trainingBody")}
      actions={
        <Button asChild variant="outline">
          <Link to="/me/model">
            {t("home:model.trainingCta")}
            <ArrowRightIcon aria-hidden />
          </Link>
        </Button>
      }
    >
      <div className="mt-5 space-y-2">
        <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
          <span className="truncate">{message}</span>
          <span className="num shrink-0 text-muted-foreground">
            {t("me:model.progress.percent", { percent })}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t("me:model.progress.progressLabel")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </div>
      </div>
    </Body>
  );
}

export function ModelStatusCard({ className }: { className?: string }) {
  const { t } = useTranslation("home");
  const models = useModels();
  const results = useMyResults();

  const inFlight = inFlightModel(models.data);
  const active = activeModel(models.data);
  let badge: ReactNode = null;
  let content: ReactNode;

  if (models.isPending) {
    content = (
      <div className="space-y-3 px-5 pt-4 pb-6 sm:px-6" aria-hidden>
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-2/3 max-w-md" />
        <Skeleton className="mt-6 h-10 w-40" />
      </div>
    );
  } else if (models.isError) {
    content = (
      <ErrorState
        error={models.error}
        compact
        onRetry={() => void models.refetch()}
        retrying={models.isFetching}
      />
    );
  } else if (inFlight) {
    badge = <Badge>{t("model.statusTraining")}</Badge>;
    content = <TrainingBody model={inFlight} />;
  } else if (active && isStale(active)) {
    badge = <Badge variant="accent">{t("model.statusStale")}</Badge>;
    content = (
      <Body
        title={t("model.staleTitle")}
        body={t("model.staleBody")}
        aside={<Facts model={active} />}
        actions={
          <Button asChild variant="accent">
            <Link to="/me/model">
              <RefreshCwIcon aria-hidden />
              {t("model.staleCta")}
            </Link>
          </Button>
        }
      />
    );
  } else if (active) {
    const mae = readMetrics(active).holdoutMaeSeconds;
    badge = <Badge>{t("model.statusActive")}</Badge>;
    content = (
      <Body
        title={
          mae === null ? (
            t("model.activeTitleNoMetrics")
          ) : (
            <span className="num">
              {t("model.activeTitle", { margin: formatApproxDuration(mae) })}
            </span>
          )
        }
        body={t("model.activeBody")}
        aside={<Facts model={active} />}
        actions={
          <>
            <Button asChild>
              <Link to="/prediction">
                <RouteIcon aria-hidden />
                {t("model.activeCta")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/me/model">{t("model.manage")}</Link>
            </Button>
          </>
        }
      />
    );
  } else {
    const selected = results.data?.items.filter((item) => item.include_in_training).length ?? 0;
    const ready = results.data !== undefined && selected >= results.data.min_training_results;
    badge = <Badge variant="muted">{t("model.status")}</Badge>;
    content = ready ? (
      <Body
        title={t("model.readyTitle")}
        body={t("model.readyBody", { count: selected })}
        aside={<Steps />}
        actions={
          <Button asChild variant="accent">
            <Link to="/me/model">
              {t("model.readyCta")}
              <ArrowRightIcon aria-hidden />
            </Link>
          </Button>
        }
      />
    ) : (
      <Body
        title={t("model.emptyTitle")}
        body={t("model.emptyBody")}
        aside={<Steps />}
        actions={
          <Button asChild variant="accent">
            <Link to="/me/results">
              {t("model.cta")}
              <ArrowRightIcon aria-hidden />
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <Card className={cn("relative isolate overflow-hidden", className)}>
      {models.isPending ? <LoadingAnnouncement /> : null}
      <TopoPattern className="absolute -top-24 -right-32 -z-10 h-[28rem] w-[36rem] text-topo opacity-[0.08]" />
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle>{t("model.title")}</CardTitle>
        {badge}
      </CardHeader>
      {content}
    </Card>
  );
}
