/**
 * Phones (< 640 px): one card per runner instead of the wide table, virtualized
 * against the window scroll. Each card can expand to list its splits.
 */
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ChevronDownIcon } from "lucide-react";
import {
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";

import { formatDistance, formatDuration, MISSING } from "@/lib/format";
import { cn } from "@/lib/utils";

import { runnerName, type RunnerRow } from "../lib/rows";
import { MAX_SELECTED } from "../search";
import type { ResultsTableHandle } from "./results-table";
import { SplitCell } from "./results-table";
import { StatusBadge } from "./status-badge";
import type { ResultsModel } from "./use-results-model";

export interface RunnerCardsProps {
  model: ResultsModel;
  raceName: string;
  ownIds: ReadonlySet<number>;
  pinned: RunnerRow[];
  selected: readonly number[];
  onToggleSelected: (runnerId: number) => void;
  handle?: Ref<ResultsTableHandle>;
}

export function RunnerCards({
  model,
  raceName,
  ownIds,
  pinned,
  selected,
  onToggleSelected,
  handle,
}: RunnerCardsProps) {
  const { t } = useTranslation("races");
  const listRef = useRef<HTMLOListElement>(null);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const rows = model.filtered;
  const full = selected.length >= MAX_SELECTED;

  useLayoutEffect(() => {
    setOffset(listRef.current ? listRef.current.getBoundingClientRect().top + window.scrollY : 0);
  }, [pinned.length]);

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => 92,
    overscan: 6,
    scrollMargin: offset,
    getItemKey: (index) => rows[index]?.id ?? index,
  });

  useImperativeHandle(
    handle,
    () => ({
      scrollToRunner: (runnerId: number) => {
        const index = rows.findIndex((row) => row.id === runnerId);
        if (index >= 0) virtualizer.scrollToIndex(index, { align: "center" });
      },
    }),
    [rows, virtualizer],
  );

  const toggle = useCallback((id: number) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const cardProps = (runner: RunnerRow) => ({
    runner,
    model,
    own: ownIds.has(runner.id),
    open: expanded.has(runner.id),
    onToggle: toggle,
    compared: selected.includes(runner.id),
    compareDisabled: full && !selected.includes(runner.id),
    onToggleSelected,
  });

  return (
    <div className="space-y-2">
      {pinned.length > 0 ? (
        <ul className="space-y-2">
          {pinned.map((runner) => (
            <li key={runner.id}>
              <RunnerCard {...cardProps(runner)} />
            </li>
          ))}
        </ul>
      ) : null}
      <ol
        ref={listRef}
        aria-label={t("table.label", { race: raceName })}
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const runner = rows[item.index];
          if (!runner) return null;
          return (
            <li
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full pb-2"
              style={{
                transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
              }}
            >
              <RunnerCard {...cardProps(runner)} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface RunnerCardProps {
  runner: RunnerRow;
  model: ResultsModel;
  own: boolean;
  open: boolean;
  onToggle: (id: number) => void;
  compared: boolean;
  compareDisabled: boolean;
  onToggleSelected: (id: number) => void;
}

const RunnerCard = memo(function RunnerCard({
  runner,
  model,
  own,
  open,
  onToggle,
  compared,
  compareDisabled,
  onToggleSelected,
}: RunnerCardProps) {
  const { t } = useTranslation("races");
  const name = runnerName(runner);
  const last = runner.lastPoint === null ? null : model.points[runner.lastPoint];
  const panelId = `splits-${runner.id}`;

  return (
    <article
      aria-label={name}
      className={cn(
        "num rounded-lg border bg-card p-3 text-sm shadow-xs",
        own && "border-terracotta/40 bg-terracotta-soft text-terracotta-soft-foreground",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 min-w-9 shrink-0 items-center justify-center rounded-md bg-muted px-1.5 text-[0.8125rem] font-semibold">
          {runner.position ?? MISSING}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate">
              <span className="font-semibold">{runner.surname}</span> {runner.name}
            </span>
            {own ? (
              <span className="shrink-0 rounded-full bg-terracotta px-1.5 py-px text-[0.6875rem] font-semibold text-terracotta-foreground">
                {t("table.you")}
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
            {t("table.bib")} {runner.bib}
            {runner.category ? ` · ${runner.category}` : ""}
            {runner.categoryPosition ? ` ${runner.categoryPosition}` : ""}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {runner.finishSeconds !== null ? (
            <p className="font-semibold">{formatDuration(runner.finishSeconds)}</p>
          ) : (
            <StatusBadge status={runner.status} />
          )}
          {runner.status !== "finished" && last ? (
            <p className="mt-1 max-w-36 truncate text-xs text-muted-foreground">
              {t("table.lastSeen", { point: last.name ?? last.code })}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={compared}
            disabled={compareDisabled}
            onChange={() => {
              onToggleSelected(runner.id);
            }}
          />
          {t("table.compare")}
        </label>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? t("table.hideSplits", { name }) : t("table.showSplits", { name })}
          onClick={() => {
            onToggle(runner.id);
          }}
          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[0.8125rem] font-medium hover:bg-accent"
        >
          {t("table.splits")}
          <ChevronDownIcon
            className={cn("size-4 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </button>
      </div>
      {open ? (
        <dl id={panelId} className="mt-2 divide-y border-t text-[0.8125rem]">
          {model.points.map((point, k) => (
            <div key={point.id} className="flex items-center justify-between gap-3 py-1.5">
              <dt className="min-w-0 truncate">
                {point.name ?? point.code}
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {formatDistance(point.distance_km)}
                </span>
              </dt>
              <dd>
                <SplitCell
                  value={model.matrix[k]?.[runner.index] ?? null}
                  estimated={model.interpolated[k]?.[runner.index] === true}
                  format={model.format}
                />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
});
