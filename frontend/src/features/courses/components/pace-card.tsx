import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { formatDistance, formatDuration, formatElevation } from "@/lib/format";

import { formatClock, type PacingRow } from "../lib/pacing";
import { ClockCell } from "./segments-table";

export interface PaceCardProps {
  courseName: string;
  startMinutes: number;
  rows: PacingRow[];
  totalSeconds: number;
  totalKm: number;
  gain: number;
  loss: number;
}

/**
 * A compact, black-on-white pace card for printing (and cutting out). Hidden
 * on screen; course-viz.css prints only this when it is on the page. Portalled to <body>,
 * so the rest of the page can be left out of the print entirely.
 */
export function PaceCard({
  courseName,
  startMinutes,
  rows,
  totalSeconds,
  totalKm,
  gain,
  loss,
}: PaceCardProps) {
  const { t } = useTranslation("courses");
  return createPortal(
    <section className="pace-card num hidden text-[10pt] text-black" aria-hidden>
      <header className="mb-3 flex items-end justify-between gap-4 border-b-2 border-black pb-2">
        <div>
          <p className="text-[8pt] font-semibold tracking-[0.14em] uppercase">
            {t("paceCard.title")}
          </p>
          <h2 className="text-[15pt] leading-tight font-bold">{courseName}</h2>
          <p>
            {formatDistance(totalKm)} · D+ {formatElevation(gain)} · D- {formatElevation(loss)}
          </p>
        </div>
        <div className="text-right">
          <p>{t("paceCard.start", { time: formatClock(startMinutes) })}</p>
          <p className="font-bold">{t("paceCard.total", { time: formatDuration(totalSeconds) })}</p>
        </div>
      </header>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-black text-left text-[8pt] uppercase">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">{t("segments.columns.to")}</th>
            <th className="py-1 pr-2 text-right">km</th>
            <th className="py-1 pr-2 text-right">{t("segments.columns.gain")}</th>
            <th className="py-1 pr-2 text-right">{t("segments.columns.loss")}</th>
            <th className="py-1 pr-2 text-right">{t("segments.columns.time")}</th>
            <th className="py-1 pr-2 text-right">{t("segments.columns.cumulative")}</th>
            <th className="py-1 text-right">{t("segments.columns.clock")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.index} className="break-inside-avoid border-b border-neutral-400">
              <td className="py-1 pr-2 font-bold">{row.index + 1}</td>
              <td className="py-1 pr-2">
                {row.toName ?? (row.index === rows.length - 1 ? t("segments.finish") : "")}
              </td>
              <td className="py-1 pr-2 text-right">
                {formatDistance(row.to_km, { fractionDigits: 1 })}
              </td>
              <td className="py-1 pr-2 text-right">{formatElevation(row.gain_m)}</td>
              <td className="py-1 pr-2 text-right">{formatElevation(row.loss_m)}</td>
              <td className="py-1 pr-2 text-right">{formatDuration(row.seconds)}</td>
              <td className="py-1 pr-2 text-right font-bold">
                {formatDuration(row.cumulativeSeconds)}
              </td>
              <td className="py-1 text-right">
                <ClockCell clock={row.clock} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>,
    document.body,
  );
}
