import { Link } from "@tanstack/react-router";
import {
  ChartAreaIcon,
  ChevronRightIcon,
  FlagIcon,
  GaugeIcon,
  MapPinnedIcon,
  SparklesIcon,
  TableIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/lib/api/errors";
import type { RaceDetail, RaceResults } from "@/lib/api/schema";
import { formatCount, formatDistance, formatElevation, formatZonedDateTime } from "@/lib/format";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";

import { useRace, useRaceResults } from "./api";
import { ChartsTab } from "./charts/charts-tab";
import { Loaded, TableSkeleton } from "./components/loaded";
import { useRaceSearch } from "./hooks";
import { countryName } from "./lib/country";
import { raceTimeZone } from "./lib/time";
import { ObjectiveTab } from "./objective/objective-tab";
import { PredictTab } from "./predict/predict-tab";
import { ResultsTab } from "./results/results-tab";
import { RACE_TABS, type RaceTab } from "./search";

const TAB_ICONS: Record<RaceTab, LucideIcon> = {
  results: TableIcon,
  charts: ChartAreaIcon,
  objective: GaugeIcon,
  predict: SparklesIcon,
};

export function RacePage() {
  const { t } = useTranslation("races");
  const { raceId, search } = useRaceSearch();
  const race = useRace(raceId);
  const results = useRaceResults(raceId);
  const tab = search.tab ?? "results";

  useDocumentTitle(
    race.data
      ? `${race.data.name} · ${race.data.event.name} ${race.data.event.year}`
      : t("list.title"),
  );

  if (race.isPending) return <RacePageSkeleton />;
  if (race.isError) {
    if (isApiError(race.error) && (race.error.status === 404 || race.error.status === 422)) {
      return <RaceNotFound />;
    }
    return (
      <ErrorState
        error={race.error}
        onRetry={() => void race.refetch()}
        retrying={race.isFetching}
      />
    );
  }

  return (
    <div className="space-y-6">
      <RaceHeader race={race.data} results={results.data} />

      <nav
        aria-label={t("race.tabsLabel")}
        className="-mx-gutter overflow-x-auto border-b px-gutter sm:mx-0 sm:px-0"
      >
        <ul className="flex gap-1">
          {RACE_TABS.map((value) => {
            const Icon = TAB_ICONS[value];
            return (
              <li key={value}>
                <Link
                  to="/races/$raceId"
                  params={{ raceId: String(raceId) }}
                  search={(previous) => ({
                    ...previous,
                    tab: value === "results" ? undefined : value,
                  })}
                  resetScroll={false}
                  // Active only for its own tab: the other search params match on every tab.
                  activeOptions={{ exact: true }}
                  aria-current={tab === value ? "page" : undefined}
                  className="-mb-px flex h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
                >
                  <Icon className="size-4" aria-hidden />
                  {t(`race.tabs.${value}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <section aria-label={t(`race.tabs.${tab}`)}>
        {tab === "results" ? (
          <Loaded query={results} skeleton={<TableSkeleton />}>
            {(data) => <ResultsTab race={race.data} results={data} />}
          </Loaded>
        ) : tab === "charts" ? (
          <ChartsTab race={race.data} />
        ) : tab === "objective" ? (
          <ObjectiveTab race={race.data} />
        ) : (
          <PredictTab race={race.data} />
        )}
      </section>
    </div>
  );
}

function RaceHeader({ race, results }: { race: RaceDetail; results: RaceResults | undefined }) {
  const { t } = useTranslation("races");
  const runners = results?.runners.id.length;
  const finishers = results?.runners.status.filter((status) => status === "finished").length;
  const country = countryName(race.event.country);
  const zone = raceTimeZone(race);

  return (
    <header className="space-y-5">
      <nav aria-label={t("race.breadcrumbLabel")}>
        <ol className="flex flex-wrap items-center gap-1 text-[0.8125rem] text-muted-foreground">
          <li>
            <Link to="/races" className="rounded hover:text-foreground hover:underline">
              {t("race.breadcrumb")}
            </Link>
          </li>
          <li aria-hidden>
            <ChevronRightIcon className="size-3.5" />
          </li>
          <li>
            <Link
              to="/races"
              search={{ q: race.event.name }}
              className="rounded hover:text-foreground hover:underline"
            >
              {race.event.name} {race.event.year}
            </Link>
          </li>
        </ol>
      </nav>
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold tracking-[0.14em] text-terracotta uppercase">
          {race.event.name} · {race.event.year}
          {country ? ` · ${country}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">{race.name}</h1>
      </div>
      <dl className="num grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border text-sm sm:grid-cols-4">
        <Fact icon={MapPinnedIcon} label={t("race.distance")}>
          <span className="whitespace-nowrap">{formatDistance(race.distance_km)}</span>{" "}
          <span className="whitespace-nowrap text-muted-foreground">
            {formatElevation(race.elevation_gain_m, { signed: true })}
          </span>
        </Fact>
        <Fact icon={FlagIcon} label={t("race.start")}>
          {formatZonedDateTime(race.start_at, zone)}
        </Fact>
        <Fact icon={GaugeIcon} label={t("race.points")}>
          {formatCount(race.control_points.length)}
        </Fact>
        <Fact icon={TableIcon} label={t("race.field")}>
          {runners === undefined ? (
            <Skeleton className="mt-1 h-4 w-32" />
          ) : (
            t("race.fieldValue", {
              runners: formatCount(runners),
              finishers: formatCount(finishers),
            })
          )}
        </Fact>
      </dl>
      {race.is_coherent === false ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>{t("race.incoherent")}</AlertDescription>
        </Alert>
      ) : null}
    </header>
  );
}

function Fact({
  icon: Icon,
  label,
  children,
  className,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-card px-4 py-3", className)}>
      <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="mt-1 font-medium">{children}</dd>
    </div>
  );
}

function RaceNotFound() {
  const { t } = useTranslation("races");
  return (
    <div className="rounded-xl border border-dashed bg-card">
      <EmptyState
        icon={MapPinnedIcon}
        tone="muted"
        headingLevel={2}
        title={t("race.notFoundTitle")}
        description={t("race.notFoundBody")}
        action={
          <Button asChild variant="outline">
            <Link to="/races">{t("race.backToRaces")}</Link>
          </Button>
        }
      />
    </div>
  );
}

function RacePageSkeleton() {
  return (
    <div className="space-y-6">
      <LoadingAnnouncement />
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-3 w-56" />
        <Skeleton className="h-8 w-72 max-w-full" />
      </div>
      <Skeleton className="h-[4.5rem] w-full rounded-xl" />
      <Skeleton className="h-11 w-96 max-w-full" />
      <TableSkeleton />
    </div>
  );
}
