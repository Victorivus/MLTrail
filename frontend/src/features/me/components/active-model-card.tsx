import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, BrainCircuitIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TopoPattern } from "@/components/brand/topo-pattern";
import { EmptyState } from "@/components/states/empty-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ModelOut as Model } from "@/lib/api/schema";
import { formatApproxDuration, formatDate, MISSING } from "@/lib/format";
import { cn } from "@/lib/utils";

import { isStale, readMetrics } from "../model-status";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-1 truncate text-sm font-semibold">{value}</dd>
    </div>
  );
}

export interface ActiveModelCardProps {
  model: Model | undefined;
  minResults: number;
  /** Retrain (for a stale active model); undefined while a training is in flight. */
  onRetrain: (() => void) | undefined;
  retraining: boolean;
  className?: string;
}

/** What the model predicting today is worth, in plain language. */
export function ActiveModelCard({
  model,
  minResults,
  onRetrain,
  retraining,
  className,
}: ActiveModelCardProps) {
  const { t } = useTranslation("me");

  if (!model) {
    return (
      <Card className={cn("justify-center", className)}>
        <EmptyState
          icon={BrainCircuitIcon}
          tone="accent"
          headingLevel={2}
          title={t("model.active.noneTitle")}
          description={t("model.active.noneBody", { min: minResults })}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/me/results">
                {t("model.train.chooseResults")}
                <ArrowRightIcon aria-hidden />
              </Link>
            </Button>
          }
        />
      </Card>
    );
  }

  const metrics = readMetrics(model);
  const margin =
    metrics.holdoutMaeSeconds === null ? null : formatApproxDuration(metrics.holdoutMaeSeconds);
  const stale = isStale(model);

  return (
    <Card className={cn("relative isolate overflow-hidden", className)}>
      <TopoPattern className="absolute -top-24 -right-40 -z-10 h-[26rem] w-[34rem] text-topo opacity-[0.07]" />
      <CardContent className="space-y-6 pt-6">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold tracking-[0.14em] text-terracotta uppercase">
            {t("model.active.eyebrow")}
          </p>
          <Badge>{t("model.history.badge.active")}</Badge>
        </div>

        <div className="max-w-xl">
          <h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-[1.75rem]">
            {margin ? (
              <span className="num">{t("model.active.headline", { margin })}</span>
            ) : (
              t("model.active.title")
            )}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {margin ? t("model.active.explain", { margin }) : t("model.active.noMetrics")}
          </p>
        </div>

        {stale ? (
          <Alert variant="warning">
            <TriangleAlertIcon aria-hidden />
            <AlertTitle>{t("model.stale.title")}</AlertTitle>
            <AlertDescription>
              <p>{t("model.stale.body")}</p>
              {onRetrain ? (
                <Button
                  size="sm"
                  variant="accent"
                  className="mt-3"
                  onClick={onRetrain}
                  disabled={retraining}
                >
                  <RefreshCwIcon aria-hidden />
                  {retraining ? t("model.train.starting") : t("model.stale.cta")}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-5 sm:grid-cols-4">
          <Stat
            label={t("model.active.races")}
            value={t("model.active.racesValue", { count: model.training_result_count })}
          />
          <Stat
            label={t("model.active.trained")}
            value={formatDate(model.finished_at ?? model.created_at)}
          />
          <Stat
            label={t("model.active.fit")}
            value={
              metrics.holdoutR2 === null
                ? MISSING
                : `${Math.round(Math.max(0, metrics.holdoutR2) * 100)}%`
            }
          />
          <Stat
            label={t("model.active.took")}
            value={formatApproxDuration(metrics.durationSeconds)}
          />
        </dl>
      </CardContent>
    </Card>
  );
}
