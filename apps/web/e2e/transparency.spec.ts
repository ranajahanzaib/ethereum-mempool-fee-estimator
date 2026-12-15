import { expect, test } from "@playwright/test";

test("inspects coverage, missing days, source values and schema changes", async ({ page }) => {
  await page.goto("/data");
  await expect(page.getByRole("heading", { name: "Data coverage" })).toBeVisible();
  await page.getByRole("button", { name: "2024-01-02: missing", exact: true }).first().click();
  await expect(page.getByText("not recorded", { exact: true })).toBeVisible();
  await page.getByLabel("Partition date").selectOption("2024-01-03");
  await expect(page.getByText("schema-b", { exact: true })).toBeVisible();
  await expect(page.getByText("Yes", { exact: true })).toBeVisible();
  await page.getByLabel("Timeline source").selectOption("observer-a");
  await expect(page.getByRole("button", { name: "2024-01-03: 1 observations" })).toBeVisible();
});

test("methodology explains fee eligibility interactively", async ({ page }) => {
  await page.goto("/methodology");
  await page.getByLabel("Maximum fee").fill("19");
  await expect(page.getByRole("status")).toHaveText("Ineligible at this base fee.");
  await page.getByText("Right censoring and competing risks").click();
  await expect(page.getByText(/A right-censored observation needs/)).toBeVisible();
});

test("preferences persist and affect the fee form and CSV export", async ({ page, request }) => {
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "Theme", exact: true }).selectOption("light");
  await page.getByLabel("Fee units").selectOption("gwei");
  await page.getByLabel("Default horizon").selectOption("60");
  await page.getByLabel("Base fee (wei)").fill("1000000000");
  await page.getByLabel("CSV delimiter").selectOption(";");
  await page.getByLabel("Include CSV header").uncheck();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.getByRole("status")).toHaveText("Preferences saved on this device.");
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByPlaceholder("Enter base fee in gwei")).toHaveValue("1");
  await expect(page.getByRole("button", { name: "60 SEC" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByPlaceholder("Enter base fee in gwei")).toHaveValue("1");
  const href = await page.getByRole("link", { name: /export csv/i }).getAttribute("href");
  const response = await request.get(href!);
  expect((await response.text()).split("\n")[0]).toMatch(/^2024-01-01;/);
});
