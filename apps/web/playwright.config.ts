import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3100);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid Playwright port.");
const fixtures = resolve(__dirname, "../../tests/fixtures/ci");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm build && pnpm start --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      BLOCKSIGNAL_DATA_DIR: resolve(__dirname, "../../tests/fixtures/transparency"),
      BLOCKSIGNAL_COVERAGE_FILE: resolve(fixtures, "coverage.json"),
      BLOCKSIGNAL_TIMING_FILE: resolve(fixtures, "timing.json"),
      NEXT_PUBLIC_API_URL: "http://localhost:8080",
    },
  },
});
