import { expect, test } from "@playwright/test";

test("records responsive layouts for review", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, name] of [["/", "overview"], ["/data", "coverage"], ["/settings", "settings"]]) {
      const response = await page.goto(path);
      expect(response?.ok(), path).toBeTruthy();
      await expect(page.getByRole("main")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (name === "overview") {
        const intro = page.locator(".predict-intro");
        const description = await intro.locator("p").boundingBox();
        const horizons = await intro.getByLabel("Prediction horizon").boundingBox();
        expect(description).not.toBeNull();
        expect(horizons).not.toBeNull();
        expect(horizons!.y).toBeGreaterThanOrEqual(description!.y + description!.height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px ${path}`).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: testInfo.outputPath(`responsive-${name}-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
});
