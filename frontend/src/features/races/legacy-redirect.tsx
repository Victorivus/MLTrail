import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { MapPinnedIcon } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api/errors";
import { useDocumentTitle } from "@/lib/use-document-title";

import { useRaceLookup } from "./api";

const route = getRouteApi("/_app/race_results");

/** Resolves an old Streamlit link (`/race_results?event=&year=&race=`) and replaces it with `/races/:raceId`. */
export function LegacyRaceRedirect() {
  const { t } = useTranslation("races");
  const { event, year, race } = route.useSearch();
  const complete = Boolean(event && year && race);
  const lookup = useRaceLookup(event ?? "", year ?? 0, race ?? "", complete);
  const navigate = useNavigate();
  useDocumentTitle(t("legacy.finding"));

  const raceId = lookup.data?.race_id;
  useEffect(() => {
    if (raceId !== undefined) {
      void navigate({ to: "/races/$raceId", params: { raceId: String(raceId) }, replace: true });
    }
  }, [raceId, navigate]);

  const notFound = !complete || (isApiError(lookup.error) && lookup.error.status === 404);
  if (notFound) {
    return (
      <div className="rounded-xl border border-dashed bg-card">
        <EmptyState
          icon={MapPinnedIcon}
          tone="muted"
          headingLevel={2}
          title={t("legacy.notFoundTitle")}
          description={
            complete ? t("legacy.notFoundBody", { event, year, race }) : t("legacy.badLinkBody")
          }
          action={
            <Button asChild variant="outline">
              <Link to="/races">{t("legacy.browse")}</Link>
            </Button>
          }
        />
      </div>
    );
  }
  if (lookup.isError) {
    return (
      <ErrorState
        error={lookup.error}
        onRetry={() => void lookup.refetch()}
        retrying={lookup.isFetching}
      />
    );
  }
  return (
    <p role="status" className="py-16 text-center text-sm text-muted-foreground">
      {t("legacy.finding")}
    </p>
  );
}
