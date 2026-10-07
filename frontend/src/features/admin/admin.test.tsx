import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createMockState } from "@/mocks/state";
import { renderApp } from "@/test/render-app";

/** The table (wide screens); jsdom renders the phone list too, without CSS to hide it. */
async function usersTable() {
  return within(await screen.findByRole("table"));
}

describe("admin", () => {
  it("is a 404 for non-admins, without calling the admin API", async () => {
    const { state } = renderApp("/admin", { me: { ...createMockState().me, role: "user" } });
    expect(
      await screen.findByRole("heading", { level: 1, name: "This trail doesn't go anywhere" }),
    ).toBeInTheDocument();
    expect(state.calls.some((call) => call.path.startsWith("/api/admin"))).toBe(false);
  });

  it("lists users with the admin's own controls locked", async () => {
    renderApp("/admin");
    const table = await usersTable();
    expect(table.getAllByRole("row")).toHaveLength(6); // header + 5 users
    expect(table.getByRole("combobox", { name: "Role for victor" })).toBeDisabled();
    expect(table.getByRole("switch", { name: "Account active: victor" })).toBeDisabled();
  });

  it("changes a role after confirmation", async () => {
    const { user, state } = renderApp("/admin");
    const table = await usersTable();
    const role = table.getByRole("combobox", { name: "Role for alice" });

    await user.selectOptions(role, "admin");
    const dialog = await screen.findByRole("alertdialog", { name: "Make alice an admin?" });
    expect(role).toHaveValue("user"); // nothing changes until confirmed
    await user.click(within(dialog).getByRole("button", { name: "Make admin" }));

    expect(await screen.findByText(/alice has been signed out everywhere/)).toBeInTheDocument();
    expect(role).toHaveValue("admin");
    expect(state.calls).toContainEqual({
      method: "PATCH",
      path: "/api/admin/users/2",
      search: "",
      csrf: "csrf-test-token",
    });
  });

  it("does nothing when the confirmation is cancelled", async () => {
    const { user, state } = renderApp("/admin");
    const table = await usersTable();
    await user.click(table.getByRole("switch", { name: "Account active: dmitri" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate dmitri?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(table.getByRole("switch", { name: "Account active: dmitri" })).toBeChecked();
    expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("shows a new invite link once, with a copy button", async () => {
    const { user, state } = renderApp("/admin");
    const email = await screen.findByLabelText("Email address");

    await user.click(screen.getByRole("button", { name: "Create invite link" }));
    expect(email).toHaveAccessibleDescription(/Enter an email address/);
    expect(state.calls.some((call) => call.path === "/api/admin/invites")).toBe(false);

    await user.type(email, "eva@example.com");
    await user.click(screen.getByRole("button", { name: "Create invite link" }));

    const link = await screen.findByLabelText("Invite link");
    const url = (link as HTMLInputElement).value;
    expect(url).toMatch(new RegExp(`^${window.location.origin}/invite/[\\w-]{16,}$`));
    expect(screen.getByText(/shown only once/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(url);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Invite link")).not.toBeInTheDocument();
    expect(screen.queryByText(url)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toHaveValue("");
  });
});
