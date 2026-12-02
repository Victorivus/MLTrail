import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NO_MODEL_RACE_ID, SHOWCASE_RACE_ID } from "@/mocks/areas/races";
import { renderApp } from "@/test/render-app";

// ECharts needs a real canvas; the prediction's table is tested instead.
vi.mock("@/features/races/charts/bands-chart", () => ({
  default: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
}));

async function eventBox() {
  return screen.findByRole("combobox", { name: "Event" });
}

async function pickEvent(user: ReturnType<typeof renderApp>["user"], query: string, name: RegExp) {
  await user.type(await eventBox(), query);
  await user.click(await screen.findByRole("option", { name }));
}

describe("prediction page", () => {
  it("is the Prediction nav item, with the race picker first", async () => {
    renderApp("/prediction");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Prediction" }),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Prediction" })).toHaveAttribute(
      "href",
      "/prediction",
    );
    expect(within(nav).queryByRole("link", { name: "Courses" })).not.toBeInTheDocument();
    const sources = screen.getByRole("navigation", { name: "What to predict" });
    expect(within(sources).getByRole("link", { name: "Pick a race" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(await eventBox()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Predict my splits" })).toBeDisabled();
  });

  it("lists each event once, searched without accents", async () => {
    const { user } = renderApp("/prediction");
    await user.type(await eventBox(), "reunion");

    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Grand Raid Réunion");
    expect(options[0]).toHaveTextContent("2 races · last held 2026");

    await user.clear(screen.getByRole("combobox", { name: "Event" }));
    // Words match anywhere, in any order.
    await user.type(screen.getByRole("combobox", { name: "Event" }), "blanc mont");
    // Two UTMB editions in the data, one entry; no year in its name.
    const utmb = await screen.findAllByRole("option");
    expect(utmb).toHaveLength(1);
    expect(utmb[0]).toHaveTextContent("UTMB Mont-Blanc3 races · last held 2025");
  });

  it("says when nothing matches", async () => {
    const { user } = renderApp("/prediction");
    await user.type(await eventBox(), "zzzz");
    expect(await screen.findByText("No event matches “zzzz”.")).toBeInTheDocument();
  });

  it("picks with the keyboard", async () => {
    const { user, location } = renderApp("/prediction");
    const box = await eventBox();
    await user.type(box, "eiger");
    expect(box).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(box).toHaveValue("Eiger Ultra Trail");
    expect(box).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(location().search).toMatchObject({ event: "eiger" }));
    expect(screen.getByRole("radio", { name: /^E101/ })).toBeEnabled();
  });

  it("shows the latest edition's races, without course data disabled", async () => {
    const { user } = renderApp("/prediction");
    await pickEvent(user, "grand raid", /Grand Raid Réunion/);

    // Several editions: the latest is chosen, the others are a select away.
    expect(await screen.findByRole("combobox", { name: "Edition" })).toHaveValue("2026");
    const group = screen.getByRole("group", { name: "Races of Grand Raid Réunion" });
    const diagonale = within(group).getByRole("radio", { name: /^Diagonale des Fous/ });
    expect(diagonale).toBeEnabled();
    expect(diagonale.closest("label")).toHaveTextContent(/165\.0 km.*D\+ 9,900 m.*checkpoints/);
    const mascareignes = within(group).getByRole("radio", { name: /^La Mascareignes/ });
    expect(mascareignes).toBeDisabled();
    expect(mascareignes.closest("label")).toHaveTextContent("No course data");
  });

  it("switches to an older edition and back", async () => {
    const { user, location } = renderApp("/prediction");
    await pickEvent(user, "grand raid", /Grand Raid Réunion/);
    const edition = await screen.findByRole("combobox", { name: "Edition" });
    const years = within(edition)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(years[0]).toBe("2026 (latest)");
    expect(years.length).toBeGreaterThan(1);
    const older = Number(years[1]);

    await user.selectOptions(edition, String(older));

    await waitFor(() => expect(location().search).toEqual({ event: "grandraid", year: older }));
    expect(await screen.findByRole("combobox", { name: "Edition" })).toHaveValue(String(older));
    await user.selectOptions(screen.getByRole("combobox", { name: "Edition" }), "2026");
    await waitFor(() => expect(location().search).toEqual({ event: "grandraid" }));
  });

  it("predicts the picked race with the race page's prediction", async () => {
    const { user, location } = renderApp("/prediction");
    await pickEvent(user, "utmb", /UTMB Mont-Blanc/);
    await user.click(await screen.findByRole("radio", { name: /^UTMB/ }));

    await waitFor(() =>
      expect(location().search).toEqual({ event: "utmbmontblanc", race: SHOWCASE_RACE_ID }),
    );
    const summary = screen.getByRole("group", { name: "Your pick" });
    expect(summary).toHaveTextContent("UTMB Mont-Blanc · 2025");
    expect(within(summary).getByRole("link", { name: "Open the race page" })).toHaveAttribute(
      "href",
      `/races/${SHOWCASE_RACE_ID}`,
    );
    await user.click(within(summary).getByRole("button", { name: "Predict my splits" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Your splits for UTMB" }),
    ).toHaveFocus();
    expect(await screen.findByText("Predicted finish")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Predicted time per segment" })).toBeInTheDocument();

    // Another race hides the old result until it is predicted.
    await user.click(screen.getByRole("radio", { name: /^CCC/ }));
    expect(screen.queryByText("Predicted finish")).not.toBeInTheDocument();
  });

  it("restores a pick from the URL", async () => {
    renderApp(`/prediction?event=utmbmontblanc&race=${SHOWCASE_RACE_ID}`);
    expect(await screen.findByRole("radio", { name: /^UTMB/ })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Event" })).toHaveValue("UTMB Mont-Blanc");
    expect(screen.getByRole("button", { name: "Predict my splits" })).toBeEnabled();
  });

  it("asks to train a model when there is none", async () => {
    const { user } = renderApp(`/prediction?event=pirineu&race=${NO_MODEL_RACE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Predict my splits" }));

    expect(await screen.findByText("Train your model first")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Train my model" })).toHaveAttribute(
      "href",
      "/me/model",
    );
  });

  it("keeps the GPX upload as the second option", async () => {
    const { user, location } = renderApp("/prediction");
    const sources = await screen.findByRole("navigation", { name: "What to predict" });
    await user.click(within(sources).getByRole("link", { name: "Upload a GPX" }));

    expect(await screen.findByRole("list", { name: "3 courses" })).toBeInTheDocument();
    expect(location().search).toEqual({ tab: "gpx" });
    expect(within(sources).getByRole("link", { name: "Upload a GPX" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("sends the old /courses address to the GPX tab", async () => {
    const { location } = renderApp("/courses");
    expect(await screen.findByRole("list", { name: "3 courses" })).toBeInTheDocument();
    expect(location().pathname).toBe("/prediction");
    expect(location().search).toEqual({ tab: "gpx" });
  });
});
