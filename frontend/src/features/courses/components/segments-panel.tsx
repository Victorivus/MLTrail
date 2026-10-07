import { getRouteApi, Link } from "@tanstack/react-router";
import {
  BrainCircuitIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PrinterIcon,
  RefreshCwIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { lazy, Suspense, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState } from "@/components/states/error-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Prediction } from "@/lib/api/schema";
import { formatDistance, formatDuration, formatPace } from "@/lib/format";

import { modelProblem, usePredictCourse } from "../api";
import { useEditor } from "../editor/context";
import {
  DEFAULT_START_TIME,
  formatClock,
  pacingRows,
  parseStartTime,
  slugify,
  timeOfDay,
  toCsv,
  type PacingRow,
} from "../lib/pacing";
import { PaceCard } from "./pace-card";
import { ClockCell, SegmentsTable } from "./segments-table";

const CumulativeChart = lazy(() => import("./cumulative-chart"));
const route = getRouteApi("/_app/courses/$courseId");

function ModelCallToAction({ kind }: { kind: "noModel" | "staleModel" }) {
  const { t } = useTranslation("courses");
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-terracotta/30 bg-terracotta-soft px-5 py-4 sm:flex-row sm:items-center">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-card text-terracotta">
        <BrainCircuitIcon className="size-5" aria-hidden strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1 text-terracotta-soft-foreground">
        <p className="font-semibold">{t(`segments.${kind}.title`)}</p>
        <p className="mt-0.5 text-sm leading-relaxed">{t(`segments.${kind}.description`)}</p>
      </div>
      <Button asChild variant="accent" className="self-start sm:self-center">
        <Link to="/me/model">{t(`segments.${kind}.action`)}</Link>
      </Button>
    </div>
  );
}

