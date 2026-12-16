// V2-3B.1 join-recovery browser proof (sandbox only, controlled adapters).
//
// Exercises the visible recovery for a stalled join in a real Chromium page
// against a real isolated server:
//   1. cancel:  the token request is stalled by a Playwright route gate,
//      the user clicks Cancel while joining, lands back on the explicit
//      microphone / listen-only choice in the same room, the stalled token
//      then resolves late (fenced — no room, no status, no join), and the
//      user retries into listen-only in that same room.
//   2. timeout: the token request stalls again in a fresh page; the product
//      token bound (10s) fires with the timeout notice and a Try again
//      action, the late token resolution changes nothing, Try again returns
//      to the explicit choice, and listen-only joins there.
// Media is the DEV MockRoom adapter (armed via __callsDebug.useMockRoom,
// the existing e2e seam); the token endpoint is the real server path on an
// isolated port with throwaway loopback LiveKit config. No hosted LiveKit
// is contacted and no token value is ever logged or written to the result.
// The room-connect stall and pending-microphone-permission cases are covered
// by controlled-adapter unit tests (apps/web/src/calls/store.test.tsx),
// not by this browser run — see result.limits.
//
// Usage (sandbox checkout root):
//   node docs/benchmarks/v2/phase3b-join-recovery/join-recovery.mjs \
//     [--out <result.json>] [--shots <dir>] [--server-port 3831] [--web-port 5813]
// Exit: 0 = all core checks passed, 1 = scenario ran but a check failed,
// 2 = harness error.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..", "..", "..", "..");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const outPath = resolve(arg("--out", join(scriptDir, "result.json")));
const shotsDir = resolve(arg("--shots", join(scriptDir, "screenshots")));
const serverPort = Number(arg("--server-port", "3831"));
const webPort = Number(arg("--web-port", "5813"));
mkdirSync(shotsDir, { recursive: true });

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
// A point inside the project_room zone (packages/shared zone entry).
const ROOM_ENTRY = { x: 26.1, z: 5.8 };

const result = {
  task: "V2-3B.1 recover from a stalled call (docs/v2/PHASE_3B_JOIN_RECOVERY.md)",
  classification: "incomplete",
  checks: {},
  scenarios: {},
  timings: {},
  limits:
    "Browser run uses the DEV MockRoom media adapter with a real isolated server's " +
    "token endpoint; the first /calls/token request per scenario is stalled by a " +
    "Playwright route gate (controlled adapter). No hosted LiveKit is contacted and " +
    "no microphone is ever requested (listen-only retries). The cancel scenario " +
    "lengthens the join bounds to 60s through the DEV __callsDebug setter so the " +
    "click lands first; the timeout scenario uses the product 10s token bound in a " +
    "fresh page. Room-connect stall and pending microphone-permission cancellation " +
    "are proven by controlled-adapter unit tests in apps/web/src/calls/store.test.tsx, " +
    "not in this browser run. Screenshots are taken at stable recovery states only " +
    "(prompt, after Cancel, timeout, live listen-only): under software rendering a " +
    "mid-join screenshot can outlast the 10s bound, so the joining state itself is " +
    "recorded as JSON state snapshots, not as an image.",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[join-recovery ${elapsed()}ms] ${m}`);
let serverProc = null;
let webProc = null;
const browsers = [];

function startStack() {
  const env = {
    ...process.env,
    PORT: String(serverPort),
    AUTH_MODE: "dev",
    NODE_ENV: "development",
    V2_ENABLED: "1",
    WS_PING_RELAXED: "1",
    ALLOWED_ORIGINS: WEB,
    LLM_API_KEY: "",
    LLM_MODEL: "muse-ember-1.1",
    // Throwaway loopback-only config so the real token endpoint issues
    // scoped tokens; nothing connects to it (MockRoom media adapter).
    LIVEKIT_URL: "http://127.0.0.1:9",
    LIVEKIT_API_KEY: "join-recovery-harness-key",
    LIVEKIT_API_SECRET: randomBytes(32).toString("hex"),
  };
  serverProc = spawn(
    process.execPath,
    ["--import", "./apps/server/node_modules/tsx/dist/loader.mjs", "apps/server/src/index.ts"],
    { cwd: repoRoot, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  webProc = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    {
      cwd: join(repoRoot, "apps", "web"),
      env: { ...process.env, VITE_SERVER_URL: SERVER, VITE_API: "http" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const [name, proc] of [["server", serverProc], ["web", webProc]]) {
    proc.stdout.on("data", (d) => process.stderr.write(`[${name}] ${d}`));
    proc.stderr.on("data", (d) => process.stderr.write(`[${name}!] ${d}`));
  }
}

async function waitHttp(url, what, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return await r.text();
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = String(e?.message ?? e);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} never became ready at ${url} (${last})`);
}

