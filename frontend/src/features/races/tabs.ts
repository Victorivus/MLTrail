/** The race page's views, kept in the URL (`?tab=charts`) so they can be shared and reloaded. */
export const RACE_TABS = ["results", "charts", "objective", "predict"] as const;
export type RaceTab = (typeof RACE_TABS)[number];

export function parseRaceTab(value: unknown): RaceTab | undefined {
  return RACE_TABS.find((tab) => tab === value);
}
