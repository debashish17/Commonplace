import { defineConfig } from "@playwright/test";

const webPort = Number(process.env.WEB_PORT ?? 5173);

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  workers: 1,
  // The installed Chrome renders the scene far faster than the bundled headless shell.
  use: { channel: "chrome", baseURL: `http://localhost:${webPort}`, viewport: { width: 1440, height: 810 } },
  webServer: {
    command: "pnpm dev",
    url: `http://localhost:${webPort}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
