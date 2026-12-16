// V2-3B live validation — PREFLIGHT (sandbox only, no hosted LiveKit).
//
// Runs the current app in the Docker Cloud sandbox on loopback with a
// disposable Postgres (DATABASE_URL supplied by run-preflight.sh) and
// exercises, with two isolated browsers at 640x360 (kept light; pages are
// preloaded to ready/online before any interaction):
//   * prompt-first admission (zero token requests before the join choice),
//     real POST /calls/token against a throwaway loopback LiveKit config,
//   * recognizer support facts per page (UA, SpeechRecognition presence),
//   * explicit transcription opt-in on both pages,
//   * actual caption delivery through the DEV recognizer double
//     (__callsDebug.emitCaption) — SIMULATED speech input, REAL caption
//     transport/server buffer/peer receipt (speech itself is proven
//     separately by speech-probe.mjs on a synthetic fake-mic track and,
//     for the guarded run, must be re-proven on published LiveKit tracks),
//   * one End -> exactly one saved meeting, no premature record change,
//   * bridge-replay extraction (validation-server.mts) -> real drawer:
//     reject the suggestion, approve the confirmed date, via rendered
//     cards only (never a serialized response),
//   * second user's fresh Ask, outsider denial.
// Media is the MockRoom adapter (SIMULATED, disclosed): no hosted LiveKit
// connection, minting or credential access happens in this preflight.
//
// Usage (sandbox, from the checkout root):
//   node scripts/v2-baseline/phase3b/validation/preflight.mjs \
//     --out <result.json> --shots <dir> --extraction-file <bridge-extraction.json>
// Exit: 0 = preflight-pass, 1 = partial, 2 = harness error.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const outPath = resolve(arg("--out", join(process.cwd(), "phase3b-liveval-preflight.json")));
const shotsDir = resolve(arg("--shots", join(process.cwd(), "phase3b-liveval-shots")));
const extractionFile = resolve(arg("--extraction-file", ""));
const serverPort = Number(arg("--server-port", "3815"));
const webPort = Number(arg("--web-port", "5815"));
mkdirSync(shotsDir, { recursive: true });
if (!existsSync(extractionFile)) throw new Error(`--extraction-file not found: ${extractionFile}`);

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
const STATUS_QUESTION = "What's the status of the Acme integration?";
const MAYA_LINE = "I suggest we move the Acme go-live to December 5, 2026.";
const ARJUN_LINE = "Confirmed. The Acme go-live moves to December 12, 2026.";

