/* global process, console, fetch, Buffer, window, document */
// Phase 4A.3 live-end probe (verification only, no product changes):
// two real Chromium clients (Maya, Arjun) against the built product
// server + a disposable migrated Postgres database. Calls use the
// in-page MockRoom (DEV __callsDebug.useMockRoom) against a server with
// generated dummy LiveKit credentials, so token issuance carries the
// real server-issued session id in its metadata claim while no media
// connection or LiveKit spend happens. Captions are synthetic segments
// sent through the real office-room caption transport and collected by
// the real client caption store; end/leave are the real CallPanel
// buttons. Meeting posts are captured by request interception in this
// process only — keys and transcripts never enter the artifact (only
// equality/marker booleans and meeting ids do).
//
// Phases: A concurrent ends (first attempt dispatched to the server and
// committed, response then lost; retry + peer end replay the one
// meeting; the late partial client must not win over the server-buffered
// finals) · B leave-with-peer posts nothing, last-out posts the shared
// session · C independent later meeting, same zone and identical words,
// different key · F the exact Acme fixture text as live captions ends
// with one meeting and one non-empty (4-change) proposal set · G a held
// last-out post lands after the room is reused: the closing snapshot
// still wins over the partial text, and the successor session saves only
// its own words · D project history via Ask V2 after indexing · E server
// restart: saved keys replay from Postgres, while a pre-restart live
// session id is rejected recoverable (409, no meeting created) — the
// in-memory limit now protected by the live-recovery fix. See
// docs/reports/v2/PHASE_4-LIVE-END.md and PHASE_4-LIVE-RECOVERY.md.
//
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_liveend \
//   node scripts/v2-baseline/phase4/live-end/probe.mjs \
//     --server-port 2867 --web-port 2873 --commit <sha> --out <artifact.json>
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, DEFAULT_LOOK, ZONE_ENTRY,
  sleep, loadSdk, loadPostgresFactory, waitHealth, waitPortFree, http,
  parseArgs, scrub, hostInfo,
} from "../recovery/server-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const SERVER_PORT = Number(args["server-port"] ?? 2867);
const WEB_PORT = Number(args["web-port"] ?? 2873);
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "docs/benchmarks/v2/phase4-live-end/probe.json");
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL required (isolated migrated DB; see recovery db-setup.sh)");
  process.exit(2);
}
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;
const WEB_DIR = path.join(root, "apps/web");

const LINE_A1 = "the go-live moves to 22 Nov LIVEEND-A-101";
const LINE_A2 = "confirmed, I will take the webhook LIVEEND-A-202";
const LINE_B =
  "The Acme Payments Integration cutover is blocked on a missing sandbox host LIVEEND-B-317; it stays blocked until that host lands";
const LINE_R = "buffered finals after restart LIVEEND-R-909";
const LINE_G1 = "the boardroom decision is recorded LIVEEND-G-111";
const LINE_G2 = "and the follow-up task is owned by me LIVEEND-G-222";
const LINE_G3 = "a fresh decision for the next meeting LIVEEND-G-333";
// The exact Acme fixture lines (packages/shared demo): sent as captions
// by the named speaker, the assembled transcript extracts the fixture's
// four proposed changes under FixtureLlm.
const ACME_LINES = [
  ["Maya", "Thanks for joining this Acme sync. Quick round: where are we on the Payments Integration?"],
  ["Arjun", "The integration test suite is in progress, should be done next week. But webhook signature validation is blocked: it depends on a vendor fix, and their support just told me it will not land before the 20th."],
  ["Maya", "Then the 15th is gone. The Go-live milestone is still 15 November, which we cannot make any more. Let's move go-live to 22 November."],
  ["Arjun", "Agreed. I'll take over the blocked task so you can focus on the customer side: reassign 'Fix webhook signature validation' to me."],
  ["Maya", "And I will notify Acme of the new date today. To confirm: go-live moves to 22 Nov, Arjun owns the webhook fix, and I own the Acme update."],
];

