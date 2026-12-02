import { createFileRoute } from "@tanstack/react-router";

import { RacePage } from "@/features/races/race-page";
import { validateRaceSearch } from "@/features/races/search";

export const Route = createFileRoute("/_app/races/$raceId")({
  validateSearch: validateRaceSearch,
  // Starts the race and results requests on hover (preload) and on navigation;
  // the page renders its own skeletons instead of waiting here. Imported
  // lazily so the races data layer stays out of the initial bundle.
  loader: async ({ context, params }) => {
    const raceId = Number(params.raceId);
    if (!Number.isInteger(raceId) || raceId <= 0) return;
    const { prefetchRace } = await import("@/features/races/api");
    prefetchRace(context.queryClient, context.api, raceId);
  },
  component: RacePage,
});
