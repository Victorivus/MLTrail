import { expect, expectAccessible, signUp, test, uniqueName } from "./fixtures";

/** A 30 km out-and-back near Chamonix: up 1,500 m, then down again. */
function syntheticGpx(name: string): string {
  const points: string[] = [];
  const n = 600;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const out = t <= 0.5 ? t * 2 : (1 - t) * 2; // 0 → 1 → 0
    const lat = 45.92 + out * 0.12 + (t > 0.5 ? 0.002 : 0);
    const lon = 6.87 + out * 0.03;
    const ele = 1035 + out * 1500 + Math.sin(i / 7) * 4;
    points.push(
      `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele.toFixed(1)}</ele></trkpt>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${name}</name><trkseg>${points.join("")}</trkseg></trk></gpx>`;
}

test("claim results, train a model and predict a GPX course", async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, "runner");

  // Claim three of a real runner's results from the imported data.
  await page.goto("/me/results");
  await page.getByLabel("Runner name").fill("kilian jornet");
  const claims = page
    .getByRole("switch", { name: /^This is me:/ })
    .or(page.getByRole("button", { name: /^This is me:/ }));
  await expect(claims.first()).toBeVisible();
  for (let i = 0; i < 3; i++) await claims.nth(i).click();
  await expect(page.getByText("3 of 3 used for training")).toBeVisible();
  await expectAccessible(page);

  // Train: the worker runs the full grid search on these legs.
  await page.goto("/me/model");
  await page.getByRole("button", { name: "Start training" }).click();
  await expect(page.getByText(/Typically within ±/).first()).toBeVisible({ timeout: 180_000 });
  await expectAccessible(page);

  // Upload a course, split it every 10 km and predict it.
  await page.goto("/prediction?tab=gpx");
  // Wait for the list: the page re-renders its upload areas once it has loaded.
  await expect(page.getByText("No courses yet")).toBeVisible();
  const name = uniqueName("course");
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: `${name}.gpx`,
      mimeType: "application/gpx+xml",
      buffer: Buffer.from(syntheticGpx(name)),
    });
  await expect(page).toHaveURL(/\/courses\/[0-9a-f-]{36}/);
  await page.getByLabel("Split every N kilometres").fill("10");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  await page.getByRole("button", { name: "Predict my times" }).click();
  await expect(page.getByText("Predicted finish time")).toBeVisible();
  await expect(page.getByRole("table", { name: "Segments" }).getByRole("row")).toHaveCount(
    // header + 3 segments + total
    5,
  );
  await expectAccessible(page);
});
