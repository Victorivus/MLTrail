import "../objective/print.css";

import { Link } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  PrinterIcon,
  RotateCwIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/states/empty-state";
import { ErrorState } from "@/components/states/error-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ControlPointOut, Prediction, RaceDetail } from "@/lib/api/schema";
import {
  formatCount,
  formatDistance,
  formatDuration,
  formatDurationDelta,
  formatElevation,
  formatPaceClock,
  formatTimeOfDay,
  MISSING,
} from "@/lib/format";
import { cn } from "@/lib/utils";

import { modelProblem, usePrediction, useRaceResults, useRaceStats } from "../api";
import { FieldChart } from "../charts/field-chart";
import type { ChartLine } from "../charts/types";
import { fieldPoints, medianAt, rankAmong, type FieldPoint } from "../lib/field";
import { raceStartMs, raceTimeZone } from "../lib/time";

interface SegmentRow {
  from: string;
  to: string;
  dist: number;
  gain: number;
  loss: number;
  seconds: number;
  pace: number | null;
  cumulative: number;
  clock: number | null;
  median: number | null;
  toKm: number;
}

function pointAt(points: readonly ControlPointOut[], km: number): ControlPointOut | undefined {
  return points.find((p) => p.distance_km !== null && Math.abs(p.distance_km - km) < 0.05);
}

/** Segment rows with cumulative time, time of day and the field's median at each end. */
function segmentRows(
  race: RaceDetail,
  prediction: Prediction,
  field: readonly FieldPoint[],
): SegmentRow[] {
  const start = raceStartMs(race);
  let cumulative = 0;
  return prediction.segments.map((segment) => {
    cumulative += segment.seconds;
    const from = pointAt(race.control_points, segment.from_km);
    const to = pointAt(race.control_points, segment.to_km);
    return {
      from: from?.name ?? from?.code ?? formatDistance(segment.from_km),
      to: to?.name ?? to?.code ?? formatDistance(segment.to_km),
      dist: segment.dist_km,
      gain: segment.gain_m,
      loss: segment.loss_m,
      seconds: segment.seconds,
      pace: segment.dist_km > 0 ? segment.seconds / segment.dist_km : null,
      cumulative,
      clock: start === null ? null : start + cumulative * 1000,
      median: medianAt(field, segment.to_km),
      toKm: segment.to_km,
    };
  });
}

