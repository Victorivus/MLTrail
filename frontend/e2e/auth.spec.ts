import { expect, expectAccessible, PASSWORD, signUp, test, uniqueName } from "./fixtures";

test("an invite creates an account, and logging out leaves nothing behind @phone", async ({
  page,
}) => {
  await page.goto("/login");
  await expectAccessible(page);

  const username = await signUp(page);
  await expectAccessible(page);

  await page
    .getByRole("button", { name: /Account menu|Open menu/ })
    .first()
    .click();
  await page
    .getByRole("menuitem", { name: "Log out" })
    .or(page.getByRole("button", { name: "Log out" }))
    .first()
    .click();
  await expect(page).toHaveURL(/\/login/);

  // The next person on this browser sees nothing of the previous session.
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login\?redirect=/);
  const me = await page.request.get("/api/auth/me");
  expect(me.status()).toBe(401);

  // And the account still works.
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/settings/);
});

test("wrong passwords get one generic message", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill(uniqueName("nobody"));
  await page.getByLabel("Password", { exact: true }).fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByText("That username and password don't match.", { exact: false }),
  ).toBeVisible();
});
