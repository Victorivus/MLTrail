import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { server } from "@/mocks/node";
import { renderApp } from "@/test/render-app";

// MapLibre needs WebGL and ECharts a canvas: neither exists in jsdom. The profile's
// interactive overlay is plain HTML and stays real.
vi.mock("./components/course-map", () => ({ default: () => <div data-testid="map" /> }));
vi.mock("./components/profile-chart", () => ({
  default: () => <div data-testid="profile-chart" />,
}));
vi.mock("./components/cumulative-chart", () => ({
  default: () => <div data-testid="cumulative-chart" />,
}));

const CHAMONIX = "/courses/6f1c1e0a-3b7d-4c58-9e1a-2f6b8d4a7c01";
const PARADISO = "/courses/d4e8f1a2-7c9b-4e3d-a5f6-1b2c3d4e5f03";

function gpx(points: [number, number, number][], waypoints = "") {
  const trkpts = points
    .map(([lat, lon, ele]) => `<trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele></trkpt>`)
    .join("");
  return `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${waypoints}<trk><trkseg>${trkpts}</trkseg></trk></gpx>`;
}

const SAMPLE = gpx(
  Array.from({ length: 200 }, (_, i) => [
    45.9 + i * 0.0004,
    6.87 + i * 0.0003,
    1000 + 400 * Math.sin(i / 30),
  ]),
  '<wpt lat="45.94" lon="6.9"><name>Refuge</name></wpt>',
);

