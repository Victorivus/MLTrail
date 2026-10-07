import { createFileRoute } from "@tanstack/react-router";

import { RacesPage } from "@/features/races/races-page";
import { validateRacesSearch } from "@/features/races/search";

export const Route = createFileRoute("/_app/races/")({
  validateSearch: validateRacesSearch,
  component: RacesPage,
});
