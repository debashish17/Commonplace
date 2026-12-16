// V2-3B.1 second-speaker integrated trace (sandbox only).
//
// Drives the REAL application path in two Chrome contexts on an isolated
// loopback stack (real server + real web dev build, dev auth, in-memory repo,
// FixtureLlm): both users walk into the project room, see the explicit join
// prompt (zero token fetches before the choice), join, and explicitly opt
// into transcription. Each browser captions its own synthetic speech clip
// (fake microphone device, same clips/timing as the failed demonstration)
// with Chrome speech recognition bound to its microphone track.
//
// Per-speaker evidence is monotonic counters with relative timing at every
// boundary (brief step 2) — recognizer engine events (window.__engineCounts),
// segments handed to the send path and broadcasts received
// (`__callsDebug.captionStats()`), transcription state, and finally the saved
// meeting's line counts per speaker. No transcript text, audio, tokens or
// secrets are written to the result artifact. All snapshots and button
// activations happen through single in-page evaluates returning page-clock
// `performance.now()` stamps, so timings stay meaningful even when the two
// software-rendered pages make Playwright round-trips slow. Rendering is NOT
// frozen (the earlier demonstration froze rAF); the office renders normally.
//
// Boundaries (disclosed, exact):
//   * Media transport is the existing MockRoom test adapter
//     (`__callsDebug.useMockRoom()`), NOT a LiveKit connection: this
//     assignment forbids hosted LiveKit. The recognizer-on-LiveKit-track
//     question is covered separately by second-speaker-probe.mjs (locally
//     created SDK track, never published).
//   * The server runs with a throwaway loopback LIVEKIT_* configuration
//     generated per run (never logged, nothing real): POST /calls/token is
//     the real admission path (zone presence + offline JWT signing), minting
//     a real `live:` session the meeting save supplants from the server's
//     buffered finals. The configured LiveKit URL is never connected to.
//   * Extraction is FixtureLlm: arbitrary spoken dates yield zero proposals
//     (disclosed; human approve/reject is out of scope here). The saved
//     meeting and unchanged record date are the integrated assertions.
//
// Scenario: Maya's clip suggests at ~6s and plays a control phrase at
// ~15.5-19.8s of each ~21.8s loop (track-relative); Arjun's confirmation
// plays at ~14-19s of each ~22.0s loop. Transcription opt-in happens seconds
// after each microphone publishes, so Arjun's first words follow >8s of
// leading silence from recognizer start — the failed demonstration's timing.
//
// Usage (sandbox, from the checkout root):
//   node scripts/v2-baseline/phase3b/spoken/second-speaker-integrated.mjs \
//     --clips ~/workspace/spoken-clips --out <result.json> --shots <dir> \
//     --label before|after [--server-port 3797] [--web-port 5797]
//
// Exit codes: 0 = scenario completed (see classification in the JSON),
// 2 = harness error.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const clipsDir = resolve(arg("--clips", join(process.env.HOME ?? "", "workspace", "spoken-clips")));
const outPath = resolve(arg("--out", join(process.cwd(), "second-speaker-integrated.json")));
const shotsDir = resolve(arg("--shots", join(process.cwd(), "second-speaker-shots")));
const label = arg("--label", "run");
const serverPort = Number(arg("--server-port", "3797"));
const webPort = Number(arg("--web-port", "5797"));
mkdirSync(shotsDir, { recursive: true });
for (const clip of ["maya.wav", "arjun.wav"]) {
  if (!existsSync(join(clipsDir, clip))) throw new Error(`clip not found: ${join(clipsDir, clip)}`);
}
// Clip loop durations from file size (48 kHz mono s16 = 96,000 bytes/s).
const loopSecs = {
  maya: statSync(join(clipsDir, "maya.wav")).size / 96000,
  arjun: statSync(join(clipsDir, "arjun.wav")).size / 96000,
};
// Maya control-phrase window within each loop, track-relative (measured from
// the isolation probe's loudness buckets); the mute must cover it while muted.
const MAYA_CONTROL_WINDOW = { startSec: 15.5, endSec: 19.8 };

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const DEMO_PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003";

