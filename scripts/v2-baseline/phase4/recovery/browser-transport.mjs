// Phase 4A.3 lightweight browser transport check (verification only):
// two REAL Chromium contexts load a minimal harness page served by the
// product's own Vite dev pipeline (so @colyseus/sdk resolves/bundles
// exactly as the web app bundles it — the harness entry is a transient
// file written into the disposable sandbox checkout's apps/web and
// removed on exit; nothing product-owned is modified or committed).
// apps/web is byte-unchanged by the 4A.2 wire change (verified with
// `git diff afeef8e..33908ad -- apps/web`), so this SDK is the
// pre-change browser SDK, exercised against the NEW server build
// (float32 schema). No 3D scene is rendered: transport/schema/
// reconnect behaviour is isolated from the SwiftShader renderer (the
// original multiplayer.spec is attempted separately, once).
//
// Exercises: differing identities, reflected-schema decode (values
// bit-compared through Math.fround), movement + ack (lastSeq) and peer
// displacement, drop + resume inside RECONNECT_SECONDS, expired
// reconnect -> fresh join, server restart -> fresh rejoin.
//
//   node scripts/v2-baseline/phase4/recovery/browser-transport.mjs \
//     --port 2768 --commit 924f799 --out <artifact.json>
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, RECONNECT_SECONDS,
  sleep, spawnServer, waitHealth, waitPortFree, hostInfo,
  parseArgs, scrub,
} from "./server-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port ?? 2768);
const HARNESS_PORT = PORT + 100;
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "artifacts/phase4-recovery/browser-transport.json");
const SERVER_URL = `http://127.0.0.1:${PORT}`;
const WEB_DIR = path.join(root, "apps/web");
const HARNESS_HTML = path.join(WEB_DIR, "phase4a3-harness.html");
const HARNESS_TS = path.join(WEB_DIR, "phase4a3-harness.ts");

const startedAt = Date.now();
const steps = [];
const checks = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[browser] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  checks.push({ name, status, evidence });
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 240)}`);
}

// --- Harness entry (transient; written into apps/web of the disposable
// sandbox checkout and removed on exit — refuses to overwrite). The page
// speaks the product protocol exactly like apps/web/src/net/connection.ts:
// token dev:<name>, joinOrCreate("office", {protocol, workspaceId,
// displayName, look}), reconnection disabled (product drives its own loop).
const HARNESS_ENTRY = `
import { Client } from "@colyseus/sdk";
const q = new URLSearchParams(location.search);
const serverUrl = q.get("server") || "http://127.0.0.1:2567";
const name = q.get("name") || "Alice";
const height = Number(q.get("height") || "1.68");
const top = q.get("top") || "#f2f2ef";
const w = window as unknown as Record<string, unknown>;
w.__probe = { ready: false, error: null, name, height, patches: 0, players: {} as Record<string, unknown>, npcs: 0, selfId: null as string | null, sessionHistory: [] as string[] };
w.__seq = 0; w.__moveTimer = null; w.__sent = 0; w.__acked = 0;
function snapPlayer(p: Record<string, any>) {
  return { id: p.id, userId: p.userId, name: p.name, x: p.x, z: p.z, facing: p.facing, speed: p.speed,
    pose: p.pose, lastSeq: p.lastSeq, zoneId: p.zoneId || null, height: p.look ? p.look.height : null, top: p.look ? p.look.top : null };
}
function attach(room: any) {
  w.__room = room;
  const P = w.__probe as any;
  P.selfId = room.sessionId;
  P.sessionHistory.push(room.sessionId);
  if (room.reconnection) room.reconnection.enabled = false;
  room.onMessage("zone_event", () => {});
  room.onMessage("error", () => {});
  room.onMessage("records_changed", () => {});
  room.onStateChange((state: any) => {
    P.patches += 1;
    try {
      P.npcs = state.npcs ? state.npcs.size : 0;
      const next: Record<string, unknown> = {};
      state.players.forEach((p: any, id: string) => { next[id] = snapPlayer(p); });
      P.players = next;
      const me = next[room.sessionId] as any;
      if (me && typeof me.lastSeq === "number" && me.lastSeq > (w.__acked as number)) w.__acked = me.lastSeq;
    } catch (e) { P.error = String(e); }
  });
}
async function freshJoin() {
  const client = new Client(serverUrl);
  client.auth.token = "dev:" + name;
  w.__client = client;
  const room = await client.joinOrCreate("office", {
    protocol: ${PROTOCOL_VERSION}, workspaceId: "${WORKSPACE_ID}", displayName: name,
    look: { body: "casual", top, accent: "#f2f2ef", bottom: "#34495e", shoes: "#24262a", height },
  });
  attach(room);
  return room.sessionId;
}
w.__freshJoin = freshJoin;
w.__moveFor = (ms: number, dx: number, dz: number) => {
  if (w.__moveTimer) clearInterval(w.__moveTimer as never);
  const t0 = Date.now();
  w.__moveTimer = setInterval(() => {
    w.__seq = (w.__seq as number) + 1; w.__sent = (w.__sent as number) + 1;
    try { (w.__room as any).send("move_intent", { seq: w.__seq, dx, dz, run: false }); } catch { /* dropped */ }
    if (Date.now() - t0 >= ms) { clearInterval(w.__moveTimer as never); w.__moveTimer = null; }
  }, 50);
};
w.__drop = async () => { const tok = (w.__room as any).reconnectionToken; await (w.__room as any).leave(false); return tok; };
w.__reconnect = async (tok: string) => { const room = await (w.__client as any).reconnect(tok); attach(room); return room.sessionId; };
freshJoin().then(() => { (w.__probe as any).ready = true; }).catch((e) => { (w.__probe as any).error = String(e?.message ?? e); });
`;
const HARNESS_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>phase4 transport harness</title></head><body><script type="module" src="/phase4a3-harness.ts"></script></body></html>\n`;

