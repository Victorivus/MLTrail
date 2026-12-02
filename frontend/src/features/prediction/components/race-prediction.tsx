import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/ui/skeleton";
import { useRace } from "@/features/races/api";
import { Loaded } from "@/features/races/components/loaded";
import { PredictTab } from "@/features/races/predict/predict-tab";

/**
 * The race page's prediction (total, splits table, field chart, and the "train your
 * model" call to action when there is no usable model), for the picked race.
 */
export function RacePrediction({ raceId, raceName }: { raceId: number; raceName: string }) {
  const { t } = useTranslation("prediction");
  const race = useRace(raceId);
  const heading = useRef<HTMLHeadingElement>(null);

  // The result appears below the fold on a phone: take focus (and the screen) there.
  useEffect(() => {
    heading.current?.focus();
  }, [raceId]);

  return (
    <section aria-labelledby="prediction-result" className="space-y-4">
      <h2
        id="prediction-result"
        ref={heading}
        tabIndex={-1}
        className="scroll-mt-20 font-display text-2xl font-bold tracking-tight outline-none"
      >
        {t("result.heading", { race: raceName })}
      </h2>
      <Loaded
        query={race}
        skeleton={
          <div className="space-y-4" aria-hidden>
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-96 w-full rounded-xl" />
          </div>
        }
      >
        {(data) => <PredictTab race={data} />}
      </Loaded>
    </section>
  );
}