const result = {
  startedAt: new Date().toISOString(),
  label,
  boundary:
    "Real server admission (POST /calls/token with per-run throwaway loopback LiveKit config, never connected), real live: session + buffered finals + save supplanting; media via MockRoom test adapter with real getUserMedia fake-device tracks; recognizer-on-LiveKit-track isolated separately. Rendering enabled (no rAF freeze). FixtureLlm extraction (zero proposals expected for spoken dates).",
  loopSecs,
  mayaControlWindow: MAYA_CONTROL_WINDOW,
  serverPort, webPort,
  checks: {},
  timings: {},
  timeSeries: [],
  meetingsPost: [],
  saved: null,
  dates: {},
  classification: "incomplete",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[integrated:${label} ${elapsed()}ms] ${m}`);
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
    // Throwaway per-run loopback config: token minting is offline JWT
    // signing; the URL (discard port) is never connected to (MockRoom).
    // The secret is generated here, kept only in this process's env for the
    // spawned server, never printed or persisted.
    LIVEKIT_URL: "http://127.0.0.1:9",
    LIVEKIT_API_KEY: "second-speaker-test-key",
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
async function waitHttp(url, what, timeoutMs = 120_000) {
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
async function api(user, path, method = "GET", body) {
  const r = await fetch(`${SERVER}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer dev:${user}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text: text.slice(0, 400) };
}
function goLiveDate(statusJson) {
  let found = null;
  const walk = (v) => {
    if (!v || typeof v !== "object" || found) return;
    if (Array.isArray(v)) return v.forEach(walk);
    const name = v.name ?? v.milestoneName;
    if (typeof name === "string" && /go-live/i.test(name) && (v.targetDate || v.target_date)) {
      found = v.targetDate ?? v.target_date;
      return;
    }
    Object.values(v).forEach(walk);
  };
  walk(statusJson);
  return found;
}
async function poll(fn, timeoutMs, labelText, intervalMs = 1000) {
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

// Engine-level counters installed before any app code runs (init script):
// counts recognizer start/end/error and interim/final results. No text.
const ENGINE_COUNTER_INIT = () => {
  const counts = { engineStart: 0, engineEnd: 0, engineError: 0, engineInterim: 0, engineFinal: 0, errorCodes: [] };
  window.__engineCounts = counts;
  const Orig = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
  if (!Orig) return;
  try {
    class CountingRecognition extends Orig {
      constructor() {
        super();
        this.addEventListener("start", () => { counts.engineStart += 1; });
        this.addEventListener("end", () => { counts.engineEnd += 1; });
        this.addEventListener("error", (e) => {
          counts.engineError += 1;
          counts.errorCodes.push({ t: Math.round(performance.now()), code: e.error ?? "unknown-error" });
          if (counts.errorCodes.length > 50) counts.errorCodes.splice(0, 10);
        });
        this.addEventListener("result", (e) => {
          for (let i = e.resultIndex; i < e.results.length; i += 1) {
            if (e.results[i].isFinal) counts.engineFinal += 1;
            else counts.engineInterim += 1;
          }
        });
      }
    }
    window.SpeechRecognition = CountingRecognition;
    window.webkitSpeechRecognition = CountingRecognition;
  } catch { /* counters stay zero; captionStats remains authoritative */ }
};

async function openUser(name, clipFile, stats) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${join(clipsDir, clipFile)}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  browsers.push(browser);
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, permissions: ["microphone"] });
  await context.addInitScript(ENGINE_COUNTER_INIT);
  const page = await context.newPage();
  page.on("request", (req) => {
    if (req.url().endsWith("/calls/token")) stats.tokenRequests += 1;
  });
  page.on("response", async (res) => {
    const url = res.url();
    if (url.endsWith("/calls/token") && res.request().method() === "POST") {
      let info = { status: res.status };
      try {
        const body = await res.json();
        const parts = String(body?.token ?? "").split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
          const metadata = typeof payload?.metadata === "string" ? payload.metadata : "";
          info = { status: res.status, hasLiveKey: metadata.startsWith("live:"), metadataLength: metadata.length };
        }
      } catch { /* recorded status only; token never stored */ }
      stats.tokenResponses.push(info);
    }
    if (url.endsWith("/meetings") && res.request().method() === "POST") {
      let body = null;
      try { body = await res.json(); } catch { /* ignore */ }
      result.meetingsPost.push({
        by: name, atMs: elapsed(), status: res.status,
        meetingId: body?.meetingId ?? null,
        proposedChanges: Array.isArray(body?.proposedChanges) ? body.proposedChanges.length : null,
      });
    }
  });
  await page.goto(`${WEB}/?name=${name}&noao&noshadow`);
  await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 300_000, polling: 1000 });
  await page.waitForFunction(() => window.__officeNet?.status() === "online", null, { timeout: 240_000, polling: 1000 });
  return { browser, context, page };
}

