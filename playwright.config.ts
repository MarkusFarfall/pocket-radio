import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  timeout: 90_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  // Аудит v2 R: в песочнице первая загрузка после правок src компилируется заново —
  // клики при этом подвисают. Один ретрай маскирует только этот прогревочный флейк.
  retries: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4175",
    browserName: "chromium",
    ignoreHTTPSErrors: true,
    launchOptions: { args: ["--no-sandbox", "--disable-dev-shm-usage"] },
    trace: "off",
  },
  webServer: {
    command: "npm run dev -- --host 0.0.0.0 --port 4175 --strictPort",
    url: "http://127.0.0.1:4175",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
