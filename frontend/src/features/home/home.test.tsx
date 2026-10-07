import { screen, within } from "@testing-library/react";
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

    const races = await screen.findByRole("list", { name: "Your most recent claimed results" });
    const firstRace = within(races).getAllByRole("listitem")[0]!;
    expect(within(firstRace).getByRole("link", { name: "CCC" })).toHaveAttribute(
      "href",
      "/races/1101",
    );

    const saved = await screen.findByRole("list", { name: "Your most recent courses" });
    expect(within(saved).getByRole("link", { name: "Lavaredo Ultra Trail" })).toHaveAttribute(
      "href",
      `/courses/${COURSE.id}`,
    );
  });

  it("offers to add a course when there are none", async () => {
    renderApp("/");
    courses([]);
    expect(await screen.findByText("No courses yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Add a course/ })).toHaveAttribute("href", "/courses");
  });

  it("opens My results with the quick search", async () => {
    const { user, location } = renderApp("/");
    courses([]);
    await user.type(await screen.findByLabelText("Find a result by name"), "garcia");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByRole("heading", { level: 1, name: "My results" })).toBeVisible();
    expect(location().search).toEqual({ q: "garcia" });
    expect(screen.getByLabelText("Runner name")).toHaveValue("garcia");
  });
});
