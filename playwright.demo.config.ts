import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * The recorded demo (M11): `pnpm demo:record`. Plays docs/rethink/DEMO.md with two scripted people
 * and keeps a video of each under test-results/demo/<person>/. Headed, so Chrome draws on the GPU.
 */
export default defineConfig({
  ...base,
  testDir: "demo",
  outputDir: "test-results/demo",
  timeout: 600_000,
  use: {
    ...base.use,
    headless: false,
    actionTimeout: 30_000,
  },
});
