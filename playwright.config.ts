import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  outputDir: "./tmp/e2e-results",
  reporter: "list",
  use: { browserName: "chromium", headless: true, trace: "off", screenshot: "only-on-failure", video: "off" },
});
