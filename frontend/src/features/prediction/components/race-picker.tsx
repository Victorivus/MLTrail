import { getRouteApi, Link } from "@tanstack/react-router";
import { CalendarSearchIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { LoadingAnnouncement } from "@/components/states/skeletons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { usePickerEdition, usePickerEvents } from "../api";
import { isPredictable } from "../lib/events";
import { EventCombobox } from "./event-combobox";
import { RaceCards } from "./race-cards";
import { RacePrediction } from "./race-prediction";
import { SummaryBar } from "./summary-bar";

const route = getRouteApi("/_app/prediction");

/** Pick a race in three steps: the event, one of its races, then predict. */
export function RacePicker() {
  const { t } = useTranslation("prediction");
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const events = usePickerEvents();
  // The race the user asked to predict. Not in the URL: the prediction runs on request only.
  const [predicted, setPredicted] = useState<number | null>(null);
  const latest = events.data?.items.find((e) => e.code === search.event);
  // Another year only if the event has it; the latest otherwise.
  const year =
    latest && search.year !== latest.year && latest.years.includes(search.year ?? -1)
      ? search.year
      : undefined;
  const edition = usePickerEdition(latest?.code, year);

  if (events.isPending) {
    return (
      <div className="space-y-6" aria-hidden>
        <LoadingAnnouncement />
        <Skeleton className="h-12 w-full max-w-xl rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    );
  }
  if (events.isError) {
    return (
      <div className="rounded-xl border bg-card">
        <ErrorState
          error={events.error}
          onRetry={() => void events.refetch()}
          retrying={events.isFetching}
        />
      </div>
    );
  }
  const items = events.data.items;
  if (items.length === 0) {
    return (
      <div className="rounded-xl border bg-card">
        <EmptyState
          icon={CalendarSearchIcon}
          headingLevel={2}
          title={t("event.empty")}
          action={
            <Button asChild variant="outline">
              <Link to="/prediction" search={{ tab: "gpx" }}>
                {t("source.gpx")}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  // A shared or stale link may name an event or race that isn't (or no longer) on offer.
  const event = year === undefined ? latest : edition.data;
  const race = event?.races.find((r) => r.id === search.race && isPredictable(r));
  // A new pick hides the previous result until it is predicted too.
  const shown = race?.id === predicted ? race : undefined;

  return (
    <ol aria-label={t("steps.label")} className="space-y-10">
      <Step n={1} id="step-event" title={t("steps.event")} done={event !== undefined}>
        <EventCombobox
          events={items}
          selected={event}
          labelledBy="step-event"
          onSelect={(picked) =>
            void navigate({
              search: (previous) => ({
                ...previous,
                event: picked.code,
                race: undefined,
                year: undefined,
              }),
              replace: true,
              resetScroll: false,
            })
          }
        />
      </Step>
      <Step n={2} id="step-race" title={t("steps.race")} done={race !== undefined}>
        {latest && year !== undefined && edition.isError ? (
          <ErrorState
            error={edition.error}
            onRetry={() => void edition.refetch()}
            retrying={edition.isFetching}
          />
        ) : latest && !event ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : event && latest ? (
          <RaceCards
            key={`${event.code}-${event.year}`}
            event={event}
            latestYear={latest.year}
            selectedId={race?.id}
            onYear={(picked) =>
              void navigate({
                search: (previous) => ({
                  ...previous,
                  year: picked === latest.year ? undefined : picked,
                  race: undefined,
                }),
                replace: true,
                resetScroll: false,
              })
            }
            onSelect={(raceId) =>
              void navigate({
                search: (previous) => ({ ...previous, race: raceId }),
                replace: true,
                resetScroll: false,
              })
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t("race.pickEvent")}</p>
        )}
      </Step>
      <Step n={3} id="step-predict" title={t("steps.predict")} done={false}>
        <div className="space-y-8">
          <SummaryBar
            event={event}
            race={race}
            onPredict={() => {
              if (race) setPredicted(race.id);
            }}
          />
          {shown ? <RacePrediction raceId={shown.id} raceName={shown.name} /> : null}
        </div>
      </Step>
    </ol>
  );
}

function Step({
  n,
  id,
  title,
  done,
  children,
}: {
  n: number;
  id: string;
  title: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-x-3 gap-y-3 sm:grid-cols-[2.5rem_1fr] sm:gap-x-4">
      <span
        aria-hidden
        className={cn(
          "num flex size-8 items-center justify-center rounded-full font-display text-sm font-bold sm:size-10 sm:text-base",
          done ? "bg-primary text-primary-foreground" : "bg-forest text-snow",
        )}
      >
        {n}
      </span>
      <h2 id={id} className="self-center font-display text-xl font-bold tracking-tight">
        {title}
      </h2>
      <div className="col-span-2 min-w-0 sm:col-start-2">{children}</div>
    </li>
  );
}
