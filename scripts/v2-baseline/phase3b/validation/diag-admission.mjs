// V2-3B live validation — admission diagnostic (sandbox, NON-hosted).
//
// Proves the fixed admission path used by live-run.mjs: with Maya's avatar
// standing in the project room (prompt visible, not joined), a Node-side
// POST /calls/token (Bearer dev:Maya) against the isolated server returns
// the server-issued live: session id. No LiveKit connection, no minting:
// the throwaway-config token is discarded. Also proves the page route
// intercept does not fire for Node-side fetches.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
const serverPort = 3827;
const webPort = 5817;
const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const result = { startedAt: new Date().toISOString(), checks: {}, classification: "incomplete" };
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
let serverProc = null;
let webProc = null;
let browser = null;
let intercepts = 0;

async function waitHttp(url, what, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return await r.text();
      last = `HTTP ${r.status}`;
    } catch (e) { last = String(e?.message ?? e); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} never ready (${last})`);
}

try {
  const env = {
    ...process.env,
    PORT: String(serverPort), AUTH_MODE: "dev", NODE_ENV: "development", V2_ENABLED: "1",
    WS_PING_RELAXED: "1", ALLOWED_ORIGINS: WEB, LLM_API_KEY: "", LLM_MODEL: "muse-ember-1.1",
    LIVEKIT_URL: "http://127.0.0.1:9", LIVEKIT_API_KEY: "diag-admission-test-key",
    LIVEKIT_API_SECRET: randomBytes(32).toString("hex"),
  };
  serverProc = spawn(process.execPath,
    ["--import", "./apps/server/node_modules/tsx/dist/loader.mjs", "apps/server/src/index.ts"],
    { cwd: repoRoot, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  webProc = spawn(process.execPath,
    ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    { cwd: join(repoRoot, "apps", "web"), env: { ...process.env, VITE_SERVER_URL: SERVER, VITE_API: "http" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const [n, p] of [["server", serverProc], ["web", webProc]]) {
    p.stdout.on("data", (d) => process.stderr.write(`[${n}] ${d}`));
    p.stderr.on("data", (d) => process.stderr.write(`[${n}!] ${d}`));
  }
  await waitHttp(`${SERVER}/health`, "server");
  await waitHttp(`${WEB}/`, "web");

  const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
  const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
  const chromium = pw.chromium ?? pw.default?.chromium;
  browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, permissions: ["microphone"] });
  // Same intercept shape as live-run.mjs (would 503 if it fired).
  await context.route("**/calls/token", async (route) => {
    intercepts += 1;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "calls_off", message: "grants not ready" }) });
  });
  const page = await context.newPage();
  await page.goto(`${WEB}/?name=Maya&noao&noshadow`);
  await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 300_000, polling: 1000 });
  await page.waitForFunction(() => window.__officeNet?.status() === "online", null, { timeout: 240_000, polling: 1000 });
  await page.evaluate(() => {
    const found = window.__officeDebug.walk.nearestWalkable({ x: 26.1, z: 5.8 }, 3);
    if (!found) throw new Error("no walkable point");
    window.__officeDebug.walkTo(found);
  });
  await page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  result.checks.promptVisible = true;

  const r = await fetch(`${SERVER}/calls/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer dev:Maya" },
    body: JSON.stringify({ zoneId: "project_room" }),
  });
  const body = await r.json().catch(() => null);
  result.admission = {
    status: r.status,
    hasSessionId: typeof body?.sessionId === "string",
    isLive: typeof body?.sessionId === "string" && body.sessionId.startsWith("live:"),
    sessionIdLength: typeof body?.sessionId === "string" ? body.sessionId.length : null,
    errorCode: typeof body?.error === "string" ? body.error : null,
  };
  result.checks.nodeAdmissionReturnsLiveSession = r.status === 200 && result.admission.isLive;
  result.checks.pageInterceptDidNotFire = intercepts === 0;
  result.classification =
    result.checks.nodeAdmissionReturnsLiveSession && result.checks.pageInterceptDidNotFire
      ? "diag-admission-pass" : "diag-admission-fail";
} catch (e) {
  result.harnessError = String(e?.stack ?? e).slice(0, 1200);
  result.classification = "harness-error";
} finally {
  result.elapsedMs = elapsed();
  try { await browser?.close(); } catch { /* ignore */ }
  for (const p of [serverProc, webProc]) {
    if (!p?.pid) continue;
    try { process.kill(-p.pid, "SIGTERM"); } catch { try { p.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const p of [serverProc, webProc]) {
    if (!p?.pid) continue;
    try { process.kill(-p.pid, "SIGKILL"); } catch { /* ignore */ }
  }
  const out = resolve(argOut());
  function argOut() {
    const i = process.argv.indexOf("--out");
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : join(process.cwd(), "diag-admission-result.json");
  }
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ out, classification: result.classification, admission: result.admission, intercepts }));
}
process.exit(result.classification === "diag-admission-pass" ? 0 : 1);