const startedAt = Date.now();
const steps = [];
const checks = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[live-end] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  checks.push({ name, status, evidence });
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 260)}`);
}

// --- Server (built product, Postgres, V2 on, dummy LiveKit creds) ----------
function spawnLiveServer() {
  const dist = path.join(root, "apps/server/dist/index.js");
  if (!fs.existsSync(dist)) throw new Error(`server build missing: ${dist} (run pnpm --filter @office/server build)`);
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    LANG: "C.UTF-8",
    NODE_ENV: "development",
    AUTH_MODE: "dev",
    PORT: String(SERVER_PORT),
    GIT_COMMIT: COMMIT,
    WS_PING_RELAXED: "1",
    V2_ENABLED: "1",
    DATABASE_URL,
    LIVEKIT_URL: "https://calls.example.test",
    LIVEKIT_API_KEY: `probe-${randomBytes(6).toString("hex")}`,
    LIVEKIT_API_SECRET: randomBytes(32).toString("base64"),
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
let server = null;
async function relaunchServer() {
  await server.stop();
  await waitPortFree(SERVER_PORT);
  server = spawnLiveServer();
  return waitHealth(SERVER_PORT);
}

// --- Vite (product web app) -------------------------------------------------
function viteBin() {
  const direct = path.join(WEB_DIR, "node_modules/vite/bin/vite.js");
  if (fs.existsSync(direct)) return direct;
  const pnpmDir = path.join(root, "node_modules/.pnpm");
  for (const entry of fs.readdirSync(pnpmDir)) {
    if (!entry.startsWith("vite@")) continue;
    const cand = path.join(pnpmDir, entry, "node_modules/vite/bin/vite.js");
    if (fs.existsSync(cand)) return cand;
  }
  throw new Error("vite binary not found (run pnpm install first)");
}
let vite = null;
async function startVite() {
  const bin = viteBin();
  const log = [];
  vite = spawn(process.execPath, [bin, "--port", String(WEB_PORT), "--strictPort", "--host", "127.0.0.1"], {
    cwd: WEB_DIR,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      LANG: "C.UTF-8",
      NODE_ENV: "development",
      VITE_SERVER_URL: SERVER_URL,
      // Without this the panels use the in-memory mock API and no
      // meeting post ever reaches the server (apps/web/src/api/index.ts).
      VITE_API: "http",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  vite.stdout.on("data", (d) => log.push(scrub(String(d).trim())));
  vite.stderr.on("data", (d) => log.push(scrub(String(d).trim())));
  const url = `http://127.0.0.1:${WEB_PORT}/`;
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000) {
    try {
      const res = await fetch(url);
      if (res.ok) return log;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`vite did not serve ${url}; log tail: ${log.slice(-5).join(" | ")}`);
}
async function stopVite() {
  if (!vite || vite.exitCode !== null) return;
  vite.kill("SIGTERM");
  await sleep(800);
  if (vite.exitCode === null) vite.kill("SIGKILL");
  vite = null;
}

function loadChromium() {
  const reqTest = createRequire(createRequire(path.join(root, "package.json")).resolve("@playwright/test/package.json"));
  const core = reqTest("playwright-core");
  if (!core?.chromium?.launch) throw new Error("playwright-core chromium.launch unavailable");
  return core.chromium;
}

const artifact = {
  kind: "phase4-live-end",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  host: hostInfo(),
  mode: "real Chromium product pages + built server + disposable Postgres; MockRoom media (no LiveKit spend), synthetic captions over the real office-room transport, FixtureLlm extraction (0 proposals for arbitrary transcripts)",
  steps,
  checks,
};

let browser = null;
let sql = null;
const pages = new Map();
async function failFinish(err) {
  artifact.fatal = scrub(err instanceof Error ? err.message : String(err)).slice(0, 500);
  if (server) artifact.serverLogTail = server.log.slice(-30);
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.error(`[live-end] FATAL: ${artifact.fatal} -> ${OUT}`);
  try { await browser?.close(); } catch { /* ignore */ }
  await stopVite().catch(() => undefined);
  if (server) await server.stop().catch(() => undefined);
  if (sql) await sql.end().catch(() => undefined);
  process.exit(2);
}

async function waitFor(page, fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await page.evaluate(fn).catch(() => undefined);
    if (v) return v;
    await sleep(400);
  }
  throw new Error(`timeout waiting for ${label} (${timeoutMs}ms)`);
}

// Per-client captured POST /meetings attempts (in memory only).
const abortNext = new Map();
const abortAfterCommit = new Map();
const holdGates = new Map();
function wireCapture(page, name) {
  const rec = { posts: [], responses: [] };
  page.route("**/meetings", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") {
      await route.continue();
      return;
    }
    let body = null;
    try { body = JSON.parse(req.postData() ?? "{}"); } catch { body = null; }
    const post = {
      from: name,
      zoneId: body?.zoneId ?? null,
      key: typeof body?.idempotencyKey === "string" ? body.idempotencyKey : null,
      transcript: typeof body?.transcript === "string" ? body.transcript : null,
    };
    rec.posts.push(post);
    const gate = holdGates.get(name);
    if (gate) {
      holdGates.delete(name);
      post.held = true;
      await gate;
    }
    if (abortAfterCommit.get(name)) {
      // Dispatch for real (the server commits), then lose the response.
      abortAfterCommit.set(name, false);
      const resp = await route.fetch();
      post.committedStatus = resp.status();
      try {
        const json = await resp.json();
        post.committedMeetingId = typeof json?.meetingId === "string" ? json.meetingId : null;
      } catch { post.committedMeetingId = null; }
      post.abortedAfterCommit = true;
      await route.abort("failed");
      return;
    }
    if (abortNext.get(name)) {
      abortNext.set(name, false);
      post.aborted = true;
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  page.on("response", async (res) => {
    if (res.url() !== `${SERVER_URL}/meetings` || res.request().method() !== "POST") return;
    let meetingId = null;
    let proposalIds = null;
    try {
      const json = await res.json();
      meetingId = typeof json?.meetingId === "string" ? json.meetingId : null;
      proposalIds = Array.isArray(json?.proposedChanges)
        ? json.proposedChanges.map((c) => String(c?.id ?? ""))
        : null;
    } catch { /* aborted/error bodies */ }
    rec.responses.push({ status: res.status(), meetingId, proposalIds });
  });
  return rec;
}

async function loadClient(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[pageerror:${name}] ${scrub(e.message).slice(0, 200)}`));
  const rec = wireCapture(page, name);
  await page.goto(`http://127.0.0.1:${WEB_PORT}/?name=${name}&noao&noshadow`, { timeout: 180_000 });
  // Native 1s polling (the e2e helpers' pattern): tight CDP evaluate loops
  // starve the software-rendered page's join path (measured in this probe).
  await page.waitForFunction(
    () => window.__officeNet?.status?.() === "online",
    null,
    { timeout: 300_000, polling: 1000 },
  );
  // Freeze rendering (e2e pattern): the logic under test is socket/state
  // driven, and the second software-rendered page then loads at full speed.
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => undefined;
  });
  await waitFor(page, () => Boolean(window.__callsDebug), 60_000, `${name} __callsDebug`);
  await page.evaluate(() => window.__callsDebug.useMockRoom());
  const client = { name, page, rec, ctx };
  pages.set(name, client);
  return client;
}

