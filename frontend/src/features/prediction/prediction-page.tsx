import "@fontsource-variable/outfit";

import { getRouteApi, Link } from "@tanstack/react-router";
import { MountainIcon, UploadIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CoursesPanel } from "@/features/courses/courses-page";
import { useDocumentTitle } from "@/lib/use-document-title";

import { RacePicker } from "./components/race-picker";

const route = getRouteApi("/_app/prediction");

type Source = "race" | "gpx";

const SOURCES: readonly { value: Source; icon: LucideIcon }[] = [
  { value: "race", icon: MountainIcon },
  { value: "gpx", icon: UploadIcon },
];

/** /prediction: predict a race from the catalog, or a course from an uploaded GPX. */
export function PredictionPage() {
  const { t } = useTranslation("prediction");
  useDocumentTitle(t("title"));
  const { tab } = route.useSearch();
  const source: Source = tab ?? "race";

  return (
    <div className="space-y-8">
      <section className="overflow-hidden rounded-2xl bg-linear-to-b from-forest to-forest-2 text-snow">
        <div className="flex flex-col gap-6 px-5 py-8 sm:px-8 sm:py-10">
          <div>
            <h1 className="font-display text-4xl leading-none font-extrabold tracking-tight sm:text-5xl">
              {t("title")}
            </h1>
            <p className="mt-3 max-w-2xl text-[0.9375rem] leading-relaxed text-lichen">
              {t(`description.${source}`)}
            </p>
          </div>
          <nav aria-label={t("source.label")}>
            <ul className="inline-flex max-w-full gap-1 rounded-full bg-forest p-1 ring-1 ring-snow/15">
              {SOURCES.map(({ value, icon: Icon }) => (
                <li key={value}>
                  <Link
                    from="/prediction"
                    to="/prediction"
                    search={(previous) => ({
                      ...previous,
                      tab: value === "gpx" ? "gpx" : undefined,
                    })}
                    resetScroll={false}
                    // Active only for its own source: both share the path.
                    activeOptions={{ exact: true }}
                    aria-current={source === value ? "page" : undefined}
                    className="flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap text-lichen transition-colors hover:text-snow aria-[current=page]:bg-snow aria-[current=page]:text-forest"
                  >
                    <Icon className="size-4" aria-hidden />
                    {t(`source.${value}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </section>

      {source === "gpx" ? <CoursesPanel /> : <RacePicker />}
    </div>
  );
}