/**
 * One combined snapshot evaluate: page-clock stamp + state + counters + engine.
 * A failed evaluate is a MEASUREMENT failure, never a valid zero: it returns
 * `{snapshotError}` (counted in checks.snapshotFailures) so polls can retry
 * and receipt conclusions can distinguish "observed zero" from "unobserved"
 * (lead-review finding, PHASE_3B-RESUME-review.md).
 */
async function snapshot(page, name) {
  try {
    const snap = await page.evaluate((who) => {
      if (!window.__callsDebug) return { who, snapshotError: "__callsDebug missing" };
      return {
        who,
        pageNow: Math.round(performance.now()),
        state: window.__callsDebug.state(),
        stats: window.__callsDebug.captionStats(),
        engine: window.__engineCounts
          ? {
              engineStart: window.__engineCounts.engineStart,
              engineEnd: window.__engineCounts.engineEnd,
              engineError: window.__engineCounts.engineError,
              engineInterim: window.__engineCounts.engineInterim,
              engineFinal: window.__engineCounts.engineFinal,
              errorCodes: window.__engineCounts.errorCodes.slice(-5),
            }
          : null,
      };
    }, name);
    if (snap?.snapshotError || !snap?.state || !snap?.stats) {
      noteSnapshotFailure(name, snap?.snapshotError ?? "malformed snapshot");
      return { who: name, snapshotError: snap?.snapshotError ?? "malformed snapshot" };
    }
    return snap;
  } catch (err) {
    const msg = String(err?.message ?? err).slice(0, 160);
    noteSnapshotFailure(name, msg);
    return { who: name, snapshotError: msg };
  }
}
function noteSnapshotFailure(who, msg) {
  result.checks.snapshotFailures ??= { count: 0, samples: [] };
  result.checks.snapshotFailures.count += 1;
  if (result.checks.snapshotFailures.samples.length < 10) {
    result.checks.snapshotFailures.samples.push({ who, tMs: elapsed(), error: msg });
  }
}
function isValidSnapshot(s) {
  return !!s && !s.snapshotError && !!s.state && !!s.stats;
}
/**
 * Activates a real UI button in-page (same handler a click fires) and returns
 * the page-clock time. Playwright's own click actionability/stability waits
 * depend on rAF and starve under software rendering; the DOM activation does
 * not, and the returned pageNow makes the timing evidence exact.
 */
async function domClick(page, scopeSelector, buttonText) {
  const out = await page.evaluate(({ scopeSelector, buttonText }) => {
    const scope = scopeSelector ? document.querySelector(scopeSelector) : document;
    const buttons = [...(scope?.querySelectorAll("button") ?? [])];
    const btn = buttons.find((b) => (b.textContent ?? "").trim() === buttonText);
    if (!btn) return { clicked: false, disabled: null, found: false, pageNow: Math.round(performance.now()) };
    const disabled = !!btn.disabled;
    btn.click();
    return { clicked: true, disabled, found: true, pageNow: Math.round(performance.now()) };
  }, { scopeSelector, buttonText });
  return out;
}
const PANEL = "[data-testid='call-panel']";
const TOOLBAR = "[aria-label='Call controls']";

