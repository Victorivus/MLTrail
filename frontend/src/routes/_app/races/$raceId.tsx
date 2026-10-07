import { createFileRoute } from "@tanstack/react-router";

import { RacePage } from "@/features/races/race-page";
import { parseRaceTab, type RaceTab } from "@/features/races/tabs";

interface RaceSearch {
  tab?: RaceTab | undefined;
}

export const Route = createFileRoute("/_app/races/$raceId")({
  validateSearch: (search: Record<string, unknown>): RaceSearch => ({
    tab: parseRaceTab(search.tab),
  }),
  component: RacePage,
});
