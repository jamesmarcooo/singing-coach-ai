import { defineConfig } from "@playwright/test";
import { chromiumLaunchOptions } from "./tests/e2e/support/launch";

const baseURL = "http://localhost:4173";

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tools/gen-fixtures/generate.ts",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort",
    url: baseURL,
    // Locally, back-to-back runs would otherwise trip over Vite's preview lock.
    reuseExistingServer: !process.env.CI,
  },
  use: { baseURL },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        permissions: ["microphone"],
        launchOptions: chromiumLaunchOptions(),
      },
    },
  ],
});
