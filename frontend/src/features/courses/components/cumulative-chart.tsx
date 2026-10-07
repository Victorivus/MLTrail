/** Predicted cumulative time along the course (ECharts, lazy chunk). */
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

import { formatDistance, formatDuration } from "@/lib/format";

import { useVizColors, withAlpha } from "../lib/viz-colors";

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

export interface CumulativeChartProps {
  /** [km, cumulative seconds] at the start and at the end of every segment. */
  points: [number, number][];
  /** Segment end names, for the tooltip. */
  names: (string | undefined)[];
  totalKm: number;
}

function hoursLabel(seconds: number): string {
  // Axis ticks as h:mm (the full H:MM:SS is in the tooltip).
  return formatDuration(seconds).replace(/:\d\d$/, "");
}

export default function CumulativeChart({ points, names, totalKm }: CumulativeChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const { colors } = useVizColors();

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const instance = echarts.init(element, null, { renderer: "canvas" });
    chart.current = instance;
    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const maxSeconds = points.at(-1)?.[1] ?? 0;
    const step = maxSeconds > 12 * 3600 ? 4 * 3600 : maxSeconds > 6 * 3600 ? 2 * 3600 : 3600;
    chart.current?.setOption(
      {
        animation: false,
        grid: { left: 56, right: 16, top: 16, bottom: 28 },
        tooltip: {
          trigger: "axis",
          backgroundColor: colors.surface,
          borderColor: colors.grid,
          textStyle: { color: colors.line, fontSize: 12 },
          axisPointer: { type: "line", lineStyle: { color: colors.axis, type: [3, 3] } },
          formatter: (params: unknown) => {
            const item = (Array.isArray(params) ? params[0] : params) as
              { data: [number, number]; dataIndex: number } | undefined;
            if (!item) return "";
            const [km, seconds] = item.data;
            const name = item.dataIndex > 0 ? names[item.dataIndex - 1] : undefined;
            const title = name ? `<strong>${escapeHtml(name)}</strong><br/>` : "";
            return `${title}${formatDistance(km, { fractionDigits: 1 })} · ${formatDuration(seconds)}`;
          },
        },
        xAxis: {
          type: "value",
          min: 0,
          max: totalKm,
          axisLine: { lineStyle: { color: colors.grid } },
          axisTick: { show: false },
          axisLabel: {
            color: colors.axis,
            hideOverlap: true,
            formatter: (value: number) => formatDistance(value, { fractionDigits: 0 }),
          },
          splitLine: { show: false },
        },
        yAxis: {
          type: "value",
          min: 0,
          max: Math.max(step, Math.ceil(maxSeconds / step) * step),
          interval: step,
          axisLabel: { color: colors.axis, formatter: (value: number) => hoursLabel(value) },
          splitLine: { lineStyle: { color: colors.grid, type: [3, 3] } },
        },
        series: [
          {
            type: "line",
            data: points,
            symbol: "circle",
            symbolSize: 7,
            itemStyle: { color: colors.cumulative, borderColor: colors.surface, borderWidth: 1.5 },
            lineStyle: { color: colors.cumulative, width: 2 },
            areaStyle: { color: withAlpha(colors.cumulative, 0.08) },
          },
        ],
      },
      { notMerge: true },
    );
  }, [points, names, totalKm, colors]);

  return <div ref={ref} className="absolute inset-0" aria-hidden />;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
