// V2-3B.1 camera-visibility proof (sandbox only, controlled adapters).
//
// Measures remote-camera delivery for a controlled 20-person call (the local
// user plus 19 remote peers with published cameras) in a real Chromium page
// against a real isolated server, media via the DEV MockRoom adapter
// (`__callsDebug.useMockRoom`, the existing e2e seam):
//
//   * Baseline (unmodified adapter, no `cameraVisibility` debug hook): every
//     remote camera is delivered and tiled — the unbounded behaviour this
//     task sets out to measure. The harness records the tile/peer counts and
//     exits 0 when the unbounded baseline reproduces.
//   * Bounded (adapter with the visibility policy): at most four remote
//     cameras are subscribed/delivered; a pager browses the rest; hidden
//     peers stay discoverable by name and are labelled "camera hidden" vs a
//     peer whose camera is off; collapsing the panel or hiding the page
//     pauses all remote camera delivery (zero subscriptions) and expanding /
//     returning restores the same visible set; peers joining/leaving slide
//     the visible set; screen share, the local camera, the microphone and
//     Leave behave as before; a room switch starts clean (no cross-room
//     paging state).
//
// The numbers here are SIMULATED subscription/`setSubscribed` decisions on
// the mock adapter plus DOM tile counts — they are not real bandwidth, FPS
// or hosted-LiveKit measurements, and no hosted LiveKit room is contacted.
// The live adapter's decisions are covered separately by controlled-fake
// unit tests (liveRoom.test.ts). Token values are never logged; the throwaway
// LiveKit secret exists only in this harness process's environment.
//
// Usage (sandbox checkout root, dependencies installed):
//   node docs/benchmarks/v2/phase3b-camera-visibility/camera-visibility.mjs \
//     [--out <result.json>] [--shots <dir>] [--server-port 3841] [--web-port 5821]
// Exit: 0 = baseline reproduced (unbounded build) or all bounded checks
// passed, 1 = a check failed, 2 = harness error.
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
const serverPort = Number(arg("--server-port", "3841"));
const webPort = Number(arg("--web-port", "5821"));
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
const issuer = (n) => `user-peer${String(n).padStart(2, "0")}`;
const peerName = (n) => `Peer${String(n).padStart(2, "0")}`;