export function PredictTab({ race }: { race: RaceDetail }) {
  const { t } = useTranslation("races");
  const prediction = usePrediction(race.id);

  if (prediction.isPending) {
    return (
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (prediction.isError) {
    const problem = modelProblem(prediction.error);
    if (problem) {
      const stale = problem === "stale-model";
      return (
        <div className="rounded-xl border border-dashed bg-card">
          <EmptyState
            icon={SparklesIcon}
            tone="accent"
            headingLevel={2}
            title={stale ? t("predict.staleTitle") : t("predict.noModelTitle")}
            description={stale ? t("predict.staleBody") : t("predict.noModelBody")}
            action={
              <Button asChild variant="accent">
                <Link to="/me/model">
                  {stale ? t("predict.staleCta") : t("predict.noModelCta")}
                  <ArrowRightIcon aria-hidden />
                </Link>
              </Button>
            }
            className="py-14"
          />
        </div>
      );
    }
    return (
      <div className="rounded-xl border bg-card">
        <ErrorState
          error={prediction.error}
          onRetry={() => void prediction.refetch()}
          retrying={prediction.isFetching}
        />
      </div>
    );
  }
  return (
    <PredictionView
      race={race}
      prediction={prediction.data}
      refetching={prediction.isFetching}
      onRerun={() => void prediction.refetch()}
    />
  );
}

function PredictionView({
  race,
  prediction,
  refetching,
  onRerun,
}: {
  race: RaceDetail;
  prediction: Prediction;
  refetching: boolean;
  onRerun: () => void;
}) {
  const { t } = useTranslation("races");
  const stats = useRaceStats(race.id);
  const results = useRaceResults(race.id);
  const field = useMemo(
    () => (stats.data ? fieldPoints(race.control_points, stats.data) : []),
    [race, stats.data],
  );
  const rows = useMemo(() => segmentRows(race, prediction, field), [race, prediction, field]);
  const timeZone = raceTimeZone(race);
  const total = prediction.total_seconds;
  const finishMedian = rows.at(-1)?.median ?? null;

  const rank = useMemo(() => {
    const finishes = results.data?.runners.finish_seconds;
    if (!finishes) return null;
    const finishers = finishes.filter((value) => value !== null).length;
    return finishers > 0 ? { place: rankAmong(finishes, total) + 1, finishers } : null;
  }, [results.data, total]);

  const lines = useMemo<ChartLine[]>(
    () => [
      {
        key: "prediction",
        label: t("charts.prediction"),
        kind: "prediction",
        data: [
          [prediction.segments[0]?.from_km ?? 0, 0],
          ...rows.map((row) => [row.toKm, row.cumulative] as [number, number]),
        ],
      },
    ],
    [prediction, rows, t],
  );

  const rankText = !rank
    ? null
    : rank.place === 1
      ? t("predict.rankFirst")
      : rank.place > rank.finishers
        ? t("predict.rankLast")
        : t("predict.rank", {
            rank: formatCount(rank.place),
            finishers: formatCount(rank.finishers),
          });

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-center gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-foreground">
            <SparklesIcon className="size-6" aria-hidden />
          </span>
          <div>
            <h2 className="text-[0.8125rem] font-medium text-muted-foreground">
              {t("predict.total")}
            </h2>
            <p className="num text-2xl font-semibold tracking-tight">
              {formatDuration(total)}
              {finishMedian !== null ? (
                <span className="ml-2 align-middle text-sm font-medium text-muted-foreground">
                  {formatDurationDelta(total - finishMedian)} {t("predict.vsMedian")}
                </span>
              ) : null}
            </p>
            {rankText ? (
              <p className="num text-[0.8125rem] text-muted-foreground">{rankText}</p>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-muted-foreground">
            {t("predict.modelVersion", { id: prediction.model_id.slice(0, 8) })}
          </span>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <PrinterIcon aria-hidden />
            {t("predict.print")}
          </Button>
          <Button variant="outline" size="sm" onClick={onRerun} disabled={refetching}>
            <RotateCwIcon className={cn(refetching && "animate-spin")} aria-hidden />
            {refetching ? t("predict.running") : t("predict.rerun")}
          </Button>
        </div>
      </section>

      <PrintedSplits race={race} rows={rows} total={total} timeZone={timeZone} />

      {prediction.warnings.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle>{t("predict.warnings")}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {prediction.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      <div
        className="overflow-x-auto rounded-xl border bg-card shadow-[0_1px_2px_0_rgb(28_25_23/0.04)]"
        tabIndex={0}
        role="region"
        aria-label={t("predict.tableCaption")}
      >
        <table className="num w-full text-[0.8125rem] [&_td]:whitespace-nowrap">
          <caption className="sr-only">{t("predict.tableCaption")}</caption>
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="px-3 py-2 text-left font-medium">
                {t("predict.segment")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t("predict.distance")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {t("predict.gainLoss")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t("predict.time")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {t("predict.pace")} <span className="font-normal">({t("display.unitPace")})</span>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t("predict.cumulative")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {t("predict.timeOfDay")}
              </th>
              <th
                scope="col"
                className="border-l px-3 py-2 text-right font-medium whitespace-nowrap"
              >
                {t("predict.fieldMedian")}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {t("predict.vsMedian")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const delta = row.median === null ? null : row.cumulative - row.median;
              return (
                <tr key={i} className="border-b hover:bg-subtle">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    <span className="block min-w-44">
                      {row.from} <span className="text-muted-foreground">→</span> {row.to}
                    </span>
                  </th>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {formatDistance(row.dist)}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {formatElevation(row.gain, { signed: true })}
                    <span className="text-muted-foreground">
                      {" "}
                      / {formatElevation(-row.loss, { signed: true })}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">{formatDuration(row.seconds)}</td>
                  <td className="px-3 py-2 text-right">{formatPaceClock(row.pace)}</td>
                  <td className="px-3 py-2 text-right font-semibold">
                    {formatDuration(row.cumulative)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {formatTimeOfDay(row.clock, { timeZone, seconds: false })}
                  </td>
                  <td className="border-l px-3 py-2 text-right text-muted-foreground">
                    {row.median === null ? MISSING : formatDuration(row.median)}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 text-right whitespace-nowrap",
                      delta !== null && delta < 0 && "text-primary",
                      delta !== null && delta > 0 && "text-terracotta",
                    )}
                  >
                    {formatDurationDelta(delta)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-subtle font-semibold">
              <th scope="row" className="px-3 py-2.5 text-left">
                {t("predict.totalRow")}
              </th>
              <td className="px-3 py-2.5 text-right">
                {formatDistance(prediction.segments.reduce((sum, s) => sum + s.dist_km, 0))}
              </td>
              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                {formatElevation(
                  prediction.segments.reduce((sum, s) => sum + s.gain_m, 0),
                  { signed: true },
                )}
              </td>
              <td className="px-3 py-2.5 text-right">{formatDuration(total)}</td>
              <td className="px-3 py-2.5 text-right">
                {formatPaceClock(
                  total /
                    Math.max(
                      0.001,
                      prediction.segments.reduce((sum, s) => sum + s.dist_km, 0),
                    ),
                )}
              </td>
              <td className="px-3 py-2.5 text-right">{formatDuration(total)}</td>
              <td className="px-3 py-2.5 text-right">
                {formatTimeOfDay(rows.at(-1)?.clock ?? null, { timeZone, seconds: false })}
              </td>
              <td className="border-l px-3 py-2.5 text-right">
                {finishMedian === null ? MISSING : formatDuration(finishMedian)}
              </td>
              <td className="px-3 py-2.5 text-right">
                {formatDurationDelta(finishMedian === null ? null : total - finishMedian)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {field.length >= 2 && stats.data ? (
        <FieldChart
          title={t("predict.chartTitle")}
          field={field}
          finishers={stats.data.finishers}
          lines={lines}
          scale="gap"
          height={320}
        />
      ) : null}
    </div>
  );
}

/** Hidden on screen; the only thing printed from this tab (see objective/print.css). */
function PrintedSplits({
  race,
  rows,
  total,
  timeZone,
}: {
  race: RaceDetail;
  rows: readonly SegmentRow[];
  total: number;
  timeZone: string;
}) {
  const { t } = useTranslation("races");
  const cell = "border border-black/30 px-2 py-1";
  // Portalled to <body> so it prints from the top of the first page.
  return createPortal(
    <div data-pace-card className="num hidden bg-white text-[10pt] text-black print:block">
      <h2 className="text-lg font-semibold">{t("predict.cardTitle", { race: race.name })}</h2>
      <p className="mb-3 text-sm">
        {race.event.name} {race.event.year} · {t("predict.total")} {formatDuration(total)}
      </p>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {[
              t("predict.segment"),
              t("predict.distance"),
              t("predict.gainLoss"),
              t("predict.time"),
              t("predict.cumulative"),
              t("predict.timeOfDay"),
            ].map((label, i) => (
              <th
                key={label}
                className={`${cell} font-medium ${i === 0 ? "text-left" : "text-right"}`}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <th scope="row" className={`${cell} text-left font-normal`}>
                {row.to}
              </th>
              <td className={`${cell} text-right`}>{formatDistance(row.dist)}</td>
              <td className={`${cell} text-right`}>
                {formatElevation(row.gain, { signed: true })} /{" "}
                {formatElevation(-row.loss, { signed: true })}
              </td>
              <td className={`${cell} text-right`}>{formatDuration(row.seconds)}</td>
              <td className={`${cell} text-right font-semibold`}>
                {formatDuration(row.cumulative)}
              </td>
              <td className={`${cell} text-right`}>
                {formatTimeOfDay(row.clock, { timeZone, seconds: false })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>,
    document.body,
  );
}
