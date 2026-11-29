import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 15000,
  use: {
    baseURL: "http://127.0.0.1:5173",
    channel: process.env.BROWSER_CHANNEL || undefined,
  },
  webServer: {
    command: "node scripts/dev.mjs",
    url: "http://127.0.0.1:5173",
    timeout: 20000,
    reuseExistingServer: false,
  },
});
