/**
 * The virtualized results table: ~2,500 rows × ~25 control points at 60 fps.
 * Only the visible rows are in the DOM (fixed 40 px rows, @tanstack/react-virtual);
 * position, bib and name stay pinned on the left while the splits scroll.
 */
import {
  createColumnHelper,
  FlexRender,
  tableFeatures,
  useTable,
  type Row,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useImperativeHandle, useMemo, useRef, type CSSProperties, type Ref } from "react";
import i18next from "i18next";
import { useTranslation } from "react-i18next";

import type { ControlPointOut } from "@/lib/api/schema";
import {
  formatCount,
  formatDistance,
  formatDuration,
  formatElevation,
  MISSING,
} from "@/lib/format";
import { cn } from "@/lib/utils";

import { runnerName, type RunnerRow } from "../lib/rows";
import { MAX_SELECTED } from "../search";
import { EstimateTooltip } from "./estimate-tooltip";
import { StatusBadge } from "./status-badge";
import { TableCellContext, useTableCells, type TableCellState } from "./table-context";
import { useEstimateTooltip } from "./use-estimate-tooltip";
import type { ResultsModel } from "./use-results-model";

const ROW_HEIGHT = 40;

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, RunnerRow>();

/** Fixed widths keep header, pinned and body rows aligned without measuring. */
const WIDTHS: Record<string, number> = {
  compare: 44,
  position: 56,
  bib: 64,
  name: 216,
  sex: 72,
  category: 92,
  finish: 104,
};
const POINT_WIDTH = 100;
const STICKY = ["compare", "position", "bib", "name"] as const;
const STICKY_LEFT: Record<string, number> = (() => {
  let left = 0;
  const lefts: Record<string, number> = {};
  for (const id of STICKY) {
    lefts[id] = left;
    left += WIDTHS[id] ?? 0;
  }
  return lefts;
})();

function width(id: string): number {
  return WIDTHS[id] ?? POINT_WIDTH;
}

export interface ResultsTableHandle {
  scrollToRunner: (runnerId: number) => void;
}

export interface ResultsTableProps {
  model: ResultsModel;
  raceName: string;
  ownIds: ReadonlySet<number>;
  pinned: RunnerRow[];
  selected: readonly number[];
  onToggleSelected: (runnerId: number) => void;
  handle?: Ref<ResultsTableHandle>;
}

function pointLabel(point: ControlPointOut): string {
  return point.name ?? point.code;
}

function CompareCell({ runner }: { runner: RunnerRow }) {
  const { t } = useTranslation("races");
  const { selected, full, onToggleSelected } = useTableCells();
  const checked = selected.has(runner.id);
  return (
    <input
      type="checkbox"
      className="size-4 cursor-pointer accent-[var(--primary)] disabled:cursor-not-allowed"
      checked={checked}
      disabled={!checked && full}
      title={!checked && full ? t("table.compareFull", { max: MAX_SELECTED }) : undefined}
      aria-label={t("table.compareRunner", { name: runnerName(runner) })}
      onChange={() => {
        onToggleSelected(runner.id);
      }}
    />
  );
}

function NameCell({ runner }: { runner: RunnerRow }) {
  const { t } = useTranslation("races");
  const { ownIds } = useTableCells();
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate">
        <span className="font-medium">{runner.surname}</span> {runner.name}
      </span>
      {ownIds.has(runner.id) ? (
        <span className="shrink-0 rounded-full bg-terracotta px-1.5 py-px text-[0.6875rem] font-semibold text-terracotta-foreground">
          {t("table.you")}
        </span>
      ) : null}
    </span>
  );
}

function PointCell({ runner, k }: { runner: RunnerRow; k: number }) {
  const { model } = useTableCells();
  return (
    <SplitCell
      value={model.matrix[k]?.[runner.index] ?? null}
      estimated={model.interpolated[k]?.[runner.index] === true}
      format={model.format}
    />
  );
}

