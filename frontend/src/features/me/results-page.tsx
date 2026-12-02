import "@fontsource-variable/outfit";

import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useCurrentUser } from "@/features/auth/api";
import { useDocumentTitle } from "@/lib/use-document-title";

import { useMyResults } from "./api";
import { AddResultsDialog } from "./components/add-results-dialog";
import { ProfileBand } from "./components/profile-band";
import { ResultsTable } from "./components/results-table";
import { Suggestions } from "./components/suggestions";
import { profileName } from "./profile";
import { useDebouncedValue } from "./use-debounced-value";

/** Spec 06: search as you type, debounced 250 ms. */
export const SEARCH_DEBOUNCE_MS = 250;

export function MyResultsPage() {
  const { t } = useTranslation("me");
  useDocumentTitle(t("results.title"));
  const { q = "" } = useSearch({ from: "/_app/me/results" });
  const navigate = useNavigate({ from: "/me/results" });
  const [value, setValue] = useState(q);
  // A link with ?q= (Home's quick search, a reload) lands in the open search.
  const [adding, setAdding] = useState(q !== "");
  const term = useDebouncedValue(value, SEARCH_DEBOUNCE_MS);
  const results = useMyResults();
  const me = useCurrentUser();

  // The searched term lives in the URL (?q=), so it survives reloads and can be shared.
  useEffect(() => {
    const next = (adding && term.trim()) || undefined;
    if (next === (q || undefined)) return;
    void navigate({ search: { q: next }, replace: true });
  }, [adding, term, q, navigate]);

  const items = useMemo(() => results.data?.items ?? [], [results.data]);
  const claimedIds = useMemo(() => new Set(items.map((item) => item.result_id)), [items]);
  const name = profileName(items) ?? me?.username ?? t("results.title");

  function setOpen(open: boolean) {
    setAdding(open);
    if (!open) setValue("");
  }

  return (
    <div className="space-y-6">
      <ProfileBand name={name} items={items} onAdd={() => setOpen(true)} />
      <Suggestions />
      <ResultsTable onAdd={() => setOpen(true)} />
      <AddResultsDialog
        open={adding}
        onOpenChange={setOpen}
        value={value}
        onChange={setValue}
        term={term}
        claimedIds={claimedIds}
      />
    </div>
  );
}
