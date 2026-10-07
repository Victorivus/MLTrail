import { useMemo } from "react";

import type { ControlPointOut, RaceDetail, RaceResults } from "@/lib/api/schema";
import { formatDuration, formatPaceClock, formatClockTime } from "@/lib/format";

import { buildRunnerRows, filterRows, type RunnerRow } from "../lib/rows";
import { courseGeometry, displayMatrix, hasWaveStarts } from "../lib/splits";
import { dayOffset, raceStartMs, raceTimeZone, zoneOffsetMs } from "../lib/time";
import type { DisplayMode, RaceSearch } from "../search";

export interface CellText {
  text: string;
  /** Calendar days after the start day (time of day only), e.g. 1 for "+1d". */
  day: number;
}

export interface ResultsModel {
  /** Control points in the column order of `results.splits`. */
  points: ControlPointOut[];
  rows: RunnerRow[];
  filtered: RunnerRow[];
  matrix: (number | null)[][];
  interpolated: boolean[][];
  mode: DisplayMode;
  realTime: boolean;
  waves: boolean;
  startMs: number | null;
  timeZone: string;
  format: (value: number | null) => CellText;
}

/** Control points ordered like the results columns (both come sorted by `seq`; ids make sure). */
export function orderedPoints(race: RaceDetail, ids: readonly number[]): ControlPointOut[] {
  const byId = new Map(race.control_points.map((point) => [point.id, point]));
  const points = ids.map((id) => byId.get(id)).filter((point) => point !== undefined);
  return points.length === ids.length ? points : race.control_points;
}

/** How a cell value of the given display mode becomes text. */
export function cellFormatter(
  mode: DisplayMode,
  startMs: number | null,
  timeZone: string,
): (value: number | null) => CellText {
  if (mode === "elapsed") return (value) => ({ text: formatDuration(value), day: 0 });
  if (mode === "clock") {
    const offset = startMs === null ? 0 : zoneOffsetMs(startMs, timeZone);
    // One zone offset for the whole race (see dayOffset): plain arithmetic per cell
    // instead of an Intl.DateTimeFormat call keeps scrolling smooth.
    return (value) => ({
      text: value === null ? formatClockTime(null) : formatClockTime((value + offset) / 1000),
      day: value === null || startMs === null ? 0 : dayOffset(value, startMs, offset),
    });
  }
  return (value) => ({ text: formatPaceClock(value), day: 0 });
}

export function useRunnerRows(results: RaceResults): RunnerRow[] {
  return useMemo(() => buildRunnerRows(results), [results]);
}

/** Everything the results views derive from the race, the payload and the URL state. */
export function useResultsModel(
  race: RaceDetail,
  results: RaceResults,
  search: RaceSearch,
): ResultsModel {
  const points = useMemo(
    () => orderedPoints(race, results.control_point_ids),
    [race, results.control_point_ids],
  );
  const rows = useRunnerRows(results);
  const startMs = raceStartMs(race);
  const timeZone = raceTimeZone(race);
  const waves = useMemo(() => hasWaveStarts(results), [results]);
  const requested = search.view ?? "elapsed";
  const mode: DisplayMode = requested === "clock" && startMs === null ? "elapsed" : requested;
  const realTime = waves && search.real === true;

  const matrix = useMemo(
    () => displayMatrix(results, courseGeometry(points), { mode, realTime, startMs }),
    [results, points, mode, realTime, startMs],
  );

  const filtered = useMemo(
    () =>
      filterRows(rows, {
        sex: search.sex,
        category: search.cat,
        status: search.status,
        query: search.q,
      }),
    [rows, search.sex, search.cat, search.status, search.q],
  );

  const format = useMemo(() => cellFormatter(mode, startMs, timeZone), [mode, startMs, timeZone]);

  return {
    points,
    rows,
    filtered,
    matrix,
    interpolated: results.interpolated,
    mode,
    realTime,
    waves,
    startMs,
    timeZone,
    format,
  };
}
