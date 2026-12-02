import { describe, expect, it } from "vitest";

import {
  checkNewSplit,
  clampMove,
  initSplits,
  moveBounds,
  splitsReducer,
  type SplitsAction,
} from "./splits";

function run(actions: SplitsAction[], initial: number[] = [], total = 50) {
  return actions.reduce(splitsReducer, initSplits(initial, total));
}

describe("split editing", () => {
  it("starts from the saved splits, cleaned", () => {
    expect(initSplits([30, 10, 10.1, 0.05], 50).present).toEqual([10, 30]);
  });

  it("adds splits in order, rounded to the metre", () => {
    const state = run([
      { type: "add", km: 20.12345 },
      { type: "add", km: 5 },
    ]);
    expect(state.present).toEqual([5, 20.123]);
    expect(state.past).toEqual([[], [20.123]]);
  });

  it("refuses splits outside the course or too close to another one or to the ends", () => {
    expect(checkNewSplit([10], 10.1, 50)).toBe("tooClose");
    expect(checkNewSplit([10], 0.1, 50)).toBe("tooClose");
    expect(checkNewSplit([10], 49.9, 50)).toBe("tooClose");
    expect(checkNewSplit([10], 0, 50)).toBe("outside");
    expect(checkNewSplit([10], 51, 50)).toBe("outside");
    expect(checkNewSplit([10], Number.NaN, 50)).toBe("outside");
    expect(checkNewSplit([10], 20, 50)).toBe("ok");
    const state = run([{ type: "add", km: 10.1 }], [10]);
    expect(state.present).toEqual([10]);
    expect(state.past).toHaveLength(0);
  });

  it("moves a split between its neighbours, keeping the gap", () => {
    expect(moveBounds([10, 20, 30], 1, 50)).toEqual([10.2, 29.8]);
    expect(clampMove([10, 20, 30], 1, 35, 50)).toBe(29.8);
    expect(clampMove([10, 20, 30], 0, -4, 50)).toBe(0.2);
    expect(run([{ type: "move", index: 1, km: 25 }], [10, 20, 30]).present).toEqual([10, 25, 30]);
    expect(run([{ type: "move", index: 2, km: 99 }], [10, 20, 30]).present).toEqual([10, 20, 49.8]);
  });

  it("removes, replaces and clears", () => {
    expect(run([{ type: "remove", index: 0 }], [10, 20]).present).toEqual([20]);
    expect(run([{ type: "replace", splits: [40, 5, 5.1] }], [10]).present).toEqual([5, 40]);
    expect(run([{ type: "clear" }], [10, 20]).present).toEqual([]);
  });

  it("does not record no-op edits", () => {
    const state = run([
      { type: "clear" },
      { type: "remove", index: 3 },
      { type: "move", index: 0, km: 1 },
    ]);
    expect(state.past).toHaveLength(0);
  });

  it("undoes and redoes, and a new edit drops the redo stack", () => {
    let state = run([
      { type: "add", km: 10 },
      { type: "add", km: 20 },
      { type: "move", index: 0, km: 15 },
    ]);
    expect(state.present).toEqual([15, 20]);

    state = splitsReducer(state, { type: "undo" });
    expect(state.present).toEqual([10, 20]);
    state = splitsReducer(state, { type: "undo" });
    expect(state.present).toEqual([10]);
    state = splitsReducer(state, { type: "redo" });
    expect(state.present).toEqual([10, 20]);
    expect(state.future).toEqual([[15, 20]]);

    state = splitsReducer(state, { type: "add", km: 30 });
    expect(state.present).toEqual([10, 20, 30]);
    expect(state.future).toEqual([]);
    expect(splitsReducer(state, { type: "redo" })).toBe(state);
  });

  it("ignores undo with no history", () => {
    const state = initSplits([], 50);
    expect(splitsReducer(state, { type: "undo" })).toBe(state);
  });

  it("applies an even split as one undoable step", () => {
    let state = run([{ type: "replace", splits: [10, 20, 30, 40] }], [25]);
    expect(state.present).toEqual([10, 20, 30, 40]);
    state = splitsReducer(state, { type: "undo" });
    expect(state.present).toEqual([25]);
  });
});
