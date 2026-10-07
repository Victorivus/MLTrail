/**
 * ECharts percentile bands (lazy chunk: only the chart views import this
 * module, so ECharts never ships in the initial bundle).
 */
import { LineChart, type LineSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  type GridComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { formatDistance, formatDuration, formatDurationDelta } from "@/lib/format";
import { useTheme } from "@/lib/theme/theme";

import { medianAt } from "../lib/field";
import { readChartTokens, runnerColor, RUNNER_DASHES, withAlpha } from "./chart-theme";
import type { BandsChartProps, ChartLine } from "./types";

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

type Option = echarts.ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption
>;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function hoursLabel(seconds: number): string {
  return formatDuration(seconds).replace(/:\d\d$/, "");
}

const STEPS = [600, 1200, 1800, 3600, 7200, 10_800, 14_400, 18_000, 21_600, 36_000, 43_200, 86_400];

/** A tick interval in whole minutes/hours giving at most ~7 ticks over `span` seconds. */
function niceInterval(span: number): number {
  return STEPS.find((step) => span / step <= 7) ?? 86_400;
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function"
    ? globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

export default function BandsChart({
  field,
  lines,
  scale,
  ariaLabel,
  height = 380,
}: BandsChartProps) {
  const { t } = useTranslation("races");
  const { resolved } = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  const option = useMemo<Option>(() => {
    const tokens = readChartTokens();
    const gap = scale === "gap";
    const y = (km: number, value: number) => {
      if (!gap) return value;
      const median = medianAt(field, km);
      return median === null ? null : value - median;
    };
    const band = (pick: (q: (typeof field)[number]["elapsed"]) => number) =>
      field.map((f) => [f.km, y(f.km, pick(f.elapsed))] as [number, number | null]);
    const diff = (
      high: (q: (typeof field)[number]["elapsed"]) => number,
      low: (q: (typeof field)[number]["elapsed"]) => number,
    ) => field.map((f) => [f.km, high(f.elapsed) - low(f.elapsed)] as [number, number]);

    const values = [
      ...field.flatMap((f) => [y(f.km, f.elapsed.p10), y(f.km, f.elapsed.p90)]),
      ...lines.flatMap((line) =>
        line.data.map(([km, value]) => (value === null ? null : y(km, value))),
      ),
    ].filter((value): value is number => value !== null);
    const low = Math.min(0, ...values);
    const high = values.length > 0 ? Math.max(...values) : 3600;
    const interval = niceInterval(high - low);
    const hidden = { opacity: 0 };
    const base: LineSeriesOption = {
      type: "line",
      symbol: "none",
      silent: true,
      lineStyle: hidden,
      stackStrategy: "all",
      emphasis: { disabled: true },
      z: 1,
    };
    const lineSeries = (line: ChartLine, index: number): LineSeriesOption => {
      const isRunner = line.kind === "runner";
      const color = isRunner ? runnerColor(resolved, line.index ?? index) : tokens.accent;
      return {
        type: "line",
        name: line.label,
        data: line.data.map(([km, value]) => [km, value === null ? null : y(km, value)]),
        symbol: isRunner ? "circle" : "diamond",
        symbolSize: isRunner ? 5 : 8,
        showSymbol: true,
        connectNulls: false,
        lineStyle: {
          color,
          width: isRunner ? 2 : 3,
          type: isRunner
            ? (RUNNER_DASHES[(line.index ?? index) % RUNNER_DASHES.length] ?? "solid")
            : [10, 4],
        },
        itemStyle: { color, borderColor: tokens.card, borderWidth: 1 },
        emphasis: { focus: "series" },
        z: 5,
      };
    };

    return {
      animation: !prefersReducedMotion(),
      animationDuration: 300,
      textStyle: { fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif" },
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      xAxis: {
        type: "value",
        min: 0,
        max: field.at(-1)?.km ?? undefined,
        axisLine: { lineStyle: { color: tokens.border } },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { color: tokens.muted, formatter: (value: number) => `${value} km` },
      },
      yAxis: {
        type: "value",
        interval,
        min: Math.floor(low / interval) * interval,
        max: Math.ceil(high / interval) * interval,
        axisLine: { show: false },
        splitLine: { lineStyle: { color: tokens.border, type: "dashed" } },
        axisLabel: {
          color: tokens.muted,
          formatter: (value: number) =>
            gap ? formatDurationDelta(value).replace(/:\d\d$/, "") : hoursLabel(value),
        },
      },
      tooltip: {
        trigger: "axis",
        backgroundColor: tokens.card,
        borderColor: tokens.border,
        textStyle: { color: tokens.foreground, fontSize: 12 },
        axisPointer: { type: "line", lineStyle: { color: tokens.muted, type: "dashed" } },
        formatter: (raw) => {
          const params = Array.isArray(raw) ? raw : [raw];
          const km = Number((params[0]?.value as [number, number] | undefined)?.[0]);
          const nearest = field.reduce<(typeof field)[number] | undefined>(
            (best, f) => (!best || Math.abs(f.km - km) < Math.abs(best.km - km) ? f : best),
            undefined,
          );
          const rows: string[] = [];
          if (nearest && Math.abs(nearest.km - km) < 0.05) {
            const q = nearest.elapsed;
            rows.push(
              `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(nearest.point.name ?? nearest.point.code)} · ${escapeHtml(formatDistance(nearest.km))}</div>`,
              `<div>${escapeHtml(t("charts.band80"))}: ${formatDuration(q.p10)} – ${formatDuration(q.p90)}</div>`,
              `<div>${escapeHtml(t("charts.band50"))}: ${formatDuration(q.p25)} – ${formatDuration(q.p75)}</div>`,
              `<div style="font-weight:600">${escapeHtml(t("charts.median"))}: ${formatDuration(q.p50)}</div>`,
            );
          } else {
            rows.push(
              `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(formatDistance(km))}</div>`,
            );
          }
          for (const p of params) {
            const line = lines.find((l) => l.label === p.seriesName);
            if (!line) continue;
            const value = line.data.find(([lineKm]) => Math.abs(lineKm - km) < 0.05)?.[1];
            if (value === null || value === undefined) continue;
            rows.push(
              `<div>${typeof p.marker === "string" ? p.marker : ""}${escapeHtml(line.label)}: ${formatDuration(value)}</div>`,
            );
          }
          return `<div style="font-variant-numeric:tabular-nums;line-height:1.5">${rows.join("")}</div>`;
        },
      },
      series: [
        { ...base, name: "p10", stack: "outer", data: band((q) => q.p10) },
        {
          ...base,
          name: "p10-p90",
          stack: "outer",
          data: diff(
            (q) => q.p90,
            (q) => q.p10,
          ),
          areaStyle: { color: withAlpha(tokens.primary, resolved === "dark" ? 0.16 : 0.12) },
        },
        { ...base, name: "p25", stack: "inner", data: band((q) => q.p25) },
        {
          ...base,
          name: "p25-p75",
          stack: "inner",
          data: diff(
            (q) => q.p75,
            (q) => q.p25,
          ),
          areaStyle: { color: withAlpha(tokens.primary, resolved === "dark" ? 0.32 : 0.26) },
        },
        {
          type: "line",
          name: t("charts.median"),
          data: band((q) => q.p50),
          symbol: "none",
          lineStyle: { color: tokens.primary, width: 2.5 },
          emphasis: { disabled: true },
          z: 3,
        },
        ...lines.map(lineSeries),
      ],
    };
  }, [field, lines, scale, resolved, t]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const chart = echarts.init(element, null, { renderer: "canvas" });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true });
  }, [option]);

  return <div ref={ref} role="img" aria-label={ariaLabel} style={{ height }} className="w-full" />;
}