function recordSeries(tag, snaps, optInPageNowByWho) {
  for (const s of snaps) {
    if (!s?.state || !s?.stats) continue;
    const base = optInPageNowByWho[s.who];
    result.timeSeries.push({
      tag, who: s.who,
      tRelOptInMs: base !== undefined ? s.pageNow - base : null,
      pageNow: s.pageNow,
      transcription: s.state.transcription,
      noticeLength: s.state.transcriptionNotice?.length ?? 0,
      sentInterim: s.stats.sentInterim, sentFinal: s.stats.sentFinal,
      acceptedInterim: s.stats.acceptedInterim ?? null,
      acceptedFinal: s.stats.acceptedFinal ?? null,
      receivedFinal: s.stats.receivedFinal,
      receivedFinalBySpeaker: Object.fromEntries(
        Object.entries(s.stats.receivedBySpeaker).map(([k, v]) => [k, v.final]),
      ),
      engineStart: s.engine?.engineStart ?? null,
      engineEnd: s.engine?.engineEnd ?? null,
      engineError: s.engine?.engineError ?? null,
      engineFinal: s.engine?.engineFinal ?? null,
    });
  }
}
async function walkToProjectRoom(page) {
  await page.evaluate(() => {
    const dbg = window.__officeDebug;
    if (!dbg) throw new Error("__officeDebug not installed");
    const found = dbg.walk.nearestWalkable({ x: 26.1, z: 5.8 }, 3);
    if (!found) throw new Error("no walkable point near project room");
    dbg.walkTo(found);
  });
}
async function shot(page, file) {
  await page.screenshot({ path: join(shotsDir, file), timeout: 30000 }).catch(() => {});
}

let maya, arjun;
let finalized = false;
async function finalize(reason) {
  if (finalized) return;
  finalized = true;
  if (reason) result.harnessError = reason;
  result.elapsedMs = elapsed();
  for (const b of browsers) await b.close().catch(() => {});
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    out: outPath, label, classification: result.classification, checks: result.checks, saved: result.saved,
  }));
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(1));
  });
}

