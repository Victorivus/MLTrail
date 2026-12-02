/** Runner rows built from the columnar results payload, and the table's filters. */
import type { RaceResults, ResultStatus } from "@/lib/api/schema";

import { lastPassage } from "./splits";

export const RESULT_STATUSES = [
  "finished",
  "dnf",
  "dns",
  "dsq",
  "unknown",
] as const satisfies readonly ResultStatus[];

export function parseResultStatus(value: unknown): ResultStatus | undefined {
  return RESULT_STATUSES.find((status) => status === value);
}

export interface RunnerRow {
  /** Index into the columnar arrays (and `splits[cp][index]`). */
  index: number;
  id: number;
  bib: string;
  surname: string;
  name: string;
  sex: string | null;
  category: string | null;
  position: number | null;
  sexPosition: number | null;
  categoryPosition: number | null;
  status: ResultStatus;
  finishSeconds: number | null;
  waveOffset: number | null;
  /** Last control point with a time, or null if never timed. */
  lastPoint: number | null;
  /** Folded "surname name name surname bib", for accent-insensitive search. */
  haystack: string;
}

/** Lower case without diacritics: "Müller García" → "muller garcia". */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function buildRunnerRows(results: Pick<RaceResults, "runners" | "splits">): RunnerRow[] {
  const r = results.runners;
  return r.id.map((id, index) => {
    const surname = r.surname[index] ?? "";
    const name = r.name[index] ?? "";
    const bib = r.bib[index] ?? "";
    return {
      index,
      id,
      bib,
      surname,
      name,
      sex: r.sex[index] ?? null,
      category: r.category[index] ?? null,
      position: r.position[index] ?? null,
      sexPosition: r.sex_position[index] ?? null,
      categoryPosition: r.category_position[index] ?? null,
      status: r.status[index] ?? "unknown",
      finishSeconds: r.finish_seconds[index] ?? null,
      waveOffset: r.wave_offset_seconds[index] ?? null,
      lastPoint: lastPassage(results.splits, index),
      haystack: foldText(`${surname} ${name} ${name} ${surname} ${bib}`),
    };
  });
}

export function runnerName(row: Pick<RunnerRow, "surname" | "name">): string {
  return [row.surname, row.name].filter(Boolean).join(" ");
}

export interface RowFilters {
  sex?: string | undefined;
  category?: string | undefined;
  status?: ResultStatus | undefined;
  query?: string | undefined;
}

export function hasFilters({ sex, category, status, query }: RowFilters): boolean {
  return [sex, category, status, query?.trim()].some(
    (value) => value !== undefined && value !== "",
  );
}

/** Rows matching every filter; the query matches all its words in any order. */
export function filterRows(rows: readonly RunnerRow[], filters: RowFilters): RunnerRow[] {
  const words = filters.query ? foldText(filters.query).split(/\s+/).filter(Boolean) : [];
  return rows.filter(
    (row) =>
      (!filters.sex || row.sex === filters.sex) &&
      (!filters.category || row.category === filters.category) &&
      (!filters.status || row.status === filters.status) &&
      words.every((word) => row.haystack.includes(word)),
  );
}

/** Distinct non-empty values of a row attribute, sorted, for filter menus. */
export function distinctValues(
  rows: readonly RunnerRow[],
  pick: (row: RunnerRow) => string | null,
): string[] {
  const values = new Set<string>();
  for (const row of rows) {
    const value = pick(row);
    if (value) values.add(value);
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}