/** Column definitions depend only on the course; per-render state comes through context. */
function useColumns(points: readonly ControlPointOut[]) {
  const { t } = useTranslation("races");
  return useMemo(
    () =>
      helper.columns([
        helper.display({
          id: "compare",
          header: () => <span className="sr-only">{t("table.compare")}</span>,
          cell: ({ row }) => <CompareCell runner={row.original} />,
        }),
        helper.display({
          id: "position",
          header: () => <abbr title={t("table.positionFull")}>{t("table.position")}</abbr>,
          cell: ({ row }) =>
            row.original.position ?? <span className="text-muted-foreground/60">{MISSING}</span>,
        }),
        helper.display({
          id: "bib",
          header: () => t("table.bib"),
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.bib}</span>,
        }),
        helper.display({
          id: "name",
          header: () => t("table.name"),
          cell: ({ row }) => <NameCell runner={row.original} />,
        }),
        helper.display({
          id: "sex",
          header: () => t("table.sex"),
          cell: ({ row }) => (
            <span>
              {row.original.sex ?? MISSING}
              {row.original.sexPosition ? (
                <span className="ml-1 text-muted-foreground">{row.original.sexPosition}</span>
              ) : null}
            </span>
          ),
        }),
        helper.display({
          id: "category",
          header: () => t("table.category"),
          cell: ({ row }) => (
            <span className="truncate">
              {row.original.category ?? MISSING}
              {row.original.categoryPosition ? (
                <span className="ml-1 text-muted-foreground">{row.original.categoryPosition}</span>
              ) : null}
            </span>
          ),
        }),
        helper.display({
          id: "finish",
          header: () => t("table.finish"),
          cell: ({ row }) =>
            row.original.finishSeconds !== null ? (
              <span className="font-semibold">{formatDuration(row.original.finishSeconds)}</span>
            ) : (
              <StatusBadge status={row.original.status} />
            ),
        }),
        ...points.map((point, k) =>
          helper.display({
            id: `cp-${point.id}`,
            header: () => (
              <span className="flex min-w-0 flex-col items-end gap-0.5 text-right">
                <span
                  className="w-full truncate font-semibold text-foreground"
                  title={pointLabel(point)}
                >
                  {pointLabel(point)}
                </span>
                <span className="font-normal whitespace-nowrap text-muted-foreground">
                  {formatDistance(point.distance_km)}
                </span>
                <span className="font-normal whitespace-nowrap text-muted-foreground">
                  {formatElevation(point.elevation_gain_m, { signed: true })}
                </span>
              </span>
            ),
            cell: ({ row }) => <PointCell runner={row.original} k={k} />,
          }),
        ),
      ]),
    [t, points],
  );
}

export function SplitCell({
  value,
  estimated,
  format,
}: {
  value: number | null;
  estimated: boolean;
  format: ResultsModel["format"];
}) {
  // i18next directly, not useTranslation: this renders once per visible cell, and a
  // hook subscription per cell is measurable while scrolling.
  const t = i18next.getFixedT(null, "races");
  if (value === null) return <span className="text-muted-foreground/60">{MISSING}</span>;
  const { text, day } = format(value);
  return (
    <span
      data-estimated={estimated || undefined}
      className={cn(
        estimated &&
          "cursor-help text-muted-foreground underline decoration-muted-foreground/70 decoration-dotted underline-offset-[3px]",
      )}
    >
      {text}
      {day > 0 ? (
        <sup
          className="ml-0.5 text-[0.625rem] font-medium text-terracotta"
          title={t("table.nextDayLabel", { count: day })}
        >
          {t("table.nextDay", { count: day })}
        </sup>
      ) : null}
      {estimated ? <span className="sr-only"> ({t("table.estimated")})</span> : null}
    </span>
  );
}

const styleCache = new Map<string, CSSProperties>();

function cellStyle(id: string): CSSProperties {
  const cached = styleCache.get(id);
  if (cached) return cached;
  const style = computeCellStyle(id);
  styleCache.set(id, style);
  return style;
}

function computeCellStyle(id: string): CSSProperties {
  const w = width(id);
  const left = STICKY_LEFT[id];
  return left === undefined ? { width: w, minWidth: w } : { width: w, minWidth: w, left };
}

function cellClass(id: string): string {
  const sticky = id in STICKY_LEFT;
  return cn(
    "flex items-center px-2.5",
    id.startsWith("cp-") || id === "finish" ? "justify-end" : "",
    id === "compare" && "justify-center px-0",
    id === "position" && "justify-end",
    sticky && "sticky z-10 bg-[inherit]",
    id === "name" && "shadow-[inset_-1px_0_0_var(--border)]",
  );
}

