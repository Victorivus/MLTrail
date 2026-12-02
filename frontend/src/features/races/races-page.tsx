import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CalendarIcon,
  ChevronDownIcon,
  MountainIcon,
  SearchIcon,
  SearchXIcon,
  TriangleAlertIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useApi } from "@/lib/api/context";
import type { EventSummary, RaceSummary } from "@/lib/api/schema";
import { formatCount, formatDistance, formatElevation, formatZonedDateTime } from "@/lib/format";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";

import { eventQueryOptions, useEvent, useEventYears, useEvents } from "./api";
import { NativeSelect } from "./components/controls";
import { useUrlText } from "./hooks";
import { countryName } from "./lib/country";

const route = getRouteApi("/_app/races/");

export function RacesPage() {
  const { t } = useTranslation("races");
  useDocumentTitle(t("list.title"));
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const commitQuery = useCallback(
    (q: string | undefined) =>
      void navigate({ search: (previous) => ({ ...previous, q }), replace: true }),
    [navigate],
  );
  const [text, setText] = useUrlText(search.q, commitQuery, 300);

  const events = useEvents(search.q ?? "", search.year);
  const years = useEventYears();
  const yearItems = years.data ?? [];
  // A year from the URL stays selectable even if it has no events (yet).
  const yearMissing =
    search.year !== undefined && !yearItems.some((item) => item.year === search.year);
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Boolean(search.q ?? search.year);
  const searchId = useId();
  const yearId = useId();

  function clearFilters() {
    setText("");
    void navigate({ search: {}, replace: true });
  }

  return (
    <div className="space-y-8">
      <PageHeader title={t("list.title")} description={t("list.description")} />

      <div
        role="search"
        className="flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:flex-row sm:items-end sm:p-4"
      >
        <div className="grid flex-1 gap-1.5">
          <label htmlFor={searchId} className="text-sm font-medium">
            {t("list.searchLabel")}
          </label>
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id={searchId}
              type="search"
              value={text}
              autoComplete="off"
              placeholder={t("list.searchPlaceholder")}
              onChange={(event) => {
                setText(event.target.value);
              }}
              className="pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
            />
            {text ? (
              <button
                type="button"
                onClick={() => {
                  setText("");
                }}
                className="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={t("list.clearSearch")}
              >
                <XIcon className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
        <div className="grid gap-1.5 sm:w-40">
          <label htmlFor={yearId} className="text-sm font-medium">
            {t("list.yearLabel")}
          </label>
          <NativeSelect
            id={yearId}
            value={search.year ? String(search.year) : ""}
            onChange={(event) => {
              const year = event.target.value ? Number(event.target.value) : undefined;
              void navigate({ search: (previous) => ({ ...previous, year }), replace: true });
            }}
            className="[&_select]:h-10"
          >
            <option value="">{t("list.allYears")}</option>
            {yearMissing ? <option value={search.year}>{search.year}</option> : null}
            {yearItems.map((item) => (
              <option key={item.year} value={item.year}>
                {t("list.yearOption", { year: item.year, count: item.events })}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {events.isPending ? (
        <EventListSkeleton />
      ) : events.isError && items.length === 0 ? (
        <Card>
          <ErrorState
            error={events.error}
            onRetry={() => void events.refetch()}
            retrying={events.isFetching}
          />
        </Card>
      ) : items.length === 0 ? (
        <Card className="border-dashed">
          <EmptyState
            icon={SearchXIcon}
            tone="muted"
            headingLevel={2}
            title={t("list.emptyTitle")}
            description={
              search.q
                ? t("list.emptyQuery", { q: search.q })
                : search.year
                  ? t("list.emptyYear", { year: search.year })
                  : t("list.emptyNoData")
            }
            action={
              filtered ? (
                <Button variant="outline" onClick={clearFilters}>
                  {t("list.clearFilters")}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <section aria-labelledby={`${searchId}-count`} className="space-y-3">
          <p
            id={`${searchId}-count`}
            className="num text-sm text-muted-foreground"
            aria-live="polite"
          >
            {events.hasNextPage
              ? t("list.countMore", { count: items.length })
              : t("list.count", { count: items.length })}
          </p>
          <ul
            className={cn(
              "divide-y overflow-hidden rounded-xl border bg-card shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] transition-opacity",
              events.isPlaceholderData && "opacity-60",
            )}
          >
            {items.map((event) => (
              <EventRow key={event.id} event={event} defaultOpen={items.length === 1} />
            ))}
          </ul>
          {events.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={() => void events.fetchNextPage()}
                disabled={events.isFetchingNextPage}
              >
                {events.isFetchingNextPage ? t("list.loadingMore") : t("list.loadMore")}
              </Button>
            </div>
          ) : null}
          {events.isFetchNextPageError ? (
            <ErrorState error={events.error} compact onRetry={() => void events.fetchNextPage()} />
          ) : null}
        </section>
      )}
    </div>
  );
}

function EventRow({ event, defaultOpen }: { event: EventSummary; defaultOpen: boolean }) {
  const { t } = useTranslation("races");
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  const queryClient = useQueryClient();
  const api = useApi();
  const panelId = useId();
  const country = countryName(event.country);

  const prefetch = () => {
    queryClient.query(eventQueryOptions(api, event.id)).catch(() => undefined);
  };

  return (
    <li>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setToggled(!open);
          }}
          onPointerEnter={prefetch}
          onFocus={prefetch}
          className="group flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-subtle sm:px-5"
        >
          <span className="num flex size-12 shrink-0 flex-col items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground">
            <span className="text-[0.9375rem] leading-none font-semibold">{event.year}</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.9375rem] font-semibold tracking-tight">
              {event.name}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-muted-foreground">
              {country ? <span>{country}</span> : null}
              {country ? <span aria-hidden>·</span> : null}
              <span className="num">{t("list.racesCount", { count: event.race_count })}</span>
            </span>
          </span>
          <span className="sr-only">{open ? t("list.hideRaces") : t("list.showRaces")}</span>
          <ChevronDownIcon
            className={cn(
              "size-5 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
      </h2>
      <div id={panelId} hidden={!open} className="border-t bg-subtle/60 px-4 py-4 sm:px-5">
        {open ? <EventRaces eventId={event.id} eventName={`${event.name} ${event.year}`} /> : null}
      </div>
    </li>
  );
}

function EventRaces({ eventId, eventName }: { eventId: number; eventName: string }) {
  const { t } = useTranslation("races");
  const event = useEvent(eventId);

  if (event.isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
        <LoadingAnnouncement />
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-28 rounded-lg" />
        ))}
      </div>
    );
  }
  if (event.isError) {
    return (
      <ErrorState
        error={event.error}
        compact
        onRetry={() => void event.refetch()}
        retrying={event.isFetching}
      />
    );
  }
  if (event.data.races.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("list.noRaces")}</p>;
  }
  return (
    <ul
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      aria-label={t("list.racesOf", { event: eventName })}
    >
      {event.data.races.map((race) => (
        <li key={race.id}>
          <RaceTile race={race} />
        </li>
      ))}
    </ul>
  );
}

