import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, CheckIcon, PlusIcon, TrophyIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MyResult, MyResults } from "@/lib/api/schema";
import { formatCount, formatDistance, formatDuration, formatElevation } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { useMyResults, useSetIncludeInTraining, useUnclaimResult } from "../api";
import { useEventLabel } from "../labels";
import { groupByYear, topPercent } from "../profile";

const COLUMNS =
  "grid grid-cols-[3.25rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 sm:grid-cols-[3.5rem_minmax(0,1fr)_5.5rem_6.5rem_5rem_auto]";

/** "19 Jul": the race's wall-clock date (stored as UTC). */
function shortDate(iso: string | null, locale: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

function Row({ result }: { result: MyResult }) {
  const { t, i18n } = useTranslation("me");
  const eventLabel = useEventLabel();
  const setInclude = useSetIncludeInTraining();
  const unclaim = useUnclaimResult();
  const event = eventLabel(result.event);
  const included = result.include_in_training;
  const finished = result.status === "finished" && result.finish_seconds !== null;
  const top = finished ? topPercent(result) : null;
  const course = [
    result.event.name,
    result.distance_km !== null ? formatDistance(result.distance_km, { fractionDigits: 0 }) : null,
    result.elevation_gain_m !== null ? `${formatElevation(result.elevation_gain_m)} D+` : null,
  ].filter(Boolean);
  const onError = () =>
    toast({
      variant: "destructive",
      title: t("toast.actionFailed"),
      description: t("toast.actionFailedBody"),
    });

  return (
    <li className={cn(COLUMNS, "border-t border-border/60 px-4 py-2.5 sm:px-5")}>
      <span className="num text-[0.8125rem] whitespace-nowrap text-muted-foreground">
        {shortDate(result.race_start_at, i18n.resolvedLanguage ?? "en")}
      </span>
      <div className={cn("min-w-0", !included && "opacity-70")}>
        <Link
          to="/races/$raceId"
          params={{ raceId: String(result.race_id) }}
          className="block truncate rounded-sm font-semibold underline-offset-4 hover:underline"
        >
          {result.race_name}
        </Link>
        <p className="num truncate text-[0.8125rem] text-muted-foreground">{course.join(" · ")}</p>
      </div>
      <span
        className={cn(
          "num text-right text-sm font-semibold whitespace-nowrap",
          !finished && "font-normal text-muted-foreground",
        )}
      >
        {finished ? formatDuration(result.finish_seconds) : t(`status.${result.status}`)}
      </span>
      <span className="num hidden text-right text-sm whitespace-nowrap text-muted-foreground sm:block">
        {result.position !== null && result.finishers > 0
          ? t("results.table.positionOf", {
              position: formatCount(result.position),
              finishers: formatCount(result.finishers),
            })
          : ""}
      </span>
      <span className="hidden text-right sm:block">
        {top !== null ? (
          <span
            className={cn(
              "num inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
              top <= 20
                ? "bg-glow/25 text-[#8a4310] dark:text-glow"
                : "bg-muted text-muted-foreground",
            )}
          >
            {t("results.table.top", { pct: top })}
          </span>
        ) : null}
      </span>
      <div className="flex justify-end">
        <button
          type="button"
          role="switch"
          aria-checked={included}
          aria-label={t("results.claimed.useForTrainingLabel", { race: result.race_name, event })}
          title={t("results.claimed.useForTraining")}
          onClick={() =>
            setInclude.mutate({ resultId: result.result_id, include: !included }, { onError })
          }
          className="flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span
            className={cn(
              "flex size-5 items-center justify-center rounded-full transition-colors",
              included ? "bg-moss text-snow" : "border-[1.5px] border-dashed border-current",
            )}
            aria-hidden
          >
            {included ? <CheckIcon className="size-3.5" strokeWidth={3} /> : null}
          </span>
        </button>
        <button
          type="button"
          onClick={() => unclaim.mutate(result.result_id, { onError })}
          aria-label={t("results.claimed.removeLabel", { race: result.race_name, event })}
          title={t("results.claimed.remove")}
          className="flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <XIcon className="size-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

function TrainingLine({ data }: { data: MyResults }) {
  const { t } = useTranslation("me");
  const { items, min_training_results: min } = data;
  const selected = items.filter((item) => item.include_in_training).length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
      <p className="num text-sm text-muted-foreground">
        {t("results.claimed.selected", { count: selected, total: items.length })}
      </p>
      {selected >= min ? (
        <Button asChild size="sm" variant="ghost">
          <Link to="/me/model">
            {t("results.claimed.trainCta")}
            <ArrowRightIcon aria-hidden />
          </Link>
        </Button>
      ) : (
        <Badge variant="accent">{t("results.claimed.needMore", { count: min - selected })}</Badge>
      )}
    </div>
  );
}

/** The claimed results, newest year first, with the training switch on each row. */
export function ResultsTable({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation("me");
  const results = useMyResults();

  if (results.isPending) {
    return (
      <div className="rounded-2xl border bg-card p-5">
        <LoadingAnnouncement />
        <ListSkeleton rows={5} />
      </div>
    );
  }
  if (results.isError) {
    return (
      <ErrorState
        error={results.error}
        onRetry={() => void results.refetch()}
        retrying={results.isFetching}
      />
    );
  }
  if (results.data.items.length === 0) {
    return (
      <div className="rounded-2xl border bg-card">
        <EmptyState
          icon={TrophyIcon}
          title={t("results.claimed.emptyTitle")}
          description={t("results.claimed.emptyBody")}
          action={
            <Button type="button" onClick={onAdd}>
              <PlusIcon aria-hidden />
              {t("results.claimed.emptyCta")}
            </Button>
          }
          className="py-14"
        />
      </div>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border bg-card">
      <TrainingLine data={results.data} />
      <div
        className={cn(COLUMNS, "px-4 pb-2 text-xs font-medium text-muted-foreground sm:px-5")}
        aria-hidden
      >
        <span>{t("results.table.date")}</span>
        <span>{t("results.table.race")}</span>
        <span className="text-right">{t("results.table.time")}</span>
        <span className="hidden text-right sm:block">{t("results.table.position")}</span>
        <span className="hidden text-right sm:block">{t("results.table.rank")}</span>
        <span className="w-20 text-right">{t("results.table.model")}</span>
      </div>
      <div role="region" aria-label={t("results.claimed.listLabel")}>
        {groupByYear(results.data.items).map((group) => (
          <section key={group.year} aria-labelledby={`results-year-${group.year}`}>
            <h3
              id={`results-year-${group.year}`}
              className="flex items-baseline justify-between border-t px-4 pt-5 pb-2 sm:px-5"
            >
              <span className="font-display text-xl font-bold">{group.year}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {t("results.table.races", { count: group.items.length })}
              </span>
            </h3>
            <ul>
              {group.items.map((item) => (
                <Row key={item.result_id} result={item} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