function problem(status: number, type: string, detail: string) {
  return HttpResponse.json(
    { type, title: "Error", status, detail },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

async function segmentRows() {
  const table = await screen.findByRole("table", { name: "Segments" });
  // Header and footer rows aside.
  return within(table).getAllByRole("row").slice(1, -1);
}

afterEach(async () => {
  vi.useRealTimers();
  // Unmounting the editor saves pending edits; let that PATCH reach this test's mock
  // server before the next test installs its own.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 50));
});

describe("courses list", () => {
  it("lists saved courses with distance and D+", async () => {
    renderApp("/courses");
    const list = await screen.findByRole("list", { name: "3 courses" });
    expect(
      within(list).getByRole("link", { name: "Tour des Aiguilles Rouges" }),
    ).toBeInTheDocument();
    expect(within(list).getByText("Fetching terrain data")).toBeInTheDocument();
    expect(within(list).getAllByText(/68\.0 km/)).toHaveLength(1);
  });

  it("deletes a course after confirmation, with the CSRF header", async () => {
    const { user, state } = renderApp("/courses");
    await user.click(await screen.findByRole("button", { name: "Delete Travessa d'Andorra" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete “Travessa d'Andorra”?");
    await user.click(within(dialog).getByRole("button", { name: "Delete course" }));

    expect(await screen.findByRole("list", { name: "2 courses" })).toBeInTheDocument();
    expect(screen.getByText("“Travessa d'Andorra” was deleted.")).toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "DELETE", csrf: "csrf-test-token" }),
    );
  });

  it("shows the empty state when there are no courses", async () => {
    renderApp("/courses");
    server.use(http.get("/api/courses", () => HttpResponse.json({ items: [] })));
    expect(await screen.findByText("No courses yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeInTheDocument();
  });
});

describe("upload", () => {
  it("uploads a GPX and opens the new course", async () => {
    const { user, location, state } = renderApp("/courses");
    await screen.findByRole("list", { name: "3 courses" });
    await user.upload(
      screen.getByLabelText("Choose a file"),
      new File([SAMPLE], "Mont Blanc loop.gpx", { type: "application/gpx+xml" }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Mont Blanc loop" }),
    ).toBeInTheDocument();
    expect(location().pathname).toMatch(/^\/courses\/[0-9a-f-]{36}$/);
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "POST", path: "/api/courses", csrf: "csrf-test-token" }),
    );
  });

  it("points to the existing course when the same file is uploaded again", async () => {
    const { user } = renderApp("/courses");
    await screen.findByRole("list", { name: "3 courses" });
    const file = () => new File([SAMPLE], "again.gpx");
    await user.upload(screen.getByLabelText("Choose a file"), file());
    await screen.findByRole("heading", { level: 1, name: "again" });
    await user.click(screen.getByRole("link", { name: "All courses" }));
    await user.upload(await screen.findByLabelText("Choose a file"), file());

    expect(
      await screen.findByText(/You already uploaded this file: it's saved as “again”/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open it" })).toBeInTheDocument();
  });

  it("explains a file that is too large (413)", async () => {
    const { user } = renderApp("/courses");
    server.use(
      http.post("/api/courses", () =>
        problem(413, "about:blank", "GPX files are limited to 10 MB."),
      ),
    );
    await screen.findByRole("list", { name: "3 courses" });
    await user.upload(screen.getByLabelText("Choose a file"), new File([SAMPLE], "big.gpx"));

    const alert = await screen.findByText("GPX files are limited to 10 MB.");
    expect(alert.closest("[data-slot=alert]")).toHaveTextContent("We couldn't add this course");
  });

  it("rejects files over 10 MB before uploading them", async () => {
    const { user, state } = renderApp("/courses");
    await screen.findByRole("list", { name: "3 courses" });
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.gpx");
    await user.upload(screen.getByLabelText("Choose a file"), big);

    expect(
      await screen.findByText(/This file is 10 MB; GPX files are limited to 10 MB/),
    ).toBeInTheDocument();
    expect(state.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("shows why a GPX can't be used (422)", async () => {
    const { user } = renderApp("/courses");
    await screen.findByRole("list", { name: "3 courses" });
    await user.upload(
      screen.getByLabelText("Choose a file"),
      new File(["<gpx><trk><trkseg></trkseg></trk></gpx>"], "empty.gpx"),
    );

    expect(
      await screen.findByText(
        "No track points (<trkpt>) or route points (<rtept>) found in the GPX file.",
      ),
    ).toBeInTheDocument();
  });
});

describe("course editor", () => {
  it("shows one row per segment with D+/D- for the saved splits", async () => {
    renderApp(CHAMONIX);
    const rows = await segmentRows();
    expect(rows).toHaveLength(8);
    expect(rows[0]).toHaveTextContent("Col des Montets");
    expect(rows[7]).toHaveTextContent("Finish");
    expect(screen.getByRole("radio", { name: /Terrain model/ })).toBeChecked();
  });

  it("adds a split at a km from the keyboard, undoes and redoes it", async () => {
    const { user } = renderApp(CHAMONIX);
    await segmentRows();
    await user.type(screen.getByLabelText("Distance of the new split, in km"), "30{Enter}");
    expect(await segmentRows()).toHaveLength(9);
    expect(screen.getByRole("slider", { name: "Split 5 at 30.00 km" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await segmentRows()).toHaveLength(8);
    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(await segmentRows()).toHaveLength(9);
  });

  it("refuses a split too close to another one", async () => {
    const { user } = renderApp(CHAMONIX);
    await segmentRows();
    await user.type(screen.getByLabelText("Distance of the new split, in km"), "6.9{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("at least 200 m between them");
    expect(await segmentRows()).toHaveLength(8);
  });

  it("moves a split with the arrow keys and removes it with Delete", async () => {
    const { user } = renderApp(CHAMONIX);
    await segmentRows();
    const handle = screen.getByRole("slider", { name: "Split 1 at 6.80 km" });
    handle.focus();
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(screen.getByRole("slider", { name: "Split 1 at 7.80 km" })).toBeInTheDocument();
    await user.keyboard("{Delete}");
    expect(await segmentRows()).toHaveLength(7);
  });

  it("splits evenly and uses the GPX waypoints", async () => {
    const { user } = renderApp(CHAMONIX);
    await segmentRows();
    await user.click(screen.getByRole("button", { name: "Clear splits" }));
    expect(await segmentRows()).toHaveLength(1);
    const every = screen.getByLabelText("Split every N kilometres");
    await user.clear(every);
    await user.type(every, "10{Enter}");
    expect(await segmentRows()).toHaveLength(7);
    await user.click(screen.getByRole("button", { name: "Use GPX waypoints (7)" }));
    expect(await segmentRows()).toHaveLength(8);
  });

  it("saves the splits with one debounced PATCH", async () => {
    const { user, state } = renderApp(CHAMONIX);
    await segmentRows();
    const input = screen.getByLabelText("Distance of the new split, in km");
    await user.type(input, "30{Enter}");
    await user.type(input, "35{Enter}");
    const patches = () => state.calls.filter((call) => call.method === "PATCH");
    expect(patches()).toHaveLength(0);
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText("All changes saved")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    expect(patches()).toHaveLength(1);
    expect(patches()[0]?.csrf).toBe("csrf-test-token");
  });

  it("keeps DEM off while terrain data is pending, then switches when it is ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp(PARADISO);
    const dem = await screen.findByRole("radio", { name: /Terrain model/ });
    expect(dem).toBeDisabled();
    expect(screen.getByRole("radio", { name: /GPX file/ })).toBeChecked();
    expect(screen.getByText(/Fetching terrain data for this course/)).toBeInTheDocument();

    for (let i = 0; i < 3; i++) {
      await act(() => vi.advanceTimersByTimeAsync(2600));
    }
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: /Terrain model/ })).toBeEnabled();
    });
    expect(screen.getByRole("radio", { name: /Terrain model/ })).toBeChecked();
    expect(screen.queryByText(/Fetching terrain data for this course/)).not.toBeInTheDocument();
  });
});

describe("prediction", () => {
  it("fills the table with times, pace, cumulative and time of day", async () => {
    const { user } = renderApp(`${CHAMONIX}?start=06:00`);
    await segmentRows();
    expect(screen.getByLabelText("Start time")).toHaveValue("06:00");
    await user.click(screen.getByRole("button", { name: "Predict my times" }));

    expect(await screen.findByText("Predicted finish time")).toBeInTheDocument();
    const rows = await segmentRows();
    // Every row has a segment time and a time of day.
    for (const row of rows) expect(row).toHaveTextContent(/\d+:\d\d:\d\d.*\/km.*\d\d:\d\d/);
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print pace card" })).toBeInTheDocument();
  });

  it("marks the prediction stale when the splits change", async () => {
    const { user } = renderApp(CHAMONIX);
    await segmentRows();
    await user.click(screen.getByRole("button", { name: "Predict my times" }));
    await screen.findByText("Predicted finish time");
    await user.click(screen.getByRole("button", { name: "Clear splits" }));
    expect(await screen.findByText(/changed since this prediction/)).toBeInTheDocument();
    expect(screen.queryByText("Predicted finish time")).not.toBeInTheDocument();
  });

  it("links to model training when there is no active model (409)", async () => {
    const { user } = renderApp(CHAMONIX);
    server.use(
      http.post("/api/predictions", () =>
        problem(409, "https://mltrail.app/problems/no-active-model", "Train one first."),
      ),
    );
    await segmentRows();
    await user.click(screen.getByRole("button", { name: "Predict my times" }));

    expect(await screen.findByText("Train a model to predict this course")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Train my model" })).toHaveAttribute(
      "href",
      "/me/model",
    );
  });

  it("asks to retrain a stale model", async () => {
    const { user } = renderApp(CHAMONIX);
    server.use(
      http.post("/api/predictions", () =>
        problem(409, "https://mltrail.app/problems/stale-model", "Retrain."),
      ),
    );
    await segmentRows();
    await user.click(screen.getByRole("button", { name: "Predict my times" }));
    expect(await screen.findByRole("link", { name: "Retrain my model" })).toHaveAttribute(
      "href",
      "/me/model",
    );
  });
});
