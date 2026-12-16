// V2-3B live validation — THE guarded hosted run (sandbox only, ONE attempt).
//
// Two preloaded browsers join ONE unique private hosted LiveKit room through
// the real office UI (prompt-first, explicit microphone join, per-participant
// transcription opt-in), speak synthetic numeric-date lines from fake-mic
// clips, and the app recognizer (bound to the published LiveKit tracks)
// captions them. Admission is REAL: before joining, each page fetches
// POST /calls/token from the isolated server (throwaway loopback LiveKit
// config — that token is discarded) to obtain the server-issued live:
// session id; the local signer watcher mints short-lived grants carrying
// that session id as metadata, restricted to the one test room. The join
// clicks then fulfil the store's token fetch with the hosted grant +
// admitted sessionId. Extraction runs through the mailbox bridge to the
// local one-shot Meta agent (validation-server mailbox mode) — the cloud
// server holds no provider key. End saves exactly one meeting through the
// live: path; drawer reject/approve and second-user Ask are real UI.
//
// Bounds (lead-confirmed): allowance env COMMONPLACE_HOSTED_ALLOWANCE_
// MINUTES_PER_PARTICIPANT must satisfy hosted-guard (cumulative ledger +
// planned 5 <= allowance) BEFORE any credential/token file is read. The
// accounting clock starts at the first join click; a hard deadline at
// 5 minutes finalizes (disconnects) whatever stage the run is in.
// Connected minutes are recorded at disconnect (both participants Leave
// right after the End response), then drawer/Ask run uncounted.
//
// Usage (sandbox, from the checkout root; wrapper sets DATABASE_URL,
// allowance env and mailbox env):
//   node scripts/v2-baseline/phase3b/validation/live-run.mjs \
//     --clips ~/workspace/liveval-clips --out <result.json> --shots <dir>
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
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
} from "../spoken/hosted-guard.mjs";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const clipsDir = resolve(arg("--clips", join(process.env.HOME ?? "", "workspace", "liveval-clips")));
const outPath = resolve(arg("--out", join(process.cwd(), "liveval-live-result.json")));
const shotsDir = resolve(arg("--shots", join(process.cwd(), "liveval-live-shots")));
const serverPort = Number(arg("--server-port", "3816"));
const webPort = Number(arg("--web-port", "5816"));
const exchangeDir = resolve(arg("--exchange-dir", join(repoRoot, "validation-exchange")));
const mailboxDir = resolve(arg("--mailbox-dir", join(repoRoot, "mailbox")));
const runId = arg("--run-id", "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20) || `run${Date.now().toString(36).slice(-6)}`;
mkdirSync(shotsDir, { recursive: true });
mkdirSync(join(exchangeDir, "markers"), { recursive: true });
mkdirSync(join(exchangeDir, "grants"), { recursive: true });
mkdirSync(mailboxDir, { recursive: true });

// Hosted-guard FIRST: refuses before any token/credential file is read.
const guardFacts = assertHostedRunAllowed({
  script: "live-run.mjs",
  participants: ["maya", "arjun"],
  plannedMaxMinutesPerParticipant: 5,
});

for (const f of ["maya-live.wav", "arjun-live.wav"]) {
  if (!existsSync(join(clipsDir, f))) throw new Error(`clip not found: ${join(clipsDir, f)} (run make-live-clips.mjs)`);
}

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const DEMO_PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003";
const ORIGINAL_DATE = "2026-11-15";
const SUGGESTED_DATE = "2026-12-05";
const CONFIRMED_DATE = "2026-12-12";

const result = {
  startedAt: new Date().toISOString(),
  task: "V2-3B guarded hosted live validation (ONE attempt, 5min/participant cap)",
  runId,
  commit: process.env.VALIDATION_COMMIT ?? "unset",
  guard: {
    allowanceMinutesPerParticipant: guardFacts.allowanceMinutesPerParticipant,
    cumulativeBefore: guardFacts.cumulativeMinutesPerParticipant,
    plannedMaxMinutesPerParticipant: 5,
  },
  stages: {
    media: "REAL hosted LiveKit audio (unique private test room, audio only, fake-mic synthetic clips, no recording)",
    speech: "REAL app recognizer bound to published LiveKit tracks (Chrome speech service via browser; disclosed in product consent UI)",
    admission: "REAL server admission fetches (throwaway loopback token discarded) issuing the live: session; hosted grants minted locally carry that session id; store token fetch fulfilled with hosted grant + admitted sessionId",
    extraction: "REAL via mailbox bridge to local one-shot muse-ember-1.1 agent (see bridge-watch-live.json); cloud server holds no key",
    downstream: "REAL drawer UI reject/approve, approval records, second-user Ask, outsider denial",
  },
  checks: {},
  timings: {},
  meetingsPost: [],
  rms: {},
  classification: "incomplete",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[liveval ${elapsed()}ms] ${m}`);
let serverProc = null;
let webProc = null;
const browsers = [];
let grants = null;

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
    LIVEKIT_API_KEY: "liveval-admission-test-key",
    LIVEKIT_API_SECRET: randomBytes(32).toString("hex"),
    SUPABASE_URL: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "x",
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "x",
    VALIDATION_MAILBOX_DIR: mailboxDir,
    VALIDATION_MAILBOX_TIMEOUT_MS: "150000",
  };
  serverProc = spawn(
    process.execPath,
    ["--import", "./apps/server/node_modules/tsx/dist/loader.mjs",
      "scripts/v2-baseline/phase3b/validation/validation-server.mts"],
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
    } catch (e) { last = String(e?.message ?? e); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${what} never became ready at ${url} (${last})`);
}
async function api(user, path, method = "GET", body) {
  const r = await fetch(`${SERVER}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer dev:${user}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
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
async function poll(fn, timeoutMs, label, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
      last = v;
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`timed out waiting for ${label} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}
async function shot(page, file) {
  await page.screenshot({ path: join(shotsDir, file), timeout: 20000 }).catch(() => {});
}
const PANEL = "[data-testid='call-panel']";
const TOOLBAR = "[aria-label='Call controls']";
async function callsState(page) {
  return page.evaluate(() => window.__callsDebug.state());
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
    if (window.__livevalRms?.timer) return { elements: window.__livevalRms.elements };
    const els = [...document.querySelectorAll("audio")].filter((e) => e.srcObject);
    if (!els.length) return { elements: 0 };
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
    window.__livevalRms = { timer, samples, elements: els.length, ctx };
    return { elements: els.length };
  });
}
async function rmsStats(page, fromMs, toMs) {
  const samples = await page.evaluate(() => window.__livevalRms?.samples ?? []).catch(() => []);
  const inWin = samples.filter((s) => s.t >= fromMs && (toMs === undefined || s.t <= toMs));
  const max = inWin.reduce((m, s) => Math.max(m, s.rms), 0);
  return { count: inWin.length, max, mean: Math.round((inWin.reduce((a, s) => a + s.rms, 0) / Math.max(1, inWin.length)) * 10000) / 10000 };
}
async function freeze(page) {
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => {};
  }).catch(() => {});
}

