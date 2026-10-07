import { useTranslation } from "react-i18next";

import { formatDistance, formatDuration, formatElevation, formatPace, MISSING } from "@/lib/format";
import { cn } from "@/lib/utils";

import { formatClock, type ClockTime, type PacingRow } from "../lib/pacing";

export function ClockCell({ clock }: { clock: ClockTime | null }) {
  const { t } = useTranslation("courses");
  if (!clock) return <>{MISSING}</>;
  return (
    <>
      {formatClock(clock.minutes)}
      {clock.dayOffset > 0 ? (
        <sup
          className="ml-0.5 text-[0.625rem] font-semibold text-terracotta"
          title={t("segments.nextDayLabel", { count: clock.dayOffset })}
        >
          {t("segments.nextDay", { count: clock.dayOffset })}
          <span className="sr-only">
            {" "}
            ({t("segments.nextDayLabel", { count: clock.dayOffset })})
          </span>
        </sup>
      ) : null}
    </>
  );
}

export interface SegmentsTableProps {
  rows: PacingRow[];
  totals: { dist_km: number; gain_m: number; loss_m: number; seconds: number | null };
  predicted: boolean;
  /** Dims the time columns when the prediction no longer matches the splits. */
  className?: string;
}

/** Segment, distance, D+/D-, predicted time, pace, cumulative and time of day. */
export function SegmentsTable({ rows, totals, predicted, className }: SegmentsTableProps) {
  const { t } = useTranslation("courses");
  const head = "px-3 py-2.5 text-right text-xs font-medium whitespace-nowrap text-muted-foreground";
  const cell = "px-3 py-2.5 text-right whitespace-nowrap";

  return (
    <div className={cn("-mx-5 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border", className)}>
      <table className="num w-full min-w-[44rem] border-collapse text-sm">
        <caption className="sr-only">{t("segments.tableLabel")}</caption>
        <thead className="bg-subtle">
          <tr className="border-b">
            <th
              scope="col"
              className={cn(head, "sticky left-0 z-[1] bg-subtle pl-5 text-left sm:pl-3")}
            >
              {t("segments.columns.segment")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.distance")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.gain")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.loss")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.time")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.pace")}
            </th>
            <th scope="col" className={head}>
              {t("segments.columns.cumulative")}
            </th>
            <th scope="col" className={cn(head, "pr-5 sm:pr-3")}>
              {t("segments.columns.clock")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const last = row.index === rows.length - 1;
            const name = row.toName ?? (last ? t("segments.finish") : undefined);
            return (
              <tr key={row.index} className="group border-b last:border-b-0 hover:bg-subtle">
                <th
                  scope="row"
                  className="sticky left-0 z-[1] bg-card py-2.5 pr-3 pl-5 text-left font-normal group-hover:bg-subtle sm:pl-3"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold",
                        row.index % 2 === 0
                          ? "bg-primary text-primary-foreground"
                          : "bg-primary-soft text-primary-soft-foreground",
                      )}
                    >
                      {row.index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block max-w-48 truncate font-medium">
                        {name ??
                          t("segments.kmLabel", {
                            km: formatDistance(row.to_km, { fractionDigits: 1 }),
                          })}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {formatDistance(row.from_km, { fractionDigits: 1 })} →{" "}
                        {formatDistance(row.to_km, { fractionDigits: 1 })}
                      </span>
                    </span>
                  </span>
                </th>
                <td className={cell}>{formatDistance(row.dist_km, { fractionDigits: 2 })}</td>
                <td className={cell}>{formatElevation(row.gain_m)}</td>
                <td className={cell}>{formatElevation(row.loss_m)}</td>
                <td className={cn(cell, "font-semibold")}>
                  {predicted ? formatDuration(row.seconds) : MISSING}
                </td>
                <td className={cell}>{predicted ? formatPace(row.paceSecondsPerKm) : MISSING}</td>
                <td className={cell}>
                  {predicted ? formatDuration(row.cumulativeSeconds) : MISSING}
                </td>
                <td className={cn(cell, "pr-5 sm:pr-3")}>
                  {predicted ? <ClockCell clock={row.clock} /> : MISSING}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 bg-subtle font-semibold">
            <th
              scope="row"
              className="sticky left-0 z-[1] bg-subtle py-2.5 pr-3 pl-5 text-left sm:pl-3"
            >
              {t("segments.total")}
            </th>
            <td className={cell}>{formatDistance(totals.dist_km, { fractionDigits: 2 })}</td>
            <td className={cell}>{formatElevation(totals.gain_m)}</td>
            <td className={cell}>{formatElevation(totals.loss_m)}</td>
            <td className={cell}>{predicted ? formatDuration(totals.seconds) : MISSING}</td>
            <td className={cell}>
              {predicted && totals.seconds !== null && totals.dist_km > 0
                ? formatPace(totals.seconds / totals.dist_km)
                : MISSING}
            </td>
            <td className={cell} />
            <td className={cn(cell, "pr-5 sm:pr-3")} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
