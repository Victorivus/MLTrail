import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderApp } from "@/test/render-app";

describe("logout", () => {
  it("ends the session, clears every cached query and returns to /login", async () => {
    const { user, state, location, queryClient } = renderApp("/");
    await screen.findByRole("heading", { level: 1, name: /victor/ });
    // Something the next person on this browser must not see.
    queryClient.setQueryData(["me", "results"], [{ id: 1, name: "UTMB 2025" }]);

    await user.click(await screen.findByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Log out" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(location().pathname).toBe("/login");
    expect(location().search).toEqual({});

    const logout = state.calls.find((call) => call.path === "/api/auth/logout");
    expect(logout).toMatchObject({ method: "POST", csrf: "csrf-test-token" });
    expect(state.loggedIn).toBe(false);

    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey);
    expect(keys).toEqual([["auth", "me"]]);
    expect(queryClient.getQueryData(["auth", "me"])).toBeNull();
  });
});
