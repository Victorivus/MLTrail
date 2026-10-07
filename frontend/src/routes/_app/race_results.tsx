import { createFileRoute } from "@tanstack/react-router";

import { LegacyRaceRedirect } from "@/features/races/legacy-redirect";
import { validateLegacySearch } from "@/features/races/search";

/** Old Streamlit deep links (`/race_results?event=&year=&race=`) → `/races/:raceId`. */
export const Route = createFileRoute("/_app/race_results")({
  validateSearch: validateLegacySearch,
  component: LegacyRaceRedirect,
});
