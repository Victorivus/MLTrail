/**
 * Data access for the prediction page's race picker. The race detail and the
 * prediction itself come from the races area's hooks.
 */
import { useQuery } from "@tanstack/react-query";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";

export const predictionKeys = {
  events: ["prediction", "events"] as const,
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
