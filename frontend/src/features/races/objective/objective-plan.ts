/** The objective response joined with the course, ready for the table, CSV and pace card. */
import type { ControlPointOut, ObjectiveOut, RaceDetail } from "@/lib/api/schema";
import { formatDuration, formatPaceClock, formatTimeOfDay } from "@/lib/format";

import { raceStartMs, raceTimeZone } from "../lib/time";

export interface PlanRow {
  point: ControlPointOut;
  elapsed: number;
  /** Epoch ms at the target pace, or null without a start time. */
  clock: number | null;
  pace: number | null;
  normalised: number | null;
  meanElapsed: number;
  meanPace: number | null;
}

export function planRows(race: RaceDetail, plan: ObjectiveOut): PlanRow[] {
  const byId = new Map(race.control_points.map((point) => [point.id, point]));
  const start = raceStartMs(race);
  return plan.control_points.flatMap((cp) => {
    const point = byId.get(cp.control_point_id);
    if (!point) return [];
    return [
      {
        point,
        elapsed: cp.elapsed_seconds,
        clock: start === null ? null : start + cp.elapsed_seconds * 1000,
        pace: cp.pace_seconds_per_km,
        normalised: cp.normalised_pace,
        meanElapsed: cp.mean_elapsed_seconds,
        meanPace: cp.mean_pace_seconds_per_km,
      },
    ];
  });
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The plan as CSV, formatted like the table (times H:MM:SS, paces M:SS per km). */
export function planCsv(
  race: RaceDetail,
  rows: readonly PlanRow[],
  headers: readonly string[],
): string {
  const timeZone = raceTimeZone(race);
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.point.name ?? row.point.code,
        // Raw numbers (km, m), so spreadsheets read them as numbers.
        String(row.point.distance_km ?? ""),
        String(row.point.elevation_gain_m ?? ""),
        formatDuration(row.elapsed),
        formatTimeOfDay(row.clock, { timeZone }),
        formatPaceClock(row.pace),
        formatPaceClock(row.normalised),
        formatDuration(row.meanElapsed),
        formatPaceClock(row.meanPace),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Saves text as a file through a temporary link (no server round trip). */
export function downloadText(
  filename: string,
  text: string,
  type = "text/csv;charset=utf-8",
): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
