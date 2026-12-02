import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render-app";

async function openManualForm(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Add results" }));
  await user.click(await screen.findByRole("tab", { name: "Add manually" }));
  return screen.findByRole("dialog", { name: "Add results" });
}

async function fill(user: UserEvent, dialog: HTMLElement, fields: Record<string, string>) {
  for (const [label, value] of Object.entries(fields)) {
    const input = within(dialog).getByLabelText(label);
    await user.clear(input);
    if (value) await user.type(input, value);
  }
}

const FAGNES = {
  Event: "Ultra des Fagnes",
  Race: "Fagnes 100",
  "Race date": "2024-06-15",
  "Distance (km)": "100.5",
  "Elevation gain (m D+)": "2400",
  "Finish time": "15:02:00",
  "Overall position": "42",
  "Out of (finishers)": "380",
  "Sex position": "9",
  "Out of (same sex)": "61",
  "Category position": "3",
  "Out of (same category)": "18",
};

async function addFagnes(user: UserEvent) {
  const dialog = await openManualForm(user);
  await fill(user, dialog, FAGNES);
  await user.click(within(dialog).getByRole("button", { name: "Add result" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  const claimed = screen.getByRole("region", { name: "Your claimed results" });
  return within(claimed).getByText("Fagnes 100").closest("li")!;
}

describe("my results: adding a result manually", () => {
  it("adds a race MLTrail doesn't import, marked as manual", async () => {
    const { user, state } = renderApp("/me/results");
    const row = await addFagnes(user);

    expect(row).toHaveTextContent("Manual");
    expect(row).toHaveTextContent("Ultra des Fagnes · 101 km · 2,400 m D+");
    expect(row).toHaveTextContent("15:02:00");
    expect(row).toHaveTextContent("42 / 380");
    expect(row).toHaveTextContent("top 12%");
    // No race page exists for it: the name isn't a link.
    expect(within(row).queryByRole("link")).not.toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({
        method: "POST",
        path: "/api/me/results/manual",
        csrf: "csrf-test-token",
      }),
    );
    // It can't train a model, so the training count leaves it out.
    expect(screen.getByText("3 of 4 used for training")).toBeInTheDocument();
  });

  it("is one link away from a search that found nothing", async () => {
    const { user } = renderApp("/me/results?q=zzyzx");
    expect(await screen.findByText("No runners match “zzyzx”")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add it manually" }));

    expect(screen.getByRole("tab", { name: "Add manually" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Event")).toBeInTheDocument();
  });

  it("checks the form inline and focuses the first problem", async () => {
    const { user, state } = renderApp("/me/results");
    const dialog = await openManualForm(user);

    await user.click(within(dialog).getByRole("button", { name: "Add result" }));

    const event = within(dialog).getByLabelText("Event");
    await waitFor(() => {
      expect(event).toHaveFocus();
    });
    expect(event).toHaveAttribute("aria-invalid", "true");
    expect(event).toHaveAccessibleDescription("Fill this in.");
    expect(within(dialog).getAllByText("Fill this in.")).toHaveLength(6);

    await user.type(event, "Ultra des Fagnes");
    expect(event).not.toHaveAttribute("aria-invalid");

    await fill(user, dialog, { "Overall position": "400", "Out of (finishers)": "380" });
    await user.click(within(dialog).getByRole("button", { name: "Add result" }));
    expect(
      within(dialog).getByText("Your position can't be past the number of finishers."),
    ).toBeInTheDocument();
    expect(state.calls.some((call) => call.path === "/api/me/results/manual")).toBe(false);
  });

  it("asks for no time or position after a DNF", async () => {
    const { user } = renderApp("/me/results");
    const dialog = await openManualForm(user);
    expect(within(dialog).getByLabelText("Finish time")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "Did not finish" }));

    expect(within(dialog).queryByLabelText("Finish time")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Overall position")).not.toBeInTheDocument();
  });
});

describe("my results: a manual result in the list", () => {
  it("can't be used for training, and says why", async () => {
    const { user, state } = renderApp("/me/results");
    await addFagnes(user);

    const toggle = screen.getByRole("switch", {
      name: "Use for training: Fagnes 100, Ultra des Fagnes 2024",
    });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveAccessibleDescription(
      "Added by hand: there are no split times to train on.",
    );

    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("opens the edit form from its name and saves changes", async () => {
    const { user, state } = renderApp("/me/results");
    await addFagnes(user);

    await user.click(
      screen.getByRole("button", { name: "Edit Fagnes 100, Ultra des Fagnes 2024" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit result" });
    expect(within(dialog).getByLabelText("Finish time")).toHaveValue("15:02:00");
    expect(within(dialog).getByLabelText("Race date")).toHaveValue("2024-06-15");

    await fill(user, dialog, { "Finish time": "14:45:30" });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const claimed = screen.getByRole("region", { name: "Your claimed results" });
    expect(within(claimed).getByText("Fagnes 100").closest("li")).toHaveTextContent("14:45:30");
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "PATCH", path: "/api/me/results/manual/90000" }),
    );
  });

  it("keeps the sex and category places, and fills them back in to edit", async () => {
    const { user } = renderApp("/me/results");
    await addFagnes(user);

    await user.click(
      screen.getByRole("button", { name: "Edit Fagnes 100, Ultra des Fagnes 2024" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit result" });
    expect(within(dialog).getByLabelText("Sex position")).toHaveValue("9");
    expect(within(dialog).getByLabelText("Out of (same category)")).toHaveValue("18");
  });

  it("flags a category place past the overall one", async () => {
    const { user } = renderApp("/me/results");
    const dialog = await openManualForm(user);
    await fill(user, dialog, {
      ...FAGNES,
      "Category position": "50",
      "Out of (same category)": "",
    });
    await user.click(within(dialog).getByRole("button", { name: "Add result" }));

    expect(
      await within(dialog).findByText("Can't be past your overall position."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Category position")).toHaveFocus();
    });
  });

  it("can be deleted from its edit form", async () => {
    const { user, state } = renderApp("/me/results");
    await addFagnes(user);

    await user.click(
      screen.getByRole("button", { name: "Edit Fagnes 100, Ultra des Fagnes 2024" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit result" });
    await user.click(within(dialog).getByRole("button", { name: "Delete result" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete this result?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete result" }));

    const claimed = screen.getByRole("region", { name: "Your claimed results" });
    await waitFor(() => {
      expect(within(claimed).queryByText("Fagnes 100")).not.toBeInTheDocument();
    });
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "DELETE", path: "/api/me/results/90000" }),
    );
  });

  it("is deleted for good, after a confirmation", async () => {
    const { user, state } = renderApp("/me/results");
    await addFagnes(user);

    await user.click(
      screen.getByRole("button", { name: "Delete Fagnes 100, Ultra des Fagnes 2024" }),
    );
    const confirm = await screen.findByRole("alertdialog", { name: "Delete this result?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete result" }));

    const claimed = screen.getByRole("region", { name: "Your claimed results" });
    await waitFor(() => {
      expect(within(claimed).queryByText("Fagnes 100")).not.toBeInTheDocument();
    });
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "DELETE", path: "/api/me/results/90000" }),
    );
  });
});
