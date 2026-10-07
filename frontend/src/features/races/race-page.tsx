import { getRouteApi, Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PlaceholderPage } from "@/components/placeholder-page";

import { RACE_TABS } from "./tabs";

const route = getRouteApi("/_app/races/$raceId");

export function RacePage() {
  const { t } = useTranslation("pages");
  const { raceId } = route.useParams();
  const { tab = "results" } = route.useSearch();

  return (
    <PlaceholderPage title={t("race.title", { id: raceId })} description={t("race.description")}>
      <nav aria-label={t("race.tabs.label")} className="overflow-x-auto border-b">
        <ul className="flex gap-1">
          {RACE_TABS.map((value) => (
            <li key={value}>
              <Link
                to="/races/$raceId"
                params={{ raceId }}
                search={{ tab: value }}
                aria-current={tab === value ? "page" : undefined}
                className="flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
              >
                {t(`race.tabs.${value}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </PlaceholderPage>
  );
}
