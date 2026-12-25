import { defineConfig } from "@playwright/test";

const webPort = Number(process.env.WEB_PORT ?? 5173);

export default defineConfig({
  testDir: "e2e",
  globalTeardown: "./e2e/putBack.ts",
  timeout: 180_000,
  workers: 1,
  // The installed Chrome renders the scene far faster than the bundled headless shell.
  use: {
    channel: "chrome",
    baseURL: `http://localhost:${webPort}`,
    viewport: { width: 1440, height: 810 },
    // A fake camera and microphone, allowed without a prompt, so calls can publish media.
    launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
    permissions: ["microphone", "camera"],
  },
  webServer: {
    command: "pnpm dev",
    url: `http://localhost:${webPort}`,
    reuseExistingServer: true,
    timeout: 120_000,
    // Deterministic AI in tests, even when .env.local holds a model key (AGENTS.md section 6).
    env: { LLM_PROVIDER: "fixture" },
  },
});
