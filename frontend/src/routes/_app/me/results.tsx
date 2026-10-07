import { createFileRoute } from "@tanstack/react-router";

import { MyResultsPage } from "@/features/me/results-page";

interface MyResultsSearch {
  /** The name being searched, so a search can be reloaded or linked to (Home's quick search). */
  q?: string | undefined;
}

export const Route = createFileRoute("/_app/me/results")({
  validateSearch: (search: Record<string, unknown>): MyResultsSearch => {
    // The router parses `?q=1234` as a number; a bib-like query is still text.
    const q = typeof search.q === "number" ? String(search.q) : search.q;
    return { q: typeof q === "string" && q.trim() !== "" ? q.slice(0, 100) : undefined };
  },
  component: MyResultsPage,
});
