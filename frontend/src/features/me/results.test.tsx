import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render-app";

const searches = (calls: ReturnType<typeof renderApp>["state"]["calls"]) =>
  calls.filter((call) => call.path === "/api/results/search");

describe("my results: search", () => {
  it("waits for 2 characters, then searches once per pause in typing", async () => {
    const { user, state, location } = renderApp("/me/results");
    const input = await screen.findByLabelText("Runner name");

    await user.type(input, "g");
    expect(await screen.findByText("Start typing your name")).toBeInTheDocument();

    await user.type(input, "arcia");
    const list = await screen.findByRole("list", { name: "Search results" });
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(5);

    // Six keystrokes inside the 250 ms debounce: one request, for the full term.
    expect(searches(state.calls)).toEqual([
      expect.objectContaining({ search: "?q=garcia&limit=25" }),
    ]);
    // The term is kept in the URL, so a reload shows the same search.
    await waitFor(() => {
      expect(location().search).toEqual({ q: "garcia" });
    });
  });

  it("shows each match's race date, distance and climb", async () => {
    renderApp("/me/results?q=garcia");
    const list = await screen.findByRole("list", { name: "Search results" });
    const ccc = within(list).getAllByRole("listitem")[0]!;
    expect(ccc).toHaveTextContent("Aug 30, 2024 · 101 km · +6,100 m");
  });

  it("restores the search from ?q= and tolerates accents and typos", async () => {
    renderApp("/me/results?q=garsia%20victor");
    const list = await screen.findByRole("list", { name: "Search results" });
    expect(within(list).getAllByText("Víctor GARCÍA")[0]).toBeInTheDocument();
    expect(screen.getByLabelText("Runner name")).toHaveValue("garsia victor");
  });

  it("says so when nobody matches", async () => {
    renderApp("/me/results?q=zzyzx");
    expect(await screen.findByText("No runners match “zzyzx”")).toBeInTheDocument();
  });
});

describe("my results: claiming", () => {
  it("claims a result with “This is me” and unclaims it again", async () => {
    const { user, state } = renderApp("/me/results?q=garcia");
    const claimed = await screen.findByRole("list", { name: "Your claimed results" });
    expect(within(claimed).getAllByRole("listitem")).toHaveLength(4);

    const toggle = await screen.findByRole("button", {
      name: "This is me: Victor GARCIA, Grand Trail des Templiers, Festival des Templiers 2023",
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);
    // Optimistic: pressed and listed (with the course facts from the hit) before the server answers.
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const row = within(claimed).getByText("Grand Trail des Templiers").closest("li")!;
    expect(row).toHaveTextContent("80 km · +3,500 m");
    await waitFor(() => {
      expect(state.calls).toContainEqual({
        method: "POST",
        path: "/api/me/results",
        search: "",
        csrf: "csrf-test-token",
      });
    });

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => {
      expect(within(claimed).queryByText("Grand Trail des Templiers")).not.toBeInTheDocument();
    });
    expect(state.calls.some((call) => call.method === "DELETE")).toBe(true);
  });

  it("switches a claimed result in and out of training", async () => {
    const { user, state } = renderApp("/me/results");
    expect(await screen.findByText("3 of 4 used for training")).toBeInTheDocument();

    const sainte = screen.getByRole("switch", {
      name: "Use for training: SaintéLyon, SaintéLyon 2022",
    });
    expect(sainte).not.toBeChecked();
    await user.click(sainte);

    expect(sainte).toBeChecked();
    expect(await screen.findByText("4 of 4 used for training")).toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "PATCH", path: "/api/me/results/50003" }),
    );
  });
});
