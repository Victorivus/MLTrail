import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, MountainIcon, TrophyIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { ListSkeleton, LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { useMyResults } from "@/features/me/api";
import { useEventLabel } from "@/features/me/labels";
import { formatDuration } from "@/lib/format";

import { ListCard, ListRow } from "./list-card";

const SHOWN = 3;

/** The user's latest claimed results (the API lists them newest race first). */
export function RecentRacesCard() {
  const { t } = useTranslation(["home", "me"]);
  const results = useMyResults();
  const eventLabel = useEventLabel();
  const items = results.data?.items.slice(0, SHOWN) ?? [];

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
              renderLink={(className) => (
                <Link
                  to="/races/$raceId"
                  params={{ raceId: String(result.race_id) }}
                  className={className}
                >
                  {result.race_name}
                </Link>
              )}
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
