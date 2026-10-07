import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, MountainSnowIcon, TrophyIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { MyResult } from "@/lib/api/schema";
import { formatDistance, formatElevation } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { useMyResults, useSetIncludeInTraining, useUnclaimResult } from "../api";
import { useEventLabel } from "../labels";
import { ResultOutcome } from "./result-outcome";

function ClaimedRow({ result }: { result: MyResult }) {
  const { t } = useTranslation("me");
  const eventLabel = useEventLabel();
  const setInclude = useSetIncludeInTraining();
  const unclaim = useUnclaimResult();
  const switchId = useId();
  const event = eventLabel(result.event);
  const included = result.include_in_training;
  const course = [
    result.distance_km !== null ? formatDistance(result.distance_km, { fractionDigits: 0 }) : null,
    result.elevation_gain_m !== null
      ? formatElevation(result.elevation_gain_m, { signed: true })
      : null,
  ].filter(Boolean);

  const onError = () =>
    toast({
      variant: "destructive",
      title: t("toast.actionFailed"),
      description: t("toast.actionFailedBody"),
    });

  return (
    <li className="py-4 first:pt-1 last:pb-1">
      <div className="flex items-start gap-3">
        <div className={cn("min-w-0 flex-1 transition-opacity", !included && "opacity-70")}>
          <p className="truncate text-sm font-medium">
            <Link
              to="/races/$raceId"
              params={{ raceId: String(result.race_id) }}
              className="rounded-sm underline-offset-4 hover:underline"
            >
              {result.race_name}
            </Link>
          </p>
          <p className="mt-0.5 truncate text-[0.8125rem] text-muted-foreground">
            {event}
            {course.length > 0 ? (
              <span className="num">
                <span aria-hidden> · </span>
                {course.join(" · ")}
              </span>
            ) : null}
          </p>
        </div>
        <ResultOutcome
          status={result.status}
          finishSeconds={result.finish_seconds}
          position={result.position}
          className={cn(!included && "opacity-70")}
        />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Switch
            id={switchId}
            checked={included}
            onCheckedChange={(include) =>
              setInclude.mutate({ resultId: result.result_id, include }, { onError })
            }
            aria-label={t("results.claimed.useForTrainingLabel", { race: result.race_name, event })}
          />
          <label
            htmlFor={switchId}
            className="cursor-pointer text-[0.8125rem] select-none"
            aria-hidden
          >
            {t("results.claimed.useForTraining")}
          </label>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-mr-2 text-muted-foreground hover:text-destructive"
          onClick={() => unclaim.mutate(result.result_id, { onError })}
          aria-label={t("results.claimed.removeLabel", { race: result.race_name, event })}
        >
          <XIcon aria-hidden />
          {t("results.claimed.remove")}
        </Button>
      </div>
    </li>
  );
}

/** Pills filling up to the minimum: progress toward "ready to train" at a glance. */
function SelectionMeter({ selected, min }: { selected: number; min: number }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: min }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 w-6 rounded-full transition-colors",
            i < selected ? "bg-primary" : "bg-muted ring-1 ring-border ring-inset",
          )}
        />
      ))}
    </span>
  );
}

export function ClaimedResults() {
  const { t } = useTranslation("me");
  const results = useMyResults();

  let body;
  if (results.isPending) {
    body = (
      <>
        <LoadingAnnouncement />
        <ListSkeleton rows={3} />
      </>
    );
  } else if (results.isError) {
    body = (
      <ErrorState
        error={results.error}
        compact
        onRetry={() => void results.refetch()}
        retrying={results.isFetching}
      />
    );
  } else if (results.data.items.length === 0) {
    body = (
      <EmptyState
        icon={TrophyIcon}
        title={t("results.claimed.emptyTitle")}
        description={t("results.claimed.emptyBody")}
        className="py-8"
      />
    );
  } else {
    const { items, min_training_results: min } = results.data;
    const selected = items.filter((item) => item.include_in_training).length;
    const ready = selected >= min;
    body = (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-subtle px-4 py-3 ring-1 ring-border/70">
          <div className="space-y-2">
            <p className="num text-sm font-medium">
              {t("results.claimed.selected", { count: selected, total: items.length })}
            </p>
            <SelectionMeter selected={selected} min={min} />
          </div>
          {ready ? (
            <Button asChild size="sm" variant="outline">
              <Link to="/me/model">
                {t("results.claimed.trainCta")}
                <ArrowRightIcon aria-hidden />
              </Link>
            </Button>
          ) : (
            <Badge variant="accent">
              {t("results.claimed.needMore", { count: min - selected })}
            </Badge>
          )}
        </div>
        <ul aria-label={t("results.claimed.listLabel")} className="divide-y">
          {items.map((item) => (
            <ClaimedRow key={item.result_id} result={item} />
          ))}
        </ul>
      </>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
          <MountainSnowIcon className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="space-y-1">
          <CardTitle>{t("results.claimed.title")}</CardTitle>
          <CardDescription>{t("results.claimed.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">{body}</CardContent>
    </Card>
  );
}
