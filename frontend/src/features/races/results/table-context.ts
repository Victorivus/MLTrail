import { createContext, useContext } from "react";

import type { ResultsModel } from "./use-results-model";

/**
 * What cells need beyond their row. Passed through context so the column
 * definitions stay stable: new cell renderers would remount every visible cell.
 */
export interface TableCellState {
  model: ResultsModel;
  ownIds: ReadonlySet<number>;
  selected: ReadonlySet<number>;
  full: boolean;
  onToggleSelected: (runnerId: number) => void;
}

export const TableCellContext = createContext<TableCellState | null>(null);

export function useTableCells(): TableCellState {
  const value = useContext(TableCellContext);
  if (!value) throw new Error("Table cells must render inside <TableCellContext>");
  return value;
}
