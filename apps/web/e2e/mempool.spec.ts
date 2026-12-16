import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/replay/periods", (route) =>
    route.fulfill({ json: { rows: [{ date: "2026-06-01" }, { date: "2026-06-02" }] } }),
  );
  await page.route("http://localhost:8080/api/v1/network/pressure?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const bucket = Number(params.get("start_ms"));
    return route.fulfill({ json: {
      bucket_width_ms: 180_000,
      cells: [{ bucket, fee_band: 6, arrivals: 12, inclusions: 8, arrival_gas: 252000,
        inclusion_gas: 168000, arrival_gas_known: 12, inclusion_gas_known: 8 }],
      sources: [{ source: "observer-a", arrivals: 12, inclusions: 8 }], sources_truncated: false,
    } });
  });
});

test("links pressure selection to rates and source coverage", async ({ page }) => {
  await page.goto("/mempool");
  await expect(page.getByRole("heading", { name: "Pressure landscape" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Observation date" })).toHaveValue("2026-06-02");
  await expect(page.getByRole("img", { name: /Pressure landscape/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Observation source coverage" })).toBeVisible();
  await page.getByRole("combobox", { name: "Weight", exact: true }).selectOption("gas");
  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("observer-a");
  const bandRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname.endsWith("/network/pressure") && url.searchParams.get("min_band") === "6"
      && url.searchParams.get("source") === "observer-a";
  });
  await page.getByRole("combobox", { name: "Fee band", exact: true }).selectOption("6");
  await bandRequest;
  await expect(page.getByText(/Selected .*1–10 gwei/)).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();
  const plot = page.getByRole("img", { name: /Pressure landscape/ });
  const box = await plot.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * 0.2, box!.y + 80);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + 160, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText(/Selected .* UTC/)).toBeVisible();
});

test("reports unavailable pressure analytics", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/replay/periods", (route) =>
    route.fulfill({ status: 503, body: "unavailable" }),
  );
  await page.goto("/mempool");
  await expect(page.locator(".pressure-card [role=alert]")).toContainText("Build the indexed analytics store");
});
