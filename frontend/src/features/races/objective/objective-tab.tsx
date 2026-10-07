import "./print.css";

import { DownloadIcon, GaugeIcon, PrinterIcon, TargetIcon } from "lucide-react";
import { useMemo, useState, type SubmitEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form/form-field";
import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ObjectiveOut, RaceDetail } from "@/lib/api/schema";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatPaceClock,
  formatTimeOfDay,
} from "@/lib/format";

import { useObjective, useRaceResults, useRaceStats } from "../api";
import { FieldChart } from "../charts/field-chart";
import type { ChartLine } from "../charts/types";
import { useRaceSearch } from "../hooks";
import { fieldPoints } from "../lib/field";
import { runnerName } from "../lib/rows";
import { raceTimeZone, validateFinishTime, type FinishTimeError } from "../lib/time";
import { downloadText, planCsv, planRows, slug, type PlanRow } from "./objective-plan";

export function ObjectiveTab({ race }: { race: RaceDetail }) {
  const { t } = useTranslation("races");
  const { search, setSearch } = useRaceSearch();
  const goal = search.goal;
  const objective = useObjective(race.id, goal);
  const results = useRaceResults(race.id);
  const [text, setText] = useState(goal ? formatDuration(goal) : "");
  const [error, setError] = useState<FinishTimeError | null>(null);

  const range = useMemo(() => {
    const times = (results.data?.runners.finish_seconds ?? []).filter(
      (value): value is number => value !== null,
    );
    return times.length > 0 ? { fastest: Math.min(...times), slowest: Math.max(...times) } : null;
  }, [results.data]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateFinishTime(text);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setText(formatDuration(result.seconds));
    void setSearch({ goal: result.seconds }, { replace: false });
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-4 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:p-6">
        <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="max-w-xl space-y-1.5">
            <h2 className="text-base font-semibold tracking-tight">{t("objective.title")}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("objective.description")}
            </p>
          </div>
          <form
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-3 sm:flex-row sm:items-start"
          >
            <FormField
              label={t("objective.finishLabel")}
              error={error ? t(`objective.errors.${error}`) : undefined}
              hint={
                range
                  ? t("objective.finishHint", {
                      fastest: formatDuration(range.fastest),
                      slowest: formatDuration(range.slowest),
                    })
                  : t("objective.finishHintNoField")
              }
              className="sm:w-80"
            >
              {(control) => (
                <Input
                  {...control}
                  value={text}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="32:30:00"
                  className="num text-base"
                  onChange={(event) => {
                    setText(event.target.value);
                    if (error) setError(null);
                  }}
                />
              )}
            </FormField>
            <Button type="submit" className="sm:mt-[1.625rem]" disabled={objective.isFetching}>
              <TargetIcon aria-hidden />
              {objective.isFetching ? t("objective.submitting") : t("objective.submit")}
            </Button>
          </form>
        </div>
      </section>

      {goal === undefined ? (
        <div className="rounded-xl border border-dashed bg-card">
          <EmptyState
            icon={GaugeIcon}
            tone="accent"
            headingLevel={2}
            title={t("objective.emptyTitle")}
            description={t("objective.emptyBody")}
          />
        </div>
      ) : objective.isPending ? (
        <div className="space-y-4" aria-hidden>
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      ) : objective.isError ? (
        <div className="rounded-xl border bg-card">
          <ErrorState
            error={objective.error}
            onRetry={() => void objective.refetch()}
            retrying={objective.isFetching}
          />
        </div>
      ) : (
        <ObjectiveResult race={race} plan={objective.data} />
      )}
    </div>
  );
}

