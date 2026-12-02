import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { MyResult, RaceResults } from "@/lib/api/schema";
import { mockClaimedResults, NO_MODEL_RACE_ID, STALE_MODEL_RACE_ID } from "@/mocks/areas/races";
import { server } from "@/mocks/node";
import { renderApp } from "@/test/render-app";

// ECharts needs a real canvas; the chart's data, summary and table are tested instead.
vi.mock("./charts/bands-chart", () => ({
  default: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
}));

// jsdom has no layout: give the virtualized scroll containers a size.
const sizes = {
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth"),
};
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => 1200,
  });
});
afterAll(() => {
  if (sizes.offsetHeight)
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", sizes.offsetHeight);
  if (sizes.offsetWidth)
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", sizes.offsetWidth);
});

function claims(items: MyResult[]) {
  server.use(
    http.get("/api/me/results", () => HttpResponse.json({ items, min_training_results: 3 })),
  );
}

beforeEach(() => {
  claims([]);
});

async function resultsTable() {
  return screen.findByRole("table", { name: "Results of UTMB" });
}

describe("races list", () => {
  it("searches events without accents and opens one to list its races", async () => {
    const { user, location } = renderApp("/races");
    expect(await screen.findByText("12+ events")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Search events"), "echappee");
    expect(await screen.findByText("1 event")).toBeInTheDocument();
    expect(screen.getByText("Échappée Belle")).toBeInTheDocument();
    await waitFor(() => {
      expect(location().search).toEqual({ q: "echappee" });
    });

    // A single match opens by itself.
    const link = await screen.findByRole("link", { name: "Open Intégrale" });
    expect(link).toHaveAttribute("href", expect.stringMatching(/^\/races\/\d+$/));
  });

  it("filters by year and loads more pages", async () => {
    const { user, state } = renderApp("/races?year=2025");
    expect(await screen.findByText("12+ events")).toBeInTheDocument();
    // Years come from the API, newest first, with their event counts.
    const year = screen.getByLabelText("Year");
    await waitFor(() => {
      expect(
        within(year)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["All years", "2026 (2)", "2025 (17)", "2024 (6)"]);
    });
    expect(year).toHaveValue("2025");
    await user.click(screen.getByRole("button", { name: "Load more events" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Load more events" })).not.toBeInTheDocument();
    });
    expect(state.calls.filter((c) => c.path === "/api/events").at(-1)?.search).toMatch(
      /year=2025.*cursor=12|cursor=12.*year=2025/,
    );
  });

  it("dates races in their own zone and flags unreliable splits", async () => {
    renderApp("/races?q=mont-blanc&year=2025");
    const ccc = await screen.findByRole("link", { name: "Open CCC" });
    expect(ccc).toHaveTextContent("Splits may be unreliable");
    expect(ccc).toHaveAccessibleDescription(/don't add up/);
    const utmb = screen.getByRole("link", { name: "Open UTMB" });
    expect(utmb).not.toHaveTextContent("Splits may be unreliable");
    expect(utmb).toHaveTextContent("Fri, Aug 29, 2025");
  });

  it("shows an empty state with a way out", async () => {
    const { user } = renderApp("/races?q=zzzz");
    expect(await screen.findByText("No events match")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("12+ events")).toBeInTheDocument();
  });
});

describe("race results table", () => {
  it("virtualizes 2,034 rows with a column per control point", async () => {
    renderApp("/races/42");
    const table = await resultsTable();
    expect(table).toHaveAttribute("aria-rowcount", "2035");
    expect(
      within(table).getByRole("columnheader", { name: /Courmayeur.*79\.3 km/ }),
    ).toBeInTheDocument();
    const rows = within(table).getAllByRole("row");
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.length).toBeLessThan(80);
    expect(within(rows[1]!).getByText("COSTA")).toBeInTheDocument();
    expect(within(rows[1]!).getAllByText("20:17:41").length).toBeGreaterThan(0);
  });

  it("switches what cells show and keeps it in the URL", async () => {
    const { user, location } = renderApp("/races/42");
    const table = await resultsTable();
    const winner = () => within(table).getAllByRole("row")[1]!;
    // Les Houches, 7.9 km: elapsed 0:41:30 from an 18:00 Paris start.
    expect(within(winner()).getByText("0:41:30")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Time of day" }));
    expect(within(winner()).getByText("18:41:30")).toBeInTheDocument();
    expect(location().search).toMatchObject({ view: "clock" });

    await user.click(screen.getByRole("radio", { name: "Pace" }));
    // 41:30 over 7.9 km = 5:15 /km
    expect(within(winner()).getByText("5:15")).toBeInTheDocument();
    expect(location().search).toMatchObject({ view: "pace" });
  });

  it("offers own-wave time only for wave starts, and subtracts the offset", async () => {
    renderApp("/login");
    const payload = (await (
      await globalThis.fetch(new URL("/api/races/42/results", globalThis.location.origin))
    ).json()) as RaceResults;
    const k = payload.runners.wave_offset_seconds.indexOf(1800);
    const bib = payload.runners.bib[k]!;

    const { user } = renderApp(`/races/42?q=${bib}`);
    const table = await resultsTable();
    const startCell = () => within(within(table).getAllByRole("row")[1]!).getAllByRole("cell")[7]!;
    expect(startCell()).toHaveTextContent("0:30:00");
    await user.click(screen.getByRole("switch", { name: "Own wave start" }));
    await waitFor(() => {
      expect(startCell()).toHaveTextContent("0:00:00");
    });
  });

  it("has no own-wave toggle without wave starts", async () => {
    renderApp(`/races/${NO_MODEL_RACE_ID}`);
    await screen.findByRole("table");
    expect(screen.queryByRole("switch", { name: "Own wave start" })).not.toBeInTheDocument();
  });

  it("filters by status, sex and name", async () => {
    const { user, location } = renderApp("/races/42");
    await resultsTable();
    await user.selectOptions(screen.getByLabelText("Status"), "Did not start");
    await user.selectOptions(screen.getByLabelText("Sex"), "Women");
    expect(location().search).toMatchObject({ status: "dns", sex: "F" });
    const table = await resultsTable();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveTextContent(/DNS/);

    await user.type(screen.getByLabelText("Find a runner"), "nobody at all");
    expect(await screen.findByText("No runner matches these filters")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Clear filters" }).at(-1)!);
    await waitFor(() => {
      expect(location().search).toEqual({});
    });
  });

  it("marks estimated cells", async () => {
    renderApp("/races/42");
    const table = await resultsTable();
    expect(within(table).getAllByText("(estimated)", { exact: false }).length).toBeGreaterThan(0);
  });

  it("highlights and pins the user's own result", async () => {
    const { user, location } = renderApp("/races/42");
    // After renderApp: its default handlers would otherwise take precedence.
    claims(mockClaimedResults());
    const table = await resultsTable();
    await user.click(await screen.findByRole("button", { name: "Pin my result" }));
    expect(location().search).toMatchObject({ pin: true });
    const pinned = within(table).getAllByRole("row")[1]!;
    expect(pinned).toHaveTextContent("ROCA Víctor");
    expect(within(pinned).getByText("You")).toBeInTheDocument();
  });

  it("selects runners for the charts", async () => {
    const { user, location } = renderApp("/races/42");
    await resultsTable();
    const box = screen.getByRole("checkbox", { name: "Compare COSTA Óscar on the charts" });
    await user.click(box);
    await waitFor(() => {
      expect(location().search).toMatchObject({ sel: [420001] });
    });
    await user.click(screen.getByRole("link", { name: "View on chart" }));
    expect(location().search).toMatchObject({ tab: "charts", sel: [420001] });
    expect(await screen.findByRole("button", { name: "Remove COSTA Óscar" })).toBeInTheDocument();
  });
});

describe("race tabs", () => {
  it("keeps the tab in the URL", async () => {
    const { user, location } = renderApp("/races/42");
    await resultsTable();
    await user.click(screen.getByRole("link", { name: "Charts" }));
    expect(location().search).toEqual({ tab: "charts" });
    expect(screen.getByRole("link", { name: "Charts" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Results" })).not.toHaveAttribute("aria-current");
    expect(await screen.findByRole("img", { name: /Field and runners/ })).toBeInTheDocument();
    expect(screen.getByText(/half of the [\d,]+ finishers took under/)).toBeInTheDocument();
  });

  it("offers the chart as a table", async () => {
    const { user } = renderApp("/races/42?tab=charts");
    await user.click(await screen.findByRole("button", { name: "View as table" }));
    const table = screen.getByRole("table", { name: /percentiles/ });
    expect(within(table).getByRole("rowheader", { name: "Courmayeur" })).toBeInTheDocument();
  });

  it("shows a not-found state for unknown races", async () => {
    renderApp("/races/999999");
    expect(await screen.findByText("We couldn't find this race")).toBeInTheDocument();
  });
});

describe("objective", () => {
  it("validates the finish time before calling the API", async () => {
    const { user, state } = renderApp("/races/42?tab=objective");
    const input = await screen.findByLabelText("Target finish time");
    await user.click(screen.getByRole("button", { name: "Get splits" }));
    expect(input).toHaveAccessibleDescription(/Enter a finish time/);
    await user.type(input, "35h");
    await user.click(screen.getByRole("button", { name: "Get splits" }));
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/Use hours:minutes:seconds/);
    expect(state.calls.some((call) => call.path.endsWith("/objective"))).toBe(false);
  });

  it("shows target splits next to the neighbours' average", async () => {
    const { user, state, location } = renderApp("/races/42?tab=objective");
    await user.type(await screen.findByLabelText("Target finish time"), "35:00");
    await user.click(screen.getByRole("button", { name: "Get splits" }));

    expect(
      await screen.findByText(/Scaled from .+'s splits \(#\d+, finished in 3[45]:\d\d:\d\d\)/),
    ).toBeInTheDocument();
    expect(location().search).toMatchObject({ tab: "objective", goal: 126_000 });
    expect(state.calls).toContainEqual(
      expect.objectContaining({
        method: "POST",
        path: "/api/races/42/objective",
        csrf: "csrf-test-token",
      }),
    );
    const table = screen.getByRole("table", { name: "Target splits for 35:00:00" });
    const courmayeur = within(table).getByRole("rowheader", { name: "Courmayeur" }).closest("tr")!;
    const cells = within(courmayeur).getAllByRole("cell");
    expect(cells).toHaveLength(8);
    // Target pace and normalised pace are derived from the scaled target.
    expect(cells[4]).toHaveTextContent(/^\d+:\d\d$/);
    expect(cells[5]).toHaveTextContent(/^\d+:\d\d$/);
    // The target ends exactly at the requested time.
    const finish = within(table).getAllByRole("row").at(-1)!;
    expect(within(finish).getAllByRole("cell")[2]).toHaveTextContent("35:00:00");
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print pace card" })).toBeInTheDocument();
  });
});

describe("prediction", () => {
  it("shows segments, total and warnings", async () => {
    renderApp("/races/42?tab=predict");
    expect(await screen.findByText("Predicted finish")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Predicted time per segment" });
    expect(
      within(table).getByRole("rowheader", { name: /Chamonix → Les Houches/ }),
    ).toBeInTheDocument();
    expect(within(table).getByRole("rowheader", { name: "Total" })).toBeInTheDocument();
    expect(screen.getByText("Read this prediction with care")).toBeInTheDocument();
  });

  it("prints the splits as a card", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const { user } = renderApp("/races/42?tab=predict");
    await user.click(await screen.findByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledOnce();
    // The card is portalled to <body>, hidden on screen and shown only in print.
    const card = document.querySelector("[data-pace-card]");
    expect(card).toHaveTextContent("Your splits for");
    expect(card?.querySelectorAll("tbody tr").length).toBeGreaterThan(0);
    print.mockRestore();
  });

  it("asks to train a model when there is none", async () => {
    renderApp(`/races/${NO_MODEL_RACE_ID}?tab=predict`);
    expect(await screen.findByText("Train your model first")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Train my model" })).toHaveAttribute(
      "href",
      "/me/model",
    );
  });

  it("asks to retrain a stale model", async () => {
    renderApp(`/races/${STALE_MODEL_RACE_ID}?tab=predict`);
    expect(await screen.findByText("Your model needs retraining")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Retrain my model" })).toHaveAttribute(
      "href",
      "/me/model",
    );
  });
});

describe("legacy Streamlit links", () => {
  it("redirects to the race page", async () => {
    const { location } = renderApp("/race_results?event=utmbmontblanc&year=2025&race=utmb");
    expect(await screen.findByRole("heading", { level: 1, name: "UTMB" })).toBeInTheDocument();
    expect(location().pathname).toBe("/races/42");
  });

  it("says when the race doesn't exist", async () => {
    renderApp("/race_results?event=nope&year=2025&race=x");
    expect(await screen.findByText("We couldn't find that race")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse races" })).toHaveAttribute("href", "/races");
  });
});
