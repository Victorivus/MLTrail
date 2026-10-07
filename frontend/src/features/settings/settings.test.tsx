import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MOCK_PASSWORD } from "@/mocks/state";
import { renderApp } from "@/test/render-app";

describe("settings: sessions", () => {
  it("lists the active sessions with the current one first", async () => {
    renderApp("/settings");
    const list = await screen.findByRole("list", { name: "3 sessions" });
    const items = within(list).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Safari on macOS");
    expect(items[0]).toHaveTextContent("This device");
    expect(within(items[0]!).queryByRole("button")).not.toBeInTheDocument();
    expect(items[1]).toHaveTextContent("Chrome on Android");
    expect(items[1]).toHaveTextContent("198.51.100.7");
    expect(items[2]).toHaveTextContent("Firefox on Windows");
  });

  it("revokes one session with DELETE and the CSRF header", async () => {
    const { user, state } = renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: /^Log out Chrome on Android/ }));

    await waitFor(() => {
      expect(screen.queryByText("Chrome on Android")).not.toBeInTheDocument();
    });
    expect(state.calls).toContainEqual({
      method: "DELETE",
      path: "/api/auth/sessions/sess-phone",
      search: "",
      csrf: "csrf-test-token",
    });
    expect(screen.getByText("That device has been signed out.")).toBeInTheDocument();
  });

  it("logs out every other device", async () => {
    const { user, state } = renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: "Log out other devices" }));

    expect(await screen.findByText("You're only signed in on this device.")).toBeInTheDocument();
    expect(state.calls).toContainEqual({
      method: "DELETE",
      path: "/api/auth/sessions",
      search: "?others=true",
      csrf: "csrf-test-token",
    });
    expect(screen.queryByRole("button", { name: "Log out other devices" })).not.toBeInTheDocument();
  });
});

describe("settings: password", () => {
  async function fill(
    user: ReturnType<typeof renderApp>["user"],
    current: string,
    next: string,
    confirm = next,
  ) {
    await user.type(await screen.findByLabelText("Current password"), current);
    await user.type(screen.getByLabelText("New password"), next);
    await user.type(screen.getByLabelText("Confirm new password"), confirm);
    await user.click(screen.getByRole("button", { name: "Update password" }));
  }

  it("checks length and confirmation before calling the API", async () => {
    const { user, state } = renderApp("/settings");
    await fill(user, MOCK_PASSWORD, "short", "different");

    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
      /Use at least 12 characters \(5 so far\)/,
    );
    expect(screen.getByLabelText("Confirm new password")).toHaveAccessibleDescription(
      "The passwords don't match",
    );
    expect(state.calls.some((call) => call.path === "/api/auth/password")).toBe(false);
  });

  it("shows a wrong current password on its field", async () => {
    const { user } = renderApp("/settings");
    await fill(user, "not my password", "a brand new passphrase");
    await waitFor(() => {
      expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription(
        "That isn't your current password",
      );
    });
  });

  it("changes the password and refreshes the session list", async () => {
    const { user, state } = renderApp("/settings");
    await fill(user, MOCK_PASSWORD, "a brand new passphrase");

    expect(await screen.findByText(/Password updated/)).toBeInTheDocument();
    expect(state.password).toBe("a brand new passphrase");
    expect(await screen.findByText("You're only signed in on this device.")).toBeInTheDocument();
  });
});
