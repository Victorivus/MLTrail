/**
 * Split editing with undo/redo, as a pure reducer. Every edit (add, move,
 * remove, replace, clear) is one undo step; a drag is committed once, on drop.
 * Splits stay sorted, rounded to the metre and at least MIN_SPLIT_GAP_KM from
 * each other and from the start/finish (the server would drop them otherwise).
 */
import { MAX_SPLITS, MIN_SPLIT_GAP_KM, normalizeCuts, roundKm } from "./profile";

const HISTORY_LIMIT = 100;

export interface SplitsState {
  totalKm: number;
  past: number[][];
  present: number[];
  future: number[][];
}

export type SplitsAction =
  | { type: "add"; km: number }
  | { type: "move"; index: number; km: number }
  | { type: "remove"; index: number }
  | { type: "replace"; splits: readonly number[] }
  | { type: "clear" }
  | { type: "undo" }
  | { type: "redo" };

export function initSplits(splits: readonly number[], totalKm: number): SplitsState {
  return { totalKm, past: [], present: normalizeCuts(splits, totalKm), future: [] };
}

export type AddCheck = "ok" | "outside" | "tooClose" | "tooMany";

/** Whether a split can go at `km`, and why not. */
export function checkNewSplit(splits: readonly number[], km: number, totalKm: number): AddCheck {
  if (!Number.isFinite(km) || km <= 0 || km >= totalKm) return "outside";
  if (km < MIN_SPLIT_GAP_KM || km > totalKm - MIN_SPLIT_GAP_KM) return "tooClose";
  if (splits.some((split) => Math.abs(split - km) < MIN_SPLIT_GAP_KM)) return "tooClose";
  if (splits.length >= MAX_SPLITS) return "tooMany";
  return "ok";
}

/** Where split `index` may go: between its neighbours (or the ends), keeping the gap. */
export function moveBounds(
  splits: readonly number[],
  index: number,
  totalKm: number,
): [number, number] {
  const previous = index > 0 ? (splits[index - 1] ?? 0) : 0;
  const next = index < splits.length - 1 ? (splits[index + 1] ?? totalKm) : totalKm;
  return [roundKm(previous + MIN_SPLIT_GAP_KM), roundKm(next - MIN_SPLIT_GAP_KM)];
}

export function clampMove(
  splits: readonly number[],
  index: number,
  km: number,
  totalKm: number,
): number {
  const [min, max] = moveBounds(splits, index, totalKm);
  return roundKm(Math.min(max, Math.max(min, km)));
}

function sameSplits(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function commit(state: SplitsState, next: number[]): SplitsState {
  if (sameSplits(state.present, next)) return state;
  return {
    ...state,
    past: [...state.past, state.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
  };
}

export function splitsReducer(state: SplitsState, action: SplitsAction): SplitsState {
  const { present, totalKm } = state;
  switch (action.type) {
    case "add": {
      const km = roundKm(action.km);
      if (checkNewSplit(present, km, totalKm) !== "ok") return state;
      return commit(
        state,
        [...present, km].sort((a, b) => a - b),
      );
    }
    case "move": {
      if (action.index < 0 || action.index >= present.length) return state;
      const km = clampMove(present, action.index, action.km, totalKm);
      return commit(
        state,
        present.map((value, i) => (i === action.index ? km : value)),
      );
    }
    case "remove": {
      if (action.index < 0 || action.index >= present.length) return state;
      return commit(
        state,
        present.filter((_, i) => i !== action.index),
      );
    }
    case "replace":
      return commit(state, normalizeCuts(action.splits, totalKm).slice(0, MAX_SPLITS));
    case "clear":
      return commit(state, []);
    case "undo": {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        ...state,
        past: state.past.slice(0, -1),
        present: previous,
        future: [present, ...state.future],
      };
    }
    case "redo": {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { ...state, past: [...state.past, present], present: next, future: rest };
    }
  }
}