function ObjectiveResult({ race, plan }: { race: RaceDetail; plan: ObjectiveOut }) {
  const { t } = useTranslation("races");
  const rows = useMemo(() => planRows(race, plan), [race, plan]);
  const stats = useRaceStats(race.id);
  const timeZone = raceTimeZone(race);
  const ref = plan.reference;
  const refName = runnerName({ surname: ref.surname ?? "", name: ref.name ?? "" }) || ref.bib;
  const target = formatDuration(plan.finish_seconds);

  const headers = [
    t("objective.point"),
    t("objective.km"),
    t("objective.gain"),
    t("objective.target"),
    t("objective.timeOfDay"),
    t("objective.legPace"),
    t("objective.effortPace"),
    t("objective.mean"),
    t("objective.meanPace"),
  ];

  const field = useMemo(
    () => (stats.data ? fieldPoints(race.control_points, stats.data) : []),
    [race, stats.data],
  );
  const lines = useMemo<ChartLine[]>(
    () => [
      {
        key: "objective",
        label: t("charts.objective"),
        kind: "objective",
        data: rows.flatMap((row) =>
          row.point.distance_km === null
            ? []
            : [[row.point.distance_km, row.elapsed] as [number, number]],
        ),
      },
    ],
    [rows, t],
  );

  function exportCsv() {
    const name = slug(
      `${race.event.name}-${race.event.year}-${race.name}-${target.replace(/:/g, "")}`,
    );
    downloadText(`${name}.csv`, planCsv(race, rows, headers));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-center gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-terracotta-soft text-terracotta-soft-foreground">
            <TargetIcon className="size-6" aria-hidden />
          </span>
          <div>
            <p className="num text-2xl font-semibold tracking-tight">{target}</p>
            <p className="num text-[0.8125rem] text-muted-foreground">
              {ref.position !== null
                ? t("objective.reference", {
                    name: refName,
                    position: ref.position,
                    time: formatDuration(ref.finish_seconds),
                  })
                : t("objective.referenceNoPosition", {
                    name: refName,
                    time: formatDuration(ref.finish_seconds),
                  })}
              <span aria-hidden> · </span>
              {t("objective.neighbours", { count: plan.neighbours + 1 })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <DownloadIcon aria-hidden />
            {t("objective.exportCsv")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              window.print();
            }}
          >
            <PrinterIcon aria-hidden />
            {t("objective.print")}
          </Button>
        </div>
      </div>

      <div
        className="overflow-x-auto rounded-xl border bg-card shadow-[0_1px_2px_0_rgb(28_25_23/0.04)]"
        tabIndex={0}
        role="region"
        aria-label={t("objective.tableCaption", { time: target })}
      >
        <PlanTable
          rows={rows}
          headers={headers}
          timeZone={timeZone}
          caption={t("objective.tableCaption", { time: target })}
        />
      </div>

      {field.length >= 2 && stats.data ? (
        <FieldChart
          title={t("objective.chartTitle")}
          field={field}
          finishers={stats.data.finishers}
          lines={lines}
          scale="gap"
          height={320}
        />
      ) : null}

      <PaceCard race={race} rows={rows} headers={headers} target={target} timeZone={timeZone} />
    </div>
  );
}

function PlanTable({
  rows,
  headers,
  timeZone,
  caption,
  print = false,
}: {
  rows: readonly PlanRow[];
  headers: readonly string[];
  timeZone: string;
  caption: string;
  print?: boolean;
}) {
  const cell = print ? "border border-black/30 px-2 py-1" : "px-3 py-2 whitespace-nowrap";
  return (
    <table className="num w-full text-[0.8125rem] [&_tbody_th]:sticky [&_tbody_th]:left-0 [&_tbody_th]:bg-card print:[&_tbody_th]:static">
      <caption className="sr-only">{caption}</caption>
      <thead className={print ? "" : "bg-muted text-xs text-muted-foreground"}>
        <tr className={print ? "" : "border-b"}>
          {headers.map((header, i) => (
            <th
              key={header}
              scope="col"
              className={`${cell} font-medium whitespace-nowrap ${i === 0 ? "text-left" : "text-right"} ${i === 7 && !print ? "border-l" : ""}`}
            >
              {header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr
            key={row.point.id}
            className={print ? "" : "border-b last:border-b-0 hover:bg-subtle"}
          >
            <th scope="row" className={`${cell} text-left font-medium whitespace-nowrap`}>
              {row.point.name ?? row.point.code}
            </th>
            <td className={`${cell} text-right`}>{formatDistance(row.point.distance_km)}</td>
            <td className={`${cell} text-right`}>
              {formatElevation(row.point.elevation_gain_m, { signed: true })}
            </td>
            <td className={`${cell} text-right font-semibold`}>{formatDuration(row.elapsed)}</td>
            <td className={`${cell} text-right`}>
              {formatTimeOfDay(row.clock, { timeZone, seconds: false })}
            </td>
            <td className={`${cell} text-right`}>{formatPaceClock(row.pace)}</td>
            <td className={`${cell} text-right`}>{formatPaceClock(row.normalised)}</td>
            <td className={`${cell} text-right ${print ? "" : "border-l text-muted-foreground"}`}>
              {formatDuration(row.meanElapsed)}
            </td>
            <td className={`${cell} text-right ${print ? "" : "text-muted-foreground"}`}>
              {formatPaceClock(row.meanPace)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Hidden on screen; the only thing printed from this tab (see print.css). */
function PaceCard({
  race,
  rows,
  headers,
  target,
  timeZone,
}: {
  race: RaceDetail;
  rows: readonly PlanRow[];
  headers: readonly string[];
  target: string;
  timeZone: string;
}) {
  const { t } = useTranslation("races");
  // Portalled to <body> so it prints from the top of the first page.
  return createPortal(
    <div data-pace-card className="hidden bg-white text-black print:block">
      <h2 className="text-lg font-semibold">{t("objective.cardTitle", { race: race.name })}</h2>
      <p className="mb-3 text-sm">
        {t("objective.cardSubtitle", {
          event: `${race.event.name} ${race.event.year}`,
          time: target,
        })}
      </p>
      <PlanTable rows={rows} headers={headers} timeZone={timeZone} caption={target} print />
    </div>,
    document.body,
  );
}