let maya, arjun;
let admittedSessionId = null;
let accountingStartAt = null;
let connectedMinutesRecorded = null;
let hostedDeadline = null;
let hardCutoffTimer = null;
let finalized = false;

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
  const key = name.toLowerCase();
  await context.route("**/calls/token", async (route) => {
    stats.tokenIntercepts += 1;
    const entry = grants?.participants?.[key];
    if (!entry || !admittedSessionId) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "calls_off", message: "grants not ready" }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: grants.url, token: entry.token, sessionId: admittedSessionId }),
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
        by: name, atMs: elapsed(), status: res.status(),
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

async function finalize(reason) {
  if (finalized) return;
  finalized = true;
  hostedDeadline?.stop();
  if (hardCutoffTimer) clearTimeout(hardCutoffTimer);
  if (reason) result.harnessError = reason;
  if (accountingStartAt && connectedMinutesRecorded === null) {
    connectedMinutesRecorded = participantMinutesSince(accountingStartAt);
  }
  if (connectedMinutesRecorded && connectedMinutesRecorded > 0) {
    result.connectedMinutesPerParticipant = connectedMinutesRecorded;
    if (process.env.VALIDATION_SKIP_USAGE_RECORD === "1") {
      // The local signer holds the persistent one-use reservation for
      // this run and reconciles THIS entry in place to the actual
      // minutes; recording here too would double-count.
      result.hostedUsageRecorded = false;
      result.usageRecording = "deferred-to-local-one-use-reservation-reconciliation";
    } else {
      try {
        recordHostedUsage({
          script: "live-run.mjs",
          runId,
          connectedMinutesPerParticipant: { maya: connectedMinutesRecorded, arjun: connectedMinutesRecorded },
          source: "accounted from first join click to disconnect (both Leave after End); hard cap 5min/participant",
        });
        result.hostedUsageRecorded = true;
      } catch (err) {
        result.hostedUsageError = String(err?.message ?? err);
      }
    }
  }
  for (const b of browsers) await b.close().catch(() => {});
  result.cleanup = { browsersClosed: true };
  // Delete exchange secrets/artifacts in the sandbox checkout.
  rmSync(join(exchangeDir, "grants", "grants.json"), { force: true });
  rmSync(join(exchangeDir, "markers", "session.json"), { force: true });
  result.cleanup.exchangeSecretsDeleted =
    !existsSync(join(exchangeDir, "grants", "grants.json")) && !existsSync(join(exchangeDir, "markers", "session.json"));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  result.elapsedMs = elapsed();
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ out: outPath, classification: result.classification, checks: result.checks, connectedMinutes: connectedMinutesRecorded }));
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(3));
  });
}

