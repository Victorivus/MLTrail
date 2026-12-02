/**
 * Everything interactive on the profile, as HTML over the ECharts canvas:
 * hover (synced with the map), click to add a split, split handles that can
 * be dragged, nudged with the arrow keys and removed with Delete or a right
 * click, segment numbers, waypoints and the gradient strip.
 */
import { GripVerticalIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";

import type { Waypoint } from "@/lib/api/schema";
import { formatDistance, formatElevation } from "@/lib/format";
import { cn } from "@/lib/utils";

import { gradeClass, type GradeRun } from "../lib/gradient";
import { useHoverKm, type HoverStore } from "../lib/hover-store";
import { waypointAt } from "../lib/pacing";
import { interp } from "../lib/profile";
import { eleToY, GRADE_STRIP, kmToX, plotBox, xToKm, type PlotBox } from "../lib/profile-geometry";
import { clampMove, moveBounds } from "../lib/splits";
import type { VizColors } from "../lib/viz-colors";

/** A click this close (px) to a waypoint snaps the new split onto it. */
const SNAP_PX = 8;

export interface DragState {
  index: number;
  km: number;
}

export interface ProfileOverlayProps {
  dist: readonly number[];
  elevation: readonly number[];
  grades: readonly number[];
  runs: readonly GradeRun[];
  totalKm: number;
  splits: readonly number[];
  /** Segment edges as drawn (with a split being dragged at its preview position). */
  edges: readonly number[];
  yRange: [number, number];
  waypoints: readonly Waypoint[];
  colors: VizColors;
  hover: HoverStore;
  drag: DragState | null;
  onDrag: (drag: DragState | null) => void;
  onAdd: (km: number) => void;
  onMove: (index: number, km: number) => void;
  onRemove: (index: number) => void;
  label: string;
  describedBy?: string;
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setSize((old) =>
        old.width === rect.width && old.height === rect.height
          ? old
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, size] as const;
}

function segmentIndexAt(edges: readonly number[], km: number): number {
  for (let i = 1; i < edges.length; i++) if (km <= (edges[i] ?? 0)) return i - 1;
  return Math.max(0, edges.length - 2);
}

function formatGrade(grade: number): string {
  const rounded = Math.round(grade);
  return `${rounded > 0 ? "+" : ""}${new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(rounded)}%`;
}

function HoverCursor({ box, props }: { box: PlotBox; props: ProfileOverlayProps }) {
  const { t } = useTranslation("courses");
  const km = useHoverKm(props.hover);
  if (km === null || box.width <= 0) return null;
  const x = kmToX(km, props.totalKm, box);
  const ele = interp(props.dist, props.elevation, km);
  const y = eleToY(ele, props.yRange, box);
  const grade = interp(props.dist, props.grades, km);
  const segment = segmentIndexAt(props.edges, km) + 1;
  const waypoint = waypointAt(props.waypoints, km);
  const flip = x > box.left + box.width * 0.62;

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <div
        className="absolute w-px"
        style={{
          left: x,
          top: box.top,
          height: box.height,
          background: props.colors.cursor,
          opacity: 0.55,
        }}
      />
      <div
        className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card"
        style={{ left: x, top: y, borderColor: props.colors.cursor }}
      />
      <div
        className={cn(
          "num absolute z-10 min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md",
        )}
        style={{
          top: box.top + 4,
          ...(flip ? { right: `calc(100% - ${x - 10}px)` } : { left: x + 10 }),
        }}
      >
        {waypoint ? <p className="mb-1 font-semibold">{waypoint.name}</p> : null}
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
          <dt className="text-muted-foreground">{t("profile.tooltip.distance")}</dt>
          <dd className="text-right font-medium">{formatDistance(km, { fractionDigits: 2 })}</dd>
          <dt className="text-muted-foreground">{t("profile.tooltip.elevation")}</dt>
          <dd className="text-right font-medium">{formatElevation(ele)}</dd>
          <dt className="text-muted-foreground">{t("profile.tooltip.grade")}</dt>
          <dd className="flex items-center justify-end gap-1.5 text-right font-medium">
            <span
              className="inline-block size-2 rounded-full"
              style={{ background: props.colors.grades[gradeClass(grade)] }}
            />
            {formatGrade(grade)}
          </dd>
          <dt className="text-muted-foreground">{t("profile.tooltip.segment")}</dt>
          <dd className="text-right font-medium">{segment}</dd>
        </dl>
      </div>
    </div>
  );
}

