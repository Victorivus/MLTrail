import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createMockState } from "@/mocks/state";
import { renderApp } from "@/test/render-app";

import { INGESTION_POLL_MS, ingestionPollInterval } from "./api";

async function runsList() {
  return within(
    await screen.findByRole("list", { name: "Ingestion runs, newest first" }, { timeout: 3000 }),
  );
}

/** The list item of run #id. */
function runRow(list: Awaited<ReturnType<typeof runsList>>, id: number) {
  return list.getByText(`#${id}`).closest("li")!;
}

describe("admin ingestion", () => {
  it("is a 404 for non-admins, without calling the admin API", async () => {
    const { state } = renderApp("/admin/ingestion", {
      me: { ...createMockState().me, role: "user" },
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "This trail doesn't go anywhere" }),
    ).toBeInTheDocument();
    expect(state.calls.some((call) => call.path.startsWith("/api/admin"))).toBe(false);
  });

  it("is a tab of the admin area", async () => {
    const { user, location } = renderApp("/admin");
    const nav = await screen.findByRole("navigation", { name: "Admin sections" });
    expect(within(nav).getByRole("link", { name: "People" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(within(nav).getByRole("link", { name: "Race data" }));

    expect(await runsList()).toBeTruthy();
    expect(location().pathname).toBe("/admin/ingestion");
    expect(within(nav).getByRole("link", { name: "Race data" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(document.title).toMatch(/^Race data/);
  });

  it("shows each run's status, progress, counters and errors", async () => {
    renderApp("/admin/ingestion");
    const list = await runsList();

    const running = within(runRow(list, 40));
    expect(running.getByText("Catalog sync")).toBeInTheDocument();
    expect(running.getByText("Running")).toBeInTheDocument();
    const progress = running.getByRole("progressbar", { name: "Progress of run #40" });
    expect(progress).toHaveAttribute("aria-valuenow", "42");
    expect(running.getByText("Checked 5 of 12 new editions")).toBeInTheDocument();
    const counters = within(running.getByLabelText("Counters of run #40"));
    expect(counters.getByText("331")).toBeInTheDocument();
    expect(counters.getByText("races queued")).toBeInTheDocument();
    expect(running.getByText("1 warning")).toBeInTheDocument();
    expect(running.getByText("Queued 6 minutes ago by the worker")).toBeInTheDocument();

    const failed = within(runRow(list, 39));
    expect(failed.getByText("Failed")).toBeInTheDocument();
    expect(
      failed.getByText("LiveTrail has no course for transgrancanaria 2026 kids."),
    ).toBeInTheDocument();
    expect(failed.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();

    const imported = within(runRow(list, 37));
    expect(imported.getByText("utmb 2026 · ccc")).toBeInTheDocument();
    expect(imported.getByRole("link", { name: "Open the race" })).toHaveAttribute(
      "href",
      "/races/1",
    );
  });

  it("queues a catalog sync", async () => {
    const { user, state } = renderApp("/admin/ingestion");
    await runsList();

    await user.click(screen.getByRole("checkbox", { name: /this year's editions/ }));
    await user.click(screen.getByRole("button", { name: "Sync now" }));

    expect(
      await screen.findByText("Run #42 is queued. Follow it in the list below."),
    ).toBeVisible();
    const list = await runsList();
    await waitFor(() => {
      expect(within(runRow(list, 42)).getByText("archived editions only")).toBeInTheDocument();
    });
    expect(state.calls).toContainEqual({
      method: "POST",
      path: "/api/admin/ingestion-runs",
      search: "",
      csrf: "csrf-test-token",
    });
  });

  it("checks the import form before queueing a race", async () => {
    const { user, state } = renderApp("/admin/ingestion");
    await runsList();
    const event = screen.getByLabelText("Event code");

    await user.type(event, "UTMB 2024");
    await user.type(screen.getByLabelText("Year"), "24");
    await user.type(screen.getByLabelText("Race code"), "ccc");
    await user.click(screen.getByRole("button", { name: "Queue import" }));

    expect(event).toHaveAccessibleDescription(/Lowercase letters, digits and hyphens/);
    expect(screen.getByLabelText("Year")).toHaveAccessibleDescription(/between 1990 and 2100/);
    expect(state.calls.some((call) => call.method === "POST")).toBe(false);

    await user.clear(event);
    await user.type(event, "utmb");
    await user.clear(screen.getByLabelText("Year"));
    await user.type(screen.getByLabelText("Year"), "2024");
    await user.click(screen.getByRole("button", { name: "Queue import" }));

    expect(await screen.findByText(/Run #42 is queued/)).toBeInTheDocument();
    const list = await runsList();
    await waitFor(() => {
      expect(within(runRow(list, 42)).getByText("utmb 2024 · ccc")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Race code")).toHaveValue("");
  });

  it("queues a backfill and reports an unknown race", async () => {
    const { user } = renderApp("/admin/ingestion");
    await runsList();
    const race = screen.getByLabelText("Race ID");

    await user.type(race, "999");
    await user.click(screen.getByRole("button", { name: "Queue backfill" }));
    expect(await screen.findByText(/couldn't find|not found|doesn't exist/i)).toBeInTheDocument();

    await user.clear(race);
    await user.type(race, "7");
    await user.click(screen.getByRole("button", { name: "Queue backfill" }));
    const list = await runsList();
    await waitFor(() => {
      expect(within(runRow(list, 42)).getByText("race #7")).toBeInTheDocument();
    });
  });

  it("cancels a queued run after confirmation", async () => {
    const { user, state } = renderApp("/admin/ingestion");
    const list = await runsList();

    await user.click(within(runRow(list, 41)).getByRole("button", { name: "Cancel run #41" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Cancel run #41?" });
    expect(dialog).toHaveTextContent("It won't start.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel run" }));

    await waitFor(() => {
      expect(within(runRow(list, 41)).getByText("Cancelled")).toBeInTheDocument();
    });
    expect(state.calls).toContainEqual({
      method: "DELETE",
      path: "/api/admin/ingestion-runs/41",
      search: "",
      csrf: "csrf-test-token",
    });
  });

  it("asks a running run to stop", async () => {
    const { user } = renderApp("/admin/ingestion");
    const list = await runsList();

    await user.click(within(runRow(list, 40)).getByRole("button", { name: "Cancel run #40" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Cancel run #40?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel run" }));

    await waitFor(() => {
      expect(within(runRow(list, 40)).getByText("Cancelling")).toBeInTheDocument();
    });
    expect(within(runRow(list, 40)).getByRole("button", { name: "Cancel run #40" })).toBeDisabled();
  });

  it("polls only while a run is queued or running", () => {
    const list = { items: [], next_cursor: null };
    expect(ingestionPollInterval({ ...list, active: true })).toBe(INGESTION_POLL_MS);
    expect(ingestionPollInterval({ ...list, active: false })).toBe(false);
    expect(ingestionPollInterval(undefined)).toBe(false);
  });
});
