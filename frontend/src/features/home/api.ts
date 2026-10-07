/**
 * Home's own reads. The courses list is owned by the courses feature; Home
 * only shows the latest few under its own key, always refetched on mount so
 * it reflects uploads made elsewhere.
 */
import { useQuery } from "@tanstack/react-query";

import { unwrap } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";

export const homeKeys = {
  courses: ["home", "courses"] as const,
};

/** Most recently updated first. */
export function useRecentCourses(limit: number) {
  const api = useApi();
  return useQuery({
    queryKey: homeKeys.courses,
    queryFn: async () => (await unwrap(api.GET("/api/courses"))).items,
    select: (items) =>
      items.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, limit),
    staleTime: 0,
  });
}