function SummaryTile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-subtle px-4 py-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="num mt-1 text-xl font-semibold tracking-tight">{children}</dd>
    </div>
  );
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The segments table (D+/D- live as splits move) and the prediction made from it. */
export function SegmentsPanel() {
  const { t } = useTranslation("courses");
  const editor = useEditor();
  const { course, splits, source, smoothing, segments, totalKm } = editor;
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const startValue = search.start ?? DEFAULT_START_TIME;
  const startMinutes = parseStartTime(startValue) ?? 420;
  const startId = useId();

  const predict = usePredictCourse();
  const requestKey = JSON.stringify([splits.present, source, smoothing]);
  const [result, setResult] = useState<{ key: string; prediction: Prediction } | null>(null);
  const fresh = result?.key === requestKey ? result.prediction : null;
  const stale = result !== null && !fresh;
  const problem = modelProblem(predict.error);

  function run() {
    const key = requestKey;
    predict.mutate(
      {
        course_id: course.id,
        boundaries_km: splits.present,
        elevation_source: source,
        smoothing_m: smoothing,
      },
      { onSuccess: (prediction) => setResult({ key, prediction }) },
    );
  }

  const rows: PacingRow[] = useMemo(
    () =>
      fresh
        ? pacingRows(
            fresh.segments,
            fresh.segments.map((segment) => segment.seconds),
            course.waypoints,
            startMinutes,
          )
        : pacingRows(segments, null, course.waypoints, startMinutes),
    [fresh, segments, course.waypoints, startMinutes],
  );

  const totals = useMemo(
    () => ({
      dist_km: rows.reduce((sum, row) => sum + row.dist_km, 0),
      gain_m: rows.reduce((sum, row) => sum + row.gain_m, 0),
      loss_m: rows.reduce((sum, row) => sum + row.loss_m, 0),
      seconds: fresh ? fresh.total_seconds : null,
    }),
    [rows, fresh],
  );

  const chartPoints = useMemo<[number, number][]>(
    () => [[0, 0], ...rows.map((row): [number, number] => [row.to_km, row.cumulativeSeconds ?? 0])],
    [rows],
  );

  function exportCsv() {
    const c = (key: keyof typeof csvKeys) => t(`segments.csv.${key}`);
    const csvKeys = {
      segment: 0,
      from_km: 0,
      to_km: 0,
      to_name: 0,
      distance_km: 0,
      gain_m: 0,
      loss_m: 0,
      time: 0,
      pace_per_km: 0,
      cumulative: 0,
      time_of_day: 0,
    } as const;
    const header = (Object.keys(csvKeys) as (keyof typeof csvKeys)[]).map(c);
    const body = rows.map((row) => [
      row.index + 1,
      Number(row.from_km.toFixed(3)),
      Number(row.to_km.toFixed(3)),
      row.toName ?? "",
      Number(row.dist_km.toFixed(3)),
      row.gain_m,
      row.loss_m,
      formatDuration(row.seconds, "en"),
      row.paceSecondsPerKm !== null
        ? formatPace(row.paceSecondsPerKm, "en").replace(" /km", "")
        : "",
      formatDuration(row.cumulativeSeconds, "en"),
      row.clock
        ? `${formatClock(row.clock.minutes, "en-GB")}${row.clock.dayOffset ? ` (+${row.clock.dayOffset}d)` : ""}`
        : "",
    ]);
    download(`${slugify(course.name)}-splits.csv`, toCsv([header, ...body]));
  }

  const arrival = fresh ? timeOfDay(startMinutes, fresh.total_seconds) : null;

  return (
    <Card>
      <CardHeader className="gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle>{t("segments.title")}</CardTitle>
          <CardDescription>{t("segments.description")}</CardDescription>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <label htmlFor={startId} className="text-xs font-medium text-muted-foreground">
              {t("segments.startTime")}
            </label>
            <Input
              id={startId}
              type="time"
              value={startValue}
              onChange={(event) => {
                const value = event.target.value;
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    start:
                      parseStartTime(value) !== undefined && value !== DEFAULT_START_TIME
                        ? value
                        : undefined,
                  }),
                  replace: true,
                });
              }}
              className="num h-9 w-32"
            />
          </div>
          <Button
            variant={fresh ? "outline" : "accent"}
            onClick={run}
            disabled={predict.isPending}
            className="h-9"
          >
            {predict.isPending ? (
              <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" aria-hidden />
            ) : stale ? (
              <RefreshCwIcon aria-hidden />
            ) : (
              <SparklesIcon aria-hidden />
            )}
            {predict.isPending
              ? t("segments.predicting")
              : stale || fresh
                ? t("segments.repredict")
                : t("segments.predict")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div aria-live="polite" className="space-y-3 empty:hidden">
          {problem ? <ModelCallToAction kind={problem} /> : null}
          {predict.error && !problem ? (
            <div className="rounded-lg border">
              <ErrorState
                error={predict.error}
                compact
                onRetry={run}
                retrying={predict.isPending}
              />
            </div>
          ) : null}
          {stale && !predict.isPending ? (
            <Alert variant="warning">
              <RefreshCwIcon aria-hidden />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{t("segments.stale")}</span>
                <Button size="sm" variant="outline" onClick={run}>
                  {t("segments.repredict")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {fresh && fresh.warnings.length > 0 ? (
            <Alert variant="warning">
              <TriangleAlertIcon aria-hidden />
              <AlertTitle className="sr-only">{t("segments.title")}</AlertTitle>
              <AlertDescription>
                {fresh.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        {fresh ? (
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryTile label={t("segments.summary.finish")}>
              {formatDuration(fresh.total_seconds)}
            </SummaryTile>
            <SummaryTile label={t("segments.summary.arrival")}>
              <ClockCell clock={arrival} />
            </SummaryTile>
            <SummaryTile label={t("segments.summary.pace")}>
              {formatPace(totalKm > 0 ? fresh.total_seconds / totalKm : null)}
            </SummaryTile>
            <SummaryTile label={t("segments.summary.effort")}>{fresh.segments.length}</SummaryTile>
          </dl>
        ) : null}

        <SegmentsTable rows={rows} totals={totals} predicted={fresh !== null} />

        {fresh ? (
          <>
            <figure className="space-y-2">
              <figcaption className="text-sm font-medium">{t("segments.chart")}</figcaption>
              <p className="sr-only">
                {t("segments.chartSummary", {
                  total: formatDuration(fresh.total_seconds),
                  distance: formatDistance(totalKm),
                })}
              </p>
              <div className="relative h-56" role="img" aria-label={t("segments.chartLabel")}>
                <Suspense fallback={<Skeleton className="absolute inset-0" />}>
                  <CumulativeChart
                    points={chartPoints}
                    names={rows.map((row) => row.toName)}
                    totalKm={totalKm}
                  />
                </Suspense>
              </div>
            </figure>
            <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
                {t("segments.disclaimer")}
              </p>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={exportCsv}>
                  <DownloadIcon aria-hidden />
                  {t("segments.exportCsv")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  <PrinterIcon aria-hidden />
                  {t("segments.print")}
                </Button>
              </div>
            </div>
            <PaceCard
              courseName={course.name}
              startMinutes={startMinutes}
              rows={rows}
              totalSeconds={fresh.total_seconds}
              totalKm={totalKm}
              gain={totals.gain_m}
              loss={totals.loss_m}
            />
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
