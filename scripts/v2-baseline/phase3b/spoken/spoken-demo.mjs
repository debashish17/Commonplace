// V2-3B.1 spoken demo — the two-speaker demonstration (sandbox only).
//
// Runs INSIDE the Docker Cloud sandbox. Starts a private isolated
// Commonplace stack on loopback (real server + real web, dev auth,
// in-memory repo, FixtureLlm, calls OFF on the server), then drives the
// REAL office UI in two independent Chrome contexts:
//
//   Maya  — fake-microphone clip: suggests 5 December, then (while muted)
//           a control phrase that must never be heard or captioned.
//   Arjun — fake-microphone clip: confirms a different date, 12 December.
//
// Each user walks into the project room, sees the explicit join prompt,
// joins with microphone (the harness intercepts POST /calls/token with a
// locally minted short-lived LiveKit grant — see README "test bridge"),
// opts into transcription per participant, and speaks via the fake
// microphone device bound to the published LiveKit track. Remote audio
// is measured with an analyser on the subscribed tracks, captions must
// arrive in the other browser with the right speaker, mute must exclude
// the control phrase, and End meeting must save exactly one meeting with
// no record change until a human approval action.
//
// Secrets: the tokens file is read once, never logged, and deleted in the
// finally block. The server is started WITHOUT LiveKit/LLM credentials.
//
// Usage (sandbox, from the checkout root):
//   node scripts/v2-baseline/phase3b/spoken/spoken-demo.mjs \
//     --tokens <temp-file> --clips ~/workspace/spoken-clips \
//     --out <result.json> --shots <dir>
//
// Exit codes: 0 = demo completed (see checks in result JSON; extraction
// limits from the fixture path are reported, not hidden), 2 = harness
// error (stack/browser/token problems).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";
import {
  armHostedDeadline,
  assertHostedRunAllowed,
  participantMinutesSince,
  recordHostedUsage,
} from "./hosted-guard.mjs";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const tokensPath = resolve(arg("--tokens", ""));
const clipsDir = resolve(arg("--clips", join(process.env.HOME ?? "", "workspace", "spoken-clips")));
const outPath = resolve(arg("--out", join(process.cwd(), "spoken-result.json")));
const shotsDir = resolve(arg("--shots", join(process.cwd(), "spoken-shots")));
const serverPort = Number(arg("--server-port", "3794"));
const webPort = Number(arg("--web-port", "5794"));
const skipStack = process.argv.includes("--skip-stack");
mkdirSync(shotsDir, { recursive: true });
// Aggregate hosted-usage preflight: refuses BEFORE the tokens file is read.
assertHostedRunAllowed({
  script: "spoken-demo.mjs",
  participants: ["maya", "arjun"],
  plannedMaxMinutesPerParticipant: 5,
});
if (!existsSync(tokensPath)) throw new Error(`tokens file not found: ${tokensPath}`);
if (!existsSync(join(clipsDir, "maya.wav")) || !existsSync(join(clipsDir, "arjun.wav"))) {
  throw new Error(`speaker clips not found in ${clipsDir} (run make-clips.mjs)`);
}
const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const DEMO_PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003";
const result = {
  startedAt: new Date().toISOString(),
  room: tokens.room,
  runId: tokens.runId,
  sessionIdKind: "ordinary-uuid (bridged token; server live-session registry not involved)",
  bridge: "harness intercepts POST /calls/token with locally minted grants; server calls=off; avatar zone admission performed in UI but not enforced by the token endpoint",
  stack: { serverPort, webPort, spawned: !skipStack },
  checks: {},
  timings: {},
  captions: {},
  rms: {},
  meetingsPost: [],
  proposals: [],
  dates: {},
  ask: {},
  connectedMinutes: null,
  cleanup: {},
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[spoken ${elapsed()}ms] ${m}`);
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
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
  };
  serverProc = spawn(
    process.execPath,
    ["--import", "./apps/server/node_modules/tsx/dist/loader.mjs", "apps/server/src/index.ts"],
    { cwd: repoRoot, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  webProc = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"], {
    cwd: join(repoRoot, "apps", "web"),
    env: { ...process.env, VITE_SERVER_URL: SERVER, VITE_API: "http" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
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
  // Defensive deep search: ProjectStatus shape may nest milestones.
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
async function poll(fn, timeoutMs, label) {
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
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${label} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}

async function callsState(page) {
  return page.evaluate(() => {
    const hook = window.__callsDebug;
    if (!hook) throw new Error("__callsDebug not installed");
    return hook.state();
  });
}
async function captionLines(page) {
  return page.evaluate(() => {
    const items = [...document.querySelectorAll(".cap-list li:not(.cap-interim)")];
    return items.map((li) => ({
      name: (li.querySelector(".cap-name")?.textContent ?? "").replace(/:$/, ""),
      text: (li.textContent ?? "").replace(/^[^:]*:\s*/, "").trim(),
    }));
  });
}
async function setupRms(page) {
  return page.evaluate(() => {
    if (window.__spokenRms?.timer) return { already: true, elements: window.__spokenRms.elements };
    const els = [...document.querySelectorAll("audio")].filter((e) => e.srcObject);
    if (!els.length) return { already: false, elements: 0 };
    const Ctx = window.AudioContext;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(els[0].srcObject);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(analyser);
    analyser.connect(gain);
    gain.connect(ctx.destination);
    const buf = new Float32Array(512);
    const samples = [];
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let s = 0;
      for (const v of buf) s += v * v;
      samples.push({ t: Date.now(), rms: Math.round(Math.sqrt(s / buf.length) * 10000) / 10000 });
      if (samples.length > 4000) samples.splice(0, 500);
    }, 250);
    window.__spokenRms = { timer, samples, elements: els.length, ctx };
    return { already: false, elements: els.length };
  });
}
async function rmsSamples(page) {
  return page.evaluate(() => window.__spokenRms?.samples ?? []);
}
function rmsStats(samples, fromMs, toMs) {
  const inWin = samples.filter((s) => s.t >= fromMs && (toMs === undefined || s.t <= toMs));
  const max = inWin.reduce((m, s) => Math.max(m, s.rms), 0);
  const mean = inWin.length ? inWin.reduce((a, s) => a + s.rms, 0) / inWin.length : 0;
  return { count: inWin.length, max, mean: Math.round(mean * 10000) / 10000 };
}

async function openUser(name, clipFile, tokenEntry, stats) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${join(clipsDir, clipFile)}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  browsers.push(browser);
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, permissions: ["microphone"] });
  await context.route("**/calls/token", async (route) => {
    stats.tokenIntercepts += 1;
    stats.tokenBodies.push(route.request().postData() ?? "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: tokens.url, token: tokenEntry.token }),
    });
  });
  const page = await context.newPage();
  page.on("console", (m) => {
    result.consoleLog ??= [];
    if (result.consoleLog.length < 300) {
      result.consoleLog.push({
        who: name, tMs: elapsed(), type: m.type(),
        text: m.text().replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]").replace(/access_token=[^&\s"']+/g, "access_token=[redacted]").replace(/join_request=[^&\s"']+/g, "join_request=[redacted]").slice(0, 300),
      });
    }
  });
  page.on("pageerror", (e) => {
    result.consoleLog ??= [];
    if (result.consoleLog.length < 300) result.consoleLog.push({ who: name, tMs: elapsed(), type: "pageerror", text: String(e.message).slice(0, 300) });
  });
  page.on("response", async (res) => {
    const url = res.url();
    if (url.endsWith("/meetings") && res.request().method() === "POST") {
      let body = null;
      try { body = await res.json(); } catch { /* ignore */ }
      result.meetingsPost.push({
        by: name,
        atMs: elapsed(),
        status: res.status(),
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
  await page.screenshot({ path: join(shotsDir, file), timeout: 20000 }).catch(() => {});
}
async function freeze(page) {
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => {};
  }).catch(() => {});
}

let maya, arjun;
let bothLiveAt = null;
let finalized = false;
// Hosted accounting starts at the first join ATTEMPT (not both-live), and a
// hard elapsed cutoff arms there too: partial joins/crashes still count and
// a stuck run cannot exceed its planned maximum (lead-review follow-up).
let accountingStartAt = null;
let hostedDeadline = null;
async function finalize(reason) {
  if (finalized) return;
  finalized = true;
  hostedDeadline?.stop();
  if (reason) result.harnessError = reason;
  if (bothLiveAt) result.connectedMinutes = Math.round(((Date.now() - bothLiveAt) / 60000) * 100) / 100;
  const accountedMinutes = accountingStartAt ? participantMinutesSince(accountingStartAt) : 0;
  if (accountedMinutes > 0) {
    try {
      recordHostedUsage({
        script: "spoken-demo.mjs",
        runId: tokens.runId,
        connectedMinutesPerParticipant: {
          maya: accountedMinutes,
          arjun: accountedMinutes,
        },
        source: `accounted from first join attempt; both-live connectedMinutes=${result.connectedMinutes}`,
      });
      result.hostedUsageRecorded = true;
    } catch (err) {
      result.hostedUsageError = String(err?.message ?? err);
    }
  }
  for (const b of browsers) await b.close().catch(() => {});
  result.cleanup.browsersClosed = true;
  rmSync(tokensPath, { force: true });
  result.cleanup.tokensFileDeleted = !existsSync(tokensPath);
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  result.cleanup.stackStopped = !skipStack;
  result.elapsedMs = elapsed();
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ out: outPath, checks: result.checks, dates: result.dates, proposals: result.proposals.length, connectedMinutes: result.connectedMinutes }));
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(1));
  });
}
try {
  if (!skipStack) startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  result.stack.health = healthText.slice(0, 200);
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();

  const before = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
  result.dates.before = goLiveDate(before.json);
  result.dates.beforeStatus = before.status;

  const mayaStats = { tokenIntercepts: 0, tokenBodies: [] };
  const arjunStats = { tokenIntercepts: 0, tokenBodies: [] };
  log("stack ready, opening pages");
  accountingStartAt = Date.now();
  hostedDeadline = armHostedDeadline({
    plannedMaxMinutesPerParticipant: 5,
    onExceeded: () => {
      void finalize("hosted elapsed cutoff exceeded (planned 5min/participant)").then(() => process.exit(3));
    },
  });
  [maya, arjun] = await Promise.all([
    openUser("Maya", "maya.wav", tokens.participants.maya, mayaStats),
    openUser("Arjun", "arjun.wav", tokens.participants.arjun, arjunStats),
  ]);
  result.timings.pagesOnlineMs = elapsed();
  log("both pages online");

  await walkToProjectRoom(maya.page);
  await walkToProjectRoom(arjun.page);
  await maya.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 180_000 });
  await arjun.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 180_000 });
  result.checks.promptShown = true;
  const preState = await callsState(maya.page);
  result.checks.promptPhase = preState.phase;
  result.checks.transcriptionOffAtPrompt = preState.transcription;
  await maya.page.waitForTimeout(3000);
  result.checks.tokenFetchesBeforeChoice = mayaStats.tokenIntercepts + arjunStats.tokenIntercepts;
  await shot(maya.page, "prompt-maya.png");
  await shot(arjun.page, "prompt-arjun.png");

  // Freeze both render loops before joining: with two SwiftShader pages
  // rendering, LiveKit's PC establishment starved and retried until the
  // join poll timed out (attempt 3 console: "could not establish pc
  // connection"). Movement is done; clicks/captions/media do not need rAF.
  await freeze(maya.page);
  await freeze(arjun.page);
  const joinStart = Date.now();
  await maya.page.getByRole("button", { name: "Join with microphone" }).click({ force: true });
  try {
    await poll(async () => (await callsState(maya.page)).phase === "live", 240_000, "Maya live");
  } catch (e) {
    result.checks.joinDiagnostics = { maya: await callsState(maya.page).catch(() => null), mayaIntercepts: mayaStats.tokenIntercepts };
    throw e;
  }
  const mayaLiveAt = Date.now();
  await arjun.page.getByRole("button", { name: "Join with microphone" }).click({ force: true });
  try {
    await poll(async () => (await callsState(arjun.page)).phase === "live", 240_000, "Arjun live");
  } catch (e) {
    result.checks.joinDiagnostics = { arjun: await callsState(arjun.page).catch(() => null), arjunIntercepts: arjunStats.tokenIntercepts };
    throw e;
  }
  bothLiveAt = Date.now();
  result.timings.joinMs = { maya: mayaLiveAt - joinStart, both: bothLiveAt - joinStart };
  result.checks.mayaMicOn = (await callsState(maya.page)).micOn;
  result.checks.arjunMicOn = (await callsState(arjun.page)).micOn;
  result.checks.tokenIntercepts = { maya: mayaStats.tokenIntercepts, arjun: arjunStats.tokenIntercepts, bodies: [...mayaStats.tokenBodies, ...arjunStats.tokenBodies] };
  await poll(async () => {
    const [m, a] = [await callsState(maya.page), await callsState(arjun.page)];
    return m.peers.includes("Arjun") && a.peers.includes("Maya");
  }, 90_000, "mutual peers").catch((e) => { result.checks.mutualPeersError = String(e?.message ?? e); });
  const [ms1, as1] = [await callsState(maya.page), await callsState(arjun.page)];
  result.checks.peers = { mayaSees: ms1.peers, arjunSees: as1.peers };
  result.checks.mutualPeers = ms1.peers.includes("Arjun") && as1.peers.includes("Maya");
  log(`both live, mutualPeers=${result.checks.mutualPeers}`);

  // Remote-audio analysers on the subscribed tracks.
  await poll(async () => (await setupRms(maya.page)).elements > 0, 60_000, "Maya remote audio element").catch(() => {});
  await poll(async () => (await setupRms(arjun.page)).elements > 0, 60_000, "Arjun remote audio element").catch(() => {});

  // Explicit per-participant transcription opt-in.
  for (const [label, u] of [["maya", maya], ["arjun", arjun]]) {
    const panel = u.page.getByTestId("call-panel");
    await panel.getByRole("button", { name: "Start transcription" }).click({ force: true });
  }
  await maya.page.waitForTimeout(4000);
  result.checks.transcription = {
    maya: (await callsState(maya.page)).transcription,
    arjun: (await callsState(arjun.page)).transcription,
  };
  result.checks.transcriptionNotices = {
    maya: (await callsState(maya.page)).transcriptionNotice,
    arjun: (await callsState(arjun.page)).transcriptionNotice,
  };
  // Wait for both spoken lines as finals on BOTH pages (right words + speakers).
  const wantSuggest = /december (fifth|5(th)?)\b/i;
  const wantConfirm = /december (twelfth|12(th)?)\b/i;
  let captionsMaya = [];
  let captionsArjun = [];
  const capDeadline = Date.now() + 120_000;
  while (Date.now() < capDeadline) {
    captionsMaya = await captionLines(maya.page).catch(() => []);
    captionsArjun = await captionLines(arjun.page).catch(() => []);
    const joined = [...captionsMaya, ...captionsArjun].map((c) => c.text).join(" ");
    if (wantSuggest.test(joined) && wantConfirm.test(joined)) break;
    await maya.page.waitForTimeout(3000);
  }
  result.checks.interimCounts = {
    maya: await maya.page.evaluate(() => document.querySelectorAll(".cap-interim").length).catch(() => null),
    arjun: await arjun.page.evaluate(() => document.querySelectorAll(".cap-interim").length).catch(() => null),
  };
  log(`captions wait done maya=${captionsMaya.length} arjun=${captionsArjun.length}`);
  result.captions.mayaPageAtConfirm = captionsMaya;
  result.captions.arjunPageAtConfirm = captionsArjun;
  result.checks.captionsReceived = {
    mayaPageHasSuggest: captionsMaya.some((c) => wantSuggest.test(c.text)),
    mayaPageHasConfirm: captionsMaya.some((c) => wantConfirm.test(c.text)),
    arjunPageHasSuggest: captionsArjun.some((c) => wantSuggest.test(c.text)),
    arjunPageHasConfirm: captionsArjun.some((c) => wantConfirm.test(c.text)),
    mayaSuggestSpeaker: captionsMaya.find((c) => wantSuggest.test(c.text))?.name ?? null,
    arjunConfirmSpeaker: captionsArjun.find((c) => wantConfirm.test(c.text))?.name ?? null,
  };
  const [rmsM1, rmsA1] = [await rmsSamples(maya.page), await rmsSamples(arjun.page)];
  result.rms.unmuted = {
    mayaReceivingArjun: rmsStats(rmsM1, bothLiveAt),
    arjunReceivingMaya: rmsStats(rmsA1, bothLiveAt),
  };
  result.checks.remoteAudioUnmuted = {
    mayaReceivesArjun: result.rms.unmuted.mayaReceivingArjun.max > 0.03,
    arjunReceivesMaya: result.rms.unmuted.arjunReceivingMaya.max > 0.03,
  };
  await shot(maya.page, "live-captions-maya.png");
  await shot(arjun.page, "live-captions-arjun.png");

  // Mute excludes the control phrase: Maya mutes; her loop keeps playing
  // suggestion + control phrase locally, but nothing may arrive/caption.
  const linesBeforeMute = (await captionLines(maya.page).catch(() => [])).length;
  await maya.page.getByTestId("call-panel").getByRole("button", { name: "Mute" }).click({ force: true });
  await maya.page.waitForTimeout(2000);
  const muteAt = Date.now();
  result.checks.afterMuteTranscription = (await callsState(maya.page)).transcription;
  await shot(maya.page, "maya-muted.png");
  await maya.page.waitForTimeout(24000);
  const [rmsM2, rmsA2] = [await rmsSamples(maya.page), await rmsSamples(arjun.page)];
  result.rms.mutedWindow = {
    // Arjun's analyser hears Maya's published track: must stay silent while muted.
    arjunReceivingMaya: rmsStats(rmsA2, muteAt, muteAt + 24000),
    mayaStillReceivingArjun: rmsStats(rmsM2, muteAt, muteAt + 24000),
  };
  const linesAfterMute = await captionLines(maya.page).catch(() => []);
  const newLines = linesAfterMute.slice(linesBeforeMute);
  result.checks.muteExcluded = {
    arjunRemoteMaxDuringMute: result.rms.mutedWindow.arjunReceivingMaya.max,
    controlPhraseCaptionedDuringMute: newLines.some((c) => /muted sentence/i.test(c.text)),
    controlPhraseCaptionedBeforeMute: linesAfterMute.slice(0, linesBeforeMute).some((c) => /muted sentence/i.test(c.text)),
    newFinalsDuringMute: newLines,
  };
  result.checks.muteExcluded.pass =
    result.rms.mutedWindow.arjunReceivingMaya.max < 0.01 && !result.checks.muteExcluded.controlPhraseCaptionedDuringMute;

  // Unmute + explicit resume (capture never auto-resumes by design).
  await maya.page.getByTestId("call-panel").getByRole("button", { name: "Unmute" }).click({ force: true });
  await maya.page.waitForTimeout(1500);
  const resumeBtn = maya.page.getByTestId("call-panel").getByRole("button", { name: "Resume transcription" });
  if (await resumeBtn.count()) await resumeBtn.click({ force: true }).catch(() => {});
  await maya.page.waitForTimeout(2000);
  result.checks.afterUnmuteTranscription = (await callsState(maya.page)).transcription;

  // End once, from Maya's bar.
  const endAt = Date.now();
  await poll(async () => result.meetingsPost.length > 0, 10_000, "pre-end meetingsPost").catch(() => {});
  await maya.page.getByRole("toolbar", { name: "Call controls" }).getByRole("button", { name: "End meeting" }).click({ force: true });
  await poll(async () => result.meetingsPost.length > 0, 90_000, "meeting POST response").catch((e) => {
    result.checks.endPostError = String(e?.message ?? e);
  });
  result.timings.endToPostMs = Date.now() - endAt;
  log(`end posted meetingsPost=${result.meetingsPost.length}`);
  await maya.page.waitForTimeout(5000);
  await arjun.page.getByTestId("call-panel").getByRole("button", { name: "Leave" }).click({ force: true }).catch(() => {});
  await maya.page.waitForTimeout(8000);
  result.captions.afterEndMayaPage = await captionLines(maya.page).catch(() => []);
  const distinctMeetings = [...new Set(result.meetingsPost.map((m) => m.meetingId).filter(Boolean))];
  result.checks.distinctMeetingsPosted = distinctMeetings;
  result.checks.exactlyOneMeeting = distinctMeetings.length === 1;

  const afterEnd = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.dates.afterEndBeforeApproval = goLiveDate(afterEnd.json);
  result.checks.noAutonomousRecordChange = result.dates.afterEndBeforeApproval === result.dates.before;

  const meetingId = distinctMeetings[0] ?? null;
  let proposals = [];
  if (meetingId) {
    const pc = await api("Arjun", `/proposed-changes?meetingId=${meetingId}`);
    proposals = pc.json?.changes ?? pc.json?.proposedChanges ?? [];
    const meeting = await api("Arjun", `/meetings/${meetingId}`);
    result.meeting = meeting.json
      ? { id: meeting.json.id ?? meetingId, zoneId: meeting.json.zoneId, summary: meeting.json.summary, transcript: meeting.json.transcript }
      : { status: meeting.status };
  }
  result.proposals = proposals.map((p) => ({
    id: p.id, type: p.type, status: p.status,
    payload: typeof p.payload === "string" ? p.payload.slice(0, 300) : p.payload,
    targetDate: p.payload?.newTargetDate ?? p.payload?.dueDate ?? null,
  }));
  result.checks.proposalCount = proposals.length;

  // Human actions (harness-driven, real API path): reject the suggested
  // date if offered, approve the confirmed date if offered.
  const acts = [];
  for (const p of proposals) {
    const date = p.payload?.newTargetDate ?? p.payload?.dueDate ?? "";
    if (/2026-12-05/.test(JSON.stringify(p))) {
      const r = await api("Maya", `/proposed-changes/${p.id}/reject`, "POST", {});
      acts.push({ action: "reject-suggestion", id: p.id, status: r.status });
    } else if (/2026-12-12/.test(JSON.stringify(p))) {
      const r = await api("Maya", `/proposed-changes/${p.id}/approve`, "POST", {});
      acts.push({ action: "approve-confirmed", id: p.id, status: r.status });
    }
  }
  result.humanActions = acts;
  const afterAct = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.dates.afterHumanActions = goLiveDate(afterAct.json);
  await shot(maya.page, "after-end-maya.png");

  // Ask as the second user.
  const question = "When is the Acme go-live?";
  result.ask.question = question;
  await arjun.page.evaluate((q) => {
    const input = document.querySelector('input[aria-label="Your question"]');
    if (!input) throw new Error("Ask input not found");
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, q); else input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, question).catch((e) => { result.ask.error = String(e?.message ?? e); });
  await arjun.page.waitForTimeout(500);
  await arjun.page.getByRole("button", { name: "Ask" }).click({ force: true }).catch(() => {});
  const askDeadline = Date.now() + 90_000;
  let answer = null;
  while (Date.now() < askDeadline) {
    answer = await arjun.page.evaluate(() => document.querySelector(".pan-ask-result p")?.textContent ?? null).catch(() => null);
    if (answer) break;
    await arjun.page.waitForTimeout(2000);
  }
  result.ask.answer = answer;
  await shot(arjun.page, "ask-arjun.png");
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  if (maya?.page) await shot(maya.page, "error-maya.png");
  if (arjun?.page) await shot(arjun.page, "error-arjun.png");
} finally {
  await finalize();
}
