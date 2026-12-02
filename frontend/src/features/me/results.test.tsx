import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render-app";

const searches = (calls: ReturnType<typeof renderApp>["state"]["calls"]) =>
  calls.filter((call) => call.path === "/api/results/search");

describe("my results: search", () => {
  it("waits for 2 characters, then searches once per pause in typing", async () => {
    const { user, state, location } = renderApp("/me/results");
    await user.click(await screen.findByRole("button", { name: "Add results" }));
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
    // The search dialog is modal, so the page behind it is hidden from the accessibility tree.
    const claimed = await screen.findByRole("region", {
      name: "Your claimed results",
      hidden: true,
    });
    expect(within(claimed).getAllByRole("listitem", { hidden: true })).toHaveLength(4);

    const toggle = await screen.findByRole("button", {
      name: "This is me: Victor GARCIA, Grand Trail des Templiers, Festival des Templiers 2023",
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);
    // Optimistic: pressed and listed (with the course facts from the hit) before the server answers.
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const row = within(claimed).getByText("Grand Trail des Templiers").closest("li")!;
    expect(row).toHaveTextContent("Festival des Templiers · 80 km · 3,500 m D+");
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

  it("suggests the same name in other races and adds one with a click", async () => {
    const { user, state } = renderApp("/me/results");
    const suggested = await screen.findByRole("list", { name: "Suggested results" });
    expect(screen.getByText(/that looks? like yours$/)).toBeInTheDocument();

    const addTempliers = within(suggested).getByRole("button", {
      name: "Add Grand Trail des Templiers, Festival des Templiers 2023",
    });
    await user.click(addTempliers);

    const claimed = screen.getByRole("region", { name: "Your claimed results" });
    expect(within(claimed).getByText("Grand Trail des Templiers")).toBeInTheDocument();
    // Claimed suggestions leave the list straight away.
    expect(addTempliers).not.toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/me/results" }),
    );
  });
});

describe("my results: not me", () => {
  it("hides a suggestion for good with “Not me”", async () => {
    const { user, state } = renderApp("/me/results");
    const suggested = await screen.findByRole("list", { name: "Suggested results" });
    const notMe = within(suggested).getByRole("button", {
      name: "Not me: Grand Trail des Templiers, Festival des Templiers 2023",
    });

    await user.click(notMe);

    expect(notMe).not.toBeInTheDocument();
    await waitFor(() => {
      expect(
        state.calls.some(
          (call) =>
            call.method === "POST" &&
            /^\/api\/me\/results\/suggestions\/\d+\/dismiss$/.test(call.path),
        ),
      ).toBe(true);
    });
    // Not claimed, and still not suggested after the refetch.
    const claimed = screen.getByRole("region", { name: "Your claimed results" });
    expect(within(claimed).queryByText("Grand Trail des Templiers")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /^Not me: Grand Trail des Templiers/ }),
      ).not.toBeInTheDocument();
    });
  });
});

describe("my results: profile", () => {
  it("heads the page with the runner's name, totals and finishes by year", async () => {
    renderApp("/me/results");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Victor Garcia" }),
    ).toBeInTheDocument();
    const stats = screen.getByLabelText("Your racing in numbers");
    expect(stats).toHaveTextContent("climbed");
    expect(stats).toHaveTextContent("on your feet");
    expect(screen.getByRole("img", { name: /finished races as mountains/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: /2024/ })).toBeInTheDocument();
  });

  it("closes the search and drops ?q= when done", async () => {
    const { user, location } = renderApp("/me/results?q=garcia");
    await screen.findByRole("list", { name: "Search results" });
    await user.click(screen.getAllByRole("button", { name: "Done" }).at(-1)!);
    await waitFor(() => {
      expect(location().search).toEqual({});
    });
    expect(screen.queryByLabelText("Runner name")).not.toBeInTheDocument();
  });
});