try {
  startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  result.stackHealth = healthText.slice(0, 300);
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();

  const before = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesBefore = goLiveDate(before.json);
  result.checks.originalMilestoneDate = result.datesBefore === ORIGINAL_DATE;

  const mayaStats = { tokenIntercepts: 0 };
  const arjunStats = { tokenIntercepts: 0 };
  log("preloading pages (no LiveKit connection yet)");
  [maya, arjun] = await Promise.all([
    openUser("Maya", "maya-live.wav", mayaStats),
    openUser("Arjun", "arjun-live.wav", arjunStats),
  ]);
  result.timings.pagesOnlineMs = elapsed();

  for (const u of [maya, arjun]) {
    await u.page.evaluate(() => {
      const dbg = window.__officeDebug;
      const found = dbg.walk.nearestWalkable({ x: 26.1, z: 5.8 }, 3);
      if (!found) throw new Error("no walkable point near project room");
      dbg.walkTo(found);
    });
  }
  await maya.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await arjun.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await shot(maya.page, "prompt-maya.png");
  log("prompts visible; preloaded. Admission fetches next (still not connected to LiveKit).");

  // REAL admission: per-user token fetch against the isolated server
  // (throwaway config), issued from the harness process — NOT from the
  // page, because the page's own /calls/token route intercept (which
  // fulfils the STORE's join fetch with hosted grants) would also catch
  // a page-side admission fetch and answer 503 "grants not ready"
  // (observed 2026-12-16; that abort consumed no hosted minutes and no
  // mint). The returned throwaway token is discarded; only the
  // server-issued live: session id is kept (hashed in the result).
  const admissions = {};
  for (const who of ["Maya", "Arjun"]) {
    const r = await api(who, "/calls/token", "POST", { zoneId: "project_room" });
    admissions[who] = {
      status: r.status,
      sessionId: typeof r.json?.sessionId === "string" ? r.json.sessionId : null,
      errorCode: typeof r.json?.error === "string" ? r.json.error : null,
    };
  }
  result.admissions = Object.fromEntries(Object.entries(admissions).map(([k, v]) => [k, { status: v.status, hasSessionId: !!v.sessionId, isLive: String(v.sessionId ?? "").startsWith("live:"), errorCode: v.errorCode }]));
  const mayaSession = admissions.Maya.sessionId;
  const arjunSession = admissions.Arjun.sessionId;
  result.checks.admissionsOk = Boolean(mayaSession && arjunSession && mayaSession === arjunSession && mayaSession.startsWith("live:"));
  if (!result.checks.admissionsOk) throw new Error("admission fetches did not return one shared live: session");
  admittedSessionId = mayaSession;
  result.sessionIdHash = createHash("sha256").update(admittedSessionId).digest("hex").slice(0, 12);

  // Hand the admitted session to the local signer watcher via the
  // exchange dir, then wait for grants (TTL starts at mint).
  const markerPath = join(exchangeDir, "markers", "session.json");
  writeFileSync(markerPath, JSON.stringify({
    sessionId: admittedSessionId,
    zoneId: "project_room",
    runId,
    admissionsOk: true,
    admissions: result.admissions,
  }), { mode: 0o600 });
  writeFileSync(join(exchangeDir, "preloaded.json"), JSON.stringify({ atMs: elapsed(), sessionHash: result.sessionIdHash }));
  log("marker written; waiting for signer grants...");
  const grantsPath = join(exchangeDir, "grants", "grants.json");
  const grantWaitStart = Date.now();
  await poll(async () => {
    if (!existsSync(grantsPath)) return null;
    try {
      grants = JSON.parse(readFileSync(grantsPath, "utf8"));
      return grants?.participants?.maya?.token && grants?.participants?.arjun?.token ? true : null;
    } catch { return null; }
  }, 180_000, "signer grants file", 1500);
  result.timings.signerWaitMs = Date.now() - grantWaitStart;
  result.grantsInfo = { room: grants.room, ttlSec: grants.ttlSec, expiresAt: grants.expiresAt, sessionMatches: grants.sessionId === admittedSessionId };
  result.checks.grantsForAdmittedSession = result.grantsInfo.sessionMatches === true;
  log(`grants ready room=${grants.room} signerWaitMs=${result.timings.signerWaitMs}`);

  await freeze(maya.page);
  await freeze(arjun.page);

  // --- accounting starts at the first join click; hard stop at 5 min ---
  // Two independent cutoffs (not polling alone): the hosted-guard deadline
  // timer, plus a dedicated hard timer that closes the browsers directly
  // and finalizes, whatever stage the poll loops are in.
  accountingStartAt = Date.now();
  hostedDeadline = armHostedDeadline({
    plannedMaxMinutesPerParticipant: 5,
    onExceeded: () => {
      void finalize("hosted elapsed cutoff exceeded (planned 5min/participant)").then(() => process.exit(3));
    },
  });
  hardCutoffTimer = setTimeout(() => {
    result.hardCutoffFired = true;
    void (async () => {
      for (const b of browsers) await b.close().catch(() => {});
      await finalize("independent hard browser cutoff at 5min (timer, not polling)");
      process.exit(3);
    })();
  }, 300_000);
  hardCutoffTimer.unref?.();
  const joinStart = Date.now();
  await maya.page.getByRole("button", { name: "Join with microphone" }).click({ force: true });
  await poll(async () => (await callsState(maya.page)).phase === "live", 90_000, "Maya live");
  const mayaLiveAt = Date.now();
  await arjun.page.getByRole("button", { name: "Join with microphone" }).click({ force: true });
  await poll(async () => (await callsState(arjun.page)).phase === "live", 90_000, "Arjun live");
  const bothLiveAt = Date.now();
  result.timings.joinMs = { maya: mayaLiveAt - joinStart, both: bothLiveAt - joinStart };
  result.checks.tokenIntercepts = { maya: mayaStats.tokenIntercepts, arjun: arjunStats.tokenIntercepts };
  const [ms, as] = [await callsState(maya.page), await callsState(arjun.page)];
  result.checks.peers = { mayaSees: ms.peers, arjunSees: as.peers };
  result.checks.mutualPeers = ms.peers.includes("Arjun") && as.peers.includes("Maya");
  result.checks.micOn = { maya: ms.micOn, arjun: as.micOn };
  log(`both live mutualPeers=${result.checks.mutualPeers}`);

  await poll(async () => (await setupRms(maya.page)).elements > 0, 60_000, "Maya remote audio").catch(() => {});
  await poll(async () => (await setupRms(arjun.page)).elements > 0, 60_000, "Arjun remote audio").catch(() => {});

  for (const u of [maya, arjun]) {
    await u.page.locator(PANEL).getByRole("button", { name: "Start transcription" }).click({ force: true, timeout: 30_000 });
  }
  await maya.page.waitForTimeout(3000);
  result.checks.transcription = {
    maya: (await callsState(maya.page).catch(() => ({}))).transcription,
    arjun: (await callsState(arjun.page).catch(() => ({}))).transcription,
  };
  result.checks.transcriptionNotices = {
    maya: (await callsState(maya.page).catch(() => ({}))).transcriptionNotice ?? null,
    arjun: (await callsState(arjun.page).catch(() => ({}))).transcriptionNotice ?? null,
  };

  const wantSuggest = /december\s*(5|fifth)/i;
  const wantConfirm = /december\s*(12|twelfth)/i;
  let captionsMaya = [];
  let captionsArjun = [];
  // Caption budget: leave ~90s for End+mailbox extraction before the hard cap.
  const captionDeadline = Math.min(Date.now() + 150_000, accountingStartAt + 210_000);
  while (Date.now() < captionDeadline) {
    captionsMaya = await captionLines(maya.page).catch(() => []);
    captionsArjun = await captionLines(arjun.page).catch(() => []);
    const joined = [...captionsMaya, ...captionsArjun].map((c) => c.text).join(" ");
    if (wantSuggest.test(joined) && wantConfirm.test(joined)) break;
    await maya.page.waitForTimeout(3000);
  }
  result.captions = { mayaPage: captionsMaya, arjunPage: captionsArjun };
  result.checks.captionsReceived = {
    mayaPageHasSuggest: captionsMaya.some((c) => wantSuggest.test(c.text)),
    mayaPageHasConfirm: captionsMaya.some((c) => wantConfirm.test(c.text)),
    arjunPageHasSuggest: captionsArjun.some((c) => wantSuggest.test(c.text)),
    arjunPageHasConfirm: captionsArjun.some((c) => wantConfirm.test(c.text)),
    mayaSuggestSpeaker: captionsMaya.find((c) => wantSuggest.test(c.text))?.name ?? null,
    arjunConfirmSpeaker: captionsArjun.find((c) => wantConfirm.test(c.text))?.name ?? null,
  };
  const rmsFrom = bothLiveAt;
  result.rms = {
    mayaReceivingArjun: await rmsStats(maya.page, rmsFrom),
    arjunReceivingMaya: await rmsStats(arjun.page, rmsFrom),
  };
  result.checks.remoteAudioBothDirections =
    result.rms.mayaReceivingArjun.max > 0.03 && result.rms.arjunReceivingMaya.max > 0.03;
  await shot(maya.page, "live-captions-maya.png");
  await shot(arjun.page, "live-captions-arjun.png");
  log(`captions+RMS done; elapsedSinceJoin=${Date.now() - accountingStartAt}ms`);

  // End once from Maya (mailbox extraction happens during this POST).
  const endAt = Date.now();
  await maya.page.locator(TOOLBAR).getByRole("button", { name: "End meeting" }).click({ force: true, timeout: 30_000 });
  await poll(async () => (result.meetingsPost.length > 0 ? true : null), 240_000, "meeting POST response", 1000)
    .catch((e) => { result.checks.endPostError = String(e?.message ?? e).slice(0, 300); });
  result.timings.endToPostMs = Date.now() - endAt;

  // Disconnect BOTH participants promptly: connected minutes stop here.
  for (const u of [arjun, maya]) {
    await u.page.locator(TOOLBAR).getByRole("button", { name: "Leave" }).click({ force: true, timeout: 15_000 }).catch(() => {});
  }
  await maya.page.waitForTimeout(2000);
  connectedMinutesRecorded = participantMinutesSince(accountingStartAt);
  hostedDeadline?.stop();
  if (hardCutoffTimer) clearTimeout(hardCutoffTimer);
  result.connectedMinutesPerParticipant = connectedMinutesRecorded;
  log(`disconnected; connectedMinutes=${connectedMinutesRecorded}`);

  const distinct = [...new Set(result.meetingsPost.map((m) => m.meetingId).filter(Boolean))];
  result.checks.distinctMeetingsPosted = distinct.length;
  result.checks.exactlyOneMeeting = distinct.length === 1;
  await shot(maya.page, "after-end-maya.png");

  const afterEnd = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterEnd = goLiveDate(afterEnd.json);
  result.checks.noPrematureDateChange = result.datesAfterEnd === ORIGINAL_DATE;

  let meetingId = distinct[0] ?? null;
  if (meetingId) {
    const meeting = await api("Arjun", `/meetings/${meetingId}`);
    result.savedMeeting = {
      status: meeting.status,
      zoneId: meeting.json?.zoneId ?? null,
      summary: meeting.json?.summary ?? null,
      transcript: meeting.json?.transcript ?? null,
    };
    const pc = await api("Arjun", `/proposed-changes?meetingId=${meetingId}`);
    const changes = Array.isArray(pc.json?.changes) ? pc.json.changes : [];
    result.proposals = changes.map((c) => ({
      id: c.id, type: c.type, status: c.status, kind: c.kind ?? null,
      afterTargetDate: c.after?.targetDate ?? null,
      evidenceSpeaker: (c.evidence ?? []).map((s) => s.speaker ?? null).join(",") || null,
    }));
  }
  result.checks.proposalCount = result.proposals?.length ?? 0;

  // Drawer decisions from rendered cards only (Maya page; may be frozen —
  // unfreeze first so clicks/polls behave).
  await maya.page.evaluate(() => { /* rAF may stay frozen; DOM reads still work */ }).catch(() => {});
  await maya.page.getByRole("tab", { name: /^Approvals/ }).click({ force: true, timeout: 60_000 });
  await poll(async () => {
    const n = await maya.page.evaluate(() => document.querySelectorAll("li.pan-change").length).catch(() => 0);
    return n >= 1 ? n : null;
  }, 120_000, "pending cards", 2000).catch((e) => { result.checks.drawerPollError = String(e?.message ?? e).slice(0, 300); });
  const cards = await maya.page.evaluate(() => [...document.querySelectorAll("li.pan-change")].map((li) => {
    const btn = (l) => [...li.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === l);
    const approve = btn("Approve");
    return {
      changeId: li.getAttribute("data-change-id"),
      title: li.querySelector(".pan-item-title")?.textContent ?? null,
      kindBadge: li.querySelector("[data-testid='change-kind']")?.textContent ?? null,
      rowsText: (li.querySelector("dl")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      evidenceText: [...li.querySelectorAll("[data-testid='change-evidence'] li")].map((n) => n.textContent ?? "").join(" | "),
      approveDisabled: approve ? !!approve.disabled : null,
      blockedText: li.querySelector(".pan-blocked")?.textContent ?? null,
    };
  })).catch(() => []);
  result.cardsBeforeDecisions = cards;
  await shot(maya.page, "drawer-before-decisions-maya.png");
  const sugg = cards.filter((c) => (c.kindBadge ?? "").includes("Suggestion") && c.rowsText.includes(SUGGESTED_DATE) && c.evidenceText.includes("Maya"));
  const conf = cards.filter((c) => (c.kindBadge ?? "").includes("Decision") && c.rowsText.includes(CONFIRMED_DATE) && c.evidenceText.includes("Arjun"));
  result.checks.cardSelection = { suggestionMatches: sugg.length, confirmedMatches: conf.length };
  let rejectionObserved = false;
  let approvalObserved = false;
  if (sugg.length === 1 && conf.length === 1) {
    await maya.page.locator(`li.pan-change[data-change-id="${sugg[0].changeId}"]`).getByRole("button", { name: "Reject" }).click({ force: true, timeout: 60_000 });
    rejectionObserved = await poll(async () => {
      const now = await maya.page.evaluate(() => document.querySelectorAll("li.pan-change").length).catch(() => -1);
      return now === 1 ? true : null;
    }, 90_000, "one card after reject", 1500).catch(() => false);
    const afterReject = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
    result.checks.rejectAloneMadeNoDateChange = goLiveDate(afterReject.json) === ORIGINAL_DATE;
    await shot(maya.page, "drawer-after-reject-maya.png");
    await maya.page.locator(`li.pan-change[data-change-id="${conf[0].changeId}"]`).getByRole("button", { name: "Approve" }).click({ force: true, timeout: 60_000 });
    approvalObserved = await poll(async () => {
      const now = await maya.page.evaluate(() => document.querySelectorAll("li.pan-change").length).catch(() => -1);
      return now === 0 ? true : null;
    }, 90_000, "no cards after approve", 1500).catch(() => false);
    await shot(maya.page, "drawer-after-approve-maya.png");
  }
  const afterDecisions = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterDecisions = goLiveDate(afterDecisions.json);
  result.checks.recordDateAfterDecisions = result.datesAfterDecisions === CONFIRMED_DATE;
  result.checks.suggestionRejectedAndConfirmedApproved = rejectionObserved && approvalObserved &&
    result.checks.rejectAloneMadeNoDateChange === true && result.checks.recordDateAfterDecisions;

  // Second-user Ask.
  await arjun.page.setViewportSize({ width: 1440, height: 810 }).catch(() => {});
  await arjun.page.waitForTimeout(1000);
  const question = "What's the status of the Acme integration?";
  await arjun.page.evaluate((q) => {
    const input = document.querySelector('input[aria-label="Your question"]');
    if (!input) throw new Error("Ask input not found");
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, q); else input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, question).catch((e) => { result.checks.askFillError = String(e?.message ?? e).slice(0, 200); });
  await arjun.page.waitForTimeout(500);
  await arjun.page.getByRole("button", { name: "Ask" }).click({ force: true, timeout: 30_000 }).catch(async () => {
    await arjun.page.evaluate(() => { [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask")?.click(); }).catch(() => {});
  });
  const wanted = CONFIRMED_DATE;
  let askObs = null;
  await poll(async () => {
    const a = await arjun.page.evaluate(() => {
      const box = document.querySelector(".pan-ask-result");
      if (!box) return null;
      return {
        answerText: box.querySelector("p")?.textContent ?? null,
        sources: [...box.querySelectorAll(".pan-sources li")].map((li) => (li.textContent ?? "").trim().slice(0, 300)),
        fullText: (box.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 1200),
      };
    }).catch(() => null);
    if (a) askObs = a;
    return a?.fullText?.includes(wanted) ? a : null;
  }, 240_000, `ask containing ${wanted}`, 2000).catch((e) => { result.checks.askTimeout = String(e?.message ?? e).slice(0, 300); });
  result.ask = { question, expectedDate: wanted, observed: askObs };
  result.checks.askShowsExpectedDate = !!askObs?.fullText?.includes(wanted);
  result.checks.askHasCitations = (askObs?.sources?.length ?? 0) > 0;
  await shot(arjun.page, "ask-after-arjun.png");

  if (meetingId) {
    const outsiderRead = await api("Zed", `/meetings/${meetingId}`);
    result.checks.outsiderDeniedMeeting = outsiderRead.status === 404;
    const outsiderEnd = await api("Zed", "/meetings", "POST", { zoneId: "project_room", liveEnd: { sessionId: admittedSessionId } });
    result.checks.outsiderDeniedEnd = outsiderEnd.status !== 201;
  }

  const core = [
    result.checks.admissionsOk === true,
    result.checks.originalMilestoneDate === true,
    result.checks.mutualPeers === true,
    result.checks.captionsReceived?.mayaPageHasSuggest === true,
    result.checks.captionsReceived?.arjunPageHasConfirm === true,
    result.checks.remoteAudioBothDirections === true,
    result.checks.exactlyOneMeeting === true,
    result.checks.noPrematureDateChange === true,
    result.checks.cardSelection?.suggestionMatches === 1 && result.checks.cardSelection?.confirmedMatches === 1,
    result.checks.suggestionRejectedAndConfirmedApproved === true,
    result.checks.recordDateAfterDecisions === true,
    result.checks.askShowsExpectedDate === true,
    result.checks.askHasCitations === true,
    result.checks.outsiderDeniedMeeting === true,
    result.checks.outsiderDeniedEnd === true,
    (connectedMinutesRecorded ?? 99) <= 5,
  ];
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.every(Boolean) ? "live-pass" : "live-partial";
  log(`classification=${result.classification} core=${result.checks.corePassCount}/${result.checks.coreTotal}`);
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  if (maya?.page) await shot(maya.page, "error-maya.png");
  if (arjun?.page) await shot(arjun.page, "error-arjun.png");
} finally {
  await finalize();
}
process.exit(result.classification === "live-pass" ? 0 : result.classification === "live-partial" ? 1 : 2);
