import { expect, test } from "@playwright/test";

const hash = "0x" + "a".repeat(64);
const other = "0x" + "b".repeat(64);
const tx = {
  chain_id: "1", tx_hash: hash, observed_at_ms: 60000, original_observed_at_ms: 60000,
  sender: "0x123", recipient: null, nonce: "7", tx_type: "2", gas_price_wei: null,
  max_fee_wei: "100", priority_fee_wei: "10", gas_limit: "21000", value_wei: "0",
  known_base_fee_wei: null, base_fee_available_at_ms: null, fee_cap_wei: "100",
  observation_count: 2, source_count: 2, block_conflict: false, block_number: 10,
  block_timestamp_ms: 61000, original_delay_ms: -5, duration_lower_bound_ms: 0,
  outcome: "included", timing_quality: "same_slot_ambiguous", label_quality: "timing_ambiguous",
};

test("filters, sorts, pages and links to observed transaction details", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/transactions?*", route =>
    route.fulfill({ json: { rows: [tx], total: 51 } }));
  await page.route("http://localhost:8080/api/v1/transactions/" + hash + "?*", route =>
    route.fulfill({ json: {
      transaction: tx, observations: [{ observed_at_ms: 60000, original_observed_at_ms: 60000,
        source: "observer-a", block_number: 10, block_timestamp_ms: 61000, original_delay_ms: -5 }],
      observations_truncated: false, family: [tx, { ...tx, tx_hash: other }], family_truncated: false,
      congestion: { bucket_ms: 60000, observed_transactions: 10, included_transactions: 5 },
    } }));
  await page.goto("/transactions");
  await expect(page.getByRole("heading", { name: "Transaction results" })).toBeVisible();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  const next = page.waitForRequest(r => new URL(r.url()).searchParams.get("offset") === "50");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await next;
  await page.getByText("Column visibility").click();
  await page.getByRole("checkbox", { name: "Gas limit" }).uncheck();
  await expect(page.getByRole("button", { name: "Gas limit" })).toHaveCount(0);
  await page.getByLabel("Minimum fee cap (wei)").fill("100");
  const filtered = page.waitForRequest(r => new URL(r.url()).searchParams.get("min_fee") === "100");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await filtered;
  const sorted = page.waitForRequest(r => new URL(r.url()).searchParams.get("sort") === "fee_cap_wei");
  await page.getByRole("button", { name: /Fee cap/ }).click();
  await sorted;
  await expect(page.getByRole("link", { name: "Export CSV" })).toHaveAttribute("href", /format=csv/);
  await page.getByRole("link", { name: /0xaaaaaaaaaa/ }).click();
  await expect(page.getByRole("heading", { name: "Observation timeline" })).toBeVisible();
  await expect(page.getByText("observer-a")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Same nonce family" })).toBeVisible();
  await expect(page.getByText("Adjusted delay lower bound (ms)")).toBeVisible();
});

test("reports unavailable transaction index", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/transactions?*", route =>
    route.fulfill({ status: 503, body: "unavailable" }));
  await page.goto("/transactions");
  await expect(page.locator("p[role=alert]")).toContainText("transaction index is unavailable");
});