export function ProfileOverlay(props: ProfileOverlayProps) {
  const { t } = useTranslation("courses");
  const [ref, size] = useSize<HTMLDivElement>();
  const box = plotBox(size.width, size.height);
  const {
    totalKm,
    splits,
    edges,
    drag,
    onDrag,
    hover,
    dist,
    elevation,
    yRange,
    waypoints,
    colors,
    runs,
  } = props;
  const dragMoved = useRef(false);

  // Stop showing the cursor when the pointer leaves the page mid-drag.
  useEffect(() => () => hover.set(null), [hover]);

  function kmAt(clientX: number): number {
    const rect = ref.current?.getBoundingClientRect();
    return xToKm(clientX - (rect?.left ?? 0), totalKm, box);
  }

  function onPlotClick(event: MouseEvent<HTMLDivElement>) {
    let km = kmAt(event.clientX);
    const nearest = waypoints.reduce<Waypoint | undefined>(
      (best, waypoint) =>
        !best || Math.abs(waypoint.km - km) < Math.abs(best.km - km) ? waypoint : best,
      undefined,
    );
    if (nearest && Math.abs(kmToX(nearest.km, totalKm, box) - kmToX(km, totalKm, box)) <= SNAP_PX) {
      km = nearest.km;
    }
    props.onAdd(km);
  }

  function handlePointerDown(index: number, event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMoved.current = false;
    onDrag({ index, km: splits[index] ?? 0 });
  }

  function handlePointerMove(index: number, event: PointerEvent<HTMLDivElement>) {
    if (drag?.index !== index) return;
    const km = clampMove(splits, index, kmAt(event.clientX), totalKm);
    if (km !== drag.km) dragMoved.current = true;
    onDrag({ index, km });
    hover.set(km);
  }

  function handlePointerUp(index: number, event: PointerEvent<HTMLDivElement>) {
    if (drag?.index !== index) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (dragMoved.current) props.onMove(index, drag.km);
    onDrag(null);
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLDivElement>) {
    const km = splits[index] ?? 0;
    const step = event.shiftKey ? 1 : 0.1;
    const [min, max] = moveBounds(splits, index, totalKm);
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        next = km - step;
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = km + step;
        break;
      case "PageDown":
        next = km - 1;
        break;
      case "PageUp":
        next = km + 1;
        break;
      case "Home":
        next = min;
        break;
      case "End":
        next = max;
        break;
      case "Delete":
      case "Backspace":
        event.preventDefault();
        props.onRemove(index);
        return;
      case "Escape":
        if (drag) onDrag(null);
        return;
      default:
        return;
    }
    event.preventDefault();
    props.onMove(index, next);
    hover.set(clampMove(splits, index, next, totalKm));
  }

  const shown = splits.map((km, i) => (drag?.index === i ? drag.km : km));
  const stripTop = box.top + box.height + GRADE_STRIP.gap;

  return (
    <div
      ref={ref}
      className="absolute inset-0 select-none"
      role="group"
      aria-label={props.label}
      aria-describedby={props.describedBy}
    >
      {/* Pointer surface over the plot: hover and click-to-add. Keyboard users have the tools. */}
      <div
        aria-hidden
        data-testid="profile-plot"
        className="absolute cursor-crosshair touch-pan-y"
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        onPointerMove={(event) => {
          if (!drag) hover.set(kmAt(event.clientX));
        }}
        onPointerLeave={() => {
          if (!drag) hover.set(null);
        }}
        onClick={onPlotClick}
      />

      {/* Segment numbers in the band above the plot. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0"
        style={{ height: box.top }}
      >
        {edges.slice(0, -1).map((from, i) => {
          const to = edges[i + 1] ?? totalKm;
          const x0 = kmToX(from, totalKm, box);
          const x1 = kmToX(to, totalKm, box);
          if (x1 - x0 < 18) return null;
          return (
            <span
              key={i}
              className="num absolute top-1.5 -translate-x-1/2 text-[0.6875rem] font-semibold text-muted-foreground"
              style={{ left: (x0 + x1) / 2 }}
            >
              {i + 1}
            </span>
          );
        })}
      </div>

      {/* Waypoints on the profile line. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {waypoints.map((waypoint, i) => {
          if (waypoint.km < 0 || waypoint.km > totalKm) return null;
          const x = kmToX(waypoint.km, totalKm, box);
          const y = eleToY(interp(dist, elevation, waypoint.km), yRange, box);
          return (
            <span
              key={`${waypoint.km}-${i}`}
              className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-[1.5px] bg-card"
              style={{ left: x, top: y, borderColor: colors.waypoint }}
            />
          );
        })}
      </div>

      {/* Gradient strip, same colours as the map. */}
      {box.width > 0 ? (
        <svg
          aria-hidden
          className="pointer-events-none absolute overflow-visible"
          style={{ left: box.left, top: stripTop, width: box.width, height: GRADE_STRIP.height }}
          viewBox={`0 0 ${box.width} ${GRADE_STRIP.height}`}
          preserveAspectRatio="none"
        >
          {runs.map((run) => {
            const x0 = ((dist[run.start] ?? 0) / totalKm) * box.width;
            const x1 = ((dist[run.end] ?? 0) / totalKm) * box.width;
            return (
              <rect
                key={run.start}
                x={x0}
                y={0}
                width={Math.max(0.5, x1 - x0 + 0.5)}
                height={GRADE_STRIP.height}
                fill={colors.grades[run.gradeClass]}
              />
            );
          })}
        </svg>
      ) : null}

      {/* Split handles. */}
      {shown.map((km, index) => {
        const x = kmToX(km, totalKm, box);
        const [min, max] = moveBounds(splits, index, totalKm);
        const dragging = drag?.index === index;
        const label = t("profile.split", {
          n: index + 1,
          km: formatDistance(km, { fractionDigits: 2 }),
        });
        return (
          <div
            key={index}
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={km}
            aria-valuetext={formatDistance(km, { fractionDigits: 2 })}
            aria-keyshortcuts="Delete"
            title={`${label}. ${t("profile.splitHint")}`}
            className="group/split absolute z-[5] flex w-4 -translate-x-1/2 cursor-ew-resize touch-none justify-center outline-none"
            style={{ left: x, top: 4, height: box.top - 4 + box.height }}
            onPointerDown={(event) => handlePointerDown(index, event)}
            onPointerMove={(event) => handlePointerMove(index, event)}
            onPointerUp={(event) => handlePointerUp(index, event)}
            onPointerCancel={() => onDrag(null)}
            onPointerEnter={() => {
              if (!drag) hover.set(km);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              props.onRemove(index);
            }}
            onKeyDown={(event) => handleKeyDown(index, event)}
            onClick={(event) => event.stopPropagation()}
          >
            <span
              className="absolute top-[18px] bottom-0 w-0 border-l-2 border-dashed"
              style={{ borderColor: colors.split }}
            />
            <span
              className={cn(
                "relative flex h-5 w-3.5 items-center justify-center rounded-[4px] shadow-sm ring-offset-2 ring-offset-card transition-transform",
                "group-focus-visible/split:ring-2 group-focus-visible/split:ring-ring",
                dragging ? "scale-110" : "group-hover/split:scale-110",
              )}
              style={{ background: colors.split, color: colors.surface }}
            >
              <GripVerticalIcon className="size-3" aria-hidden strokeWidth={2.5} />
            </span>
          </div>
        );
      })}

      <HoverCursor box={box} props={props} />
    </div>
  );
}