const callState = (page) => page.evaluate(() => window.__callsDebug?.state?.() ?? null);

async function teleportLive(client, zoneId) {
  await waitFor(client.page, () => Boolean(window.__officeDebug?.teleport), 60_000, `${client.name} __officeDebug`);
  const entry = ZONE_ENTRY[zoneId];
  await client.page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), entry);
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    const s = await callState(client.page).catch(() => null);
    if (s?.phase === "live" && s.zoneId === zoneId) return s;
    await sleep(400);
  }
  throw new Error(`${client.name} did not go live in ${zoneId}`);
}

async function sendCaption(client, text) {
  await client.page.evaluate(async (t) => {
    const m = await import("/src/net/connection.ts");
    m.netSend.caption(t, true);
  }, text);
}

async function waitCaptions(client, needles, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    const text = await client.page.evaluate(
      () => document.querySelector('[aria-label="Live captions"]')?.textContent ?? "",
    ).catch(() => "");
    if (needles.every((n) => text.includes(n))) return;
    await sleep(400);
  }
  throw new Error(`${client.name} captions did not include ${label}`);
}

async function partialLocal(client, speaker, text) {
  await client.page.evaluate(async ({ speaker: sp, text: tx }) => {
    const m = await import("/src/calls/captions/store.ts");
    m.clearCaptions();
    m.useCaptions.getState().pushCaption({ name: sp, text: tx, final: true, ts: 99 });
  }, { speaker, text });
}

const endButton = (page) =>
  page.locator('[aria-label="Call controls"]').getByRole("button", { name: "End meeting", exact: true });
const leaveButton = (page) =>
  page.locator('[aria-label="Call controls"]').getByRole("button", { name: "Leave", exact: true });