export function ResultsTable({
  model,
  raceName,
  ownIds,
  pinned,
  selected,
  onToggleSelected,
  handle,
}: ResultsTableProps) {
  const { t } = useTranslation("races");
  const scrollRef = useRef<HTMLDivElement>(null);
  const columns = useColumns(model.points);
  const cells = useMemo<TableCellState>(
    () => ({
      model,
      ownIds,
      selected: new Set(selected),
      full: selected.length >= MAX_SELECTED,
      onToggleSelected,
    }),
    [model, ownIds, selected, onToggleSelected],
  );
  const table = useTable({
    features,
    columns,
    data: model.filtered,
    getRowId: (row) => String(row.id),
  });
  const rows = table.getRowModel().rows;
  const totalWidth =
    Object.values(WIDTHS).reduce((sum, w) => sum + w, 0) + model.points.length * POINT_WIDTH;

  // TanStack Virtual keeps its own state; this component opts out of React Compiler memoization.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows[index]?.id ?? index,
    scrollPaddingStart: ROW_HEIGHT * (2 + pinned.length),
  });

  useImperativeHandle(
    handle,
    () => ({
      scrollToRunner: (runnerId: number) => {
        const index = rows.findIndex((row) => row.original.id === runnerId);
        if (index >= 0) virtualizer.scrollToIndex(index, { align: "center" });
      },
    }),
    [rows, virtualizer],
  );

  // The pinned rows (the user's own result) are a second, tiny table over the same columns.
  const pinnedTable = useTable({
    features,
    columns,
    data: pinned,
    getRowId: (row) => `pinned-${row.id}`,
  });
  const pinnedRows = pinnedTable.getRowModel().rows;

  const tooltip = useEstimateTooltip();
  const headerGroup = table.getHeaderGroups()[0];

  return (
    <TableCellContext value={cells}>
      <div className="relative">
        <div
          ref={scrollRef}
          tabIndex={0}
          aria-label={t("table.label", { race: raceName })}
          role="region"
          onPointerOver={tooltip.onPointerOver}
          onPointerLeave={tooltip.hide}
          onScroll={tooltip.hide}
          className="relative h-[clamp(26rem,calc(100dvh-17rem),56rem)] overflow-auto overscroll-x-contain rounded-xl border bg-card shadow-[0_1px_2px_0_rgb(28_25_23/0.04)] focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <table
            role="table"
            aria-label={t("table.label", { race: raceName })}
            aria-rowcount={rows.length + 1 + pinned.length}
            aria-colcount={columns.length}
            className="num grid text-[0.8125rem]"
            style={{ width: totalWidth }}
          >
            <thead role="rowgroup" className="sticky top-0 z-20 grid">
              {headerGroup ? (
                <tr
                  role="row"
                  aria-rowindex={1}
                  className="flex border-b bg-muted text-xs text-muted-foreground"
                >
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      role="columnheader"
                      scope="col"
                      style={cellStyle(header.column.id)}
                      className={cn(
                        cellClass(header.column.id),
                        "h-16 py-2 text-left align-bottom font-medium",
                        header.column.id.startsWith("cp-") && "items-end",
                      )}
                    >
                      <table.FlexRender header={header} />
                    </th>
                  ))}
                </tr>
              ) : null}
              {pinnedRows.map((row, i) => (
                <BodyRow key={row.id} row={row} rowIndex={2 + i} own pinned />
              ))}
            </thead>
            <tbody
              role="rowgroup"
              className="relative grid"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index];
                if (!row) return null;
                return (
                  <BodyRow
                    key={row.id}
                    row={row}
                    rowIndex={item.index + 2 + pinned.length}
                    own={ownIds.has(row.original.id)}
                    striped={item.index % 2 === 1}
                    start={item.start}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
        <EstimateTooltip ref={tooltip.ref} />
        <p className="sr-only" aria-live="polite">
          {t("filters.showing", {
            shown: formatCount(model.filtered.length),
            total: formatCount(model.rows.length),
          })}
        </p>
      </div>
    </TableCellContext>
  );
}

type TableRow = Row<typeof features, RunnerRow>;

interface BodyRowProps {
  row: TableRow;
  rowIndex: number;
  own: boolean;
  pinned?: boolean;
  striped?: boolean;
  /** Offset from the top of the body, for virtualized rows. */
  start?: number;
}

/** One row; memoised so scrolling only renders rows entering the viewport. */
const BodyRow = memo(function BodyRow({
  row,
  rowIndex,
  own,
  pinned = false,
  striped = false,
  start,
}: BodyRowProps) {
  return (
    <tr
      role="row"
      aria-rowindex={rowIndex}
      data-runner={row.original.id}
      style={
        start === undefined
          ? { height: ROW_HEIGHT }
          : { height: ROW_HEIGHT, transform: `translateY(${start}px)` }
      }
      className={cn(
        "flex w-full border-b border-border/70",
        pinned ? "relative" : "absolute top-0 left-0",
        own
          ? "bg-terracotta-soft text-terracotta-soft-foreground"
          : striped
            ? "bg-subtle"
            : "bg-card",
        pinned && "border-b-terracotta/40",
        !own && "hover:bg-accent",
      )}
    >
      {row.getAllCells().map((cell) => (
        <td
          key={cell.id}
          role="cell"
          style={cellStyle(cell.column.id)}
          className={cn(cellClass(cell.column.id), "whitespace-nowrap")}
        >
          <FlexRender cell={cell} />
        </td>
      ))}
    </tr>
  );
});
