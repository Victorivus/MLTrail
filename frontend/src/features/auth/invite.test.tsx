import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render-app";

async function fill(
  user: ReturnType<typeof renderApp>["user"],
  username: string,
  password: string,
  confirm = password,
) {
  await user.type(await screen.findByLabelText("Username"), username);
  await user.type(screen.getByLabelText("Password"), password);
  await user.type(screen.getByLabelText("Confirm password"), confirm);
  await user.click(screen.getByRole("button", { name: "Create account" }));
}

describe("invite", () => {
  it("validates the password on the client", async () => {
    const { user, state } = renderApp("/invite/tok123", { loggedIn: false });
    await fill(user, "ana", "too short", "too short!");

    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      /Use at least 12 characters \(9 so far\)/,
    );
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(state.calls.some((call) => call.path.startsWith("/api/invites"))).toBe(false);
  });

  it("shows a taken username inline", async () => {
    const { user } = renderApp("/invite/tok123", { loggedIn: false });
    await fill(user, "taken", "a long enough password");
    expect(await screen.findByText("That username is taken. Try another one.")).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveAttribute("aria-invalid", "true");
  });

  it("explains an invalid or expired link", async () => {
    const { user } = renderApp("/invite/expired", { loggedIn: false });
    await fill(user, "ana", "a long enough password");
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid, has expired/);
  });

  it("creates the account and lands on home, logged in", async () => {
    const { user, location } = renderApp("/invite/tok123", { loggedIn: false });
    await fill(user, "ana", "a long enough password");
    expect(await screen.findByRole("heading", { level: 1, name: /ana/ })).toBeInTheDocument();
    expect(location().pathname).toBe("/");
  });
});
