import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * A real meeting with spoken words: `pnpm test:spoken`. It uses the internet (LiveKit, Chrome's
 * speech service and the model in .env.local), so it is run by hand and not with the other tests.
 */
export default defineConfig({
  ...base,
  testDir: "spoken",
  outputDir: "test-results/spoken",
  timeout: 400_000,
  webServer: { command: "pnpm dev", url: `http://localhost:${process.env.WEB_PORT ?? 5173}`, reuseExistingServer: true, timeout: 120_000 },
});
