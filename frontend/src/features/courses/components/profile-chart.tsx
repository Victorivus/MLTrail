/**
 * The elevation profile drawn with ECharts (lazy chunk). Purely presentational:
 * hover, clicks and split dragging live in the HTML overlay on top
 * (profile-overlay.tsx), which shares the grid and axis ranges.
 */
import { LineChart } from "echarts/charts";
import { GridComponent, VisualMapComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useMemo, useRef } from "react";

import { formatDistance, formatElevation } from "@/lib/format";

import { PROFILE_GRID } from "../lib/profile-geometry";
import { withAlpha, type VizColors } from "../lib/viz-colors";

echarts.use([LineChart, GridComponent, VisualMapComponent, CanvasRenderer]);

export interface ProfileChartProps {
  dist: readonly number[];
  elevation: readonly number[];
  altElevation: readonly number[] | null;
  /** Segment edges: 0, the splits, the total. */
  edges: readonly number[];
  totalKm: number;
  yRange: [number, number];
  colors: VizColors;
  theme: "light" | "dark";
}

function pairs(dist: readonly number[], values: readonly number[]): [number, number][] {
  return dist.map((d, i) => [d, values[i] ?? 0]);
}

export default function ProfileChart({
  dist,
  elevation,
  altElevation,
  edges,
  totalKm,
  yRange,
  colors,
  theme,
}: ProfileChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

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

  const data = useMemo(() => pairs(dist, elevation), [dist, elevation]);
  const altData = useMemo(
    () => (altElevation ? pairs(dist, altElevation) : []),
    [dist, altElevation],
  );

  // Static parts: axes, series data, colours. Re-set when the data or theme change.
  useEffect(() => {
    chart.current?.setOption(
      {
        animation: false,
        grid: { ...PROFILE_GRID },
        xAxis: {
          type: "value",
          min: 0,
          max: totalKm,
          axisLine: { lineStyle: { color: colors.grid } },
          axisTick: { show: false },
          axisLabel: {
            color: colors.axis,
            margin: 18,
            hideOverlap: true,
            formatter: (value: number) => formatDistance(value, { fractionDigits: 0 }),
          },
          splitLine: { show: false },
        },
        yAxis: {
          type: "value",
          min: yRange[0],
          max: yRange[1],
          splitNumber: 4,
          axisLabel: {
            color: colors.axis,
            // Only the round ticks: the range ends rarely fall on the interval.
            showMinLabel: false,
            showMaxLabel: false,
            formatter: (value: number) => formatElevation(value),
          },
          splitLine: { lineStyle: { color: colors.grid, type: [3, 3] } },
        },
        series: [
          {
            id: "area",
            type: "line",
            data,
            showSymbol: false,
            silent: true,
            lineStyle: { width: 0 },
            areaStyle: { opacity: theme === "dark" ? 0.5 : 0.42 },
          },
          {
            id: "alt",
            type: "line",
            data: altData,
            showSymbol: false,
            silent: true,
            lineStyle: { color: colors.lineAlt, width: 1.25, type: [4, 3] },
          },
          {
            id: "line",
            type: "line",
            data,
            showSymbol: false,
            silent: true,
            lineStyle: { color: colors.line, width: 1.75 },
          },
        ],
      },
      { replaceMerge: ["series"] },
    );
  }, [data, altData, totalKm, yRange, colors, theme]);

  // Alternate segment shading; cheap to update while a split is dragged.
  useEffect(() => {
    const pieces = edges.slice(0, -1).map((from, i) => ({
      gte: from,
      ...(i === edges.length - 2 ? { lte: totalKm + 1 } : { lt: edges[i + 1] ?? totalKm }),
      color: withAlpha(i % 2 === 0 ? colors.segA : colors.segB, 1),
    }));
    chart.current?.setOption({
      visualMap: [
        {
          type: "piecewise",
          show: false,
          dimension: 0,
          seriesIndex: 0,
          pieces,
          outOfRange: { color: colors.segA },
        },
      ],
    });
  }, [edges, totalKm, colors]);

  return <div ref={ref} className="absolute inset-0" aria-hidden />;
}
