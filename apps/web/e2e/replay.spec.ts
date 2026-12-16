import { expect, test } from "@playwright/test";

const start = Date.UTC(2026, 5, 1);

test.beforeEach(async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/replay/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/periods")) {
      await route.fulfill({ json: { rows: [{ date: "2026-06-01", start_ms: start, end_ms: start + 12 * 60 * 60_000, events: 1200 }] } });
    } else if (url.pathname.endsWith("/events")) {
      await route.fulfill({ json: { rows: [
        { bucket: start, event_kind: "arrival", tx_type: "2", fee_band: "1_to_5_gwei", event_count: 12, included_count: 10, unknown_count: 2, ambiguous_count: 0 },
        { bucket: start + 60_000, event_kind: "inclusion", tx_type: "2", fee_band: "1_to_5_gwei", event_count: 8, included_count: 8, unknown_count: 0, ambiguous_count: 0 },
      ] } });
    } else {
      await route.fulfill({ json: { rows: [{ timestamp_ms: start + 60_000, block_number: 22_000_001, observed_transactions: 8, chain_count: 1 }] } });
    }
  });
});

test("plays archive records with date, event, fee, filter and block controls", async ({ page }) => {
  await page.goto("/replay");
  await expect(page.getByRole("heading", { name: "Replay recorded transaction activity" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Recorded arrivals and reported inclusions/ })).toBeVisible();
  await expect(page.getByText("ARRIVAL RECORDS", { exact: true })).toBeVisible();
  await expect(page.locator(".replay-summary > div").first().locator("strong")).toHaveText("12");
  await page.getByLabel("Dynamic fee").check();
  await expect(page.getByRole("checkbox", { name: "Dynamic fee" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Inclusions" }).uncheck();
  await expect(page.getByRole("checkbox", { name: "Inclusions" })).not.toBeChecked();
  await page.getByRole("button", { name: "Step forward one minute" }).click();
  await expect(page.getByText(/Window: 00:01 UTC/)).toBeVisible();
  await page.getByLabel("Speed").selectOption("4");
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByLabel("Jump to reported block").selectOption("22000001");
  await expect(page.getByText(/Window: 00:01 UTC/)).toBeVisible();
  await expect(page.getByText("This view replays records from the collected archive.")).toBeVisible();
});

test("shows an actionable message when replay data is unavailable", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/replay/periods", (route) => route.fulfill({ status: 503, body: "unavailable" }));
  await page.goto("/replay");
  await expect(page.locator(".replay-error")).toContainText("Build the indexed analytics store");
});
