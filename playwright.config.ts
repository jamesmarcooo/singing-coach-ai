import { defineConfig } from "@playwright/test";
import { chromiumLaunchOptions } from "./tests/e2e/support/launch";

const baseURL = "http://localhost:4173";

const chromiumUse = {
  browserName: "chromium" as const,
  permissions: ["microphone"],
  launchOptions: chromiumLaunchOptions(),
};

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tools/gen-fixtures/generate.ts",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort",
    url: baseURL,
  },
  use: { baseURL },
  projects: [
    {
      name: "chromium",
      testIgnore: /latency\.spec\.ts$/,
      use: chromiumUse,
    },
    {
      // ADR-0002 D12: the latency gate runs alone, after every other e2e test, so no second
      // headless browser competes for the CPU. Run it on its own with `--project latency --no-deps`.
      name: "latency",
      testMatch: /latency\.spec\.ts$/,
      dependencies: ["chromium"],
      use: chromiumUse,
    },
  ],
});
