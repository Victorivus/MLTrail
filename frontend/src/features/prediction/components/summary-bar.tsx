import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon, SparklesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { PickerEvent, PickerRace } from "@/lib/api/schema";
import { formatDistance, formatElevation } from "@/lib/format";

/** The pick so far and the action that runs the prediction. */
export function SummaryBar({
  event,
  race,
  onPredict,
}: {
  event: PickerEvent | undefined;
  race: PickerRace | undefined;
  onPredict: () => void;
}) {
  const { t } = useTranslation("prediction");
  return (
    <div
      role="group"
      aria-label={t("summary.label")}
      className="flex flex-col gap-4 rounded-2xl bg-forest px-5 py-4 text-snow sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      {event && race ? (
        <div className="min-w-0">
          <p className="truncate text-[0.8125rem] text-lichen">
            {event.name} · {event.year}
          </p>
          <p className="font-display text-xl leading-tight font-bold tracking-tight">{race.name}</p>
          <p className="num mt-0.5 flex flex-wrap gap-x-3 text-[0.8125rem] text-lichen">
            <span>{formatDistance(race.distance_km)}</span>
            <span>{t("race.gain", { value: formatElevation(race.elevation_gain_m) })}</span>
            <span>{t("race.checkpoints", { count: race.control_points })}</span>
            <Link
              to="/races/$raceId"
              params={{ raceId: String(race.id) }}
              className="inline-flex items-center gap-0.5 text-snow underline-offset-4 hover:underline"
            >
              {t("summary.openRace")}
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </Link>
          </p>
        </div>
      ) : (
        <p className="text-sm text-lichen">{t("summary.none")}</p>
      )}
      <Button
        type="button"
        size="lg"
        onClick={onPredict}
        disabled={!race}
        className="shrink-0 rounded-full bg-glow text-forest hover:bg-snow"
      >
        <SparklesIcon aria-hidden />
        {t("summary.predict")}
      </Button>
    </div>
  );
}