const result = {
  task: "V2-3B.1 camera visibility for larger meetings (docs/v2/PHASE_3B_CAMERA_VISIBILITY.md)",
  mode: "unknown",
  classification: "incomplete",
  checks: {},
  measurements: {},
  scenarios: {},
  timings: {},
  limits:
    "Simulated subscription counts and DOM tile counts on the DEV MockRoom adapter " +
    "against a real isolated server's token endpoint — NOT real bandwidth, FPS or a " +
    "hosted LiveKit run. The 19 remote peers are debug-injected snapshots on a " +
    "per-page in-memory mock room (a second page would not share it), so peer " +
    "join/leave and camera on/off are harness seams on that adapter. 'Subscribed' " +
    "here means the adapter's setSubscribed decision for a controlled publication; " +
    "the live adapter is proven with controlled fakes in liveRoom.test.ts. Page-" +
    "hidden is driven by Chromium's Emulation.setPageVisibilityOverride when " +
    "available (recorded per run), falling back to a dispatched visibilitychange " +
    "through the same store listener. Token values are never logged; the throwaway " +
    "LiveKit secret exists only in the harness process environment.",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[camera-visibility ${elapsed()}ms] ${m}`);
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
    LIVEKIT_URL: "http://127.0.0.1:9",
    LIVEKIT_API_KEY: "camera-visibility-harness-key",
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
  throw new Error(`timed out waiting for ${labelText} (last: ${String(lastText)?.slice(0, 240)})`);
}

async function callState(page) {
  return page.evaluate(() => window.__callsDebug?.state() ?? null);
}

async function visibility(page) {
  return page.evaluate(() => window.__callsDebug?.cameraVisibility?.() ?? null);
}

async function tileIdentities(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("[data-testid^='call-tile-user-peer']")].map((el) =>
      el.getAttribute("data-testid").replace("call-tile-", ""),
    ),
  );
}

async function pagerText(page) {
  return page
    .locator("[data-testid='call-cameras-status']")
    .textContent()
    .catch(() => null);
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
  // First entry shows the real explicit-join prompt (arm the mock seam,
  // which auto-joins from it); later entries auto-join directly because
  // the mock factory stays armed — accept either path.
  let armed = false;
  return poll(
    async () => {
      const s = await callState(page);
      if (s?.phase === "live" && s?.zoneId === zoneId) return s;
      if (!armed) {
        const promptVisible = await page
          .getByTestId("call-prompt")
          .isVisible()
          .catch(() => false);
        if (promptVisible) {
          armed = true;
          await page.evaluate(() => window.__callsDebug.useMockRoom());
        }
      }
      return null;
    },
    180_000,
    `live in ${zoneId}`,
  );
}

async function addPeers(page, from, to, camera = true) {
  await page.evaluate(
    ([f, t, cam]) => {
      for (let n = f; n <= t; n += 1) {
        window.__callsDebug.addPeer(
          `user-peer${String(n).padStart(2, "0")}`,
          `Peer${String(n).padStart(2, "0")}`,
          { camera: cam },
        );
      }
    },
    [from, to, camera],
  );
}

const PANEL = "[data-testid='call-panel']";

async function runBaseline(page) {
  await addPeers(page, 1, 19, true);
  const seen = await poll(
    async () => {
      const s = await callState(page);
      const tiles = await tileIdentities(page);
      return s && s.peers.length === 19 && tiles.length === 19 ? { state: s, tiles } : null;
    },
    60_000,
    "19 peers and 19 tiles (baseline)",
  );
  await shot(page, "before-19-tiles.png");
  result.measurements.before = {
    peers: seen.state.peers.length,
    remoteTiles: seen.tiles.length,
    hooks: { cameraVisibility: false },
  };
  result.checks.baselineReproduced = seen.tiles.length === 19 && seen.state.peers.length === 19;
  result.mode = "baseline";
  result.classification = result.checks.baselineReproduced
    ? "camera-visibility-baseline-reproduced"
    : "camera-visibility-baseline-not-reproduced";
  return result.checks.baselineReproduced;
}

async function waitBounded(page, predicate, label) {
  return poll(
    async () => {
      const v = await visibility(page);
      const tiles = await tileIdentities(page);
      const status = await pagerText(page);
      return predicate({ v, tiles, status }) ? { v, tiles, status } : null;
    },
    60_000,
    label,
  );
}

const isPage = (first, last, count) => ({ v, status }) =>
  v !== null &&
  v.visibleIdentities.length >= 1 &&
  v.visibleIdentities[0] === issuer(first) &&
  v.visibleIdentities[v.visibleIdentities.length - 1] === issuer(last) &&
  status === `Cameras ${first}–${last} of ${count}`;

async function runBounded(page) {
  const seen = {};
  // Linked progressively so a harness failure mid-run still records how far
  // the measured scenarios got (the failed attempt itself is not committed).
  result.scenarios.bounded = seen;
  await addPeers(page, 1, 19, true);

  // Initial visible set: first four, fifteen hidden but discoverable.
  seen.initial = await waitBounded(page, isPage(1, 4, 19), "first page 1-4 of 19");
  const rosterText = await page.locator("[data-testid='call-roster']").textContent().catch(() => "");
  seen.rosterHasHidden = /Peer05/.test(rosterText) && /Peer19/.test(rosterText) && /camera hidden/.test(rosterText);
  await page.locator("[data-testid='call-roster']").scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, "page1.png");

  // Browse: next pages, a short last page, then wrap both ways.
  await page.getByTestId("call-cameras-next").click({ force: true, timeout: 30_000 });
  seen.page2 = await waitBounded(page, isPage(5, 8, 19), "second page 5-8 of 19");
  await shot(page, "page2.png");
  for (let i = 0; i < 3; i += 1) {
    await page.getByTestId("call-cameras-next").click({ force: true, timeout: 30_000 });
  }
  seen.lastPage = await waitBounded(page, isPage(17, 19, 19), "last page 17-19 of 19");
  await shot(page, "last-page.png");
  await page.getByTestId("call-cameras-next").click({ force: true, timeout: 30_000 });
  seen.wrappedNext = await waitBounded(page, isPage(1, 4, 19), "wrap to first page");
  await page.getByTestId("call-cameras-prev").click({ force: true, timeout: 30_000 });
  seen.wrappedPrev = await waitBounded(page, isPage(17, 19, 19), "wrap back to last page");
  await page.getByTestId("call-cameras-next").click({ force: true, timeout: 30_000 });
  seen.backFirst = await waitBounded(page, isPage(1, 4, 19), "back on first page");

  // Local camera and a peer screen share are not part of the remote-camera
  // limit: both still appear while exactly four remote cameras deliver.
  await page.getByTestId("call-camera").click({ force: true, timeout: 30_000 });
  await poll(
    async () => {
      const s = await callState(page);
      const self = await page.locator("[data-testid='call-tile-self']").count().catch(() => 0);
      return s?.camOn === true && self > 0 ? s : null;
    },
    30_000,
    "local camera on",
  );
  await page.evaluate(() => window.__callsDebug.peerScreen("user-peer01"));
  seen.screenWhileBounded = await poll(
    async () => {
      const s = await callState(page);
      const v = await visibility(page);
      return s?.screen === "Peer01" && v?.visibleIdentities.length === 4 ? { s, v } : null;
    },
    30_000,
    "peer screen with four remote cameras",
  );
  await page.evaluate(() => window.__callsDebug.peerScreen(null));
  await page.getByTestId("call-camera").click({ force: true, timeout: 30_000 });
  await poll(
    async () => {
      const s = await callState(page);
      return s?.camOn === false && s?.screen === null ? s : null;
    },
    30_000,
    "local camera and screen off again",
  );

  // Collapsing pauses all remote camera delivery; expanding restores it.
  await page.locator(PANEL).getByRole("button", { name: "Collapse call panel" }).click({
    force: true,
    timeout: 30_000,
  });
  seen.collapsed = await poll(
    async () => {
      const v = await visibility(page);
      const s = await callState(page);
      return v && v.paused === true && v.visibleIdentities.length === 0 && s?.collapsed === true
        ? { v, s }
        : null;
    },
    30_000,
    "cameras paused while collapsed",
  );
  await shot(page, "collapsed.png");
  await page.getByRole("button", { name: "Open call panel" }).click({ force: true, timeout: 30_000 });
  seen.expanded = await waitBounded(page, isPage(1, 4, 19), "cameras restored after expand");

  // Hiding the page pauses delivery; returning restores the same set.
  let method = "cdp-page-visibility-override";
  let cdp = await page.context().newCDPSession(page).catch(() => null);
  const setHidden = async (hidden) => {
    if (cdp) {
      try {
        await cdp.send("Emulation.setPageVisibilityOverride", { visible: !hidden });
        return;
      } catch {
        // This Chromium build lacks the override (protocol error): fall
        // through to a dispatched visibilitychange through the same
        // store listener, and record that this is what was used.
        cdp = null;
      }
    }
    method = "visibilitychange-dispatch";
    await page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { value: h, configurable: true });
      Object.defineProperty(document, "visibilityState", {
        value: h ? "hidden" : "visible",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  };
  await setHidden(true);
  seen.pageHidden = await poll(
    async () => {
      const v = await visibility(page).catch(() => null);
      const s = await callState(page).catch(() => null);
      return v && v.paused === true && v.visibleIdentities.length === 0 && s?.pageHidden === true
        ? { v, s }
        : null;
    },
    30_000,
    "cameras paused while page hidden",
  );
  await setHidden(false);
  seen.pageBack = await waitBounded(page, isPage(1, 4, 19), "cameras restored after page visible");
  seen.pageHiddenMethod = method;
  if (cdp) await cdp.send("Emulation.setPageVisibilityOverride", { visible: true }).catch(() => {});
  await page.evaluate(() => window.__callsDebug.setPageHidden?.(false)).catch(() => {});

  // A peer whose camera is off is listed as such (distinct from hidden).
  await page.evaluate(() => window.__callsDebug.addPeer("user-peer19", "Peer19", { camera: false }));
  seen.cameraOff = await poll(
    async () => {
      const v = await visibility(page);
      const roster = await page.locator("[data-testid='call-roster']").textContent().catch(() => "");
      const offShown = /Peer19/.test(roster) && /camera off/.test(roster);
      return v && v.offIdentities.includes("user-peer19") && offShown ? { v, roster } : null;
    },
    30_000,
    "Peer19 listed camera off",
  );
  await page.evaluate(() => window.__callsDebug.addPeer("user-peer19", "Peer19", { camera: true }));
  seen.cameraBack = await waitBounded(page, isPage(1, 4, 19), "Peer19 camera back, still bounded page 1");

  // Peers leaving/joining slide the visible set without exceeding four.
  await page.evaluate(() => window.__callsDebug.removePeer("user-peer01"));
  seen.afterLeave = await waitBounded(
    page,
    ({ v, status }) =>
      v !== null &&
      v.visibleIdentities[0] === "user-peer02" &&
      v.visibleIdentities[3] === "user-peer05" &&
      status === "Cameras 1–4 of 18",
    "visible set slides after peer leaves",
  );
  await page.evaluate(() => window.__callsDebug.addPeer("user-peer20", "Peer20", { camera: true }));
  seen.afterJoin = await waitBounded(
    page,
    ({ v, status }) =>
      v !== null && v.visibleIdentities.length === 4 && status === "Cameras 1–4 of 19" && v.hiddenIdentities.includes("user-peer20"),
    "new peer hidden beyond the visible set",
  );
  await page.evaluate(() => window.__callsDebug.removePeer("user-peer20"));

  // Microphone and transcription state are untouched by all of the above.
  const sBeforeMute = await callState(page);
  await page.locator(PANEL).getByRole("button", { name: /^(Mute|Unmute)$/ }).click({
    force: true,
    timeout: 30_000,
  });
  const sAfterMute = await poll(
    async () => {
      const s = await callState(page);
      return s && s.micOn === !sBeforeMute.micOn ? s : null;
    },
    30_000,
    "mute toggle after paging",
  );
  await page.locator(PANEL).getByRole("button", { name: /^(Mute|Unmute)$/ }).click({
    force: true,
    timeout: 30_000,
  });
  await poll(
    async () => {
      const s = await callState(page);
      return s?.micOn === sBeforeMute.micOn ? s : null;
    },
    30_000,
    "mute restored",
  );

  // Leave cleans up; a different room then starts on page one (no carryover).
  // First park this room on its last page so leaked paging state would show.
  for (let i = 0; i < 4; i += 1) {
    await page.getByTestId("call-cameras-next").click({ force: true, timeout: 30_000 });
  }
  await waitBounded(page, ({ status }) => status === "Cameras 17–18 of 18", "last page before leave");
  await page.getByTestId("call-leave").click({ force: true, timeout: 30_000 });
  seen.afterLeaveCall = await poll(
    async () => {
      const s = await callState(page);
      const v = await visibility(page);
      return s?.phase === "idle" && s.peers.length === 0 && v === null ? s : null;
    },
    30_000,
    "idle with no visibility state after Leave",
  );
  await joinLiveAt(page, ACME_ENTRY, "acme_room");
  await addPeers(page, 1, 6, true);
  seen.otherRoom = await waitBounded(page, isPage(1, 4, 6), "other room starts at Cameras 1-4 of 6");

  result.scenarios.bounded = {
    initial: seen.initial,
    page2: seen.page2,
    lastPage: seen.lastPage,
    wrappedNext: seen.wrappedNext,
    wrappedPrev: seen.wrappedPrev,
    collapsed: seen.collapsed,
    expanded: seen.expanded,
    pageHidden: seen.pageHidden,
    pageHiddenMethod: seen.pageHiddenMethod,
    pageBack: seen.pageBack,
    cameraOff: seen.cameraOff,
    afterLeave: seen.afterLeave,
    afterJoin: seen.afterJoin,
    otherRoom: seen.otherRoom,
  };
  result.measurements.after = {
    initialSubscribed: seen.initial.v.decisions.filter((d) => d.subscribed).length,
    initialTiles: seen.initial.tiles.length,
    page2Visible: seen.page2.v.visibleIdentities,
    collapsedSubscribed: seen.collapsed.v.decisions.filter((d) => d.subscribed).length,
    screenWhileBounded: seen.screenWhileBounded?.s?.screen ?? null,
    micBeforeAfterMuteToggle: { before: sBeforeMute.micOn, after: sAfterMute.micOn },
  };
  result.checks = {
    boundedToFourWithFivePagesListed: seen.initial.v.visibleIdentities.length === 4 && seen.initial.status === "Cameras 1–4 of 19",
    everyoneDiscoverable: seen.rosterHasHidden === true && seen.initial.v.hiddenIdentities.length === 15,
    pagerBrowsesAndWraps:
      seen.page2.status === "Cameras 5–8 of 19" &&
      seen.lastPage.status === "Cameras 17–19 of 19" &&
      seen.wrappedNext.status === "Cameras 1–4 of 19" &&
      seen.wrappedPrev.status === "Cameras 17–19 of 19",
    screenAndLocalCameraPreserved: seen.screenWhileBounded?.s?.screen === "Peer01",
    collapsePausesAndRestores:
      seen.collapsed.v.decisions.every((d) => !d.subscribed) &&
      seen.expanded.v.visibleIdentities.length === 4,
    pageHiddenPausesAndRestores:
      seen.pageHidden.v.decisions.every((d) => !d.subscribed) &&
      seen.pageBack.v.visibleIdentities.length === 4,
    cameraOffDistinguishedFromHidden: seen.cameraOff.v.offIdentities.includes("user-peer19"),
    joinLeaveSlidesVisibleSet:
      seen.afterLeave.v.visibleIdentities[0] === "user-peer02" &&
      seen.afterJoin.v.hiddenIdentities.includes("user-peer20"),
    micToggleStillWorks: sAfterMute.micOn === !sBeforeMute.micOn && sAfterMute.transcription === "off",
    leaveCleansUpAndNoCrossRoomCarryover:
      seen.afterLeaveCall.phase === "idle" && seen.otherRoom.status === "Cameras 1–4 of 6",
  };
  result.mode = "bounded";
  const core = Object.values(result.checks);
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.every(Boolean) ? "camera-visibility-pass" : "camera-visibility-partial";
  return core.every(Boolean);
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
      mode: result.mode,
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

  const { page, context } = await openUser("MayaCam");
  try {
    await joinLiveAt(page, PROJECT_ENTRY, "project_room");
    log("live in project_room");
    const bounded = await page.evaluate(
      () => typeof window.__callsDebug?.cameraVisibility === "function",
    );
    const ok = bounded ? await runBounded(page) : await runBaseline(page);
    log(`scenario done ok=${ok} bounded=${bounded}`);
    exitCode = ok ? 0 : 1;
  } finally {
    await context.close().catch(() => {});
  }
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  exitCode = 2;
} finally {
  await finalize();
}
process.exit(exitCode);
