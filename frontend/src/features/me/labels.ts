import { useTranslation } from "react-i18next";

import type { EventOut } from "@/lib/api/schema";
import { formatDate, formatDistance, formatElevation } from "@/lib/format";

interface Named {
  name: string | null;
  surname: string | null;
}

/** "Victor GARCIA", as results sheets print it (given name, then surname). */
export function runnerName({ name, surname }: Named): string {
  return [name, surname].filter(Boolean).join(" ") || "—";
}

/** "UTMB Mont-Blanc 2024". */
export function useEventLabel() {
  const { t } = useTranslation("me");
  return (event: Pick<EventOut, "name" | "year">) =>
    t("eventYear", { event: event.name, year: event.year });
}

interface RaceFacts {
  race_start_at: string | null;
  distance_km: number | null;
  elevation_gain_m: number | null;
}

/** ["30 Aug 2024", "101 km", "+6,100 m"], skipping what the race doesn't have. */
export function raceFacts(
  race: RaceFacts,
  { withDate = false }: { withDate?: boolean } = {},
): string[] {
  const facts: string[] = [];
  if (withDate && race.race_start_at) facts.push(formatDate(race.race_start_at));
  if (race.distance_km !== null) {
    facts.push(formatDistance(race.distance_km, { fractionDigits: 0 }));
  }
  if (race.elevation_gain_m !== null) {
    facts.push(formatElevation(race.elevation_gain_m, { signed: true }));
  }
  return facts;
}
