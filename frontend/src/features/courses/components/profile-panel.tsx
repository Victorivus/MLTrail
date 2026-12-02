import { MountainSnowIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDistance, formatElevation } from "@/lib/format";

import { useEditor } from "../editor/context";
import { elevationRange } from "../lib/profile-geometry";
import { checkNewSplit } from "../lib/splits";
import { useVizColors } from "../lib/viz-colors";
import { GradeLegend } from "./grade-legend";
import { ProfileOverlay, type DragState } from "./profile-overlay";
import { SplitChips, SplitToolbar } from "./split-toolbar";

const ProfileChart = lazy(() => import("./profile-chart"));

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/** The profile card: split tools, the chart with its overlay, legends and the split chips. */
export function ProfilePanel() {
  const { t } = useTranslation("courses");
  const editor = useEditor();
  const { colors, theme } = useVizColors();
  const { splits, dispatch, totalKm, elevation, altElevation, course, source } = editor;
  const [drag, setDrag] = useState<DragState | null>(null);
  const [message, setMessage] = useState("");
  const summaryId = useId();

  const announce = useCallback((text: string) => {
    setMessage(text);
  }, []);

  // Undo/redo from the keyboard anywhere on the page, except while typing.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || isEditable(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        dispatch({ type: "undo" });
        announce(t("tools.undone"));
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        dispatch({ type: "redo" });
        announce(t("tools.redone"));
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [dispatch, announce, t]);

  const edges = useMemo(() => {
    const shown = splits.present.map((km, i) => (drag?.index === i ? drag.km : km));
    return [0, ...shown, totalKm];
  }, [splits.present, drag, totalKm]);

  const yRange = useMemo(
    () => elevationRange([elevation, altElevation]),
    [elevation, altElevation],
  );
  const [lowest, highest] = useMemo(() => {
    if (!elevation || elevation.length === 0) return [null, null];
    return [Math.min(...elevation), Math.max(...elevation)];
  }, [elevation]);

  const fmtKm = (km: number) => formatDistance(km, { fractionDigits: 2 });

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle>{t("profile.title")}</CardTitle>
        <CardDescription>{t("profile.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <SplitToolbar announce={announce} />

        {elevation ? (
          <div className="relative -mx-2 h-64 sm:mx-0 sm:h-72">
            <p id={summaryId} className="sr-only">
              {t("profile.summary", {
                distance: formatDistance(totalKm),
                lowest: formatElevation(lowest),
                highest: formatElevation(highest),
                count: splits.present.length + 1,
              })}
            </p>
            <Suspense
              fallback={
                <div className="absolute inset-0 pt-[30px] pr-4 pb-11 pl-[60px]">
                  <Skeleton className="size-full" />
                </div>
              }
            >
              <ProfileChart
                dist={course.profile.dist_km}
                elevation={elevation}
                altElevation={altElevation}
                edges={edges}
                totalKm={totalKm}
                yRange={yRange}
                colors={colors}
                theme={theme}
              />
            </Suspense>
            <ProfileOverlay
              label={t("profile.chartLabel")}
              describedBy={summaryId}
              dist={course.profile.dist_km}
              elevation={elevation}
              grades={editor.grades}
              runs={editor.runs}
              totalKm={totalKm}
              splits={splits.present}
              edges={edges}
              yRange={yRange}
              waypoints={course.waypoints}
              colors={colors}
              hover={editor.hover}
              drag={drag}
              onDrag={setDrag}
              onAdd={(km) => {
                const check = checkNewSplit(splits.present, km, totalKm);
                if (check === "ok") {
                  dispatch({ type: "add", km });
                  announce(t("tools.added", { km: fmtKm(km) }));
                } else {
                  announce(
                    check === "tooMany" ? t("tools.errors.tooMany") : t("tools.errors.tooClose"),
                  );
                }
              }}
              onMove={(index, km) => {
                dispatch({ type: "move", index, km });
                announce(t("tools.moved", { km: fmtKm(km) }));
              }}
              onRemove={(index) => {
                const km = splits.present[index];
                dispatch({ type: "remove", index });
                if (km !== undefined) announce(t("tools.removed", { km: fmtKm(km) }));
              }}
            />
          </div>
        ) : (
          <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 text-center text-sm text-muted-foreground">
            <MountainSnowIcon className="size-6" aria-hidden strokeWidth={1.75} />
            <p className="max-w-sm">{t("profile.noElevation")}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.75rem] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="flex h-2.5 w-5 overflow-hidden rounded-sm" aria-hidden>
                <span className="flex-1" style={{ background: colors.segA, opacity: 0.75 }} />
                <span className="flex-1" style={{ background: colors.segB, opacity: 0.75 }} />
              </span>
              {t("profile.legend.segments")}
            </span>
            {altElevation ? (
              <span className="flex items-center gap-1.5">
                <svg width="20" height="4" aria-hidden>
                  <line
                    x1="0"
                    y1="2"
                    x2="20"
                    y2="2"
                    stroke={colors.lineAlt}
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                </svg>
                {t("profile.legend.alt", {
                  source: source === "dem" ? t("elevation.gpx") : t("elevation.dem"),
                })}
              </span>
            ) : null}
          </div>
          <GradeLegend />
        </div>

        <SplitChips announce={announce} />
        <p className="sr-only" aria-live="polite">
          {message}
        </p>
      </CardContent>
    </Card>
  );
}
