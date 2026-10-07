import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createMockState, MOCK_PASSWORD } from "@/mocks/state";
import { renderApp } from "@/test/render-app";

describe("route guard", () => {
  it("sends anonymous visitors to /login with a redirect back", async () => {
    const { location, user } = renderApp("/races/42?tab=charts", { loggedIn: false });

    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(location().pathname).toBe("/login");
    expect(location().search).toEqual({ redirect: "/races/42?tab=charts" });

    await user.type(screen.getByLabelText("Username"), "victor");
    await user.type(screen.getByLabelText("Password"), MOCK_PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Race 42" })).toBeInTheDocument();
    expect(location().pathname).toBe("/races/42");
    expect(location().search).toEqual({ tab: "charts" });
    expect(screen.getByRole("link", { name: "Charts" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps the bare /login URL for the home page", async () => {
    const { location } = renderApp("/", { loggedIn: false });
    await screen.findByRole("heading", { level: 1, name: "Sign in" });
    expect(location().search).toEqual({});
  });

  it("sends logged-in users away from /login", async () => {
    const { location } = renderApp("/login?redirect=%2Fsettings");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(location().pathname).toBe("/settings");
  });

  it("shows a 404 for /admin to non-admins, and hides the nav link", async () => {
    renderApp("/admin", { me: { ...createMockState().me, role: "user" } });
    expect(
      await screen.findByRole("heading", { level: 1, name: "This trail doesn't go anywhere" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("lets admins into /admin", async () => {
    renderApp("/admin");
    expect(await screen.findByRole("heading", { level: 1, name: "Admin" })).toBeInTheDocument();
  });

  it("shows the not-found page for unknown URLs", async () => {
    renderApp("/no/such/page");
    expect(
      await screen.findByRole("heading", { level: 1, name: "This trail doesn't go anywhere" }),
    ).toBeInTheDocument();
  });

  it("returns to /login when the session expires mid-use", async () => {
    const { user, state, location, queryClient } = renderApp("/settings");
    const revoke = await screen.findByRole("button", { name: /^Log out Chrome on Android/ });

    state.loggedIn = false; // e.g. revoked from another device
    await user.click(revoke);

    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(location().search).toEqual({ redirect: "/settings" });
    expect(queryClient.getQueryData(["auth", "sessions"])).toBeUndefined();
  });
});
