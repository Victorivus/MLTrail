import { CheckIcon, FlagIcon, MapPinOffIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import type { PickerEvent } from "@/lib/api/schema";
import { formatDistance, formatElevation } from "@/lib/format";
import { cn } from "@/lib/utils";

import { isPredictable } from "../lib/events";

/**
 * The races of the event's latest edition as a radio group of cards: one choice,
 * arrow keys move between them. Races without a course profile are disabled.
 */
export function RaceCards({
  event,
  latestYear,
  selectedId,
  onSelect,
  onYear,
}: {
  event: PickerEvent;
  latestYear: number;
  selectedId: number | undefined;
  onSelect: (raceId: number) => void;
  onYear: (year: number) => void;
}) {
  const { t } = useTranslation("prediction");
  const yearId = useId();
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">{t("race.label", { event: event.name })}</legend>
      {event.years.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
          <label htmlFor={yearId}>{t("race.editionLabel")}</label>
          <select
            id={yearId}
            value={event.year}
            onChange={(e) => onYear(Number(e.target.value))}
            className="num h-9 rounded-md border border-input bg-card px-2 text-base text-foreground shadow-xs focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none sm:text-sm"
          >
            {event.years.map((year) => (
              <option key={year} value={year}>
                {year === latestYear ? t("race.latestOption", { year }) : year}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted-foreground">
          {t("race.edition", { year: event.year })}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {event.races.map((race) => {
          const predictable = isPredictable(race);
          const selected = race.id === selectedId;
          return (
            <label
              key={race.id}
              className={cn(
                "group relative flex min-h-28 flex-col gap-3 rounded-xl border bg-card p-4 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] transition-[border-color,box-shadow,background-color]",
                predictable
                  ? "cursor-pointer hover:border-primary/40 has-focus-visible:ring-3 has-focus-visible:ring-ring/30"
                  : "cursor-not-allowed bg-muted/50 text-muted-foreground",
                selected && "border-primary bg-primary-soft/60 ring-1 ring-primary",
              )}
            >
              <input
                type="radio"
                name={`race-${event.code}`}
                value={race.id}
                checked={selected}
                disabled={!predictable}
                onChange={() => onSelect(race.id)}
                className="sr-only"
              />
              <span className="flex items-start justify-between gap-3">
                <span className="font-display text-lg leading-tight font-bold tracking-tight">
                  {race.name}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-card",
                    !predictable && "opacity-50",
                  )}
                >
                  {selected ? <CheckIcon className="size-3.5" /> : null}
                </span>
              </span>
              <span className="num flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span>{formatDistance(race.distance_km)}</span>
                <span>{t("race.gain", { value: formatElevation(race.elevation_gain_m) })}</span>
              </span>
              <span className="mt-auto flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                {predictable ? (
                  <>
                    <FlagIcon className="size-3.5" aria-hidden />
                    <span className="num">
                      {t("race.checkpoints", { count: race.control_points })}
                    </span>
                  </>
                ) : (
                  <>
                    <MapPinOffIcon className="size-3.5" aria-hidden />
                    <span title={t("race.noCourseHint")}>{t("race.noCourse")}</span>
                  </>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
