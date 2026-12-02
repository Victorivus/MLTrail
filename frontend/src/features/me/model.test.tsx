import { act, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { server } from "@/mocks/node";
import { renderApp } from "@/test/render-app";

afterEach(() => {
  vi.useRealTimers();
});

/** Lets 2 s polling intervals pass without waiting for them in real time. */
async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

describe("model: training", () => {
  it("disables training below the minimum and says why", async () => {
    // Override after renderApp: later server.use() handlers take precedence.
    const view = renderApp("/me/model");
    server.use(
      http.get("/api/me/results", () => HttpResponse.json({ items: [], min_training_results: 3 })),
    );
    await view.queryClient.invalidateQueries({ queryKey: ["me", "results"] });

    const start = await screen.findByRole("button", { name: "Start training" });
    await waitFor(() => {
      expect(start).toBeDisabled();
    });
    expect(start).toHaveAccessibleDescription(
      "Select at least 3 results for training to start. You have 0 selected.",
    );
    expect(screen.getAllByRole("link", { name: /Choose results/ })[0]).toHaveAttribute(
      "href",
      "/me/results",
    );
  });

  it("polls a training every 2 s until it succeeds, then announces it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, state } = renderApp("/me/model");

    await user.click(await screen.findByRole("button", { name: "Start training" }));
    expect(await screen.findByRole("heading", { name: "Training in progress" })).toBeVisible();
    const progress = screen.getByRole("progressbar", { name: "Training progress" });

    const polls = () =>
      state.calls.filter((call) => /^\/api\/me\/models\/[^/]+$/.test(call.path)).length;
    await waitFor(() => {
      expect(polls()).toBe(1);
    });
    await advance(2000);
    await waitFor(() => {
      expect(progress).toHaveAttribute("aria-valuenow", "36");
    });
    expect(screen.getByText("Searching hyperparameters (fold 2 of 5)")).toBeInTheDocument();

    for (let i = 0; i < 4; i++) await advance(2000);

    expect(await screen.findByText("Your model is ready")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText("Training finished. Your new model is active.")).toBeInTheDocument();
    const history = screen.getByRole("list", { name: "Model versions" });
    const newest = within(history).getAllByRole("listitem")[0]!;
    expect(newest).toHaveTextContent("Version 5");
    expect(newest).toHaveTextContent("Active");

    // Final state: polling stops.
    const settled = polls();
    await advance(6000);
    expect(polls()).toBe(settled);
  });

  it("keeps polling (and toasts) after navigating away", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, router } = renderApp("/me/model");
    await user.click(await screen.findByRole("button", { name: "Start training" }));
    await screen.findByRole("heading", { name: "Training in progress" });

    await act(() => router.navigate({ to: "/settings" }));
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    for (let i = 0; i < 6; i++) await advance(2000);

    const toast = await screen.findByText("Your model is ready");
    expect(toast.closest("li")).toHaveTextContent("View model");
  });

  it("follows the running training when the start is refused with 409 in-flight", async () => {
    const { user, api, state } = renderApp("/me/model");
    const start = await screen.findByRole("button", { name: "Start training" });

    // Another tab starts a training; this page's list is still the old one.
    const { data } = await api.POST("/api/me/models");
    await user.click(start);

    expect(await screen.findByRole("heading", { name: "Training in progress" })).toBeVisible();
    // The 409 names the running model, which is polled directly.
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "GET", path: `/api/me/models/${data!.model_id}` }),
    );
    expect(
      screen.getByText(/A training was already running \(started from another tab or device\)/),
    ).toBeInTheDocument();
  });

  it("shows a running training as cancelling until the trainer stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, state } = renderApp("/me/model");
    await user.click(await screen.findByRole("button", { name: "Start training" }));
    const progress = await screen.findByRole("progressbar", { name: "Training progress" });
    await advance(2000);
    await waitFor(() => {
      expect(progress).not.toHaveAttribute("aria-valuenow", "0");
    });

    await user.click(screen.getByRole("button", { name: "Cancel training" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Cancel this training?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel training" }));

    // Running: the server only flags it; the card says so until the next poll.
    expect(await screen.findByText(/the trainer stops at its next checkpoint/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeDisabled();
    expect(screen.getByText("Cancelling the training.")).toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({ method: "DELETE", csrf: "csrf-test-token" }),
    );

    await advance(2000);
    expect(await screen.findByRole("button", { name: "Start training" })).toBeEnabled();
    expect(
      within(screen.getByRole("list", { name: "Model versions" })).getByText("Cancelled"),
    ).toBeInTheDocument();
  });
});

describe("model: versions", () => {
  it("describes the active model's accuracy in plain language", async () => {
    renderApp("/me/model");
    expect(
      await screen.findByRole("heading", { name: "Typically within ±18 min per leg" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Needs retraining")).toBeInTheDocument();
  });

  it("rolls back to an older version", async () => {
    const { user, state } = renderApp("/me/model");
    await user.click(await screen.findByRole("button", { name: "Use version 2" }));

    expect(await screen.findByText("Version 2 is now your active model.")).toBeInTheDocument();
    expect(state.calls).toContainEqual(
      expect.objectContaining({
        method: "POST",
        path: "/api/me/models/c3a8f5e9-1d2b-4a7c-b6e0-5f4d3c2b1a09/activate",
      }),
    );
    const rows = within(screen.getByRole("list", { name: "Model versions" })).getAllByRole(
      "listitem",
    );
    const v2 = rows.find((row) => row.textContent.includes("Version 2"))!;
    const v4 = rows.find((row) => row.textContent.includes("Version 4"))!;
    expect(v2).toHaveTextContent("Active");
    expect(v4).not.toHaveTextContent("Active");
    expect(within(v4).getByRole("button", { name: "Use version 4" })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Typically within ±25 min per leg" }),
    ).toBeInTheDocument();
  });

  it("explains a stale-model refusal", async () => {
    const view = renderApp("/me/model");
    server.use(
      http.post("/api/me/models/:id/activate", () =>
        HttpResponse.json(
          {
            type: "https://mltrail.app/problems/stale-model",
            title: "Stale",
            status: 409,
          },
          { status: 409, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );
    await view.user.click(await screen.findByRole("button", { name: "Use version 2" }));
    expect(
      await screen.findByText(/trained with an older version of the app and can't be used/),
    ).toBeInTheDocument();
  });

  it("deletes a kept version after confirmation", async () => {
    const { user } = renderApp("/me/model");
    await user.click(await screen.findByRole("button", { name: "Delete version 1" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete version 1?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete version" }));

    expect(await screen.findByText("Version 1 deleted.")).toBeInTheDocument();
    expect(screen.queryByText("Needs retraining")).not.toBeInTheDocument();
  });
});