const result = {
  startedAt: new Date().toISOString(),
  task: "V2-3B live validation preflight (no hosted LiveKit; bridge-replay extraction)",
  commit: process.env.VALIDATION_COMMIT ?? "unset (recorded by wrapper)",
  desktopSnapshot: "see wrapper env; 4 vCPU sandbox",
  stages: {
    speech: {
      mode: "SIMULATED recognizer double for caption delivery; real-speech support proven separately by speech-probe.mjs (raw fake-mic track). Published-LiveKit-track speech remains for the guarded run.",
    },
    media: {
      mode: "SIMULATED MockRoom adapter over throwaway loopback LiveKit config; never connected to hosted LiveKit. No minting in this preflight (server token endpoint with throwaway secret).",
    },
    admissionAndCaptions: {
      mode: "REAL prompt-first join, real POST /calls/token (live: session), real caption_send transport, server buffer, peer receipt, End save.",
    },
    extraction: {
      mode: "BRIDGE-REPLAY: raw extraction obtained locally via one-shot stdio bridge to muse-ember-1.1 (see bridge-exercise.json), replayed through the LlmClient seam; real pipeline grounding/mapping. Cloud server contacts no provider; no key in sandbox.",
      extractionFile: extractionFile,
      providerCallsInSandbox: 0,
    },
    downstream: {
      mode: "REAL drawer UI decisions, approval records, second-user Ask, outsider denial.",
    },
  },
  checks: {},
  timings: {},
  meetingsPost: [],
  classification: "incomplete",
};
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const log = (m) => console.error(`[liveval-preflight ${elapsed()}ms] ${m}`);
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
    LIVEKIT_API_KEY: "liveval-harness-test-key",
    LIVEKIT_API_SECRET: randomBytes(32).toString("hex"),
    VALIDATION_EXTRACTION_FILE: extractionFile,
    SUPABASE_URL: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "x",
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "x",
  };
  serverProc = spawn(
    process.execPath,
    [
      "--import", "./apps/server/node_modules/tsx/dist/loader.mjs",
      "scripts/v2-baseline/phase3b/validation/validation-server.mts",
    ],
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
function recordDates(statusJson) {
  let milestoneDate = null;
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    if ((v.id === "ac0e0004-0004-4004-8004-000000000004" || v.milestoneId === "ac0e0004-0004-4004-8004-000000000004") && v.targetDate) {
      milestoneDate = v.targetDate;
    }
    Object.values(v).forEach(walk);
  };
  walk(statusJson);
  return { milestoneDate };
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
async function shot(page, file) {
  await page.screenshot({ path: join(shotsDir, file), timeout: 30000 }).catch(() => {});
}
async function openUser(name, stats) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  browsers.push(browser);
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, permissions: ["microphone"] });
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
    if (url.includes("/ask/v2") && res.request().method() === "POST") {
      let info = { status: res.status, atMs: elapsed() };
      try {
        const body = await res.json();
        info = { ...info, kind: body?.kind ?? null, answer: typeof body?.answer === "string" ? body.answer.slice(0, 300) : null };
      } catch { /* status only */ }
      (stats.askV2 ??= []).push(info);
    }
    if (url.endsWith("/meetings") && res.request().method() === "POST") {
      let body = null;
      try { body = await res.json(); } catch { /* ignore */ }
      result.meetingsPost.push({
        by: name, atMs: elapsed(), status: res.status,
        meetingId: body?.meetingId ?? null,
        proposedChangeCount: Array.isArray(body?.proposedChanges) ? body.proposedChanges.length : null,
      });
    }
  });
  await page.goto(`${WEB}/?name=${name}&noao&noshadow`);
  await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 300_000, polling: 1000 });
  await page.waitForFunction(() => window.__officeNet?.status() === "online", null, { timeout: 240_000, polling: 1000 });
  return { browser, context, page };
}
async function snapshot(page, name) {
  try {
    return await page.evaluate((who) => ({
      who,
      state: window.__callsDebug?.state() ?? null,
      stats: window.__callsDebug?.captionStats() ?? null,
    }), name);
  } catch {
    return { who: name, state: null, stats: null };
  }
}
const PANEL = "[data-testid='call-panel']";
const TOOLBAR = "[aria-label='Call controls']";
async function readCards(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll("li.pan-change")];
    return cards.map((li) => {
      const btn = (label) =>
        [...li.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
      const approve = btn("Approve");
      const evidenceItems = [...li.querySelectorAll("[data-testid='change-evidence'] li")].map((n) => n.textContent ?? "");
      return {
        changeId: li.getAttribute("data-change-id"),
        title: li.querySelector(".pan-item-title")?.textContent ?? null,
        kindBadge: li.querySelector("[data-testid='change-kind']")?.textContent ?? null,
        rowsText: (li.querySelector("dl")?.textContent ?? "").replace(/\s+/g, " ").trim(),
        evidenceText: evidenceItems.join(" | "),
        approveDisabled: approve ? !!approve.disabled : null,
        blockedText: li.querySelector(".pan-blocked")?.textContent ?? null,
      };
    });
  });
}

let maya, arjun;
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
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* already gone */ }
  }
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ out: outPath, classification: result.classification, checks: result.checks }));
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    void finalize(`terminated by ${sig}`).then(() => process.exit(2));
  });
}

