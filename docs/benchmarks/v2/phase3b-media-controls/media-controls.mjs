// V2-3B.1 media-controls browser proof (sandbox only, controlled adapters).
//
// Exercises the visible camera / screen-share controls in a real Chromium
// page against a real isolated server, media via the DEV MockRoom adapter
// (`__callsDebug.useMockRoom`, the existing e2e seam):
//   A. sharing and stopping: start a share (peer tile present), stop it from
//      the labelled Stop sharing control, start again, then stop it the way
//      the browser itself does (the mock's browser-stop seam) and watch the
//      control flip back; camera on, then the same browser-side stop.
//   B. late consent after a room switch: the next share enable is gated
//      behind a harness-released promise (the simulated picker); the panel
//      shows the waiting state with Leave available while it is open, the
//      user walks to another room, the gate then lets the consent through —
//      the new room must stay untouched (no share, no notice, no pending)
//      and sharing must work cleanly on re-entry there.
//   C. late denial after leaving: the next camera enable is gated to reject;
//      the user clicks Leave while it is pending, the denial lands in idle,
//      and a fresh entry into the room joins clean with the camera working.
// A second participant is present as a debug-injected peer snapshot on the
// mock room (Arjun's tile): the MockRoom adapter is per-page in-memory, so a
// second browser page is not a shared room — see limits. No hosted LiveKit
// is contacted and no token value is ever logged or written to the result.
// The native browser picker UI itself is never driven; the gates and the
// browser-stop seam stand in for it (see limits).
//
// Usage (sandbox checkout root):
//   node docs/benchmarks/v2/phase3b-media-controls/media-controls.mjs \
//     [--out <result.json>] [--shots <dir>] [--server-port 3832] [--web-port 5814]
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
const serverPort = Number(arg("--server-port", "3832"));
const webPort = Number(arg("--web-port", "5814"));
mkdirSync(shotsDir, { recursive: true });

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
// Walkable entry points just inside each room (packages/shared ROOM_ENTRY).
const PROJECT_ENTRY = { x: 26.1, z: 5.8 };
const ACME_ENTRY = { x: 12.6, z: 5.8 };

