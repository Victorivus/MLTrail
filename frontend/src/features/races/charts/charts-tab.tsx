import { ChartNoAxesCombinedIcon, PlusIcon, UserIcon, XIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RaceDetail, RaceResults } from "@/lib/api/schema";
import { formatDuration } from "@/lib/format";
import { useTheme } from "@/lib/theme/theme";

import { useMyResultIds, useRaceResults, useRaceStats } from "../api";
import { Segmented } from "../components/controls";
import { ChartTabSkeleton, Loaded } from "../components/loaded";
import { useRaceSearch } from "../hooks";
import { fieldPoints, type FieldPoint } from "../lib/field";
import { bothLoaded } from "../lib/loadable";
import { filterRows, runnerName, type RunnerRow } from "../lib/rows";
import { orderedPoints, useRunnerRows } from "../results/use-results-model";
import { CHART_SCALES, MAX_SELECTED, toggleId, type ChartScale } from "../search";
import { RUNNER_DASHARRAYS, runnerColor } from "./chart-theme";
import { FieldChart } from "./field-chart";
import type { ChartLine } from "./types";

export function ChartsTab({ race }: { race: RaceDetail }) {
  const results = useRaceResults(race.id);
  const stats = useRaceStats(race.id);
  return (
    <Loaded query={bothLoaded(stats, results)} skeleton={<ChartTabSkeleton />}>
      {([data, payload]) => (
        <ChartsView
          race={race}
          results={payload}
          field={fieldPoints(orderedPoints(race, payload.control_point_ids), data)}
          finishers={data.finishers}
        />
      )}
    </Loaded>
  );
}

/** Elapsed time of each selected runner at every control point, as chart lines. */
function runnerLines(
  results: RaceResults,
  rows: readonly RunnerRow[],
  selected: readonly number[],
  points: RaceDetail["control_points"],
): ChartLine[] {
  return selected.flatMap((id, index) => {
    const row = rows.find((r) => r.id === id);
    if (!row) return [];
    return [
      {
        key: `runner-${id}`,
        label: runnerName(row) || row.bib,
        kind: "runner" as const,
        index,
        data: points.flatMap((point, k) =>
          point.distance_km === null
            ? []
            : [
                [point.distance_km, results.splits[k]?.[row.index] ?? null] as [
                  number,
                  number | null,
                ],
              ],
        ),
      },
    ];
  });
}