try {
  startStack();
  const healthText = await waitHttp(`${SERVER}/health`, "server health");
  result.health = healthText.slice(0, 300);
  await waitHttp(`${WEB}/`, "web");
  result.timings.stackReadyMs = elapsed();

  const before = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesBefore = recordDates(before.json);
  result.checks.originalMilestoneDate = result.datesBefore.milestoneDate === ORIGINAL_DATE;

  const mayaStats = { tokenRequests: 0, tokenResponses: [] };
  const arjunStats = { tokenRequests: 0, tokenResponses: [] };
  log("opening pages (preloaded before connecting)");
  [maya, arjun] = await Promise.all([openUser("Maya", mayaStats), openUser("Arjun", arjunStats)]);
  result.timings.pagesOnlineMs = elapsed();

  // Recognizer support facts (no engine started, no audio sent).
  result.recognizerSupport = {};
  for (const [who, u] of [["Maya", maya], ["Arjun", arjun]]) {
    result.recognizerSupport[who] = await u.page.evaluate(() => {
      const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
      const version = /\b(?:HeadlessChrome|Chrome|Chromium)\/(\d+)\b/.exec(navigator.userAgent);
      return {
        ua: navigator.userAgent,
        hasCtor: !!Ctor,
        ctorName: Ctor ? Ctor.name : null,
        chromeMajor: version ? Number(version[1]) : null,
        secureContext: window.isSecureContext,
      };
    }).catch((e) => ({ error: String(e?.message ?? e).slice(0, 200) }));
  }

  for (const u of [maya, arjun]) {
    await u.page.evaluate(() => {
      const dbg = window.__officeDebug;
      if (!dbg) throw new Error("__officeDebug not installed");
      const found = dbg.walk.nearestWalkable({ x: 26.1, z: 5.8 }, 3);
      if (!found) throw new Error("no walkable point near project room");
      dbg.walkTo(found);
    });
  }
  await maya.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await arjun.page.getByTestId("call-prompt").waitFor({ state: "visible", timeout: 240_000 });
  await maya.page.waitForTimeout(3000);
  result.checks.tokenRequestsBeforeChoice = { maya: mayaStats.tokenRequests, arjun: arjunStats.tokenRequests };

  await maya.page.evaluate(() => window.__callsDebug.useMockRoom());
  await arjun.page.evaluate(() => window.__callsDebug.useMockRoom());
  await poll(async () => ((await snapshot(maya.page, "Maya")).state?.phase === "live" ? true : null), 180_000, "Maya live", 500);
  await poll(async () => ((await snapshot(arjun.page, "Arjun")).state?.phase === "live" ? true : null), 180_000, "Arjun live", 500);
  result.checks.tokenResponses = { maya: mayaStats.tokenResponses, arjun: arjunStats.tokenResponses };
  result.checks.realAdmissionLiveKey =
    mayaStats.tokenResponses.some((r) => r.hasLiveKey) && arjunStats.tokenResponses.some((r) => r.hasLiveKey);

  for (const u of [maya, arjun]) {
    await u.page.evaluate(() => window.__callsDebug.useTranscriptionDouble());
    await u.page.locator(PANEL).getByRole("button", { name: "Start transcription" }).click({ force: true, timeout: 60_000 });
  }
  for (const [who, u] of [["Maya", maya], ["Arjun", arjun]]) {
    await poll(async () => ((await snapshot(u.page, who)).state?.transcription === "on" ? true : null), 60_000, `${who} transcription on`, 500);
  }
  result.checks.transcriptionOnBoth = true;

  await maya.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), MAYA_LINE);
  await maya.page.waitForTimeout(1000);
  await arjun.page.evaluate((text) => window.__callsDebug.emitCaption(text, true), ARJUN_LINE);
  const captionOk = await poll(async () => {
    const m = await snapshot(maya.page, "Maya");
    const a = await snapshot(arjun.page, "Arjun");
    result.checks.captionStatsAtEnd = { maya: m.stats, arjun: a.stats };
    const ok =
      (m.stats?.acceptedFinal ?? 0) >= 1 &&
      (a.stats?.acceptedFinal ?? 0) >= 1 &&
      (m.stats?.receivedBySpeaker?.Arjun?.final ?? 0) >= 1 &&
      (a.stats?.receivedBySpeaker?.Maya?.final ?? 0) >= 1;
    return ok ? true : null;
  }, 90_000, "both finals accepted and received by peer", 1000).then(() => true).catch(() => false);
  result.checks.captionsDelivered = captionOk === true;
  await shot(maya.page, "live-captions-maya.png");

  const endClickedAt = elapsed();
  await maya.page.locator(TOOLBAR).getByRole("button", { name: "End meeting" }).click({ force: true, timeout: 60_000 });
  await poll(async () => (result.meetingsPost.length > 0 ? true : null), 180_000, "meeting POST response", 1000)
    .catch((e) => { result.checks.endPostError = String(e?.message ?? e).slice(0, 300); });
  result.timings.endClickToPostResponseMs = result.meetingsPost.length > 0
    ? Math.max(...result.meetingsPost.map((m) => m.atMs)) - endClickedAt : null;
  await maya.page.waitForTimeout(3000);
  const distinct = [...new Set(result.meetingsPost.map((m) => m.meetingId).filter(Boolean))];
  result.checks.distinctMeetingsPosted = distinct.length;
  result.checks.exactlyOneMeeting = distinct.length === 1;
  await shot(maya.page, "after-end-maya.png");
  // Freeze Maya's render loop (harness-only) so the box can serve Arjun's Ask.
  await maya.page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => {};
  }).catch(() => {});

  const afterEnd = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterEndBeforeDecisions = recordDates(afterEnd.json);
  result.checks.noPrematureDateChange = result.datesAfterEndBeforeDecisions.milestoneDate === ORIGINAL_DATE;

  if (distinct[0]) {
    const meeting = await api("Arjun", `/meetings/${distinct[0]}`);
    const transcript = typeof meeting.json?.transcript === "string" ? meeting.json.transcript : "";
    const lines = transcript.split("\n").filter((l) => l.trim().length > 0);
    const bySpeaker = {};
    for (const line of lines) {
      const name = line.includes(":") ? line.split(":")[0].trim() : "(unattributed)";
      bySpeaker[name] = (bySpeaker[name] ?? 0) + 1;
    }
    const joinedFor = (speaker) => lines
      .filter((l) => l.split(":")[0].trim() === speaker)
      .map((l) => l.slice(l.indexOf(":") + 1)).join(" ");
    result.savedMeeting = {
      meetingId: distinct[0], status: meeting.status, totalLines: lines.length, bySpeaker,
      flags: {
        mayaSuggestedDateSaved: joinedFor("Maya").includes("December 5, 2026"),
        arjunConfirmedDateSaved: joinedFor("Arjun").includes("December 12, 2026"),
      },
    };
  }
  result.checks.savedOneMeetingWithBothQuotes =
    result.savedMeeting?.flags?.mayaSuggestedDateSaved === true &&
    result.savedMeeting?.flags?.arjunConfirmedDateSaved === true;

  // Drawer decisions from rendered cards only.
  await maya.page.getByRole("tab", { name: /^Approvals/ }).click({ force: true, timeout: 120_000 });
  await poll(async () => {
    const cards = await readCards(maya.page).catch(() => []);
    return cards.length >= 1 ? cards : null;
  }, 180_000, "pending proposal cards", 2000).catch((e) => {
    result.checks.drawerPollError = String(e?.message ?? e).slice(0, 300);
  });
  let cards = await readCards(maya.page).catch(() => []);
  result.cards = { beforeDecisions: cards };
  await shot(maya.page, "drawer-before-decisions-maya.png");

  const isSuggestionCard = (c) =>
    (c.kindBadge ?? "").includes("Suggestion") && c.rowsText.includes(SUGGESTED_DATE) && c.evidenceText.includes("Maya");
  const isConfirmedCard = (c) =>
    (c.kindBadge ?? "").includes("Decision") && c.rowsText.includes(CONFIRMED_DATE) && c.evidenceText.includes("Arjun");
  const suggestionCards = cards.filter(isSuggestionCard);
  const confirmedCards = cards.filter(isConfirmedCard);
  result.checks.cardSelectionFromUi = {
    method: "Rendered drawer cards only: kind badge + before/after row date + evidence speaker.",
    suggestionMatches: suggestionCards.length,
    confirmedMatches: confirmedCards.length,
  };
  const suggestion = suggestionCards[0];
  const confirmed = confirmedCards[0];
  let approved = false;
  if (suggestion && confirmed && suggestionCards.length === 1 && confirmedCards.length === 1) {
    await maya.page.locator(`li.pan-change[data-change-id="${suggestion.changeId}"]`)
      .getByRole("button", { name: "Reject" }).click({ force: true, timeout: 60_000 });
    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      return now.length === 1 && now[0].changeId === confirmed.changeId ? now : null;
    }, 120_000, "only confirmed card remains after reject", 2000).catch(() => {});
    cards = await readCards(maya.page).catch(() => []);
    result.cards.afterReject = cards;
    result.checks.suggestionRejectedInUi = cards.length === 1 && cards[0]?.changeId === confirmed.changeId;
    const afterReject = await api("Maya", `/projects/${DEMO_PROJECT_ID}/status`);
    result.datesAfterReject = recordDates(afterReject.json);
    result.checks.rejectAloneMadeNoDateChange = result.datesAfterReject.milestoneDate === ORIGINAL_DATE;
    await shot(maya.page, "drawer-after-reject-maya.png");

    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      const c = now.find((x) => x.changeId === confirmed.changeId);
      return c && c.approveDisabled === false ? c : null;
    }, 60_000, "confirmed card Approve enabled after reject", 1000).catch(() => {});
    result.checks.confirmedApprovableAfterReject =
      (await readCards(maya.page).catch(() => [])).find((x) => x.changeId === confirmed.changeId)?.approveDisabled === false;

    await maya.page.locator(`li.pan-change[data-change-id="${confirmed.changeId}"]`)
      .getByRole("button", { name: "Approve" }).click({ force: true, timeout: 60_000 });
    approved = true;
    await poll(async () => {
      const now = await readCards(maya.page).catch(() => []);
      return now.length === 0 ? true : null;
    }, 120_000, "no pending cards after approve", 2000).catch(() => {});
    await shot(maya.page, "drawer-after-approve-maya.png");
  }
  result.checks.bridgeExtractionOfferedBothCards =
    suggestionCards.length === 1 && confirmedCards.length === 1;

  const afterDecisions = await api("Arjun", `/projects/${DEMO_PROJECT_ID}/status`);
  result.datesAfterDecisions = recordDates(afterDecisions.json);
  result.checks.recordDateAfterDecisions =
    result.datesAfterDecisions.milestoneDate === (approved ? CONFIRMED_DATE : ORIGINAL_DATE);

  // Second user Ask (never-reloaded page).
  await arjun.page.setViewportSize({ width: 1440, height: 810 }).catch(() => {});
  await arjun.page.waitForTimeout(1000);
  const leave = arjun.page.locator(TOOLBAR).getByRole("button", { name: "Leave" });
  if ((await leave.count().catch(() => 0)) > 0) {
    await leave.click({ force: true, timeout: 15_000 }).catch(() => {});
    await arjun.page.waitForTimeout(1500);
  }
  await arjun.page.evaluate((q) => {
    const input = document.querySelector('input[aria-label="Your question"]');
    if (!input) throw new Error("Ask input not found");
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, q); else input.value = q;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, STATUS_QUESTION).catch((e) => { result.checks.askFillError = String(e?.message ?? e).slice(0, 200); });
  await arjun.page.waitForTimeout(500);
  await arjun.page.getByRole("button", { name: "Ask" }).click({ force: true, timeout: 30_000 }).catch(async () => {
    await arjun.page.evaluate(() => {
      [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ask")?.click();
    }).catch(() => {});
  });
  const wanted = approved ? CONFIRMED_DATE : ORIGINAL_DATE;
  let askText = null;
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
    if (a) askText = a;
    return a?.fullText?.includes(wanted) ? a : null;
  }, 240_000, `Arjun ask containing ${wanted}`, 2000).catch((e) => {
    result.checks.askTimeout = String(e?.message ?? e).slice(0, 300);
  });
  result.ask = { question: STATUS_QUESTION, expectedDate: wanted, observed: askText, network: arjunStats.askV2 ?? [] };
  result.checks.askShowsExpectedDate = !!askText?.fullText?.includes(wanted);
  result.checks.askHasCitations = (askText?.sources?.length ?? 0) > 0;
  await shot(arjun.page, "ask-after-arjun.png");

  if (distinct[0]) {
    const outsiderRead = await api("Zed", `/meetings/${distinct[0]}`);
    result.checks.outsiderDeniedMeeting = outsiderRead.status === 404;
    const outsiderEnd = await api("Zed", "/meetings", "POST", {
      zoneId: "project_room", liveEnd: { sessionId: "live:outsider-probe" },
    });
    result.checks.outsiderDeniedEnd = outsiderEnd.status !== 201;
  }

  const core = [
    result.checks.originalMilestoneDate === true,
    result.checks.tokenRequestsBeforeChoice?.maya === 0 && result.checks.tokenRequestsBeforeChoice?.arjun === 0,
    result.checks.realAdmissionLiveKey === true,
    result.checks.transcriptionOnBoth === true,
    result.checks.captionsDelivered === true,
    result.checks.exactlyOneMeeting === true,
    result.checks.savedOneMeetingWithBothQuotes === true,
    result.checks.noPrematureDateChange === true,
    result.checks.bridgeExtractionOfferedBothCards === true,
    result.checks.suggestionRejectedInUi === true,
    result.checks.rejectAloneMadeNoDateChange === true,
    result.checks.confirmedApprovableAfterReject === true,
    result.checks.recordDateAfterDecisions === true,
    result.checks.askShowsExpectedDate === true,
    result.checks.outsiderDeniedMeeting === true,
    result.checks.outsiderDeniedEnd === true,
  ];
  result.checks.corePassCount = core.filter(Boolean).length;
  result.checks.coreTotal = core.length;
  result.classification = core.every(Boolean) ? "preflight-pass-bridge-extraction" : "preflight-partial";
  exitCode = result.classification === "preflight-pass-bridge-extraction" ? 0 : 1;
  log(`classification=${result.classification} core=${result.checks.corePassCount}/${result.checks.coreTotal}`);
} catch (err) {
  result.harnessError = String(err?.stack ?? err).slice(0, 1500);
  result.classification = "harness-error";
  exitCode = 2;
  if (maya?.page) await shot(maya.page, "error-maya.png");
  if (arjun?.page) await shot(arjun.page, "error-arjun.png");
} finally {
  await finalize();
}
process.exit(exitCode);