async function waitPosts(rec, count, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    if (rec.posts.length >= count) return;
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${label} (posts=${rec.posts.length}, want ${count})`);
}

async function savedMeeting(id) {
  const res = await http(SERVER_PORT, "GET", `/meetings/${id}`, { user: "Maya" });
  return res;
}
function transcriptEvidence(json, markers) {
  const text = typeof json?.transcript === "string" ? json.transcript : "";
  return {
    zoneId: json?.zoneId ?? null,
    lineCount: text ? text.split("\n").length : 0,
    markersPresent: Object.fromEntries(markers.map((m) => [m, text.includes(m)])),
    speakerPrefixedLines: text
      ? text.split("\n").every((l) => /^[A-Z][A-Za-z]*: /.test(l))
      : false,
  };
}
function allSameKey(posts) {
  const keys = posts.map((p) => p.key);
  return keys.every((k) => typeof k === "string" && k.length > 0) &&
    keys.every((k) => k === keys[0]);
}

try {
  server = spawnLiveServer();
  const health = await waitHealth(SERVER_PORT);
  check("server_health_calls_on_fixture", health.calls === "on" && health.llm === "fixture" ? "pass" : "fail", { health });

  await startVite();
  const chromium = loadChromium();
  browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });

  // ---- Phase A: concurrent ends, lost-response retry, partial client ----
  let done = step("phase_a_load_and_join");
  const mayaA = await loadClient(browser, "Maya");
  const arjunA = await loadClient(browser, "Arjun");
  await teleportLive(mayaA, "acme_room");
  await teleportLive(arjunA, "acme_room");
  done({ ok: true });

  done = step("phase_a_captions");
  await sendCaption(mayaA, LINE_A1);
  await sendCaption(arjunA, LINE_A2);
  await waitCaptions(mayaA, ["LIVEEND-A-101", "LIVEEND-A-202"], "both lines");
  await waitCaptions(arjunA, ["LIVEEND-A-101", "LIVEEND-A-202"], "both lines");
  // Arjun rejoins/reconnects having missed Maya's line locally: his
  // client holds only his own final when he ends.
  await partialLocal(arjunA, "Arjun", LINE_A2);
  done({ ok: true });

  done = step("phase_a_retry_then_concurrent_end");
  // First attempt reaches the server and commits (201); only the
  // response is lost. The retry must replay that same meeting.
  abortAfterCommit.set("Maya", true);
  await endButton(mayaA.page).click({ timeout: 30_000 });
  await waitPosts(mayaA.rec, 1, "maya committed-then-lost attempt");
  const tNotice = Date.now();
  while (Date.now() - tNotice < 30_000) {
    const s = await callState(mayaA.page).catch(() => null);
    if (s?.phase === "live" && s.notice === "Could not post the transcript.") break;
    await sleep(300);
  }
  const mayaAfterAbort = await callState(mayaA.page).catch(() => null);
  const committedPost = mayaA.rec.posts[0];
  check("lost_response_after_commit_keeps_call_and_session",
    mayaAfterAbort?.phase === "live" && mayaAfterAbort?.notice === "Could not post the transcript." &&
    committedPost?.committedStatus === 201 && Boolean(committedPost?.committedMeetingId) ? "pass" : "fail",
    { phase: mayaAfterAbort?.phase ?? null, notice: mayaAfterAbort?.notice ?? null,
      committedStatus: committedPost?.committedStatus ?? null,
      committedMeetingIdPresent: Boolean(committedPost?.committedMeetingId) });

  await Promise.all([
    endButton(mayaA.page).click({ timeout: 30_000 }),
    endButton(arjunA.page).click({ timeout: 30_000 }),
  ]);
  await waitPosts(mayaA.rec, 2, "maya retry");
  await waitPosts(arjunA.rec, 1, "arjun end");
  const tResp = Date.now();
  while (Date.now() - tResp < 60_000) {
    if (mayaA.rec.responses.length + arjunA.rec.responses.length >= 2) break;
    await sleep(300);
  }
  const postsA = [...mayaA.rec.posts, ...arjunA.rec.posts];
  const responsesA = [...mayaA.rec.responses, ...arjunA.rec.responses];
  const statusesA = responsesA.map((r) => r.status).sort();
  const meetingIdsA = [...new Set([
    ...responsesA.map((r) => r.meetingId),
    committedPost?.committedMeetingId ?? null,
  ].filter(Boolean))];
  check("concurrent_end_same_key_all_attempts", allSameKey(postsA) ? "pass" : "fail",
    { attempts: postsA.map((p) => ({ from: p.from, zoneId: p.zoneId, keyPresent: Boolean(p.key), abortedAfterCommit: Boolean(p.abortedAfterCommit) })), allKeysEqual: allSameKey(postsA) });
  check("lost_after_commit_retry_and_peer_replay_exactly_one_meeting",
    JSON.stringify(statusesA) === JSON.stringify([200, 200]) && meetingIdsA.length === 1 &&
    committedPost?.committedStatus === 201 ? "pass" : "fail",
    { visibleStatuses: statusesA, committedStatus: committedPost?.committedStatus ?? null, distinctMeetingIds: meetingIdsA });
  const meetingAId = meetingIdsA[0] ?? null;
  if (meetingAId) {
    const got = await savedMeeting(meetingAId);
    const ev = transcriptEvidence(got.json, ["LIVEEND-A-101", "LIVEEND-A-202"]);
    check("complete_server_finals_win_over_partial_client",
      got.status === 200 && ev.lineCount === 2 && ev.markersPresent["LIVEEND-A-101"] && ev.markersPresent["LIVEEND-A-202"] && ev.speakerPrefixedLines ? "pass" : "fail",
      { status: got.status, ...ev });
    const pending = await http(SERVER_PORT, "GET", `/proposed-changes?meetingId=${meetingAId}`, { user: "Maya" });
    check("proposal_set_single_count", (pending.json?.changes?.length ?? -1) === 0 ? "pass" : "observed",
      { note: "FixtureLlm extracts 0 proposals for arbitrary transcripts; exactly-one is proven by the single meeting id above and the POST statuses.", pendingChanges: pending.json?.changes?.length ?? null });
  }
  const keyA = postsA[0]?.key ?? null;
  done({ ok: meetingAId !== null });

  // ---- Phase B: leave (with peer) posts nothing; last-out posts --------
  done = step("phase_b_leave_vs_last_out");
  await teleportLive(mayaA, "project_room");
  await teleportLive(arjunA, "project_room");
  await sendCaption(mayaA, LINE_B);
  await waitCaptions(mayaA, ["LIVEEND-B-317"], "blocked line");
  await waitCaptions(arjunA, ["LIVEEND-B-317"], "blocked line");
  await mayaA.page.evaluate(() => window.__callsDebug.addPeer("user-arjun", "Arjun", {}));
  const postsBeforeLeave = mayaA.rec.posts.length + arjunA.rec.posts.length;
  await leaveButton(mayaA.page).click({ timeout: 30_000 });
  await sleep(2000);
  const postsAfterLeave = mayaA.rec.posts.length + arjunA.rec.posts.length;
  const mayaState = await callState(mayaA.page).catch(() => null);
  check("leave_with_peer_posts_nothing",
    postsAfterLeave === postsBeforeLeave && mayaState?.phase === "idle" ? "pass" : "fail",
    { postsBefore: postsBeforeLeave, postsAfter: postsAfterLeave, mayaPhase: mayaState?.phase ?? null });
  await leaveButton(arjunA.page).click({ timeout: 30_000 });
  await waitPosts(arjunA.rec, 2, "arjun last-out post");
  const tB = Date.now();
  while (Date.now() - tB < 60_000) {
    if (arjunA.rec.responses.length >= 2) break;
    await sleep(300);
  }
  const lastOutPost = arjunA.rec.posts.at(-1);
  const lastOutResponse = arjunA.rec.responses.at(-1);
  const meetingBId = lastOutResponse?.meetingId ?? null;
  check("last_person_out_posts_shared_session",
    lastOutResponse?.status === 201 && lastOutPost?.key && lastOutPost.key !== keyA ? "pass" : "fail",
    { status: lastOutResponse?.status ?? null, keyPresent: Boolean(lastOutPost?.key), keyDiffersFromPhaseA: lastOutPost?.key !== keyA });
  if (meetingBId) {
    const got = await savedMeeting(meetingBId);
    const ev = transcriptEvidence(got.json, ["LIVEEND-B-317"]);
    check("last_out_saved_source_fidelity",
      got.status === 200 && ev.lineCount === 1 && ev.markersPresent["LIVEEND-B-317"] && ev.speakerPrefixedLines ? "pass" : "fail",
      { status: got.status, ...ev });
  }
  done({ ok: meetingBId !== null });

  // ---- Phase C: independent later meeting, same zone, identical words --
  done = step("phase_c_independent_same_zone");
  await teleportLive(mayaA, "acme_room");
  await teleportLive(arjunA, "acme_room");
  await sendCaption(mayaA, LINE_A1);
  await sendCaption(arjunA, LINE_A2);
  await waitCaptions(mayaA, ["LIVEEND-A-101", "LIVEEND-A-202"], "both lines again");
  await waitCaptions(arjunA, ["LIVEEND-A-101", "LIVEEND-A-202"], "both lines again");
  const cStartM = mayaA.rec.posts.length;
  const cStartA = arjunA.rec.posts.length;
  const cRespStartM = mayaA.rec.responses.length;
  const cRespStartA = arjunA.rec.responses.length;
  await Promise.all([
    endButton(mayaA.page).click({ timeout: 30_000 }),
    endButton(arjunA.page).click({ timeout: 30_000 }),
  ]);
  await waitPosts(mayaA.rec, cStartM + 1, "maya phase C end");
  await waitPosts(arjunA.rec, cStartA + 1, "arjun phase C end");
  const tC = Date.now();
  while (Date.now() - tC < 60_000) {
    if (mayaA.rec.responses.length - cRespStartM + (arjunA.rec.responses.length - cRespStartA) >= 2) break;
    await sleep(300);
  }
  const postsC = [...mayaA.rec.posts.slice(cStartM), ...arjunA.rec.posts.slice(cStartA)];
  const responsesC = [
    ...mayaA.rec.responses.slice(cRespStartM),
    ...arjunA.rec.responses.slice(cRespStartA),
  ];
  const meetingIdsC = [...new Set(responsesC.map((r) => r.meetingId).filter(Boolean))];
  const meetingCId = meetingIdsC[0] ?? null;
  const keyC = postsC[0]?.key ?? null;
  check("independent_meeting_new_key_one_meeting",
    allSameKey(postsC) && keyC !== keyA && meetingIdsC.length === 1 && meetingCId !== meetingAId &&
    JSON.stringify(responsesC.map((r) => r.status).sort()) === JSON.stringify([200, 201]) ? "pass" : "fail",
    { allKeysEqualWithinC: allSameKey(postsC), keyDiffersFromPhaseA: keyC !== keyA, statuses: responsesC.map((r) => r.status).sort(), distinctMeetingIds: meetingIdsC });
  if (meetingCId) {
    const got = await savedMeeting(meetingCId);
    const ev = transcriptEvidence(got.json, ["LIVEEND-A-101", "LIVEEND-A-202"]);
    check("independent_meeting_saved_identical_words",
      got.status === 200 && ev.lineCount === 2 && ev.markersPresent["LIVEEND-A-101"] ? "pass" : "fail",
      { status: got.status, ...ev });
  }
  done({ ok: meetingCId !== null });

  // ---- Phase F: non-empty proposal set, exactly once ---------------------
  done = step("phase_f_acme_live_captions");
  await teleportLive(mayaA, "meeting_b");
  await teleportLive(arjunA, "meeting_b");
  for (const [who, text] of ACME_LINES) {
    await sendCaption(who === "Maya" ? mayaA : arjunA, text);
    await sleep(250);
  }
  await waitCaptions(mayaA, ["22 November", "vendor fix"], "acme lines");
  await waitCaptions(arjunA, ["22 November", "vendor fix"], "acme lines");
  const fStartM = mayaA.rec.posts.length;
  const fStartA = arjunA.rec.posts.length;
  const fRespM = mayaA.rec.responses.length;
  const fRespA = arjunA.rec.responses.length;
  await Promise.all([
    endButton(mayaA.page).click({ timeout: 30_000 }),
    endButton(arjunA.page).click({ timeout: 30_000 }),
  ]);
  await waitPosts(mayaA.rec, fStartM + 1, "maya phase F end");
  await waitPosts(arjunA.rec, fStartA + 1, "arjun phase F end");
  const tF = Date.now();
  while (Date.now() - tF < 60_000) {
    if (mayaA.rec.responses.length - fRespM + (arjunA.rec.responses.length - fRespA) >= 2) break;
    await sleep(300);
  }
  const postsF = [...mayaA.rec.posts.slice(fStartM), ...arjunA.rec.posts.slice(fStartA)];
  const responsesF = [...mayaA.rec.responses.slice(fRespM), ...arjunA.rec.responses.slice(fRespA)];
  const meetingIdsF = [...new Set(responsesF.map((r) => r.meetingId).filter(Boolean))];
  const meetingFId = meetingIdsF[0] ?? null;
  const proposalSetsF = responsesF.map((r) => [...(r.proposalIds ?? [])].sort());
  const sameProposalSet =
    proposalSetsF.length === 2 &&
    JSON.stringify(proposalSetsF[0]) === JSON.stringify(proposalSetsF[1]) &&
    (proposalSetsF[0]?.length ?? 0) === 4;
  check("acme_live_end_one_meeting_four_proposals",
    allSameKey(postsF) && meetingIdsF.length === 1 && sameProposalSet &&
    JSON.stringify(responsesF.map((r) => r.status).sort()) === JSON.stringify([200, 201]) ? "pass" : "fail",
    { allKeysEqual: allSameKey(postsF), statuses: responsesF.map((r) => r.status).sort(),
      distinctMeetingIds: meetingIdsF, proposalCounts: responsesF.map((r) => r.proposalIds?.length ?? null),
      sameProposalSet });
  if (meetingFId) {
    const pendingF = await http(SERVER_PORT, "GET", `/proposed-changes?meetingId=${meetingFId}`, { user: "Maya" });
    const gotF = await savedMeeting(meetingFId);
    const evF = transcriptEvidence(gotF.json, ["22 November", "vendor fix"]);
    check("acme_live_end_saved_source_and_proposal_count",
      (pendingF.json?.changes?.length ?? -1) === 4 && evF.lineCount === 5 ? "pass" : "fail",
      { pendingChanges: pendingF.json?.changes?.length ?? null, ...evF });
  }
  done({ ok: meetingFId !== null });

  // ---- Phase G: held last-out post lands after room reuse ----------------
  done = step("phase_g_held_post_room_reuse");
  await teleportLive(mayaA, "boardroom");
  await teleportLive(arjunA, "boardroom");
  await sendCaption(mayaA, LINE_G1);
  await sendCaption(arjunA, LINE_G2);
  await waitCaptions(mayaA, ["LIVEEND-G-111", "LIVEEND-G-222"], "boardroom lines");
  await waitCaptions(arjunA, ["LIVEEND-G-111", "LIVEEND-G-222"], "boardroom lines");
  await mayaA.page.evaluate(() => window.__callsDebug.addPeer("user-arjun", "Arjun", {}));
  await arjunA.page.evaluate(() => window.__callsDebug.addPeer("user-maya", "Maya", {}));
  let releaseGate = () => undefined;
  holdGates.set("Arjun", new Promise((resolve) => { releaseGate = resolve; }));
  const gStartA = arjunA.rec.posts.length;
  const gRespStartA = arjunA.rec.responses.length;
  // Maya walks out with a peer present (no post), then Arjun removes his
  // fake peer and walks out: his last-out post fires and is held.
  await mayaA.page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), ZONE_ENTRY.acme_room);
  await sleep(1500);
  await arjunA.page.evaluate(() => window.__callsDebug.removePeer("user-maya"));
  await arjunA.page.evaluate((pt) => window.__officeDebug.teleport(pt.x, pt.z), ZONE_ENTRY.acme_room);
  await waitPosts(arjunA.rec, gStartA + 1, "arjun held last-out post");
  const heldPost = arjunA.rec.posts.at(-1);
  const keyG1 = heldPost?.key ?? null;
  // The room is reused (new session minted for Maya) while the post is held.
  await teleportLive(mayaA, "boardroom");
  releaseGate();
  const tG = Date.now();
  while (Date.now() - tG < 60_000) {
    if (arjunA.rec.responses.length > gRespStartA) break;
    await sleep(300);
  }
  const g1Response = arjunA.rec.responses.at(-1);
  const meetingG1Id = g1Response?.meetingId ?? null;
  if (meetingG1Id) {
    const got = await savedMeeting(meetingG1Id);
    const ev = transcriptEvidence(got.json, ["LIVEEND-G-111", "LIVEEND-G-222"]);
    check("closing_snapshot_survives_room_reuse",
      heldPost?.held === true && g1Response?.status === 201 && ev.lineCount === 2 &&
      ev.markersPresent["LIVEEND-G-111"] && ev.markersPresent["LIVEEND-G-222"] ? "pass" : "fail",
      { held: Boolean(heldPost?.held), status: g1Response?.status ?? null, ...ev });
  } else {
    check("closing_snapshot_survives_room_reuse", "fail", { held: Boolean(heldPost?.held), noMeetingId: true });
  }
  // Maya's successor session saves only its own fresh words.
  await sendCaption(mayaA, LINE_G3);
  await waitCaptions(mayaA, ["LIVEEND-G-333"], "fresh line");
  const gStartM = mayaA.rec.posts.length;
  const gRespStartM = mayaA.rec.responses.length;
  await endButton(mayaA.page).click({ timeout: 30_000 });
  await waitPosts(mayaA.rec, gStartM + 1, "maya successor end");
  const tG2 = Date.now();
  while (Date.now() - tG2 < 60_000) {
    if (mayaA.rec.responses.length > gRespStartM) break;
    await sleep(300);
  }
  const g2Post = mayaA.rec.posts.at(-1);
  const g2Response = mayaA.rec.responses.at(-1);
  const meetingG2Id = g2Response?.meetingId ?? null;
  if (meetingG2Id) {
    const got = await savedMeeting(meetingG2Id);
    const ev = transcriptEvidence(got.json, ["LIVEEND-G-333", "LIVEEND-G-111"]);
    check("successor_session_saves_only_its_own_words",
      g2Response?.status === 201 && g2Post?.key !== keyG1 && ev.lineCount === 1 &&
      ev.markersPresent["LIVEEND-G-333"] && !ev.markersPresent["LIVEEND-G-111"] &&
      meetingG2Id !== meetingG1Id ? "pass" : "fail",
      { status: g2Response?.status ?? null, keyDiffersFromHeld: g2Post?.key !== keyG1, ...ev });
  } else {
    check("successor_session_saves_only_its_own_words", "fail", { noMeetingId: true });
  }
  done({ ok: meetingG1Id !== null && meetingG2Id !== null });

  // A never-saved session id minted after phase G closes (pre-restart).
  const tokenRes = await http(SERVER_PORT, "POST", "/calls/token", { user: "Maya", body: { zoneId: "boardroom" } });
  let nextSessionKey = null;
  try {
    const payload = JSON.parse(Buffer.from(tokenRes.json.token.split(".")[1], "base64url").toString("utf8"));
    nextSessionKey = typeof payload.metadata === "string" ? payload.metadata : null;
  } catch { nextSessionKey = null; }
  check("pre_restart_token_carries_next_session", tokenRes.status === 200 && Boolean(nextSessionKey) && nextSessionKey !== keyG1 ? "pass" : "fail",
    { status: tokenRes.status, metadataPresent: Boolean(nextSessionKey), differsFromSavedKeyG: nextSessionKey !== keyG1 });

  // ---- Phase D: indexing + project history (Ask V2 as second user) -----
  done = step("phase_d_indexing_and_history");
  const postgres = loadPostgresFactory(root);
  sql = postgres(DATABASE_URL, { max: 2 });
  let indexed = false;
  const tIdx = Date.now();
  while (Date.now() - tIdx < 90_000) {
    const rows = await sql`SELECT status FROM indexing_jobs WHERE workspace_id = ${WORKSPACE_ID} AND source_type = 'meeting' AND source_id = ${meetingBId}`;
    if (rows.length > 0 && rows[0].status === "done") { indexed = true; break; }
    await sleep(1000);
  }
  check("phase_b_meeting_indexed", indexed ? "pass" : "fail", { meetingId: meetingBId });
  const ask = await http(SERVER_PORT, "POST", "/ask/v2", {
    user: "Arjun",
    body: { question: "Why is the Acme Payments Integration blocked?" },
  });
  const refs = (ask.json?.claims ?? []).flatMap((c) => c.evidence ?? []);
  const hitB = refs.filter((r) => r.sourceId === meetingBId);
  check("ask_v2_second_user_retrieves_linked_meeting",
    ask.status === 200 && hitB.some((r) => String(r.excerpt ?? "").includes("LIVEEND-B-317")) ? "pass" : "fail",
    { status: ask.status, kind: ask.json?.kind ?? null, citedPhaseB: hitB.length > 0, excerptHasMarker: hitB.some((r) => String(r.excerpt ?? "").includes("LIVEEND-B-317")) });
  const zoe = await http(SERVER_PORT, "POST", "/ask/v2", {
    user: "Zoe",
    body: { question: "Why is the Acme Payments Integration blocked?" },
  });
  const zoeBody = JSON.stringify(zoe.json ?? {});
  check("ask_v2_non_member_no_leak",
    zoeBody.includes("LIVEEND-B-317") === false && (zoe.status !== 200 || zoe.json?.kind === "abstained") ? "pass" : "fail",
    { status: zoe.status, kind: zoe.json?.kind ?? null, markerLeaked: zoeBody.includes("LIVEEND-B-317") });
  const meetingCount = await sql`SELECT count(*)::int AS n FROM meetings WHERE workspace_id = ${WORKSPACE_ID}`;
  check("db_meeting_count_exactly_six_live_meetings", meetingCount[0].n === 6 ? "pass" : "fail",
    { meetings: meetingCount[0].n, expected: 6, phaseA: meetingAId, phaseB: meetingBId, phaseC: meetingCId, phaseF: meetingFId, phaseG1: meetingG1Id, phaseG2: meetingG2Id });
  artifact.phaseMeetings = { a: meetingAId, b: meetingBId, c: meetingCId, f: meetingFId, g1: meetingG1Id, g2: meetingG2Id };
  done({ ok: indexed });

  // ---- Phase E: restart limits ------------------------------------------
  await browser.close();
  browser = null;
  done = step("phase_e_restart_limits");
  const health2 = await relaunchServer();
  check("restart_health", health2.calls === "on" ? "pass" : "fail", { health: health2 });
  const replayC = await http(SERVER_PORT, "POST", "/meetings", {
    user: "Maya",
    body: { zoneId: "acme_room", transcript: "Arjun: partial after restart", idempotencyKey: keyC },
  });
  check("saved_key_replays_after_restart_from_postgres",
    replayC.status === 200 && replayC.json?.meetingId === meetingCId ? "pass" : "fail",
    { status: replayC.status, sameMeeting: replayC.json?.meetingId === meetingCId });

  // A real SDK client buffers finals in the restarted server, then posts
  // with the forgotten pre-restart live session id: the live-recovery
  // fix must reject it recoverable — no meeting created from the
  // client's copy, and none from the new session's buffered finals.
  const { Client } = loadSdk(root);
  const sdkClient = new Client(SERVER_URL);
  sdkClient.auth.token = "dev:Maya";
  const room = await sdkClient.joinOrCreate("office", {
    protocol: PROTOCOL_VERSION, workspaceId: WORKSPACE_ID, displayName: "Maya", look: DEFAULT_LOOK,
  });
  room.reconnection.enabled = false;
  room.onMessage("caption", () => undefined);
  room.onMessage("error", () => undefined);
  room.onMessage("records_changed", () => undefined);
  room.onMessage("zone_event", () => undefined);
  room.onMessage("chat", () => undefined);
  room.onMessage("chat_history", () => undefined);
  room.onMessage("meeting_invite", () => undefined);
  const entry = ZONE_ENTRY.boardroom;
  room.send("teleport_admin", { x: entry.x, z: entry.z });
  await sleep(2500);
  room.send("caption_send", { text: LINE_R, final: true, ts: 4242 });
  await sleep(1500);
  const stale = await http(SERVER_PORT, "POST", "/meetings", {
    user: "Maya",
    body: { zoneId: "boardroom", transcript: "Maya: client words after restart", idempotencyKey: nextSessionKey },
  });
  const staleCount = await sql`SELECT count(*)::int AS n FROM meetings WHERE workspace_id = ${WORKSPACE_ID}`;
  check("pre_restart_unknown_live_key_rejected_recoverable",
    stale.status === 409 && stale.json?.error === "live_session_expired" &&
    !stale.json?.meetingId && staleCount[0].n === 6 ? "pass" : "fail",
    { status: stale.status, error: stale.json?.error ?? null, meetingIdPresent: Boolean(stale.json?.meetingId), dbMeetings: staleCount[0].n, note: "In-memory registry/buffer were lost with the old process; the persisted key replay above still works, and the unsaved pre-restart live key now rejects recoverable instead of saving the client's copy." });
  try { await room.leave(); } catch { /* gone */ }
  done({ ok: replayC.status === 200 });

  // ---- Summary ------------------------------------------------------------
  const fails = checks.filter((c) => c.status === "fail");
  artifact.verdict = {
    pass: checks.filter((c) => c.status === "pass").length,
    fail: fails.length,
    observed: checks.filter((c) => c.status === "observed").length,
    totalMs: Date.now() - startedAt,
  };
  artifact.serverLogTail = server.log.slice(-30);
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.log(`[live-end] verdict=${JSON.stringify(artifact.verdict)} -> ${OUT}`);
  await server.stop();
  await stopVite();
  if (sql) await sql.end().catch(() => undefined);
  process.exit(fails.length > 0 ? 3 : 0);
} catch (err) {
  await failFinish(err);
}
