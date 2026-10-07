import { describe, expect, it } from "vitest";

import type { EventDetail, EventPage, RaceDetail, RaceResults, RaceStats } from "@/lib/api/schema";
import { renderApp } from "@/test/render-app";

import { mockClaimedResults, NO_MODEL_RACE_ID, OWN_RESULT_BIB, SHOWCASE_RACE_ID } from "./races";

async function getJson<T>(path: string): Promise<T> {
  const response = await globalThis.fetch(new URL(path, globalThis.location.origin));
  return (await response.json()) as T;
}

describe("races mock data", () => {
  it("generates a big, realistic showcase race", async () => {
    renderApp("/login");
    const results = await getJson<RaceResults>(`/api/races/${SHOWCASE_RACE_ID}/results`);
    const r = results.runners;
    const finishers = r.status.filter((status) => status === "finished").length;
    const finish = r.finish_seconds.filter((value): value is number => value !== null);

    expect(r.id).toHaveLength(2034);
    expect(results.splits).toHaveLength(25);
    expect(results.splits[0]).toHaveLength(2034);
    expect(finishers / r.id.length).toBeGreaterThan(0.55);
    expect(finishers / r.id.length).toBeLessThan(0.85);
    expect(r.status).toContain("dnf");
    expect(r.status).toContain("dns");
    expect(r.status).toContain("dsq");
    expect(Math.min(...finish)).toBeGreaterThan(18 * 3600);
    expect(Math.max(...finish)).toBeLessThan(48 * 3600);
    expect(new Set(r.wave_offset_seconds)).toEqual(new Set([null, 900, 1800]));
    expect(results.interpolated.flat().filter(Boolean).length).toBeGreaterThan(500);
    expect(r.bib).toContain(OWN_RESULT_BIB);
    // Fastest first, positions only for finishers.
    expect(r.position.slice(0, 3)).toEqual([1, 2, 3]);
    expect(finish.slice(0, 50)).toEqual([...finish.slice(0, 50)].sort((a, b) => a - b));
  });

  it("is deterministic and matches the claimed result", async () => {
    renderApp("/login");
    const results = await getJson<RaceResults>(`/api/races/${SHOWCASE_RACE_ID}/results`);
    const [claim] = mockClaimedResults();
    expect(results.runners.id).toContain(claim!.result_id);
  });

  it("gives every race its own id", async () => {
    renderApp("/login");
    const ids: number[] = [];
    let cursor: string | null = "0";
    while (cursor !== null) {
      const page: EventPage = await getJson(`/api/events?limit=200&cursor=${cursor}`);
      for (const event of page.items) {
        const detail: EventDetail = await getJson(`/api/events/${event.id}`);
        ids.push(...detail.races.map((race) => race.id));
      }
      cursor = page.next_cursor;
    }
    expect(new Set(ids).size).toBe(ids.length);
    const pirineu: RaceDetail = await getJson(`/api/races/${NO_MODEL_RACE_ID}`);
    expect(pirineu.event.code).toBe("pirineu");
  });

  it("computes stats from finishers", async () => {
    renderApp("/login");
    const stats = await getJson<RaceStats>(`/api/races/${SHOWCASE_RACE_ID}/stats`);
    const finish = stats.control_points.at(-1)!;
    expect(finish.runners).toBe(stats.finishers);
    expect(finish.elapsed_seconds!.p10).toBeLessThan(finish.elapsed_seconds!.p50);
    expect(finish.elapsed_seconds!.p50).toBeLessThan(finish.elapsed_seconds!.p90);
    expect(stats.control_points[0]!.pace_seconds_per_km).toBeNull();
  });
});