try {
  startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  result.health = healthText.slice(0, 200);
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();

  const before = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
  result.dates.before = goLiveDate(before.json);

  const mayaStats = { tokenRequests: 0, tokenResponses: [] };
  const arjunStats = { tokenRequests: 0, tokenResponses: [] };
  log("stack ready, opening pages (rendering enabled, no freeze)");
  [maya, arjun] = await Promise.all([
    openUser("Maya", "maya.wav", mayaStats),
    openUser("Arjun", "arjun.wav", arjunStats),
  ]);
  result.timings.pagesOnlineMs = elapsed();
  log("both pages online");

  await walkToProjectRoom(maya.page);
  await walkToProjectRoom(arjun.page);
  await maya.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await arjun.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  result.checks.promptShown = { maya: true, arjun: true };
  await maya.page.waitForTimeout(3000);
  result.checks.tokenRequestsBeforeChoice = { maya: mayaStats.tokenRequests, arjun: arjunStats.tokenRequests };
  await shot(maya.page, `prompt-maya-${label}.png`);

  // Arm the MockRoom test adapter (auto-joins the showing prompt). The token
  // fetch that follows is the real server admission path.
  await maya.page.evaluate(() => window.__callsDebug.useMockRoom());
  await arjun.page.evaluate(() => window.__callsDebug.useMockRoom());
  const mayaLiveSnap = await poll(async () => {
    const s = await snapshot(maya.page, "Maya").catch(() => null);
    return s?.state?.phase === "live" ? s : null;
  }, 180_000, "Maya live", 500);
  const arjunLiveSnap = await poll(async () => {
    const s = await snapshot(arjun.page, "Arjun").catch(() => null);
    return s?.state?.phase === "live" ? s : null;
  }, 180_000, "Arjun live", 500);
  result.timings.livePageNow = { maya: mayaLiveSnap.pageNow, arjun: arjunLiveSnap.pageNow };
  result.checks.tokenResponses = { maya: mayaStats.tokenResponses, arjun: arjunStats.tokenResponses };
  result.checks.micOn = { maya: mayaLiveSnap.state.micOn, arjun: arjunLiveSnap.state.micOn };
  log("both live via test adapter (real token admission)");

  // Explicit opt-in, demo timing, made deterministic: Maya opts in
  // immediately; Arjun's opt-in is scheduled in-page for live+16s so his
  // recognizer starts with >8s of leading silence before his next words
  // (loop speech at ~14-19s of each ~22.0s loop; any achieved offset in
  // 16..26s after live observation leaves >=10s of silence, covering the
  // unknown track-creation-to-live-observation gap and timer lateness).
  // This is the failed demonstration's timing, landed on purpose.
  const mayaOptIn = await domClick(maya.page, PANEL, "Start transcription");
  const arjunScheduled = await arjun.page.evaluate((livePageNow) => {
    const target = livePageNow + 16_000;
    const delay = Math.max(0, target - performance.now());
    setTimeout(() => {
      const scope = document.querySelector("[data-testid='call-panel']");
      const btn = [...(scope?.querySelectorAll("button") ?? [])]
        .find((b) => (b.textContent ?? "").trim() === "Start transcription");
      window.__scheduledOptIn = {
        targetPageNow: Math.round(target),
        firedPageNow: Math.round(performance.now()),
        clicked: !!btn,
      };
      btn?.click();
    }, delay);
    return { targetPageNow: Math.round(target), delayMs: Math.round(delay) };
  }, arjunLiveSnap.pageNow);
  // Wait until Arjun's scheduled opt-in has fired (transcription leaves "off").
  const arjunOptInFired = await poll(async () => {
    const s = await snapshot(arjun.page, "Arjun").catch(() => null);
    return s?.state?.transcription === "on" ? s : null;
  }, 60_000, "Arjun scheduled opt-in fired", 500);
  const arjunOptInInfo = await arjun.page.evaluate(() => window.__scheduledOptIn ?? null);
  const arjunOptInPageNow = arjunOptInInfo?.firedPageNow ?? arjunOptInFired.pageNow;
  const optInPageNowByWho = { Maya: mayaOptIn.pageNow, Arjun: arjunOptInPageNow };
  result.timings.optIn = {
    maya: { clicked: mayaOptIn.clicked, pageNow: mayaOptIn.pageNow, afterLiveMs: mayaOptIn.pageNow - mayaLiveSnap.pageNow },
    arjun: {
      clicked: arjunOptInInfo?.clicked ?? null,
      scheduledTargetPageNow: arjunScheduled.targetPageNow,
      firedPageNow: arjunOptInInfo?.firedPageNow ?? null,
      afterLiveMs: arjunOptInPageNow - arjunLiveSnap.pageNow,
    },
  };
  log(`opt-in maya=${JSON.stringify(result.timings.optIn.maya)} arjun=${JSON.stringify(result.timings.optIn.arjun)}`);

  // Phase A: poll counters until both speakers' finals were sent, or Arjun's
  // capture is observably dead (unavailable) while Maya's flowed.
  let phaseAOutcome = "timeout";
  const phaseAStart = Date.now();
  while (Date.now() - phaseAStart < 140_000) {
    const snaps = [];
    for (const [who, u] of [["Maya", maya], ["Arjun", arjun]]) {
      snaps.push(await snapshot(u.page, who).catch(() => null));
    }
    recordSeries("phaseA", snaps, optInPageNowByWho);
    const m = snaps[0], a = snaps[1];
    const mayaFinal = m?.stats?.sentFinal ?? 0;
    const arjunFinal = a?.stats?.sentFinal ?? 0;
    if (mayaFinal >= 1 && arjunFinal >= 1) { phaseAOutcome = "both-finalled"; break; }
    if (mayaFinal >= 1 && a?.state?.transcription === "unavailable" && Date.now() - phaseAStart > 30_000) {
      phaseAOutcome = "arjun-unavailable-maya-finalled";
      break;
    }
    await maya.page.waitForTimeout(1000).catch(() => {});
  }
  result.checks.phaseAOutcome = phaseAOutcome;
  const afterA = { maya: await snapshot(maya.page, "Maya"), arjun: await snapshot(arjun.page, "Arjun") };
  recordSeries("phaseA-end", [afterA.maya, afterA.arjun], optInPageNowByWho);
  result.checks.atPhaseAEnd = {
    maya: { transcription: afterA.maya.state?.transcription, sentFinal: afterA.maya.stats?.sentFinal, engine: afterA.maya.engine },
    arjun: { transcription: afterA.arjun.state?.transcription, sentFinal: afterA.arjun.stats?.sentFinal, engine: afterA.arjun.engine },
  };
  await shot(maya.page, `live-maya-${label}.png`);
  log(`phase A done: ${phaseAOutcome}`);

  // Mute phase: mute Maya immediately, hold across her control-phrase window.
  const muteClick = await domClick(maya.page, PANEL, "Mute");
  await maya.page.waitForTimeout(800);
  const muteSettle = await snapshot(maya.page, "Maya");
  const muteSettleArjun = await snapshot(arjun.page, "Arjun");
  recordSeries("mute-settle", [muteSettle, muteSettleArjun], optInPageNowByWho);
  const muteHeldMs = 14_000;
  await maya.page.waitForTimeout(muteHeldMs);
  const muteEnd = await snapshot(maya.page, "Maya");
  const muteEndArjun = await snapshot(arjun.page, "Arjun");
  recordSeries("mute-end", [muteEnd, muteEndArjun], optInPageNowByWho);
  await shot(maya.page, `muted-maya-${label}.png`);
  // Which loop iteration's control window does the mute interval cover?
  // Track-relative seconds use (pageNow - livePageNow) as the approximation
  // of (now - track creation); the approximation error is <2s and recorded.
  const toLoopSec = (pageNow) => (pageNow - mayaLiveSnap.pageNow) / 1000;
  const muteStartSec = toLoopSec(muteClick.pageNow);
  const muteEndSec = toLoopSec(muteEnd.pageNow);
  let coveredLoop = null;
  for (let k = 0; k < 6; k += 1) {
    const w0 = MAYA_CONTROL_WINDOW.startSec + k * loopSecs.maya;
    const w1 = MAYA_CONTROL_WINDOW.endSec + k * loopSecs.maya;
    if (muteStartSec <= w0 && muteEndSec >= w1) coveredLoop = k;
  }
  result.checks.mute = {
    mayaSentInterimDuringMute: (muteEnd.stats?.sentInterim ?? 0) - (muteSettle.stats?.sentInterim ?? 0),
    mayaSentFinalDuringMute: (muteEnd.stats?.sentFinal ?? 0) - (muteSettle.stats?.sentFinal ?? 0),
    mayaAcceptedInterimDuringMute: (muteEnd.stats?.acceptedInterim ?? 0) - (muteSettle.stats?.acceptedInterim ?? 0),
    mayaAcceptedFinalDuringMute: (muteEnd.stats?.acceptedFinal ?? 0) - (muteSettle.stats?.acceptedFinal ?? 0),
    mayaEngineFinalDuringMute: (muteEnd.engine?.engineFinal ?? 0) - (muteSettle.engine?.engineFinal ?? 0),
    arjunReceivedMayaFinalDuringMute:
      (muteEndArjun.stats?.receivedBySpeaker?.Maya?.final ?? 0) -
      (muteSettleArjun.stats?.receivedBySpeaker?.Maya?.final ?? 0),
    windowRelMayaLiveSec: { muteClick: muteStartSec, settle: toLoopSec(muteSettle.pageNow), end: muteEndSec },
    controlWindowCoveredLoop: coveredLoop,
    transcriptionAfterMute: muteEnd.state?.transcription,
  };
  result.checks.mute.pass =
    result.checks.mute.mayaSentInterimDuringMute === 0 &&
    result.checks.mute.mayaSentFinalDuringMute === 0 &&
    result.checks.mute.mayaAcceptedInterimDuringMute === 0 &&
    result.checks.mute.mayaAcceptedFinalDuringMute === 0 &&
    result.checks.mute.arjunReceivedMayaFinalDuringMute === 0 &&
    coveredLoop !== null;
  log(`mute held ${muteHeldMs}ms, pass=${result.checks.mute.pass}`);

  // Unmute + explicit resume (capture never auto-resumes by design).
  // Lead-review fix: the previous harness clicked Resume during the
  // unmute lag, while the button was still disabled, then claimed success
  // from a timed-out poll. Now: wait for the button to be ENABLED, record
  // pre-resume counter baselines, click, and require (a) transcription
  // back "on", (b) a new accepted final sent by Maya, and (c) that final
  // received by Arjun — all before claiming recovery.
  await domClick(maya.page, PANEL, "Unmute");
  const resumeReady = await poll(async () => {
    const info = await maya.page.evaluate(() => {
      const scope = document.querySelector("[data-testid='call-panel']");
      const btn = [...(scope?.querySelectorAll("button") ?? [])]
        .find((b) => (b.textContent ?? "").trim() === "Resume transcription");
      return {
        found: !!btn,
        disabled: btn ? !!btn.disabled : null,
        pageNow: Math.round(performance.now()),
      };
    }).catch(() => null);
    return info?.found && info.disabled === false ? info : null;
  }, 60_000, "Resume transcription button enabled", 1000).catch((e) => {
    result.checks.resumeButtonError = String(e?.message ?? e);
    return null;
  });
  // Baselines must come from VALID snapshots; retry until measurement works
  // (a failed snapshot is never a zero baseline).
  async function validSnapshot(page, who) {
    return poll(async () => {
      const s = await snapshot(page, who);
      return isValidSnapshot(s) ? s : null;
    }, 30_000, `${who} valid snapshot`, 1000).catch(() => null);
  }
  const preResumeMaya = await validSnapshot(maya.page, "Maya");
  const preResumeArjun = await validSnapshot(arjun.page, "Arjun");
  recordSeries("pre-resume", [preResumeMaya, preResumeArjun].filter(Boolean), optInPageNowByWho);
  const resumeClick = resumeReady
    ? await domClick(maya.page, PANEL, "Resume transcription")
    : { clicked: false, disabled: null, found: false, pageNow: null };
  result.checks.resume = {
    buttonFoundEnabled: !!resumeReady,
    buttonDisabledAtClick: resumeClick.disabled,
    clickPageNow: resumeClick.pageNow,
    baseline: {
      mayaAcceptedFinal: preResumeMaya.stats?.acceptedFinal ?? null,
      mayaSentFinal: preResumeMaya.stats?.sentFinal ?? null,
      arjunReceivedMayaFinal: preResumeArjun.stats?.receivedBySpeaker?.Maya?.final ?? null,
      mayaTranscription: preResumeMaya.state?.transcription ?? null,
      mayaMicOn: preResumeMaya.state?.micOn ?? null,
    },
    stateOn: false,
    finalSentAfterResume: false,
    finalReceivedByArjunAfterResume: false,
    receiptObservation: { validSnapshots: 0, failedSnapshots: 0, status: "unobservable" },
    sentObservation: { validSnapshots: 0, failedSnapshots: 0 },
  };
  await poll(async () => {
    const s = await snapshot(maya.page, "Maya");
    if (!isValidSnapshot(s)) return null;
    if (s.state?.transcription === "on") { result.checks.resume.stateOn = true; return true; }
    return null;
  }, 30_000, "Maya transcription on after resume", 1000).catch((e) => {
    result.checks.resume.stateOnError = String(e?.message ?? e);
  });
  await poll(async () => {
    const s = await snapshot(maya.page, "Maya");
    if (!isValidSnapshot(s)) { result.checks.resume.sentObservation.failedSnapshots += 1; return null; }
    result.checks.resume.sentObservation.validSnapshots += 1;
    const accepted = s.stats.acceptedFinal;
    if (result.checks.resume.baseline.mayaAcceptedFinal !== null &&
        accepted > result.checks.resume.baseline.mayaAcceptedFinal) {
      result.checks.resume.finalSentAfterResume = true;
      result.checks.resume.mayaAcceptedFinalAfter = accepted;
      return true;
    }
    return null;
  }, 90_000, "Maya accepted final after resume", 1000).catch((e) => {
    result.checks.resume.finalSentError = String(e?.message ?? e);
  });
  await poll(async () => {
    const s = await snapshot(arjun.page, "Arjun");
    if (!isValidSnapshot(s)) { result.checks.resume.receiptObservation.failedSnapshots += 1; return null; }
    result.checks.resume.receiptObservation.validSnapshots += 1;
    const received = s.stats.receivedBySpeaker?.Maya?.final ?? -1;
    if (result.checks.resume.baseline.arjunReceivedMayaFinal !== null &&
        received > result.checks.resume.baseline.arjunReceivedMayaFinal) {
      result.checks.resume.finalReceivedByArjunAfterResume = true;
      result.checks.resume.arjunReceivedMayaFinalAfter = received;
      return true;
    }
    return null;
  }, 60_000, "Arjun received Maya final after resume", 1000).catch((e) => {
    result.checks.resume.finalReceivedError = String(e?.message ?? e);
  });
  result.checks.resume.receiptObservation.status = result.checks.resume.finalReceivedByArjunAfterResume
    ? "received"
    : result.checks.resume.receiptObservation.validSnapshots > 0
      ? "not-received-observed"
      : "unobservable";
  result.checks.resume.pass =
    !!resumeReady &&
    resumeClick.disabled === false &&
    result.checks.resume.stateOn &&
    result.checks.resume.finalSentAfterResume &&
    result.checks.resume.finalReceivedByArjunAfterResume;
  const resumedMaya = await snapshot(maya.page, "Maya");
  const resumedArjun = await snapshot(arjun.page, "Arjun");
  recordSeries("post-resume", [resumedMaya, resumedArjun], optInPageNowByWho);
  await shot(maya.page, `resumed-maya-${label}.png`);
  log(`resume pass=${result.checks.resume.pass} stateOn=${result.checks.resume.stateOn} sent=${result.checks.resume.finalSentAfterResume} received=${result.checks.resume.finalReceivedByArjunAfterResume}`);

  // End once, from Maya's bar.
  const endClick = await domClick(maya.page, TOOLBAR, "End meeting");
  result.timings.endClickPageNow = endClick.pageNow;
  await poll(async () => result.meetingsPost.length > 0, 120_000, "meeting POST response").catch((e) => {
    result.checks.endPostError = String(e?.message ?? e);
  });
  await maya.page.waitForTimeout(3000);
  const distinct = [...new Set(result.meetingsPost.map((m) => m.meetingId).filter(Boolean))];
  result.checks.distinctMeetingsPosted = distinct.length;
  await shot(maya.page, `after-end-maya-${label}.png`);

  const afterEnd = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.dates.afterEndBeforeApproval = goLiveDate(afterEnd.json);
  result.checks.noAutonomousRecordChange = result.dates.afterEndBeforeApproval === result.dates.before;

  if (distinct[0]) {
    const meeting = await api("Arjun", `/meetings/${distinct[0]}`);
    const transcript = typeof meeting.json?.transcript === "string" ? meeting.json.transcript : "";
    const lines = transcript.split("\n").filter((l) => l.trim().length > 0);
    const bySpeaker = {};
    for (const line of lines) {
      const name = line.includes(":") ? line.split(":")[0].trim() : "(unattributed)";
      bySpeaker[name] = (bySpeaker[name] ?? 0) + 1;
    }
    result.saved = {
      meetingId: distinct[0],
      status: meeting.status,
      totalLines: lines.length,
      bySpeaker,
      zoneId: meeting.json?.zoneId ?? null,
    };
    // In-memory content verification (lead-review finding 2): compare the
    // intended spoken confirmation against Arjun's ACTUAL saved lines here
    // in the sandbox process, and persist ONLY outcome flags/counts — no
    // transcript text leaves this check. Joined per-speaker text is used so
    // ASR segmentation across lines cannot hide the date.
    const joinedFor = (speaker) => lines
      .filter((l) => l.split(":")[0].trim() === speaker)
      .map((l) => l.slice(l.indexOf(":") + 1))
      .join(" ");
    const arjunJoined = joinedFor("Arjun");
    const mayaJoined = joinedFor("Maya");
    result.savedFlags = {
      confirmedDateSaved: /december\s+(twelfth|12(th)?)\b/i.test(arjunJoined),
      suggestedDateSaved: /december\s+(fifth|5(th)?)\b/i.test(mayaJoined),
      controlPhraseLineCount: lines.filter((l) => /muted sentence/i.test(l)).length,
    };
  }

  const bothSaved = (result.saved?.bySpeaker?.Maya ?? 0) > 0 && (result.saved?.bySpeaker?.Arjun ?? 0) > 0;
  const resumePass = result.checks.resume?.pass === true;
  const confirmedSaved = result.savedFlags?.confirmedDateSaved === true;
  result.classification =
    phaseAOutcome === "both-finalled" && bothSaved && confirmedSaved && resumePass &&
    result.checks.mute.pass && distinct.length === 1
      ? "followup-pass"
      : result.checks.resume?.receiptObservation?.status === "unobservable"
        ? "resume-unobservable"
        : !resumePass
        ? "resume-failed"
        : !confirmedSaved
          ? "confirmation-not-saved"
          : phaseAOutcome === "arjun-unavailable-maya-finalled"
            ? "second-speaker-missing"
            : "incomplete";
  log(`classification=${result.classification}`);
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  if (maya?.page) await shot(maya.page, `error-maya-${label}.png`);
  if (arjun?.page) await shot(arjun.page, `error-arjun-${label}.png`);
} finally {
  await finalize();
}