function ChartsView({
  race,
  results,
  field,
  finishers,
}: {
  race: RaceDetail;
  results: RaceResults;
  field: FieldPoint[];
  finishers: number;
}) {
  const { t } = useTranslation("races");
  const { search, setSearch } = useRaceSearch();
  const rows = useRunnerRows(results);
  const points = useMemo(() => orderedPoints(race, results.control_point_ids), [race, results]);
  const selected = useMemo(() => search.sel ?? [], [search.sel]);
  const lines = useMemo(
    () => runnerLines(results, rows, selected, points),
    [results, rows, selected, points],
  );
  const scale = search.scale ?? "elapsed";

  if (field.length < 2) {
    return (
      <div className="rounded-xl border border-dashed bg-card">
        <EmptyState
          icon={ChartNoAxesCombinedIcon}
          tone="muted"
          headingLevel={2}
          title={t("charts.noStatsTitle")}
          description={t("charts.noStatsBody")}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <RunnerPicker
        rows={rows}
        selected={selected}
        onToggle={(id) => void setSearch((previous) => ({ sel: toggleId(previous.sel, id) }))}
        raceId={race.id}
      />
      <FieldChart
        title={t("charts.title")}
        description={t("charts.description")}
        field={field}
        finishers={finishers}
        lines={lines}
        scale={scale}
        actions={
          <Segmented<ChartScale>
            label={t("charts.scaleLabel")}
            hideLabel
            value={scale}
            options={CHART_SCALES.map((value) => ({
              value,
              label: value === "gap" ? t("charts.scaleGap") : t("charts.scaleElapsed"),
            }))}
            onChange={(value) => void setSearch({ scale: value === "elapsed" ? undefined : value })}
          />
        }
      />
      {lines.length > 0 ? (
        <ul className="sr-only">
          {lines.map((line) => {
            const last = [...line.data].reverse().find(([, value]) => value !== null);
            const point = last ? points.find((p) => p.distance_km === last[0]) : undefined;
            return last ? (
              <li key={line.key}>
                {t("charts.summaryRunner", {
                  name: line.label,
                  time: formatDuration(last[1]),
                  point: point?.name ?? point?.code ?? "",
                })}
              </li>
            ) : null;
          })}
        </ul>
      ) : null}
    </div>
  );
}

function RunnerPicker({
  rows,
  selected,
  onToggle,
  raceId,
}: {
  rows: RunnerRow[];
  selected: readonly number[];
  onToggle: (id: number) => void;
  raceId: number;
}) {
  const { t } = useTranslation("races");
  const { resolved } = useTheme();
  const ownIds = useMyResultIds(raceId);
  const [query, setQuery] = useState("");
  const inputId = useId();
  const full = selected.length >= MAX_SELECTED;
  const matches = useMemo(
    () =>
      query.trim().length >= 2
        ? filterRows(rows, { query })
            .filter((row) => !selected.includes(row.id))
            .slice(0, 6)
        : [],
    [rows, query, selected],
  );
  const own = rows.find((row) => ownIds.has(row.id));

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className="rounded-xl border bg-card p-4 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:p-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 id={`${inputId}-title`} className="text-sm font-semibold">
              {t("charts.selected")}
            </h2>
            <p className="text-[0.8125rem] text-muted-foreground">
              {t("charts.selectedHint", { max: MAX_SELECTED })}
            </p>
          </div>
          {selected.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {selected.map((id, index) => {
                const row = rows.find((r) => r.id === id);
                if (!row) return null;
                const name = runnerName(row) || row.bib;
                return (
                  <li
                    key={id}
                    className="num flex items-center gap-2 rounded-full border bg-subtle py-1 pr-1 pl-2.5 text-[0.8125rem]"
                  >
                    <svg width="22" height="10" aria-hidden>
                      <line
                        x1="0"
                        y1="5"
                        x2="22"
                        y2="5"
                        strokeWidth="2.5"
                        stroke={runnerColor(resolved, index)}
                        strokeDasharray={RUNNER_DASHARRAYS[index]}
                      />
                    </svg>
                    <span className="font-medium">{name}</span>
                    <span className="text-muted-foreground">
                      {row.finishSeconds !== null
                        ? formatDuration(row.finishSeconds)
                        : t(`status.${row.status}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onToggle(id);
                      }}
                      className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={t("charts.remove", { name })}
                    >
                      <XIcon className="size-3.5" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <div className="w-full space-y-2 lg:w-80">
          <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
            {t("charts.addRunner")}
          </label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              type="search"
              value={query}
              disabled={full}
              autoComplete="off"
              placeholder={t("charts.addRunnerPlaceholder")}
              aria-describedby={full ? `${inputId}-full` : undefined}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              className="h-9"
            />
            {own && !selected.includes(own.id) ? (
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                disabled={full}
                onClick={() => {
                  onToggle(own.id);
                }}
              >
                <UserIcon aria-hidden />
                {t("charts.addMine")}
              </Button>
            ) : null}
          </div>
          {full ? (
            <p id={`${inputId}-full`} className="text-xs text-muted-foreground">
              {t("charts.full", { max: MAX_SELECTED })}
            </p>
          ) : null}
          {query.trim().length >= 2 && !full ? (
            matches.length > 0 ? (
              <ul className="divide-y rounded-md border" aria-label={t("charts.addRunner")}>
                {matches.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onToggle(row.id);
                        setQuery("");
                      }}
                      className="num flex w-full items-center gap-2 px-3 py-2 text-left text-[0.8125rem] hover:bg-accent"
                    >
                      <PlusIcon className="size-3.5 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{row.surname}</span> {row.name}
                      </span>
                      <span className="text-muted-foreground">#{row.bib}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground" role="status">
                {t("charts.noMatches")}
              </p>
            )
          ) : null}
        </div>
      </div>
    </section>
  );
}
