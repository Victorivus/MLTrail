import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, CircleAlertIcon, PlayIcon, SparklesIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { ModelOut as Model } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

export interface TrainCardProps {
  /** Results selected for training, and the minimum; undefined while loading. */
  selection: { selected: number; min: number } | undefined;
  hasModel: boolean;
  /** The newest version, if its training failed (shown with a retry). */
  lastFailed: Model | undefined;
  onStart: () => void;
  starting: boolean;
  /** A start error other than "already in flight" (that one shows on the progress card). */
  error: unknown;
  className?: string;
}

export function TrainCard({
  selection,
  hasModel,
  lastFailed,
  onStart,
  starting,
  error,
  className,
}: TrainCardProps) {
  const { t } = useTranslation("me");
  const reasonId = useId();
  const below = selection !== undefined && selection.selected < selection.min;

  return (
    <Card className={cn(className)}>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-terracotta-soft text-terracotta-soft-foreground">
          <SparklesIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{hasModel ? t("model.train.title") : t("model.train.firstTitle")}</CardTitle>
          {selection === undefined ? (
            <Skeleton className="h-4 w-56" />
          ) : below ? null : (
            <CardDescription>
              {t("model.train.body", { count: selection.selected })}
            </CardDescription>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {lastFailed ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden />
            <AlertTitle>{t("model.failed.title")}</AlertTitle>
            <AlertDescription>{lastFailed.error ?? t("model.failed.fallback")}</AlertDescription>
          </Alert>
        ) : null}

        {selection ? (
          <div className="flex items-center justify-between rounded-lg bg-subtle px-4 py-3 ring-1 ring-border/70">
            <span className="text-[0.8125rem] text-muted-foreground">
              {t("model.train.selectedLabel")}
            </span>
            <span className="num text-sm">
              <span className={cn("text-lg font-semibold", below && "text-terracotta")}>
                {selection.selected}
              </span>
              <span className="ml-1.5 text-muted-foreground">
                {t("model.train.minimumLabel", { min: selection.min })}
              </span>
            </span>
          </div>
        ) : null}

        {below ? (
          <p id={reasonId} className="text-sm leading-relaxed text-muted-foreground">
            {t("model.train.belowMinimum", { count: selection.selected, min: selection.min })}
          </p>
        ) : null}

        {error ? <ErrorState error={error} compact className="py-2" /> : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="accent"
            onClick={onStart}
            disabled={selection === undefined || below || starting}
            aria-describedby={below ? reasonId : undefined}
          >
            <PlayIcon aria-hidden />
            {starting
              ? t("model.train.starting")
              : lastFailed
                ? t("model.failed.retry")
                : t("model.train.start")}
          </Button>
          {below ? (
            <Button asChild variant="outline">
              <Link to="/me/results">
                {t("model.train.chooseResults")}
                <ArrowRightIcon aria-hidden />
              </Link>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
