import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import type { CourseSummary } from "@/lib/api/schema";
import { server } from "@/mocks/node";
import { renderApp } from "@/test/render-app";

/** Call after renderApp: later handlers win. */
function courses(items: CourseSummary[]) {
  server.use(http.get("/api/courses", () => HttpResponse.json({ items })));
}

const COURSE: CourseSummary = {
  id: "a1b2c3d4-0000-4000-8000-000000000001",
  name: "Lavaredo Ultra Trail",
  distance_km: 120.1,
  gain_m: 5800,
  loss_m: 5800,
  dem_status: "ready",
  created_at: "2026-09-01T10:00:00Z",
  updated_at: "2026-10-01T10:00:00Z",
};

describe("home", () => {
  it("summarises the active model, recent races and saved courses", async () => {
    renderApp("/");
    courses([COURSE]);

    expect(
      await screen.findByRole("heading", { name: "Typically within ±18 min per leg" }),
    ).toBeInTheDocument();

    // Newest race first by start time: CCC (Aug 2024), MaXi-Race (May 2024), Bourbon (Oct 2023).
    const races = await screen.findByRole("list", { name: "Your most recent claimed results" });
    const links = within(races).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["CCC", "MaXi-Race", "Trail de Bourbon"]);
    expect(links[0]).toHaveAttribute("href", "/races/1101");

    const saved = await screen.findByRole("list", { name: "Your most recent courses" });
    expect(within(saved).getByRole("link", { name: "Lavaredo Ultra Trail" })).toHaveAttribute(
      "href",
      `/courses/${COURSE.id}`,
    );
  });

  it("sorts recent races by start time, races without one last", async () => {
    const view = renderApp("/");
    courses([]);
    const event = { id: 1, code: "e", name: "Event", year: 2025, country: null };
    const result = (id: number, race: string, start: string | null) => ({
      result_id: id,
      include_in_training: true,
      added_at: "2026-01-01T00:00:00Z",
      surname: "GARCIA",
      name: "Victor",
      bib: "1",
      status: "finished" as const,
      finish_seconds: 3600,
      position: 1,
      event,
      race_id: id,
      race_name: race,
      race_start_at: start,
      distance_km: null,
      elevation_gain_m: null,
    });
    server.use(
      http.get("/api/me/results", () =>
        HttpResponse.json({
          items: [
            result(1, "Undated", null),
            result(2, "Older", "2024-03-01T08:00:00Z"),
            result(3, "Newer", "2025-06-01T08:00:00Z"),
          ],
          min_training_results: 3,
        }),
      ),
    );
    await view.queryClient.invalidateQueries({ queryKey: ["me", "results"] });

    const races = await screen.findByRole("list", { name: "Your most recent claimed results" });
    await waitFor(() => {
      expect(
        within(races)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(["Newer", "Older", "Undated"]);
    });
  });

  it("offers to add a course when there are none", async () => {
    renderApp("/");
    courses([]);
    expect(await screen.findByText("No courses yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Add a course/ })).toHaveAttribute(
      "href",
      "/prediction?tab=gpx",
    );
  });

  it("opens My results with the quick search", async () => {
    const { user, location } = renderApp("/");
    courses([]);
    await user.type(await screen.findByLabelText("Find a result by name"), "garcia");
    await user.click(screen.getByRole("button", { name: "Search" }));

    // My results opens with its search dialog, prefilled.
    expect(await screen.findByRole("dialog", { name: "Add results" })).toBeVisible();
    expect(location().search).toEqual({ q: "garcia" });
    expect(screen.getByLabelText("Runner name")).toHaveValue("garcia");
  });
});