function RaceTile({ race }: { race: RaceSummary }) {
  const { t } = useTranslation("races");
  const hintId = useId();
  const unreliable = race.is_coherent === false;
  return (
    <Link
      to="/races/$raceId"
      params={{ raceId: String(race.id) }}
      preload="intent"
      aria-label={t("list.openRace", { race: race.name })}
      aria-describedby={unreliable ? hintId : undefined}
      className="group flex h-full flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-sm"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="font-semibold tracking-tight">{race.name}</span>
        <ArrowRightIcon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
          aria-hidden
        />
      </span>
      <span className="num flex flex-wrap gap-x-3 gap-y-1 text-[0.8125rem] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <MountainIcon className="size-3.5" aria-hidden />
          {formatDistance(race.distance_km)} ·{" "}
          {formatElevation(race.elevation_gain_m, { signed: true })}
        </span>
        {race.start_at ? (
          <span className="inline-flex items-center gap-1">
            <CalendarIcon className="size-3.5" aria-hidden />
            {formatZonedDateTime(race.start_at, race.time_zone ?? "UTC", { time: false })}
          </span>
        ) : null}
      </span>
      {unreliable ? (
        <span className="flex">
          <Badge variant="accent" title={t("list.unreliableHint")}>
            <TriangleAlertIcon aria-hidden />
            {t("list.unreliable")}
          </Badge>
          <span id={hintId} className="sr-only">
            {t("list.unreliable")}. {t("list.unreliableHint")}
          </span>
        </span>
      ) : null}
      <span className="mt-auto">
        {race.runners > 0 ? (
          <span className="num inline-flex items-center gap-1.5 text-[0.8125rem]">
            <UsersIcon className="size-3.5 text-muted-foreground" aria-hidden />
            {t("list.runners", {
              runners: formatCount(race.runners),
              finishers: formatCount(race.finishers),
            })}
          </span>
        ) : (
          <Badge variant="muted">{t("list.noResults")}</Badge>
        )}
      </span>
    </Link>
  );
}

function EventListSkeleton() {
  return (
    <div className="space-y-3">
      <LoadingAnnouncement />
      <Skeleton className="h-4 w-24" />
      <ul className="divide-y overflow-hidden rounded-xl border bg-card" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
            <Skeleton className="size-12 rounded-lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="size-5 rounded" />
          </li>
        ))}
      </ul>
    </div>
  );
}
