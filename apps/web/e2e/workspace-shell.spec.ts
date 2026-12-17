import { expect, test } from "@playwright/test";

test("navigates all workspace destinations and retains the time window", async ({ page, request }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Workspace" });
  await expect(nav.getByRole("link")).toHaveCount(12);
  await page.getByLabel("Time window").selectOption("1");
  await expect(page.getByText("1 DAY", { exact: true })).toBeVisible();
  const csv = await request.get("/api/analytics?format=csv&window=1");
  expect((await csv.text()).trim().split("\r\n")).toHaveLength(2);
  await nav.getByRole("link", { name: "Data coverage" }).click();
  await expect(page.getByRole("heading", { name: "Data coverage" })).toBeVisible();
  await expect(page.getByLabel("Time window")).toHaveValue("1");
  await expect(page.getByLabel("Partition date").locator("option")).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel("Time window")).toHaveValue("1");
  await nav.getByRole("link", { name: "Fee simulator" }).click();
  await expect(page.getByRole("heading", { name: "Fee simulator" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Fee simulator" })).toHaveAttribute("aria-current", "page");
});

test("supports keyboard access to the main content", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to workspace content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("opens the palette and uses keyboard navigation", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await expect(palette.getByLabel("Find a destination or transaction hash")).toBeFocused();
  await palette.getByLabel("Find a destination or transaction hash").fill("methodology");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Methodology" })).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Open command palette" }).click();
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
});

test("validates and opens a transaction hash", async ({ page }) => {
  await page.route("http://localhost:8080/api/v1/transactions/*", route =>
    route.fulfill({ status: 503, body: "unavailable" }));
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Transaction hash", exact: true });
  await search.fill("invalid");
  await page.getByRole("button", { name: "Search transaction hash" }).click();
  await expect(page.getByText("Enter a 0x-prefixed 64-digit transaction hash.")).toBeVisible();
  const hash = "0x" + "ab".repeat(32);
  await search.fill(hash);
  await search.press("Enter");
  await expect(page).toHaveURL("/transactions/" + hash);
  await expect(page.getByText("The published transaction index is unavailable.")).toBeVisible();
});

test("mobile navigation opens and closes without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu" });
  await expect(menu).toBeVisible();
  await menu.click();
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Historical replay" }).click();
  await expect(page.getByRole("heading", { name: "Historical replay" })).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("switches theme without clearing an in-progress fee form", async ({ page }) => {
  await page.goto("/predict");
  await page.getByPlaceholder("Enter base fee in wei").fill("123");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByPlaceholder("Enter base fee in wei")).toHaveValue("123");
  await page.getByRole("link", { name: "Methodology" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("keeps unsaved settings when the command bar changes theme", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "Fee units" }).selectOption("gwei");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.getByRole("combobox", { name: "Fee units" })).toHaveValue("gwei");
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.getByRole("status")).toHaveText("Preferences saved on this device.");
});

test("all workspace destinations resolve", async ({ request }) => {
  for (const path of ["/", "/predict", "/simulate", "/mempool", "/blocks", "/transactions",
    "/replay", "/models", "/research", "/data", "/methodology", "/settings"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
  }
  expect((await request.get("/unknown-workspace")).status()).toBe(404);
});

test("keeps workspace pages within the viewport at supported widths", async ({ page }) => {
  test.setTimeout(90_000);
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/data", "/settings", "/predict"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px ${path}`).toBeLessThanOrEqual(width);
    }
  }
});
