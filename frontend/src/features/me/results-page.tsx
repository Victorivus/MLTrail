import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page-header";
import { useDocumentTitle } from "@/lib/use-document-title";

import { useMyResults } from "./api";
import { ClaimedResults } from "./components/claimed-results";
import { ResultSearch } from "./components/result-search";
import { TrainingGuide } from "./components/training-guide";
import { useDebouncedValue } from "./use-debounced-value";

/** Spec 06: search as you type, debounced 250 ms. */
export const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_MIN_TRAINING_RESULTS = 3;

export function MyResultsPage() {
  const { t } = useTranslation("me");
  useDocumentTitle(t("results.title"));
  const { q = "" } = useSearch({ from: "/_app/me/results" });
  const navigate = useNavigate({ from: "/me/results" });
  const [value, setValue] = useState(q);
  const term = useDebouncedValue(value, SEARCH_DEBOUNCE_MS);
  const results = useMyResults();

  // The searched term lives in the URL (?q=), so it survives reloads and can be shared.
  useEffect(() => {
    const next = term.trim() || undefined;
    if (next === (q || undefined)) return;
    void navigate({ search: { q: next }, replace: true });
  }, [term, q, navigate]);

  const claimedIds = useMemo(
    () => new Set(results.data?.items.map((item) => item.result_id)),
    [results.data],
  );

  return (
    <div className="space-y-8">
      <PageHeader title={t("results.title")} description={t("results.description")} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <ResultSearch value={value} onChange={setValue} term={term} claimedIds={claimedIds} />
        <div className="space-y-6">
          <ClaimedResults />
          <TrainingGuide min={results.data?.min_training_results ?? DEFAULT_MIN_TRAINING_RESULTS} />
        </div>
      </div>
    </div>
  );
}
