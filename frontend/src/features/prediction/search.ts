/**
 * The prediction page's URL state: the source (a race or a GPX) and the picked
 * event and race, so a pick survives a reload and can be shared. Kept free of
 * heavy imports: the route file loads this eagerly.
 */

export interface PredictionSearch {
  /** Absent means "pick a race", the default. */
  tab?: "gpx" | undefined;
  /** Event code: stable across years, unlike the event id. */
  event?: string | undefined;
  race?: number | undefined;
  /** An older edition of the event; absent means the latest. */
  year?: number | undefined;
}

export function validatePredictionSearch(search: Record<string, unknown>): PredictionSearch {
  // Search params arrive JSON-parsed: an all-digit code may be a number.
  const code = typeof search.event === "number" ? String(search.event) : search.event;
  const event = typeof code === "string" ? code.slice(0, 100) : undefined;
  const race = typeof search.race === "string" ? Number(search.race) : search.race;
  const year = typeof search.year === "string" ? Number(search.year) : search.year;
  return {
    tab: search.tab === "gpx" ? "gpx" : undefined,
    event: event === "" ? undefined : event,
    race: typeof race === "number" && Number.isSafeInteger(race) && race > 0 ? race : undefined,
    year:
      typeof year === "number" && Number.isInteger(year) && year >= 1900 && year <= 2100
        ? year
        : undefined,
  };
}
