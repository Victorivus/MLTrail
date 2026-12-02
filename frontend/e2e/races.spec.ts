import { expect, expectAccessible, signUp, test } from "./fixtures";

test("old Streamlit links land on the race, and every tab renders @phone", async ({ page }) => {
  await signUp(page, "fan");

  await page.goto("/race_results?event=utmb&year=2024&race=ccc");
  await expect(page).toHaveURL(/\/races\/\d+/);
  await expect(page.getByRole("heading", { name: /CCC/, level: 1 })).toBeVisible();
  await expect(page.getByText(/2,\d{3} runners/).first()).toBeVisible();
  await expectAccessible(page);

  for (const tab of ["Charts", "Objective", "Predict"]) {
    await page
      .getByRole("tab", { name: tab })
      .or(page.getByRole("link", { name: tab }))
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`tab=${tab.toLowerCase()}`));
    await expectAccessible(page);
  }
  // A new account has no model: the predict tab asks for one instead of failing.
  await expect(page.getByRole("link", { name: /model/i }).last()).toBeVisible();
});

test("search events and open a race", async ({ page }) => {
  await signUp(page, "fan");
  await page.goto("/races");
  await page.getByLabel("Search events").fill("mont-blanc");
  await expect(page.getByText(/UTMB/i).first()).toBeVisible();
  await expectAccessible(page);
});