async function shot(page, file) {
  await page.screenshot({ path: join(shotsDir, file), timeout: 30_000 }).catch(() => {});
}

async function poll(fn, timeoutMs, labelText, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
      last = v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`timed out waiting for ${labelText} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}

async function callState(page) {
  return page.evaluate(() => window.__callsDebug?.state() ?? null);
}

async function openUser(name, gate, stats) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  browsers.push(browser);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 810 },
    permissions: ["microphone"],
  });
  const page = await context.newPage();
  // Controlled adapter: stall the FIRST token request on a gate the harness
  // releases explicitly; every later request passes straight through.
  await page.route("**/calls/token", async (route) => {
    stats.tokenRequests += 1;
    if (gate.armed) {
      gate.armed = false;
      stats.stalledRequests += 1;
      await gate.promise;
    }
    const response = await route.fetch();
    await route.fulfill({ response });
  });
  await page.goto(`${WEB}/?name=${name}&noao&noshadow`);
  await page.waitForFunction(() => window.__officeReady === true, null, {
    timeout: 300_000,
    polling: 1000,
  });
  await page.waitForFunction(() => window.__officeNet?.status() === "online", null, {
    timeout: 240_000,
    polling: 1000,
  });
  await page.waitForFunction(() => !!window.__callsDebug, null, { timeout: 60_000, polling: 500 });
  return { browser, context, page };
}

function newGate() {
  let release = () => undefined;
  const promise = new Promise((res) => {
    release = res;
  });
  return { armed: true, promise, release: () => release() };
}

const PANEL = "[data-testid='call-panel']";

async function enterRoomAndStall(page, stats, joinTimeouts) {
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), ROOM_ENTRY);
  await page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 180_000 });
  await shot(page, `${stats.prefix}-prompt.png`);
  if (joinTimeouts) {
    await page.evaluate((t) => window.__callsDebug.setJoinTimeouts(t), joinTimeouts);
  }
  // Arm the mock adapter and stall the token request it makes. (The DEV seam
  // auto-joins from the showing prompt, as in the e2e spec.)
  await page.evaluate(() => window.__callsDebug.useMockRoom());
  await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "joining" ? s : null;
    },
    60_000,
    "joining phase",
  );
  // No screenshot here: under software rendering it can outlast the bound.
  // The caller acts (Cancel) or waits (timeout) immediately from joining.
  await page.locator(PANEL).getByRole("button", { name: "Cancel" }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
  return callState(page);
}

async function runCancelScenario() {
  const gate = newGate();
  const stats = { tokenRequests: 0, stalledRequests: 0, prefix: "cancel" };
  const { page, context } = await openUser("MayaCancel", gate, stats);
  const seen = { stats };
  try {
    // Generous bound for this scenario only, so the Cancel click lands
    // first; the timeout scenario below keeps the product 10s default.
    seen.joining = await enterRoomAndStall(page, stats, { tokenMs: 60_000, roomMs: 60_000 });
    // User cancels the stalled join: back to the explicit choice, same room.
    await page.locator(PANEL).getByRole("button", { name: "Cancel" }).click({ force: true, timeout: 30_000 });
    await page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 30_000 });
    seen.afterCancel = await callState(page);
    seen.cancelNotice = await page.getByTestId("call-notice").textContent().catch(() => null);
    await shot(page, "cancel-prompt-after-cancel.png");
    // The stalled token resolves late: fenced — still on the prompt.
    gate.release();
    await page.waitForTimeout(3000);
    seen.afterLateToken = await callState(page);
    seen.tokenRequestsAfterLate = stats.tokenRequests;
    // Explicit listen-only retry in the same room joins live.
    await page.locator(PANEL).getByRole("button", { name: "Join listen-only" }).click({ force: true, timeout: 30_000 });
    await poll(
      async () => {
        const s = await callState(page);
        return s?.phase === "live" ? s : null;
      },
      60_000,
      "live after listen-only retry",
    );
    seen.afterRetry = await callState(page);
    await shot(page, "cancel-live-listen-only.png");
  } finally {
    await context.close().catch(() => {});
  }
  result.scenarios.cancel = seen;
  result.checks.cancel = {
    wasJoiningWithCancel: seen.joining?.phase === "joining" && seen.joining?.zoneId === "project_room",
    backToPromptSameRoom:
      seen.afterCancel?.phase === "prompt" && seen.afterCancel?.zoneId === "project_room",
    cancelledNotice: /cancelled/i.test(seen.cancelNotice ?? ""),
    lateTokenFenced:
      seen.afterLateToken?.phase === "prompt" && seen.tokenRequestsAfterLate === 1,
    retryListenOnlyLive:
      seen.afterRetry?.phase === "live" &&
      seen.afterRetry?.listenOnly === true &&
      seen.afterRetry?.micOn === false &&
      seen.afterRetry?.transcription === "off",
  };
  return Object.values(result.checks.cancel).every(Boolean);
}

async function runTimeoutScenario() {
  const gate = newGate();
  const stats = { tokenRequests: 0, stalledRequests: 0, prefix: "timeout" };
  const { page, context } = await openUser("MayaTimeout", gate, stats);
  const seen = { stats };
  try {
    seen.joining = await enterRoomAndStall(page, stats);
    // Do not cancel: the product token bound fires on its own (~10s).
    const notice = page.getByTestId("call-notice");
    await notice.waitFor({ state: "visible", timeout: 90_000 });
    seen.timeoutNotice = await notice.textContent();
    seen.afterTimeout = await callState(page);
    seen.tokenRequestsAtTimeout = stats.tokenRequests;
    await shot(page, "timeout-unavailable.png");
    // The stalled token resolves late: still unavailable, no silent retry.
    gate.release();
    await page.waitForTimeout(3000);
    seen.afterLateToken = await callState(page);
    seen.tokenRequestsAfterLate = stats.tokenRequests;
    // Try again returns to the explicit choice without fetching a token.
    await page.locator(PANEL).getByRole("button", { name: "Try again" }).click({ force: true, timeout: 30_000 });
    await page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 30_000 });
    seen.afterRetryClick = await callState(page);
    seen.tokenRequestsAfterRetryClick = stats.tokenRequests;
    await shot(page, "timeout-prompt-after-try-again.png");
    await page.locator(PANEL).getByRole("button", { name: "Join listen-only" }).click({ force: true, timeout: 30_000 });
    await poll(
      async () => {
        const s = await callState(page);
        return s?.phase === "live" ? s : null;
      },
      60_000,
      "live after listen-only retry",
    );
    seen.afterRetry = await callState(page);
    await shot(page, "timeout-live-listen-only.png");
  } finally {
    await context.close().catch(() => {});
  }
  result.scenarios.timeout = seen;
  result.checks.timeout = {
    wasJoiningWithCancel: seen.joining?.phase === "joining" && seen.joining?.zoneId === "project_room",
    boundedTimeoutNotice:
      /timed out/i.test(seen.timeoutNotice ?? "") &&
      seen.afterTimeout?.phase === "unavailable" &&
      seen.afterTimeout?.zoneId === "project_room",
    noSilentRetryAtTimeout: seen.tokenRequestsAtTimeout === 1 && stats.stalledRequests === 1,
    lateTokenFenced:
      seen.afterLateToken?.phase === "unavailable" && seen.tokenRequestsAfterLate === 1,
    tryAgainReturnsToChoice:
      seen.afterRetryClick?.phase === "prompt" &&
      seen.afterRetryClick?.zoneId === "project_room" &&
      seen.tokenRequestsAfterRetryClick === 1,
    retryListenOnlyLive:
      seen.afterRetry?.phase === "live" &&
      seen.afterRetry?.listenOnly === true &&
      seen.afterRetry?.micOn === false &&
      seen.afterRetry?.transcription === "off",
  };
  return Object.values(result.checks.timeout).every(Boolean);
}

let finalized = false;
let exitCode = 2;
async function finalize(reason) {
  if (finalized) return;
  finalized = true;
  if (reason) result.harnessError = reason;
  result.elapsedMs = elapsed();
  for (const b of browsers) await b.close().catch(() => {});
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try {
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      try {
        proc.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify({
      out: outPath,
      classification: result.classification,
      checks: result.checks,
    }),
  );
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(2));
  });
}

try {
  if (!existsSync(join(repoRoot, "apps", "web", "node_modules"))) {
    throw new Error("apps/web/node_modules missing — run pnpm install in the sandbox checkout first");
  }
  startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  try {
    const health = JSON.parse(healthText);
    result.health = { ok: health.ok ?? null, calls: health.calls ?? null, authMode: health.authMode ?? null };
  } catch {
    result.health = { ok: null, calls: null, authMode: null };
  }
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();
  log("stack ready");

  const cancelOk = await runCancelScenario();
  log(`cancel scenario ok=${cancelOk}`);
  const timeoutOk = await runTimeoutScenario();
  log(`timeout scenario ok=${timeoutOk}`);

  const core = [
    ...Object.values(result.checks.cancel ?? {}),
    ...Object.values(result.checks.timeout ?? {}),
  ];
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.length > 0 && core.every(Boolean) ? "join-recovery-pass" : "join-recovery-partial";
  exitCode = result.classification === "join-recovery-pass" ? 0 : 1;
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  exitCode = 2;
} finally {
  await finalize();
}
process.exit(exitCode);
