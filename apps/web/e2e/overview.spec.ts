import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.beforeEach(async ({ page }) => {
  await page.route("http://localhost:8080/**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
    } else if (request.url().endsWith("/health")) {
      await route.fulfill({ json: { status: "ok", model_status: "unavailable" }, headers });
    } else if (request.url().endsWith("/api/v1/fees/calculate")) {
      const input = request.postDataJSON();
      const cap = BigInt(input.max_fee_wei ?? input.gas_price_wei);
      const base = BigInt(input.base_fee_wei);
      const tip = input.tx_type === "legacy" ? cap - base : BigInt(input.max_priority_fee_wei);
      const priority = tip < cap - base ? tip : cap - base;
      await route.fulfill({
        json: {
          eligible: cap >= base,
          effective_priority_fee_wei: cap >= base ? priority.toString() : null,
          max_fee_wei: cap.toString(),
        },
        headers,
      });
    } else {
      await route.fulfill({ status: 404, headers });
    }
  });
  await page.goto("/");
});

test("calculates dynamic and legacy fee eligibility", async ({ page }) => {
  await expect(page.getByText("API ok · model unavailable")).toBeVisible();
  await page.getByPlaceholder("Enter base fee in wei").fill("1000000000");
  await page.getByPlaceholder("Fee cap in wei").fill("3000000000");
  await page.getByPlaceholder("Tip cap in wei").fill("1000000000");
  await page.getByRole("button", { name: /check fee eligibility/i }).click();
  await expect(page.getByRole("status")).toHaveText("Fee eligible · 1 gwei effective priority fee");
  await page.getByRole("button", { name: "Legacy" }).click();
  await page.getByPlaceholder("Gas price in wei").fill("500000000");
  await page.getByRole("button", { name: /check fee eligibility/i }).click();
  await expect(page.getByRole("status")).toContainText("Not eligible at this base fee");
});

test("opens, sorts and pages timing data with the keyboard", async ({ page }) => {
  await expect(page.getByRole("img", { name: /daily median/i })).toBeVisible();
  const trigger = page.getByRole("button", { name: "VIEW DATA" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Daily timing data" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Rows" }).click();
  await expect(dialog.getByRole("columnheader", { name: /Rows/ })).toHaveAttribute("aria-sort", "descending");
  await dialog.getByRole("button", { name: "Rows" }).click();
  await expect(dialog.getByRole("columnheader", { name: /Rows/ })).toHaveAttribute("aria-sort", "ascending");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Page 2 of 2")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("exports the fixture as CSV", async ({ page, request }) => {
  const response = await request.get("/api/analytics?format=csv");
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("text/csv");
  const csv = await response.text();
  expect(csv).toContain("date,rows,unknown_delay_rows");
  expect(csv).toContain("2024-01-12,112");
  const exportLink = page.getByRole("link", { name: /export csv/i });
  await expect(exportLink).toHaveAttribute("href", "/api/analytics?format=csv&delimiter=%2C&header=1");
  const downloadPromise = page.waitForEvent("download");
  await exportLink.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("blocksignal-daily-inclusion-timing.csv");
  expect(await readFile(await download.path(), "utf8")).toBe(csv);
});

test("shows an API error without losing the form", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/fees/calculate", (route) =>
    route.fulfill({ status: 503, body: "Service unavailable", headers: { "access-control-allow-origin": "*" } }),
  );
  await page.getByPlaceholder("Enter base fee in wei").fill("1");
  await page.getByPlaceholder("Fee cap in wei").fill("2");
  await page.getByPlaceholder("Tip cap in wei").fill("1");
  await page.getByRole("button", { name: /check fee eligibility/i }).click();
  await expect(page.getByRole("status")).toHaveText("Service unavailable");
  await expect(page.getByPlaceholder("Fee cap in wei")).toHaveValue("2");
});