function writeHarnessFiles() {
  for (const f of [HARNESS_HTML, HARNESS_TS]) {
    if (fs.existsSync(f)) throw new Error(`refusing to overwrite existing file: ${f}`);
  }
  fs.writeFileSync(HARNESS_HTML, HARNESS_PAGE);
  fs.writeFileSync(HARNESS_TS, HARNESS_ENTRY);
}
function removeHarnessFiles() {
  for (const f of [HARNESS_HTML, HARNESS_TS]) {
    try { fs.unlinkSync(f); } catch { /* already gone */ }
  }
}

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
  vite = spawn(process.execPath, [bin, "--port", String(HARNESS_PORT), "--strictPort", "--host", "127.0.0.1"], {
    cwd: WEB_DIR,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      LANG: "C.UTF-8",
      NODE_ENV: "development",
      VITE_SERVER_URL: SERVER_URL,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  vite.stdout.on("data", (d) => log.push(scrub(String(d).trim())));
  vite.stderr.on("data", (d) => log.push(scrub(String(d).trim())));
  const url = `http://127.0.0.1:${HARNESS_PORT}/phase4a3-harness.html`;
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000) {
    try {
      const res = await fetch(url);
      if (res.ok) return log;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`vite harness did not serve ${url}; log tail: ${log.slice(-5).join(" | ")}`);
}
async function stopVite() {
  if (!vite || vite.exitCode !== null) return;
  vite.kill("SIGTERM");
  await sleep(800);
  if (vite.exitCode === null) vite.kill("SIGKILL");
  vite = null;
}

// --- Playwright (existing dependency, resolved through @playwright/test) -----
function loadChromium() {
  const reqTest = createRequire(createRequire(path.join(root, "package.json")).resolve("@playwright/test/package.json"));
  const core = reqTest("playwright-core");
  if (!core?.chromium?.launch) throw new Error("playwright-core chromium.launch unavailable");
  return core.chromium;
}

const artifact = {
  kind: "phase4a3-browser-transport",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  host: hostInfo(),
  serverMode: "in-memory repo (transport only; Postgres restart persistence is covered by combined-workload.mjs)",
  sdkNote: "harness entry imports @colyseus/sdk through the product Vite pipeline in a real Chromium page; apps/web unchanged by 4A.2 (git diff afeef8e..33908ad -- apps/web is empty), so this is the pre-change browser SDK against the new server",
  steps, checks,
};

let server = null;
let browser = null;
async function failFinish(err) {
  artifact.fatal = scrub(err instanceof Error ? err.message : String(err)).slice(0, 500);
  if (server) artifact.serverLogTail = server.log.slice(-30);
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.error(`[browser] FATAL: ${artifact.fatal} -> ${OUT}`);
  try { await browser?.close(); } catch { /* ignore */ }
  await stopVite().catch(() => {});
  removeHarnessFiles();
  if (server) await server.stop().catch(() => {});
  process.exit(2);
}

async function waitFor(page, fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await page.evaluate(fn).catch(() => undefined);
    if (v) return v;
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${label} (${timeoutMs}ms)`);
}
const snapOf = (page, name) => page.evaluate((n) => {
  const P = window.__probe;
  const found = Object.values(P.players).find((p) => p.name === n);
  return { selfId: P.selfId, players: P.players, found: found ?? null, patches: P.patches, npcs: P.npcs, error: P.error };
}, name);

try {
  server = spawnServer({ root, port: PORT, databaseUrl: undefined, commit: COMMIT });
  const health = await waitHealth(PORT);
  check("server_health_fixture_llm", health.llm === "fixture" ? "pass" : "fail", { health });

  writeHarnessFiles();
  await startVite();

  const chromium = loadChromium();
  browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const mkPage = async (query) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`[pageerror] ${scrub(e.message).slice(0, 200)}`));
    const url = `http://127.0.0.1:${HARNESS_PORT}/phase4a3-harness.html?server=${encodeURIComponent(SERVER_URL)}&${query}`;
    await page.goto(url, { timeout: 30_000 });
    await waitFor(page, () => window.__probe?.ready === true || window.__probe?.error, 45_000, `harness ready (${query})`);
    const err = await page.evaluate(() => window.__probe.error);
    if (err) throw new Error(`harness error for ${query}: ${err}`);
    return page;
  };

  // Phase 1: two Chromium contexts, differing identities.
  let done = step("two_contexts_join");
  const alice = await mkPage("name=Alice&height=1.68&top=%23f2f2ef");
  const bob = await mkPage("name=Bob&height=1.83&top=%237a7d82"); // preset clothing colour (look.ts CLOTHING)
  await waitFor(alice, () => Object.values(window.__probe.players).length >= 2, 20_000, "alice sees 2 players");
  await waitFor(bob, () => Object.values(window.__probe.players).length >= 2, 20_000, "bob sees 2 players");
  const aView = await snapOf(alice, "Bob");
  const bView = await snapOf(bob, "Alice");
  const numeric = (p) => p && ["x", "z", "facing", "speed", "height"].every((k) => typeof p[k] === "number" && Number.isFinite(p[k]));
  check("reflected_schema_numeric_fields", numeric(aView.found) && numeric(bView.found) ? "pass" : "fail",
    { bobAsSeenByAlice: aView.found, aliceAsSeenByBob: bView.found });
  check("float32_height_bit_exact",
    aView.found?.height === Math.fround(1.83) && bView.found?.height === Math.fround(1.68) ? "pass" : "fail",
    { bobHeightReceived: aView.found?.height, bobHeightFround183: Math.fround(1.83),
      aliceHeightReceived: bView.found?.height, aliceHeightFround168: Math.fround(1.68),
      sentHeights: { alice: 1.68, bob: 1.83 } });
  const bobSelf = await snapOf(bob, "Bob");
  check("peer_and_self_decode_identical",
    bobSelf.found && aView.found && bobSelf.found.x === aView.found.x && bobSelf.found.z === aView.found.z ? "pass" : "fail",
    { bobSelf: { x: bobSelf.found?.x, z: bobSelf.found?.z }, bobAsSeenByAlice: { x: aView.found?.x, z: aView.found?.z } });
  check("differing_identities", aView.found?.name === "Bob" && bView.found?.name === "Alice"
    && aView.found?.userId !== bView.found?.userId && aView.found?.height !== bView.found?.height ? "pass" : "fail",
    { aliceUserId: bView.found?.userId, bobUserId: aView.found?.userId, npcsSeen: aView.npcs });
  done({ ok: true });

  // Phase 2: movement + acks, peer displacement (both directions).
  done = step("movement_and_acks");
  const aliceBefore = (await snapOf(bob, "Alice")).found;
  await alice.evaluate(() => window.__moveFor(2000, 1, 0));
  await sleep(2800);
  const aliceAfter = (await snapOf(bob, "Alice")).found;
  const aliceCounts = await alice.evaluate(() => ({ sent: window.__sent, acked: window.__acked }));
  const dispA = aliceBefore && aliceAfter ? Math.hypot(aliceAfter.x - aliceBefore.x, aliceAfter.z - aliceBefore.z) : null;
  check("alice_movement_peer_displacement", dispA !== null && dispA > 0.8 ? "pass" : "fail",
    { displacement: dispA && Math.round(dispA * 100) / 100, sent: aliceCounts.sent, ackedLastSeq: aliceCounts.acked,
      before: aliceBefore && { x: aliceBefore.x, z: aliceBefore.z }, after: aliceAfter && { x: aliceAfter.x, z: aliceAfter.z } });
  const bobBefore = (await snapOf(alice, "Bob")).found;
  await bob.evaluate(() => window.__moveFor(2000, 0, 1));
  await sleep(2800);
  const bobAfter = (await snapOf(alice, "Bob")).found;
  const bobCounts = await bob.evaluate(() => ({ sent: window.__sent, acked: window.__acked }));
  const dispB = bobBefore && bobAfter ? Math.hypot(bobAfter.x - bobBefore.x, bobAfter.z - bobBefore.z) : null;
  check("bob_movement_peer_displacement", dispB !== null && dispB > 0.8 ? "pass" : "fail",
    { displacement: dispB && Math.round(dispB * 100) / 100, sent: bobCounts.sent, ackedLastSeq: bobCounts.acked });
  done({ ok: (dispA ?? 0) > 0.8 && (dispB ?? 0) > 0.8 });

  // Phase 3: drop + resume inside the window (same session).
  done = step("drop_resume_within_window");
  const bobOldId = await bob.evaluate(() => window.__probe.selfId);
  await bob.evaluate(async () => { window.__dropToken = await window.__drop(); });
  await sleep(1200);
  const bobResumedId = await bob.evaluate(async () => await window.__reconnect(window.__dropToken));
  await waitFor(alice, () => Object.values(window.__probe.players).length >= 2, 15_000, "alice sees bob after resume");
  check("resume_within_window_same_session", bobResumedId === bobOldId ? "pass" : "fail",
    { oldSession: bobOldId, resumedSession: bobResumedId });
  done({ ok: bobResumedId === bobOldId });

  // Phase 4: expired reconnect -> fresh join (new session).
  done = step("expired_reconnect_then_fresh_join");
  await bob.evaluate(async () => { window.__dropToken = await window.__drop(); });
  await sleep((RECONNECT_SECONDS + 3) * 1000);
  let expiredError = null;
  try {
    await bob.evaluate(async () => { await window.__reconnect(window.__dropToken); });
    expiredError = "reconnect unexpectedly succeeded";
  } catch (err) {
    expiredError = scrub(err instanceof Error ? err.message : String(err)).slice(0, 200);
  }
  const bobFreshId = await bob.evaluate(async () => await window.__freshJoin());
  await waitFor(alice, () => Object.values(window.__probe.players).length >= 2, 15_000, "alice sees fresh bob");
  check("expired_reconnect_fails_then_fresh_join",
    expiredError !== "reconnect unexpectedly succeeded" && bobFreshId !== bobOldId ? "pass" : "fail",
    { expiredError, oldSession: bobOldId, freshSession: bobFreshId });
  done({ ok: bobFreshId !== bobOldId });

  // Phase 5: server restart -> fresh rejoin both contexts + movement.
  done = step("server_restart_fresh_rejoin");
  await server.stop();
  await waitPortFree(PORT);
  server = spawnServer({ root, port: PORT, databaseUrl: undefined, commit: COMMIT });
  const health2 = await waitHealth(PORT);
  const [aId2, bId2] = await Promise.all([
    alice.evaluate(async () => await window.__freshJoin()),
    bob.evaluate(async () => await window.__freshJoin()),
  ]);
  await waitFor(alice, () => Object.values(window.__probe.players).length >= 2, 20_000, "alice sees 2 after restart");
  await waitFor(bob, () => Object.values(window.__probe.players).length >= 2, 20_000, "bob sees 2 after restart");
  const preRestart = (await snapOf(bob, "Alice")).found;
  await alice.evaluate(() => window.__moveFor(1500, 1, 1));
  await sleep(2400);
  const postRestart = (await snapOf(bob, "Alice")).found;
  const dispR = preRestart && postRestart ? Math.hypot(postRestart.x - preRestart.x, postRestart.z - preRestart.z) : null;
  check("restart_fresh_rejoin_and_movement", health2.llm === "fixture" && dispR !== null && dispR > 0.3 ? "pass" : "fail",
    { health: health2, aliceSessionAfterRestart: aId2, bobSessionAfterRestart: bId2, displacement: dispR && Math.round(dispR * 100) / 100 });
  done({ ok: (dispR ?? 0) > 0.3 });

  artifact.sessions = {
    alice: await alice.evaluate(() => window.__probe.sessionHistory),
    bob: await bob.evaluate(() => window.__probe.sessionHistory),
  };
  artifact.patchCounts = {
    alice: await alice.evaluate(() => window.__probe.patches),
    bob: await bob.evaluate(() => window.__probe.patches),
  };
  const fails = checks.filter((c) => c.status === "fail");
  artifact.verdict = { pass: checks.filter((c) => c.status === "pass").length, fail: fails.length, totalMs: Date.now() - startedAt };
  artifact.serverLogTail = server.log.slice(-30);
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.log(`[browser] verdict=${JSON.stringify(artifact.verdict)} -> ${OUT}`);
  await browser.close();
  await stopVite();
  removeHarnessFiles();
  await server.stop();
  process.exit(fails.length > 0 ? 3 : 0);
} catch (err) {
  await failFinish(err);
}
