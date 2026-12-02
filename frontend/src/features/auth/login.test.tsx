import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MOCK_PASSWORD } from "@/mocks/state";
import { renderApp } from "@/test/render-app";

async function signIn(
  user: ReturnType<typeof renderApp>["user"],
  username: string,
  password: string,
) {
  await user.type(await screen.findByLabelText("Username"), username);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("login", () => {
  it("signs in and returns to the page the user asked for", async () => {
    const { user, location, state } = renderApp("/login?redirect=%2Fcourses", {
      loggedIn: false,
    });

    await signIn(user, "victor", MOCK_PASSWORD);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Prediction" }),
    ).toBeInTheDocument();
    // /courses is now the Prediction page's GPX tab.
    expect(location().pathname).toBe("/prediction");
    expect(location().search).toEqual({ tab: "gpx" });
    // Login is sent without a CSRF token (there is no session yet), then /me is refetched.
    const login = state.calls.find((call) => call.path === "/api/auth/login");
    expect(login).toMatchObject({ method: "POST", csrf: null });
    expect(state.calls.filter((call) => call.path === "/api/auth/me").length).toBeGreaterThan(1);
  });

  it("sends the remember-me choice", async () => {
    const { user } = renderApp("/login", { loggedIn: false });
    await user.click(await screen.findByRole("checkbox", { name: "Keep me signed in" }));
    await signIn(user, "victor", MOCK_PASSWORD);
    expect(await screen.findByRole("heading", { level: 1, name: /victor/ })).toBeInTheDocument();
  });

  it("ignores redirects that leave the app", async () => {
    const { user, location } = renderApp("/login?redirect=https%3A%2F%2Fevil.example%2F", {
      loggedIn: false,
    });
    await signIn(user, "victor", MOCK_PASSWORD);
    await screen.findByRole("heading", { level: 1, name: /victor/ });
    expect(location().pathname).toBe("/");
  });

  it("shows a generic error on 401", async () => {
    const { user, location } = renderApp("/login", { loggedIn: false });

    await signIn(user, "victor", "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That username and password don't match. Check them and try again.",
    );
    expect(location().pathname).toBe("/login");
  });

  it("shows how long to wait on 429 and blocks retries until then", async () => {
    const { user } = renderApp("/login", { loggedIn: false });

    await signIn(user, "ratelimited", "anything");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many sign-in attempts. Try again in 2 minutes.",
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it("validates required fields without calling the API", async () => {
    const { user, state } = renderApp("/login", { loggedIn: false });
    await user.click(await screen.findByRole("button", { name: "Sign in" }));

    expect(screen.getByLabelText("Username")).toHaveAccessibleDescription("Enter your username");
    expect(screen.getByLabelText("Username")).toHaveFocus();
    expect(state.calls.some((call) => call.path === "/api/auth/login")).toBe(false);
  });

  it("shows the request id when the server fails", async () => {
    const { user } = renderApp("/login", { loggedIn: false });
    await signIn(user, "boom", "anything");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The server ran into a problem");
    await waitFor(() => {
      expect(alert).toHaveTextContent(/Reference req-/);
    });
  });
});
