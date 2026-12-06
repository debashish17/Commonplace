import { defineConfig, devices } from "@playwright/test";

// End-to-end stack on its own ports (5190/2590), so it never collides with an
// agent's dev stack (HANDOFF.md section 5). Run with `pnpm test:e2e`.
// Persistent history with real Postgres uses 5201/2601 to avoid colliding with the default e2e stack.
const WEB_PORT = process.env.PERSISTENT_HISTORY === "1" ? 5201 : 5190;
const SERVER_PORT = process.env.PERSISTENT_HISTORY === "1" ? 2601 : 2590;

export default defineConfig({
  testDir: "./e2e",
  // `pnpm test:e2e` (scripts/e2e.mjs) sets this for its shared run: the specs that need the
  // seeded Acme records then run alone, each on a freshly booted server.
  testIgnore: (process.env.E2E_IGNORE ?? "")
    .split(",")
    .filter(Boolean)
    .map((spec) => `**/${spec}`),
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  // Schedule bound: ready ~70 s + ~230 s, pills up to ~190 s after online,
  // then the walk observation — all serial worst cases under SwiftShader.
  timeout: 900_000,
  expect: { timeout: 90_000 },
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], headless: true },
    },
  ],
  webServer: [
    {
      command: "pnpm --filter @office/server dev",
      // Relaxed heartbeat: headless software rendering stalls past 3s x 2 (P3-A).
      // V2_ENABLED=1 turns on the V2 ask + indexing poller (in-memory; the
      // demo flow is preserved, /ask and /ask/v2 are both live).
      // HISTORICAL_FIXTURE=1 seeds Alpha/Beta synthetic history for the
      // panel walkthrough (opt-in, does not affect Acme demo).
      // For persistent history (real Postgres), DATABASE_URL etc. are injected via supabase status -o env (see localSupabase) when PERSISTENT_HISTORY=1.
      env: {
        PORT: String(SERVER_PORT),
        WS_PING_RELAXED: "1",
        V2_ENABLED: "1",
        HISTORICAL_FIXTURE: process.env.HISTORICAL_FIXTURE === "1" ? "1" : "0",
        ...(process.env.PERSISTENT_HISTORY === "1"
          ? {
              DATABASE_URL: process.env.DATABASE_URL ?? "",
              SUPABASE_URL: process.env.SUPABASE_URL ?? "",
              SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "",
              SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
            }
          : {}),
      },
      port: SERVER_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @office/web dev",
      env: {
        WEB_PORT: String(WEB_PORT),
        VITE_SERVER_URL: `http://localhost:${SERVER_PORT}`,
        // The demo spec drives the real stack; the other specs never call the api.
        VITE_API: "http",
        // Persistent history with real Supabase uses supabase mode when requested
        ...(process.env.PERSISTENT_HISTORY === "1"
          ? {
              VITE_AUTH_MODE: "supabase",
              VITE_SUPABASE_URL: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
              VITE_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH",
            }
          : {}),
      },
      port: WEB_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
