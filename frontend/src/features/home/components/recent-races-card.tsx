import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, MountainIcon, TrophyIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { useMyResults } from "@/features/me/api";
import { useEventLabel } from "@/features/me/labels";
import type { MyResult } from "@/lib/api/schema";
import { formatDuration } from "@/lib/format";

import { ListCard, ListRow } from "./list-card";

const SHOWN = 3;

/** Newest race first; races without a start time go last. */
function latestRaces(items: readonly MyResult[]): MyResult[] {
  return items.toSorted((a, b) => {
    if (a.race_start_at === b.race_start_at) return 0;
    if (a.race_start_at === null) return 1;
    if (b.race_start_at === null) return -1;
    return b.race_start_at.localeCompare(a.race_start_at);
  });
}

/** The user's latest claimed results. */
export function RecentRacesCard() {
  const { t } = useTranslation(["home", "me"]);
  const results = useMyResults();
  const eventLabel = useEventLabel();
  const items = results.data ? latestRaces(results.data.items).slice(0, SHOWN) : [];

  return (
    <ListCard
      title={t("home:races.title")}
      viewAll={items.length > 0 ? { label: t("home:races.viewAll"), to: "/me/results" } : undefined}
    >
      {results.isPending ? (
        <div className="px-3">
          <LoadingAnnouncement />
          <ListSkeleton rows={2} />
        </div>
      ) : results.isError ? (
        <ErrorState
          error={results.error}
          compact
          onRetry={() => void results.refetch()}
          retrying={results.isFetching}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={MountainIcon}
          title={t("home:races.emptyTitle")}
          description={t("home:races.emptyBody")}
          className="flex-1 py-8"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/me/results">
                {t("home:races.cta")}
                <ArrowRightIcon aria-hidden />
              </Link>
            </Button>
          }
        />
      ) : (
        <ul aria-label={t("home:races.listLabel")}>
          {items.map((result) => (
            <ListRow
              key={result.result_id}
              icon={<TrophyIcon className="size-4" aria-hidden />}
              renderLink={(className) =>
                // A result added by hand has no race page; it's edited from My results.
                result.source === "manual" ? (
                  <Link to="/me/results" className={className}>
                    {result.race_name}
                  </Link>
                ) : (
                  <Link
                    to="/races/$raceId"
                    params={{ raceId: String(result.race_id) }}
                    className={className}
                  >
                    {result.race_name}
                  </Link>
                )
              }
              subtitle={eventLabel(result.event)}
              trailing={
                <span className="num text-right text-sm leading-tight">
                  <span className="block font-semibold">
                    {result.status === "finished"
                      ? formatDuration(result.finish_seconds)
                      : t(`me:status.${result.status}`)}
                  </span>
                  {result.position !== null ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {t("me:position", { position: result.position })}
                    </span>
                  ) : null}
                </span>
              }
            />
          ))}
        </ul>
      )}
    </ListCard>
  );
}
