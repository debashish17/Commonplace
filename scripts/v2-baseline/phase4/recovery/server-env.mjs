// Shared helpers for the Phase 4A.3 recovery probes (verification only:
// spawns the built product server with a constructed env, real SDK
// clients, real HTTP, and a direct postgres.js connection for DB-side
// assertions. No secrets are printed: DATABASE_URL never enters an
// artifact, and server log lines are scrubbed of the local password).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Contract constants transcribed from product sources (cited) ------------
// packages/shared/src/index.ts: WORKSPACE_ID.
export const WORKSPACE_ID = "northwind-demo";
// packages/shared/src/net/index.ts: PROTOCOL_VERSION=2, RECONNECT_SECONDS=20.
export const PROTOCOL_VERSION = 2;
export const RECONNECT_SECONDS = 20;
// packages/shared/src/people/look.ts: DEFAULT_LOOK = LOOK_PRESETS[0] ("maya").
export const DEFAULT_LOOK = {
  body: "casual",
  top: "#f2f2ef",
  accent: "#f2f2ef",
  bottom: "#34495e",
  shoes: "#24262a",
  height: 1.68,
};
// packages/shared/src/world/rooms.ts: ROOM_ENTRY (walkable point inside each
// bookable room) — used via the dev-only teleport_admin message.
export const ZONE_ENTRY = {
  meeting_a: { x: 1.6, z: 5.8 },
  acme_room: { x: 12.6, z: 5.8 },
  project_room: { x: 26.1, z: 5.8 },
  meeting_b: { x: 40.6, z: 5.8 },
  boardroom: { x: 57.1, z: 6.3 },
};
// packages/shared/src/demo/index.ts: stable demo record ids.
export const DEMO = {
  accountId: "ac0e0001-0001-4001-8001-000000000001",
  projectId: "ac0e0003-0003-4003-8003-000000000003",
  milestoneId: "ac0e0004-0004-4004-8004-000000000004",
};
// Seeded profile UUIDs for the isolated DB (seed-isolated.sql): DevAuth
// resolves dev:Maya / dev:Arjun to these ids via the profiles table.
export const PROFILE = {
  maya: "a0000001-0001-4001-8001-000000000001",
  arjun: "a0000002-0002-4002-8002-000000000002",
};

export function repoRootFrom(here) {
  return path.resolve(here, "../../../../..");
}

export function loadSdk(root) {
  const attempts = [
    () => createRequire(import.meta.url)("@colyseus/sdk"),
    () => createRequire(path.join(root, "apps/web/package.json"))("@colyseus/sdk"),
    () => createRequire(path.join(root, "apps/server/package.json"))("@colyseus/sdk"),
  ];
  let lastErr;
  for (const attempt of attempts) {
    try {
      const sdk = attempt();
      if (sdk && sdk.Client) return sdk;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`cannot resolve @colyseus/sdk: ${lastErr instanceof Error ? lastErr.message : lastErr}`);
}

export function loadPostgresFactory(root) {
  const req = createRequire(path.join(root, "apps/server/package.json"));
  const mod = req("postgres");
  const factory = typeof mod === "function" ? mod : mod?.default;
  if (typeof factory !== "function") throw new Error("postgres module did not resolve to a callable factory");
  return factory;
}

const SCRUB = [/postgres:postgres@/g, /:postgres@/g];
export function scrub(text) {
  let out = String(text);
  for (const re of SCRUB) out = out.replace(re, "postgres:***@");
  return out;
}

/** Spawn the built server with a constructed env (fixture LLM, dev auth). */
export function spawnServer({ root, port, databaseUrl, commit, v2 = true }) {
  const dist = path.join(root, "apps/server/dist/index.js");
  if (!fs.existsSync(dist)) throw new Error(`server build missing: ${dist} (run pnpm --filter @office/server build)`);
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    LANG: "C.UTF-8",
    NODE_ENV: "development",
    AUTH_MODE: "dev",
    PORT: String(port),
    GIT_COMMIT: commit ?? "unknown",
    // Loopback-only sandbox: keep the relaxed ping so garbage-collection
    // pauses under load do not masquerade as disconnects (playwright.config.ts).
    WS_PING_RELAXED: "1",
    ...(v2 ? { V2_ENABLED: "1" } : {}),
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
    // Deliberately absent: LLM_API_KEY (FixtureLlm), SUPABASE_*, LIVEKIT_*.
  };
  const log = [];
  const proc = spawn(process.execPath, [dist], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (d) => log.push(scrub(String(d).trim())));
  proc.stderr.on("data", (d) => log.push(scrub(String(d).trim())));
  return {
    proc,
    pid: proc.pid,
    log,
    async stop() {
      if (proc.exitCode !== null) return;
      proc.kill("SIGTERM");
      await sleep(900);
      if (proc.exitCode === null) proc.kill("SIGKILL");
      await sleep(300);
    },
  };
}

export async function waitHealth(port, timeoutMs = 60_000) {
  const t0 = Date.now();
  let lastErr = "";
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return await res.json();
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await sleep(250);
  }
  throw new Error(`server did not become healthy on :${port} (${lastErr})`);
}

export async function waitPortFree(port, timeoutMs = 20_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (!res.ok) return;
    } catch {
      return;
    }
    await sleep(250);
  }
  throw new Error(`port ${port} still answering after ${timeoutMs}ms`);
}

/** Real HTTP call; returns status + parsed JSON (or raw text) + latency. */
export async function http(port, method, p, { user, body } = {}) {
  const t0 = Date.now();
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: {
      ...(user ? { Authorization: `Bearer dev:${user}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text: json ? undefined : text.slice(0, 500), ms: Date.now() - t0 };
}

export function round(v, dp = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

export function summarise(values) {
  const xs = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return { n: 0, p50: null, p95: null, p99: null, max: null };
  const q = (f) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
  return { n: xs.length, p50: round(q(0.5), 1), p95: round(q(0.95), 1), p99: round(q(0.99), 1), max: round(xs[xs.length - 1], 1) };
}

export function hostInfo() {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    cpus: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / 1024 / 1024),
    nodeVersion: process.version,
  };
}

/** /proc sampler for the server pid (Linux sandbox). */
export function procSample(pid) {
  try {
    const fields = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(" ");
    const ticks = Number(fields[13]) + Number(fields[14]);
    const m = fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/^VmRSS:\s+(\d+) kB/m);
    return { ticks: Number.isFinite(ticks) ? ticks : null, rssMb: m ? round(Number(m[1]) / 1024, 1) : null };
  } catch {
    return { ticks: null, rssMb: null };
  }
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
