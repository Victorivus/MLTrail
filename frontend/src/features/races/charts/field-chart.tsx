/**
 * The field bands with optional lines on top, plus everything that makes the
 * chart accessible: a written summary, an HTML legend (colour + dash sample)
 * and a "view as table" alternative. ECharts itself loads lazily.
 */
import { ChartAreaIcon, TableIcon } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, formatDistance, formatDuration, MISSING } from "@/lib/format";
import { useTheme } from "@/lib/theme/theme";

import type { FieldPoint } from "../lib/field";
import type { ChartScale } from "../search";
import { RUNNER_DASHARRAYS, runnerColor } from "./chart-theme";
import type { ChartLine } from "./types";

const BandsChart = lazy(() => import("./bands-chart"));

export interface FieldChartProps {
  title: string;
  description?: ReactNode;
  field: FieldPoint[];
  finishers: number;
  lines: ChartLine[];
  scale: ChartScale;
  /** Extra controls next to "View as table" (e.g. the y-axis toggle). */
  actions?: ReactNode;
  height?: number;
}

export function FieldChart({
  title,
  description,
  field,
  finishers,
  lines,
  scale,
  actions,
  height = 380,
}: FieldChartProps) {
  const { t } = useTranslation("races");
  const [asTable, setAsTable] = useState(false);
  const finish = field.at(-1);
  const summary = finish
    ? t("charts.summary", {
        km: formatDistance(finish.km),
        finishers: formatCount(finishers),
        median: formatDuration(finish.elapsed.p50),
        p10: formatDuration(finish.elapsed.p10),
        p90: formatDuration(finish.elapsed.p90),
      })
    : "";

  return (
    <figure className="rounded-xl border bg-card shadow-[0_1px_2px_0_rgb(28_25_23/0.04)]">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <figcaption className="max-w-2xl space-y-1">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? (
            <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </figcaption>
        <div className="flex shrink-0 flex-wrap items-end gap-2">
          {actions}
          <Button
            variant="outline"
            size="sm"
            aria-pressed={asTable}
            onClick={() => {
              setAsTable(!asTable);
            }}
          >
            {asTable ? <ChartAreaIcon aria-hidden /> : <TableIcon aria-hidden />}
            {asTable ? t("charts.viewChart") : t("charts.viewTable")}
          </Button>
        </div>
      </div>
      <div className="px-2 pt-3 pb-2 sm:px-4">
        {asTable ? (
          <FieldTable field={field} lines={lines} />
        ) : (
          <Suspense fallback={<ChartSkeleton height={height} />}>
            <BandsChart
              field={field}
              lines={lines}
              scale={scale}
              ariaLabel={`${title}. ${summary}`}
              height={height}
            />
          </Suspense>
        )}
      </div>
      <div className="space-y-2 border-t px-4 py-3 sm:px-5">
        <Legend lines={lines} />
        {summary ? <p className="num text-[0.8125rem] text-muted-foreground">{summary}</p> : null}
      </div>
    </figure>
  );
}

function ChartSkeleton({ height }: { height: number }) {
  const { t } = useTranslation("races");
  return (
    <div className="relative" style={{ height }}>
      <Skeleton className="absolute inset-0 rounded-lg" />
      <span className="sr-only" role="status">
        {t("charts.loadingChart")}
      </span>
    </div>
  );
}

function Swatch({ children }: { children: ReactNode }) {
  return (
    <svg width="28" height="12" viewBox="0 0 28 12" aria-hidden className="shrink-0">
      {children}
    </svg>
  );
}

function Legend({ lines }: { lines: ChartLine[] }) {
  const { t } = useTranslation("races");
  const { resolved } = useTheme();
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[0.8125rem]">
      <li className="flex items-center gap-2">
        <Swatch>
          <rect
            x="0"
            y="1"
            width="28"
            height="10"
            rx="2"
            className="fill-primary/[0.12] dark:fill-primary/[0.16]"
          />
        </Swatch>
        {t("charts.band80")}
      </li>
      <li className="flex items-center gap-2">
        <Swatch>
          <rect
            x="0"
            y="1"
            width="28"
            height="10"
            rx="2"
            className="fill-primary/[0.36] dark:fill-primary/[0.45]"
          />
        </Swatch>
        {t("charts.band50")}
      </li>
      <li className="flex items-center gap-2">
        <Swatch>
          <line x1="0" y1="6" x2="28" y2="6" strokeWidth="2.5" className="stroke-primary" />
        </Swatch>
        {t("charts.median")}
      </li>
      {lines.map((line, i) => {
        const runner = line.kind === "runner";
        const slot = line.index ?? i;
        return (
          <li key={line.key} className="flex items-center gap-2">
            <Swatch>
              <line
                x1="0"
                y1="6"
                x2="28"
                y2="6"
                strokeWidth={runner ? 2 : 3}
                strokeDasharray={
                  runner ? RUNNER_DASHARRAYS[slot % RUNNER_DASHARRAYS.length] : "10 4"
                }
                className={runner ? undefined : "stroke-terracotta"}
                stroke={runner ? runnerColor(resolved, slot) : undefined}
              />
            </Swatch>
            {line.label}
          </li>
        );
      })}
    </ul>
  );
}

function FieldTable({ field, lines }: { field: FieldPoint[]; lines: ChartLine[] }) {
  const { t } = useTranslation("races");
  const valueAt = (line: ChartLine, km: number) =>
    line.data.find(([lineKm]) => Math.abs(lineKm - km) < 0.05)?.[1] ?? null;
  return (
    <div
      className="max-h-[28rem] overflow-auto"
      tabIndex={0}
      role="region"
      aria-label={t("charts.tableCaption")}
    >
      <table className="num w-full text-[0.8125rem]">
        <caption className="sr-only">{t("charts.tableCaption")}</caption>
        <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="px-3 py-2 text-left font-medium">
              {t("charts.point")}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t("charts.km")}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              P10
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              P25
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t("charts.median")}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              P75
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              P90
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t("charts.runners")}
            </th>
            {lines.map((line) => (
              <th key={line.key} scope="col" className="px-3 py-2 text-right font-medium">
                {line.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {field.map((f) => (
            <tr key={f.point.id} className="border-b last:border-b-0">
              <th scope="row" className="px-3 py-1.5 text-left font-medium">
                {f.point.name ?? f.point.code}
              </th>
              <td className="px-3 py-1.5 text-right">{formatDistance(f.km)}</td>
              <td className="px-3 py-1.5 text-right">{formatDuration(f.elapsed.p10)}</td>
              <td className="px-3 py-1.5 text-right">{formatDuration(f.elapsed.p25)}</td>
              <td className="px-3 py-1.5 text-right font-semibold">
                {formatDuration(f.elapsed.p50)}
              </td>
              <td className="px-3 py-1.5 text-right">{formatDuration(f.elapsed.p75)}</td>
              <td className="px-3 py-1.5 text-right">{formatDuration(f.elapsed.p90)}</td>
              <td className="px-3 py-1.5 text-right">{formatCount(f.runners)}</td>
              {lines.map((line) => {
                const value = valueAt(line, f.km);
                return (
                  <td key={line.key} className="px-3 py-1.5 text-right">
                    {value === null ? MISSING : formatDuration(value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