const result = {
  task: "V2-3B.1 camera and screen sharing across meetings (docs/v2/PHASE_3B_MEDIA_CONTROLS.md)",
  classification: "incomplete",
  checks: {},
  scenarios: {},
  timings: {},
  limits:
    "Browser run uses the DEV MockRoom media adapter with a real isolated server's " +
    "token endpoint. Simulated, not real devices: the picker/permission waits are " +
    "harness gates on the mock room's setters (debugGateNextMedia), the browser-side " +
    "stops are the mock's stop-from-browser seams (debugBrowserStopShare/Camera), and " +
    "the second participant is a debug-injected peer snapshot (the mock room is " +
    "per-page in-memory, so a second page would not share a room). The native " +
    "getDisplayMedia picker UI is never driven, and no hosted LiveKit room is " +
    "contacted — real picker behaviour, real device stops and LiveKit publication " +
    "events behind the localDevices sync are unverified here (the live adapter is " +
    "covered by controlled-fake unit tests in liveRoom.test.ts). Token values are " +
    "never logged; the throwaway LiveKit secret exists only in the harness process env.",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[media-controls ${elapsed()}ms] ${m}`);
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
    LIVEKIT_API_KEY: "media-controls-harness-key",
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
  const lastText = last instanceof Error ? last.message : JSON.stringify(last);
  throw new Error(`timed out waiting for ${labelText} (last: ${String(lastText)?.slice(0, 200)})`);
}

async function callState(page) {
  return page.evaluate(() => window.__callsDebug?.state() ?? null);
}

async function openUser(name) {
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

async function joinLiveAt(page, entry, zoneId) {
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), entry);
  await page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 180_000 });
  // Arm the mock adapter; the DEV seam auto-joins from the showing prompt.
  await page.evaluate(() => window.__callsDebug.useMockRoom());
  return poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "live" && s?.zoneId === zoneId ? s : null;
    },
    90_000,
    `live in ${zoneId}`,
  );
}

const PANEL = "[data-testid='call-panel']";

async function runShareStopScenario(page) {
  const seen = {};
  // A second participant on the mock room (debug-injected peer snapshot).
  await page.evaluate(() => window.__callsDebug.addPeer("user-arjun", "Arjun", { camera: true }));
  await page.locator(PANEL).getByText("Arjun", { exact: true }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
  seen.peerTileVisible = true;

  // Start sharing: the control becomes the labelled stop, the tile appears.
  await page.getByTestId("call-share").click({ force: true, timeout: 30_000 });
  seen.sharingOn = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === true ? s : null;
    },
    30_000,
    "sharing on",
  );
  await page.locator(PANEL).getByRole("button", { name: "Stop sharing" }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
  await page.locator(PANEL).getByText("Your screen").waitFor({ state: "visible", timeout: 30_000 });
  seen.peerStillVisible = await page
    .locator(PANEL)
    .getByText("Arjun", { exact: true })
    .isVisible()
    .catch(() => false);
  await shot(page, "share-on.png");

  // Stop from the labelled control.
  await page.locator(PANEL).getByRole("button", { name: "Stop sharing" }).click({
    force: true,
    timeout: 30_000,
  });
  seen.afterStopButton = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === false ? s : null;
    },
    30_000,
    "sharing off after Stop sharing",
  );
  await shot(page, "share-stopped.png");

  // Start again, then stop the way the browser itself does: the control must
  // flip back to Share with aria-pressed false, with no app toggle involved.
  await page.getByTestId("call-share").click({ force: true, timeout: 30_000 });
  await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === true ? s : null;
    },
    30_000,
    "sharing on again",
  );
  await page.evaluate(() => window.__callsDebug.browserStopShare());
  seen.afterBrowserStop = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === false ? s : null;
    },
    30_000,
    "sharing off after browser stop",
  );
  seen.shareButtonAfterBrowserStop = await page
    .locator(PANEL)
    .getByRole("button", { name: "Share" })
    .getAttribute("aria-pressed")
    .catch(() => null);
  await shot(page, "share-browser-stopped.png");

  // Camera on, then the browser-side camera stop syncs the control too.
  await page.getByTestId("call-camera").click({ force: true, timeout: 30_000 });
  await poll(
    async () => {
      const s = await callState(page);
      return s?.camOn === true ? s : null;
    },
    30_000,
    "camera on",
  );
  await shot(page, "camera-on.png");
  await page.evaluate(() => window.__callsDebug.browserStopCamera());
  seen.afterCameraBrowserStop = await poll(
    async () => {
      const s = await callState(page);
      return s?.camOn === false ? s : null;
    },
    30_000,
    "camera off after browser stop",
  );

  result.scenarios.shareStop = seen;
  result.checks.shareStop = {
    peerTileVisible: seen.peerTileVisible === true,
    sharingOnWithPeer: seen.sharingOn?.sharing === true && seen.peerStillVisible === true,
    stopButtonStops: seen.afterStopButton?.sharing === false,
    browserStopSyncsShareControl:
      seen.afterBrowserStop?.sharing === false && seen.shareButtonAfterBrowserStop === "false",
    browserStopSyncsCameraControl: seen.afterCameraBrowserStop?.camOn === false,
    transcriptionStayedOff: seen.afterCameraBrowserStop?.transcription === "off",
  };
  return Object.values(result.checks.shareStop).every(Boolean);
}

async function runLateConsentScenario(page) {
  const seen = {};
  // Gate the next share enable: the simulated picker stays open.
  await page.evaluate(() => window.__callsDebug.gateNextMedia("share", "resolve"));
  await page.getByTestId("call-share").click({ force: true, timeout: 30_000 });
  seen.pending = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharePending === true ? s : null;
    },
    30_000,
    "share pending",
  );
  seen.pendingText = await page.getByTestId("call-media-pending").textContent().catch(() => null);
  seen.shareButtonDisabled = await page
    .getByTestId("call-share")
    .isDisabled()
    .catch(() => null);
  seen.leaveDisabled = await page
    .getByTestId("call-leave")
    .isDisabled()
    .catch(() => null);
  await shot(page, "pending-share-picker-open.png");

  // Walk to another room while the picker is open, then let consent land.
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), ACME_ENTRY);
  seen.newRoom = await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "live" && s?.zoneId === "acme_room" ? s : null;
    },
    90_000,
    "live in acme_room",
  );
  await page.evaluate(() => window.__callsDebug.releaseMediaGate());
  await page.waitForTimeout(3000);
  seen.afterLateConsent = await callState(page);
  await shot(page, "after-late-consent-acme.png");

  // Clean re-entry behaviour in the new room: sharing works and stops there.
  await page.getByTestId("call-share").click({ force: true, timeout: 30_000 });
  seen.reentrySharing = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === true ? s : null;
    },
    30_000,
    "sharing on in acme_room",
  );
  await page.locator(PANEL).getByRole("button", { name: "Stop sharing" }).click({
    force: true,
    timeout: 30_000,
  });
  seen.afterReentryStop = await poll(
    async () => {
      const s = await callState(page);
      return s?.sharing === false ? s : null;
    },
    30_000,
    "sharing off in acme_room",
  );
  await shot(page, "acme-share-stopped.png");

  result.scenarios.lateConsent = seen;
  result.checks.lateConsent = {
    pendingFeedbackVisible:
      seen.pending?.sharePending === true &&
      /Waiting for your screen choice/.test(seen.pendingText ?? "") &&
      /Leave stays available/.test(seen.pendingText ?? "") &&
      seen.shareButtonDisabled === true &&
      seen.leaveDisabled === false,
    lateConsentFencedAfterSwitch:
      seen.afterLateConsent?.phase === "live" &&
      seen.afterLateConsent?.zoneId === "acme_room" &&
      seen.afterLateConsent?.sharing === false &&
      seen.afterLateConsent?.sharePending === false &&
      seen.afterLateConsent?.notice === null &&
      seen.afterLateConsent?.screen === null,
    cleanReentrySharing:
      seen.reentrySharing?.sharing === true && seen.afterReentryStop?.sharing === false,
  };
  return Object.values(result.checks.lateConsent).every(Boolean);
}

async function runLateDenialScenario(page) {
  const seen = {};
  // Back in the project room (the mock factory stays armed for this page).
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), PROJECT_ENTRY);
  seen.backInProject = await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "live" && s?.zoneId === "project_room" ? s : null;
    },
    90_000,
    "live again in project_room",
  );

  await page.evaluate(() => window.__callsDebug.gateNextMedia("camera", "reject"));
  await page.getByTestId("call-camera").click({ force: true, timeout: 30_000 });
  seen.pending = await poll(
    async () => {
      const s = await callState(page);
      return s?.camPending === true ? s : null;
    },
    30_000,
    "camera pending",
  );

  // Leave while the permission prompt is open; the denial lands in idle.
  await page.getByTestId("call-leave").click({ force: true, timeout: 30_000 });
  seen.afterLeave = await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "idle" ? s : null;
    },
    30_000,
    "idle after Leave",
  );
  await page.evaluate(() => window.__callsDebug.releaseMediaGate());
  await page.waitForTimeout(3000);
  seen.afterLateDenial = await callState(page);
  await shot(page, "after-late-denial-idle.png");

  // Clean re-entry: Leave suppresses rejoin while the avatar stays in the
  // room, so walk out via the other room and back in — the genuine
  // leave-and-return the suppression is designed around.
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), ACME_ENTRY);
  seen.reentryViaAcme = await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "live" && s?.zoneId === "acme_room" ? s : null;
    },
    90_000,
    "live in acme_room on the way back",
  );
  await page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), PROJECT_ENTRY);
  seen.reentry = await poll(
    async () => {
      const s = await callState(page);
      return s?.phase === "live" && s?.zoneId === "project_room" ? s : null;
    },
    90_000,
    "re-entry live in project_room",
  );
  await page.getByTestId("call-camera").click({ force: true, timeout: 30_000 });
  seen.reentryCamera = await poll(
    async () => {
      const s = await callState(page);
      return s?.camOn === true ? s : null;
    },
    30_000,
    "camera on after re-entry",
  );
  await shot(page, "reentry-camera-on.png");

  result.scenarios.lateDenial = seen;
  result.checks.lateDenial = {
    leaveAvailableWhilePending: seen.pending?.camPending === true && seen.afterLeave?.phase === "idle",
    lateDenialFencedInIdle:
      seen.afterLateDenial?.phase === "idle" &&
      seen.afterLateDenial?.camOn === false &&
      seen.afterLateDenial?.camPending === false &&
      seen.afterLateDenial?.notice === null,
    cleanReentryCameraWorks:
      seen.reentry?.phase === "live" && seen.reentryCamera?.camOn === true,
  };
  return Object.values(result.checks.lateDenial).every(Boolean);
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

  const { page, context } = await openUser("MayaMedia");
  try {
    await joinLiveAt(page, PROJECT_ENTRY, "project_room");
    log("live in project_room");
    const aOk = await runShareStopScenario(page);
    log(`share/stop scenario ok=${aOk}`);
    const bOk = await runLateConsentScenario(page);
    log(`late-consent scenario ok=${bOk}`);
    const cOk = await runLateDenialScenario(page);
    log(`late-denial scenario ok=${cOk}`);
  } finally {
    await context.close().catch(() => {});
  }

  const core = [
    ...Object.values(result.checks.shareStop ?? {}),
    ...Object.values(result.checks.lateConsent ?? {}),
    ...Object.values(result.checks.lateDenial ?? {}),
  ];
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.length > 0 && core.every(Boolean) ? "media-controls-pass" : "media-controls-partial";
  exitCode = result.classification === "media-controls-pass" ? 0 : 1;
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  exitCode = 2;
} finally {
  await finalize();
}
process.exit(exitCode);
