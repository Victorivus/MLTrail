/**
 * Data access for the prediction page's race picker. The race detail and the
 * prediction itself come from the races area's hooks.
 */
import { useQuery } from "@tanstack/react-query";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";

export const predictionKeys = {
  events: ["prediction", "events"] as const,
  edition: (code: string, year: number) => ["prediction", "edition", code, year] as const,
};

/** Every event code once, with its latest edition's races. Small enough to search locally. */
export function usePickerEvents() {
  const api = useApi();
  return useQuery({
    queryKey: predictionKeys.events,
    queryFn: ({ signal }) => unwrap(api.GET("/api/events/latest", { signal })),
    // The catalog only changes when races are imported.
    staleTime: 10 * 60_000,
  });
}

/** One older edition of an event, as the picker shows it; off until a year is chosen. */
export function usePickerEdition(code: string | undefined, year: number | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: predictionKeys.edition(code ?? "", year ?? 0),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/events/edition", {
          params: { query: { code: code ?? "", year: year ?? 0 } },
          signal,
        }),
      ),
    enabled: code !== undefined && year !== undefined,
    staleTime: 10 * 60_000,
  });
}
