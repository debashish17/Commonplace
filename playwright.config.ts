import { defineConfig, devices } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// End-to-end stack on its own ports (5190/2590), so it never collides with an
// agent's dev stack (HANDOFF.md section 5). Run with `pnpm test:e2e`.
// Persistent history with real Postgres uses 5201/2601 to avoid colliding with the default e2e stack.
const WEB_PORT = process.env.PERSISTENT_HISTORY === "1" ? 5201 : 5190;
const SERVER_PORT = process.env.PERSISTENT_HISTORY === "1" ? 2601 : 2590;

function persistentEnvFromSupabase(): Record<string, string> {
  if (process.env.PERSISTENT_HISTORY !== "1") return {};
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), ".");
    const cli = resolve(root, "node_modules", "supabase", "dist", "supabase.js");
    if (!existsSync(cli)) return {};
    const out = execFileSync(process.execPath, [cli, "status", "-o", "env"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30_000,
    });
    const found: Record<string, string> = {};
    for (const line of out.split("\n")) {
      const m = /^([A-Z_]+)="?(.*?)"?\r?$/.exec(line.trim());
      if (m?.[1] && m[2] !== undefined) found[m[1]] = m[2];
    }
    // Fallback to parsing `supabase status` table when -o env fails (cloud sandbox supabase_db_meta-virtual)
    if (!found["DATABASE_URL"] && !found["DB_URL"]) {
      try {
        const out2 = execFileSync(process.execPath, [cli, "status"], {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 30_000,
        });
        const dbM = /URL\s*│\s*(postgresql:\/\/[^ \n]+)/.exec(out2);
        if (dbM?.[1]) found["DATABASE_URL"] = dbM[1].trim();
        const urlM = /Project URL\s*│\s*(http:\/\/[^ \n]+)/.exec(out2);
        if (urlM?.[1]) {
          found["SUPABASE_URL"] = urlM[1].trim();
          found["API_URL"] = urlM[1].trim();
        }
        const anonM = /Publishable\s*│\s*(sb_publishable_[^ \n]+)/.exec(out2);
        if (anonM?.[1]) {
          found["SUPABASE_ANON_KEY"] = anonM[1].trim();
          found["ANON_KEY"] = anonM[1].trim();
        }
        const servM = /Secret\s*│\s*(sb_secret_[^ \n]+)/.exec(out2);
        if (servM?.[1]) {
          found["SUPABASE_SERVICE_ROLE_KEY"] = servM[1].trim();
          found["SERVICE_ROLE_KEY"] = servM[1].trim();
        }
      } catch {}
    }
    return {
      ...(found["DATABASE_URL"] || found["DB_URL"] ? { DATABASE_URL: found["DATABASE_URL"] ?? found["DB_URL"]! } : {}),
      ...(found["SUPABASE_URL"] || found["API_URL"] ? { SUPABASE_URL: found["SUPABASE_URL"] ?? found["API_URL"]! } : {}),
      ...(found["SUPABASE_ANON_KEY"] || found["ANON_KEY"] ? { SUPABASE_ANON_KEY: found["SUPABASE_ANON_KEY"] ?? found["ANON_KEY"]! } : {}),
      ...(found["SUPABASE_SERVICE_ROLE_KEY"] || found["SERVICE_ROLE_KEY"] ? { SUPABASE_SERVICE_ROLE_KEY: found["SUPABASE_SERVICE_ROLE_KEY"] ?? found["SERVICE_ROLE_KEY"]! } : {}),
    };
  } catch {
    return {};
  }
}
const PERSISTENT_ENV = persistentEnvFromSupabase();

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
      env: {
        PORT: String(SERVER_PORT),
        WS_PING_RELAXED: "1",
        V2_ENABLED: "1",
        HISTORICAL_FIXTURE: process.env.HISTORICAL_FIXTURE === "1" ? "1" : "0",
        ...PERSISTENT_ENV,
        ...(process.env.PERSISTENT_HISTORY === "1" ? { AUTH_MODE: "supabase" } : {}),
      },
      port: SERVER_PORT,
      reuseExistingServer: process.env.PERSISTENT_HISTORY === "1" ? false : !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @office/web dev",
      env: {
        WEB_PORT: String(WEB_PORT),
        VITE_SERVER_URL: `http://localhost:${SERVER_PORT}`,
        // The demo spec drives the real stack; the other specs never call the api.
        VITE_API: "http",
        ...(process.env.PERSISTENT_HISTORY === "1"
          ? {
              VITE_AUTH_MODE: "supabase",
              VITE_SUPABASE_URL: PERSISTENT_ENV["SUPABASE_URL"] ?? process.env.SUPABASE_URL ?? "",
              VITE_SUPABASE_ANON_KEY: PERSISTENT_ENV["SUPABASE_ANON_KEY"] ?? process.env.SUPABASE_ANON_KEY ?? "",
            }
          : {}),
      },
      port: WEB_PORT,
      reuseExistingServer: process.env.PERSISTENT_HISTORY === "1" ? false : !process.env.CI,
      timeout: 120_000,
    },
  ],
});
