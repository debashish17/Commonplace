// Phase 4A.3 sustained office run (verification only, no product
// changes): one built server + isolated migrated Postgres + 100 real
// @colyseus/sdk clients in ONE harness process, for a warmup plus a
// sustained window (default 90 s + 900 s). Composition: 60 clients
// outside the meeting rooms (20 of them continuous 20 Hz movers) and
// four groups of ten placed in meeting_a / acme_room / project_room /
// meeting_b. Group members do short movement bursts (teleport back to
// the zone entry afterwards) and the groups send continuous interim
// synthetic captions between save waves.
//
// Save waves (offsets are fractions of the steady window:
// 0.08 marker, 0.28 marker, 0.48 marker, 0.68 fixture, 0.88 marker):
// every group, concurrently, (1) re-places into its zone and polls
// zone membership from server state, (2) fetches a real
// POST /calls/token as its distinct in-zone leader identity and reads
// the server-issued session id back from the token metadata (never
// stored or logged; only a sha256 fingerprint prefix is kept),
// verifying a second member receives the same session, (3) every
// member admits with endConfirm capability (call_admit) and the
// Maya/Arjun-named members send SCOPED finals (sessionId+segmentId+
// trackId+clientSeq, ack-tracked) over the real caption transport —
// unscoped finals are never stored in callable zones (3B.2 product
// rule) — (4) posts duplicate ends concurrently (Maya + Arjun, then a
// Maya retry) with that live session key and a deliberately PARTIAL
// client transcript (the saved record must contain the server-buffered
// finals, never the partial copy). Ends therefore exercise the current
// participant-confirmation protocol (V2-3B.3): the server snapshots
// capable admitted connections, sends call_end_request per attempt,
// and each client replies call_end_confirm ready only after its
// finals are acked (counts only, never text). Marker waves carry one
// unique synthetic marker per group+wave so transcript separation,
// evidence chunking and retrieval can be checked exactly; the fixture
// wave sends the exact Acme demo lines, which FixtureLlm extracts into
// four proposals per meeting (the only way arbitrary zones other than
// project_room earn a project link — via record-link proposals;
// bookings carry agenda only and create no entity link, and there is
// no explicit project-selection field in the submit schema).
//
// Honest labels: NO LiveKit/media connections (dummy credentials make
// token issuance carry the real session metadata; nothing connects to
// LiveKit), NO provider/paid calls (FixtureLlm), captions are
// synthetic SDK sends, movement placement uses the dev-only
// teleport_admin message, and the save poster (seeded members
// Maya/Arjun, who are also named caption senders in every group) is
// split from the token-fetching leader only because four simultaneous
// groups cannot each hold a distinct seeded-member queue position for
// livePlayerZone — the server does not require poster == token
// holder, and one fully-aligned warmup smoke (Maya fetches her own
// token, captions and posts) covers the single-user path. The
// artifact holds aggregate metrics only: no transcript text, no
// tokens, no session keys, no credentials, no marker literals (only
// presence booleans and hashes).
//
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_sustained \
//   node scripts/v2-baseline/phase4/sustained/sustained-office.mjs \
//     --port 2967 --commit 781bfe8 --warmup-ms 90000 --steady-ms 900000 \
//     --out docs/benchmarks/v2/phase4-sustained/sustained.json
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, DEFAULT_LOOK, ZONE_ENTRY, DEMO,
  sleep, loadSdk, loadPostgresFactory, waitHealth, waitPortFree, http,
  parseArgs, scrub, hostInfo, procSample, summarise as summariseCore,
} from "../recovery/server-env.mjs";
import { summarise } from "../stats.mjs";
import { installCountingWebSocket } from "../transport-count.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port ?? 2967);
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "docs/benchmarks/v2/phase4-sustained/sustained.json");
const WARMUP_MS = Number(args["warmup-ms"] ?? 90_000);
const STEADY_MS = Number(args["steady-ms"] ?? 900_000);
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL required (isolated migrated DB; see README.md)");
  process.exit(2);
}

const GROUP_ZONES = ["meeting_a", "acme_room", "project_room", "meeting_b"];
const GROUP_SIZE = 10;
const OUTSIDE = 60;
const CLIENTS = 100;
const WAVE_DEFS = [
  { frac: 0.08, kind: "marker" },
  { frac: 0.28, kind: "marker" },
  { frac: 0.48, kind: "marker" },
  { frac: 0.68, kind: "fixture" },
  { frac: 0.88, kind: "marker" },
];
// Exact Acme demo lines (packages/shared/src/demo/index.ts
// ACME_SYNC_TRANSCRIPT), sent as captions by the Maya/Arjun-named
// members so the server-assembled transcript equals the fixture and
// FixtureLlm extracts its four proposals (see fixture wave labelling
// in the header).
const ACME_LINES = [
  ["Maya", "Thanks for joining this Acme sync. Quick round: where are we on the Payments Integration?"],
  ["Arjun", "The integration test suite is in progress, should be done next week. But webhook signature validation is blocked: it depends on a vendor fix, and their support just told me it will not land before the 20th."],
  ["Maya", "Then the 15th is gone. The Go-live milestone is still 15 November, which we cannot make any more. Let's move go-live to 22 November."],
  ["Arjun", "Agreed. I'll take over the blocked task so you can focus on the customer side: reassign 'Fix webhook signature validation' to me."],
  ["Maya", "And I will notify Acme of the new date today. To confirm: go-live moves to 22 Nov, Arjun owns the webhook fix, and I own the Acme update."],
];
const FIXTURE_HASH = createHash("sha256")
  .update(ACME_LINES.map(([n, t]) => `${n}: ${t}`).join("\n"))
  .digest("hex").slice(0, 12);

const startedAt = Date.now();
const plannedSteadyStart = startedAt + WARMUP_MS + 45_000; // approx, for transport phases
const counting = installCountingWebSocket(plannedSteadyStart, plannedSteadyStart + STEADY_MS + 120_000);

const steps = [];
const checks = [];
const firstFailures = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[sustained] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  checks.push({ name, status, evidence });
  if (status === "fail" && firstFailures.length < 20) {
    firstFailures.push({ name, atEpochMs: Date.now(), evidence });
  }
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 240)}`);
}
function fingerprint(text) {
  return typeof text === "string" && text.length > 0
    ? createHash("sha256").update(text).digest("hex").slice(0, 12)
    : null;
}
function decodeSessionKey(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.metadata === "string" ? payload.metadata : null;
  } catch { return null; }
}
function scrubAll(text) {
  return scrub(String(text))
    .replace(/live:[0-9a-f-]{36}/g, "live:***")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "***token***");
}

// --- Server (built product, Postgres, V2 on, dummy LiveKit creds) ----------
function spawnSustainedServer() {
  const dist = path.join(root, "apps/server/dist/index.js");
  if (!fs.existsSync(dist)) throw new Error(`server build missing: ${dist} (run pnpm --filter @office/server build)`);
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    LANG: "C.UTF-8",
    NODE_ENV: "development",
    AUTH_MODE: "dev",
    PORT: String(PORT),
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
  proc.stdout.on("data", (d) => log.push(scrubAll(String(d).trim())));
  proc.stderr.on("data", (d) => log.push(scrubAll(String(d).trim())));
  return {
    proc, pid: proc.pid, log,
    async stop() {
      if (proc.exitCode !== null) return;
      proc.kill("SIGTERM");
      await sleep(900);
      if (proc.exitCode === null) proc.kill("SIGKILL");
      await sleep(300);
    },
  };
}
let server = spawnSustainedServer();

// --- Bench client -------------------------------------------------------------
const { Client } = loadSdk(root);
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
function groupOf(idx) {
  if (idx < OUTSIDE) return -1;
  return Math.floor((idx - OUTSIDE) / GROUP_SIZE);
}
function authNameFor(idx) {
  const g = groupOf(idx);
  if (g < 0) return `sus-${idx}`;
  const k = idx - OUTSIDE - g * GROUP_SIZE;
  if (k === 0) return "Maya";
  if (k === 1) return "Arjun";
  if (k === 2) return `sus-g${g}-lead`;
  return `sus-${idx}`;
}

class Bench {
  constructor(idx) {
    this.idx = idx;
    this.authName = authNameFor(idx);
    this.group = groupOf(idx);
    this.zone = this.group >= 0 ? GROUP_ZONES[this.group] : null;
    this.continuousMover = this.group < 0 && idx % 3 === 0;
    this.seq = 0;
    this.pending = new Map();
    this.ackLatBucket = [];
    this.ackLatAll = [];
    this.patchGapBucket = [];
    this.patchGapAll = [];
    this.patchesBucket = 0;
    this.sentTotal = 0; this.ackedTotal = 0;
    this.errorsTotal = 0; this.leavesTotal = 0; this.zoneEventsTotal = 0;
    this.recordsChangedTotal = 0; this.captionsReceivedTotal = 0;
    this.sessionId = null; this.ownZone = null; this.currentPlayersSize = 0;
    this.playersSeenMax = 0; this.timer = null; this.joinMs = null; this.joinError = null;
    this.left = false; this.transportCounter = null; this.lastPatchPerf = null;
    // Scoped-caption + confirmation tracking (consolidation run).
    this.captionSeq = 0; this.finalsSent = 0;
    this.ackedSegments = new Set(); this.ackStatusCounts = {};
    this.endRequestsSeen = 0; this.endReadyReplies = 0; this.endUnresolvedReplies = 0;
  }
  pendingFinals() { return Math.max(0, this.finalsSent - this.ackedSegments.size); }
  admit(zoneId, sessionKey) {
    try { this.room?.send("call_admit", { zoneId, sessionId: sessionKey, endConfirm: true }); } catch { /* counted via confirmations */ }
  }
  sendFinal(text, sessionKey) {
    if (!sessionKey) return null; // no session: nothing scoped can be stored; absence is counted by the wave checks
    this.captionSeq += 1;
    const seq = this.captionSeq;
    this.finalsSent += 1;
    const item = {
      text, final: true, ts: Date.now(),
      sessionId: sessionKey,
      segmentId: `${this.authName}-s${seq}`,
      trackId: `track-${this.authName}`,
      clientSeq: seq,
    };
    this.flushFinal(item);
    return item;
  }
  flushFinal(item) {
    try { this.room?.send("caption_send", item); } catch { /* ack absence counted below */ }
  }
  // Product-sender-style tracked send: resend the IDENTICAL segment
  // (server dedupes by segment id) until a stored/duplicate ack lands.
  async sendFinalTracked(text, sessionKey, budgetMs = 6000) {
    const item = this.sendFinal(text, sessionKey);
    if (!item) return { sent: false, attempts: 0 };
    const start = Date.now();
    let attempts = 1;
    while (!this.ackedSegments.has(item.segmentId) && Date.now() - start < budgetMs) {
      await sleep(350);
      if (!this.ackedSegments.has(item.segmentId)) { this.flushFinal(item); attempts += 1; }
    }
    return { sent: true, attempts, acked: this.ackedSegments.has(item.segmentId) };
  }
  attach(room) {
    this.room = room;
    this.sessionId = room.sessionId;
    const socket = room.connection?.transport?.ws;
    const counter = socket ? counting.counters.get(socket) : undefined;
    if (counter) this.transportCounter = counter;
    if (typeof room.onLeave === "function") room.onLeave(() => { this.leavesTotal += 1; this.left = true; });
    room.onMessage("error", (m) => { if (m && typeof m === "object" && "code" in m) this.errorsTotal += 1; });
    room.onMessage("zone_event", () => { this.zoneEventsTotal += 1; });
    room.onMessage("records_changed", () => { this.recordsChangedTotal += 1; });
    room.onMessage("caption", () => { this.captionsReceivedTotal += 1; });
    room.onMessage("caption_ack", (m) => {
      if (!m || typeof m.status !== "string") return;
      this.ackStatusCounts[m.status] = (this.ackStatusCounts[m.status] ?? 0) + 1;
      if ((m.status === "stored" || m.status === "duplicate") && typeof m.segmentId === "string") {
        this.ackedSegments.add(m.segmentId);
      }
    });
    // Participant confirmation (V2-3B.3): reply ready only once pending
    // finals are acked (bounded wait), else unresolved with the count.
    room.onMessage("call_end_request", async (m) => {
      this.endRequestsSeen += 1;
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && this.pendingFinals() > 0) await sleep(50);
      const pending = this.pendingFinals();
      const status = pending === 0 ? "ready" : "unresolved";
      if (status === "ready") this.endReadyReplies += 1; else this.endUnresolvedReplies += 1;
      try {
        room.send("call_end_confirm", {
          zoneId: m.zoneId, sessionId: m.sessionId, attemptId: m.attemptId,
          status, pendingCount: pending,
        });
      } catch { /* absence counted by the server as missing */ }
    });
    room.onMessage("call_session", () => {});
    room.onMessage("chat", () => {});
    room.onMessage("chat_history", () => {});
    room.onMessage("meeting_invite", () => {});
    room.onStateChange((state) => {
      try {
        const perf = performance.now();
        this.patchesBucket += 1;
        if (this.lastPatchPerf !== null) {
          const gap = perf - this.lastPatchPerf;
          this.patchGapBucket.push(gap); this.patchGapAll.push(gap);
        }
        this.lastPatchPerf = perf;
        if (state.players) {
          this.currentPlayersSize = state.players.size;
          if (state.players.size > this.playersSeenMax) this.playersSeenMax = state.players.size;
        }
        const me = state.players?.get?.(this.sessionId);
        if (!me) return;
        this.ownZone = me.zoneId || null;
        if (typeof me.lastSeq === "number" && this.pending.size > 0) {
          const now = Date.now();
          for (const [s, sentAt] of this.pending) {
            if (s <= me.lastSeq) {
              const lat = now - sentAt;
              this.ackLatBucket.push(lat); this.ackLatAll.push(lat);
              this.ackedTotal += 1; this.pending.delete(s);
            } else break;
          }
        }
      } catch { /* gaps surface as absences */ }
    });
  }
  async join() {
    const client = new Client(`http://127.0.0.1:${PORT}`);
    client.auth.token = `dev:${this.authName}`;
    this.client = client;
    const t0 = Date.now();
    try {
      const room = await client.joinOrCreate("office", {
        protocol: PROTOCOL_VERSION, workspaceId: WORKSPACE_ID,
        displayName: this.authName, look: DEFAULT_LOOK,
      });
      room.reconnection.enabled = false;
      this.attach(room);
      this.joinMs = Date.now() - t0;
    } catch (err) {
      this.joinError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
    }
  }
  startMoving() {
    if (this.timer || !this.room || this.left) return;
    const offset = this.idx % DIRS.length;
    this.timer = setInterval(() => {
      this.seq += 1;
      const [dx, dz] = DIRS[(Math.floor(this.seq / 40) + offset) % DIRS.length];
      const sentAt = Date.now();
      try { this.room.send("move_intent", { seq: this.seq, dx, dz, run: false }); } catch { return; }
      this.sentTotal += 1;
      this.pending.set(this.seq, sentAt);
      if (this.pending.size > 400) this.pending.delete(this.pending.keys().next().value);
    }, 50);
  }
  stopMoving() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
  teleportTo(entry) {
    try { this.room?.send("teleport_admin", { x: entry.x, z: entry.z }); } catch { /* poll below */ }
  }
}

async function joinAll(clients) {
  for (let i = 0; i < clients.length; i += 20) {
    await Promise.all(clients.slice(i, i + 20).map((c) => c.join()));
    await sleep(120);
  }
}
async function pollGroupInZone(members, zoneId, timeoutMs = 20_000) {
  const needed = members.length === 1 ? 1 : members.length - 1;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const inZone = members.filter((c) => c.ownZone === zoneId).length;
    if (inZone >= needed) return inZone;
    await sleep(400);
  }
  return members.filter((c) => c.ownZone === zoneId).length;
}

// --- Machine / sampling ---------------------------------------------------------
function machineInfo() {
  const info = { host: hostInfo() };
  try {
    const mem = fs.readFileSync("/proc/meminfo", "utf8");
    const total = mem.match(/^MemTotal:\s+(\d+) kB/m);
    const avail = mem.match(/^MemAvailable:\s+(\d+) kB/m);
    info.memTotalMb = total ? Math.round(Number(total[1]) / 1024) : null;
    info.memAvailableMbAtStart = avail ? Math.round(Number(avail[1]) / 1024) : null;
  } catch { info.memTotalMb = null; }
  try {
    const cpu = fs.readFileSync("/proc/cpuinfo", "utf8");
    info.cpuModel = cpu.match(/model name\s+:\s+(.+)/)?.[1]?.trim() ?? null;
  } catch { info.cpuModel = null; }
  try { info.loadavgAtStart = os.loadavg().map((v) => Math.round(v * 100) / 100); } catch { info.loadavgAtStart = null; }
  info.transportCountingAvailable = counting.available;
  info.note = "CPU% uses /proc tick deltas at the standard 100 ticks/s; loopback only; load generator co-resident in the same sandbox VM as server+DB.";
  return info;
}

const buckets = [];
const waves = [];
const waveMeetings = {}; // waveIdx -> groupIdx -> {meetingId, marker, kind, sessionPrint, submitAt}
let phase = "setup"; // warmup | steady | post
let steadyStartEpochMs = null;
let waveActive = false;
let prevServerSample = { ticks: null, at: Date.now() };
let prevHarnessCpu = process.cpuUsage();
let prevTotals = null;
let prevTransportBytes = 0;

const allClientsRef = { list: [] };
function transportBytesNow() {
  let total = 0;
  for (const c of allClientsRef.list) {
    const snap = c.transportCounter?.snapshot();
    if (snap) total += (snap.joinWarmup?.received?.bytes ?? 0) + (snap.steady?.received?.bytes ?? 0) + (snap.post?.received?.bytes ?? 0);
  }
  return total;
}
function totalsNow() {
  const t = { sent: 0, errors: 0, leaves: 0, zoneEvents: 0, recordsChanged: 0, captions: 0 };
  for (const c of allClientsRef.list) {
    t.sent += c.sentTotal; t.errors += c.errorsTotal; t.leaves += c.leavesTotal;
    t.zoneEvents += c.zoneEventsTotal; t.recordsChanged += c.recordsChangedTotal; t.captions += c.captionsReceivedTotal;
  }
  return t;
}
function sampleBucket() {
  const now = Date.now();
  const clients = allClientsRef.list;
  const ackBucket = [];
  const gapBucket = [];
  let patches = 0;
  for (const c of clients) {
    ackBucket.push(...c.ackLatBucket); c.ackLatBucket = [];
    gapBucket.push(...c.patchGapBucket); c.patchGapBucket = [];
    patches += c.patchesBucket; c.patchesBucket = 0;
  }
  const s = procSample(server.pid);
  const elapsedSec = Math.max(0.1, (now - prevServerSample.at) / 1000);
  const cpuPct = s.ticks !== null && prevServerSample.ticks !== null
    ? Math.round(((s.ticks - prevServerSample.ticks) / 100 / elapsedSec) * 1000) / 10 : null;
  prevServerSample = { ticks: s.ticks, at: now };
  const cpu = process.cpuUsage(prevHarnessCpu);
  const harnessPct = Math.round((((cpu.user + cpu.system) / 1000) / elapsedSec) * 10) / 10;
  prevHarnessCpu = process.cpuUsage();
  const totals = totalsNow();
  const tBytes = transportBytesNow();
  const achieved = clients.filter((c) => c.sessionId && !c.left).length;
  const bucket = {
    i: buckets.length,
    atEpochMs: now,
    steadyElapsedMs: steadyStartEpochMs ? now - steadyStartEpochMs : null,
    achievedClients: achieved,
    playersSizeObserved: clients[0]?.currentPlayersSize ?? null,
    ackMs: summarise(ackBucket),
    patchGapMs: summarise(gapBucket),
    patches: patches,
    sentDelta: prevTotals ? totals.sent - prevTotals.sent : null,
    errorsDelta: prevTotals ? totals.errors - prevTotals.errors : null,
    leavesDelta: prevTotals ? totals.leaves - prevTotals.leaves : null,
    zoneEventsDelta: prevTotals ? totals.zoneEvents - prevTotals.zoneEvents : null,
    recordsChangedDelta: prevTotals ? totals.recordsChanged - prevTotals.recordsChanged : null,
    captionsDelta: prevTotals ? totals.captions - prevTotals.captions : null,
    transportReceivedBytesDelta: tBytes - prevTransportBytes,
    serverRssMb: s.rssMb,
    serverCpuPctOneCore: cpuPct,
    harnessCpuPctOneCore: harnessPct,
    harnessRssMb: Math.round((process.memoryUsage().rss / 1048576) * 10) / 10,
    loadavg: os.loadavg().map((v) => Math.round(v * 100) / 100),
  };
  prevTotals = totals; prevTransportBytes = tBytes;
  if (phase === "steady") buckets.push(bucket);
  return bucket;
}
const sampler = setInterval(() => {
  try {
    const b = sampleBucket();
    if (phase === "steady" && b.i % 12 === 0) writeCheckpoint();
  } catch { /* sampling must never kill the run */ }
}, 5000);

// --- Burst / interim-caption timers ----------------------------------------------
const groupTimers = [];
function startGroupTimers(groups) {
  groups.forEach((members, g) => {
    const zoneId = GROUP_ZONES[g];
    const burst = setInterval(() => {
      if (waveActive || phase === "post") return;
      for (const c of members) c.startMoving();
      setTimeout(() => {
        for (const c of members) c.stopMoving();
        if (waveActive) return;
        for (const c of members) c.teleportTo(ZONE_ENTRY[zoneId]);
      }, 2200);
    }, 24_000 + g * 3100);
    let n = 0;
    const caps = setInterval(() => {
      if (waveActive || phase === "post") return;
      n += 1;
      const sender = n % 2 === 0 ? members[1] : members[0];
      try { sender.room?.send("caption_send", { text: `status note ${n} for the room`, final: false, ts: Date.now() }); } catch { /* counted via absence */ }
    }, 17_000 + g * 1300);
    groupTimers.push(burst, caps);
  });
}
function stopGroupTimers() { for (const t of groupTimers) clearInterval(t); groupTimers.length = 0; }

// --- HTTP helpers ------------------------------------------------------------------
async function fetchSessionKey(userName, zoneId) {
  const res = await http(PORT, "POST", "/calls/token", { user: userName, body: { zoneId } });
  const key = res.json?.token ? decodeSessionKey(res.json.token) : null;
  return { status: res.status, key, ms: res.ms };
}

// --- Artifact ------------------------------------------------------------------------
const artifact = {
  kind: "phase4a3-sustained-office",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  warmupMsRequested: WARMUP_MS,
  steadyMsRequested: STEADY_MS,
  composition: { outside: OUTSIDE, groups: GROUP_ZONES.map((zoneId) => ({ zoneId, members: GROUP_SIZE })), total: CLIENTS },
  machine: machineInfo(),
  labelling: {
    media: "none (no LiveKit connections; dummy credentials only make token issuance carry the real session metadata)",
    llm: "FixtureLlm (0 provider/paid calls)",
    captions: "synthetic SDK caption_send; interim unscoped continuously (broadcast only, never stored), scoped finals inside save waves (sessionId+segmentId+trackId+clientSeq, ack-tracked); server-buffered finals verified by partial-client posts",
    confirmations: "V2-3B.3 participant confirmations exercised: every group member admits endConfirm=true per wave session; server call_end_request answered ready only after finals acked (counts only)",
    placement: "dev teleport_admin to zone entries (labelled); zone membership polled from server state",
    loadGenerator: "co-resident harness process in the same sandbox VM as server+DB (single mandated sandbox); harness CPU reported per bucket",
    network: "loopback in one sandbox; no WAN latency/loss",
  },
  steps, checks, firstFailures, buckets, waves,
};
function writeCheckpoint() {
  try {
    fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  } catch { /* final write still attempted later */ }
}
function writeFinal() {
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
}

let sql = null;
const groupClients = [[], [], [], []];
let clients = [];

function strippedWaveMeetings() {
  return Object.fromEntries(Object.entries(waveMeetings).map(([k, v]) => [
    k, Array.isArray(v) ? v.map((r) => ({ ...r, marker: undefined })) : v,
  ]));
}
async function failFinish(err) {
  artifact.fatal = scrubAll(err instanceof Error ? err.message : String(err)).slice(0, 500);
  artifact.phaseAtFailure = phase;
  artifact.waveMeetings = strippedWaveMeetings();
  artifact.serverLogTail = server.log.slice(-30);
  try { writeFinal(); } catch { /* nothing else to do */ }
  console.error(`[sustained] FATAL: ${artifact.fatal} -> ${OUT}`);
  stopGroupTimers();
  for (const c of clients) c.stopMoving();
  for (const c of clients) { try { await c.room?.leave(); } catch { /* gone */ } }
  await server.stop().catch(() => undefined);
  clearInterval(sampler);
  if (sql) await sql.end().catch(() => undefined);
  process.exit(2);
}

async function pollIndexed(meetingIds, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const doneAt = {};
  while (Date.now() < deadline) {
    const rows = await sql`SELECT source_id, status FROM indexing_jobs
      WHERE workspace_id = ${WORKSPACE_ID} AND source_type = 'meeting' AND source_id = ANY(${meetingIds})`;
    for (const r of rows) if (r.status === "done" && !doneAt[r.source_id]) doneAt[r.source_id] = Date.now();
    if (Object.keys(doneAt).length >= meetingIds.length) break;
    await sleep(1000);
  }
  return doneAt;
}
async function askWhy(user) {
  return http(PORT, "POST", "/ask/v2", {
    user, body: { question: "Why is the Acme Payments Integration blocked?" },
  });
}
function askCitations(askRes, waveIdx) {
  const refs = (askRes.json?.claims ?? []).flatMap((c) => c.evidence ?? []);
  const out = {};
  for (let g = 0; g < 4; g += 1) {
    const mid = waveMeetings[waveIdx]?.[g]?.meetingId;
    out[`g${g}`] = mid ? refs.some((r) => r.sourceId === mid) : null;
  }
  return { citedByGroup: out, refsCount: refs.length };
}

async function runWave(waveIdx, kind) {
  waveActive = true;
  const done = step(`wave_${waveIdx}_${kind}`);
  const waveStart = Date.now();
  waveMeetings[waveIdx] = [];
  const runToken = `${Math.floor(randomBytes(3).readUIntBE(0, 3))}`;
  const perGroup = await Promise.all(groupClients.map(async (members, g) => {
    const zoneId = GROUP_ZONES[g];
    const leader = members[2];
    const maya = members[0]; const arjun = members[1];
    for (const c of members) c.stopMoving();
    for (const c of members) if (c.ownZone !== zoneId) c.teleportTo(ZONE_ENTRY[zoneId]);
    const placed = await pollGroupInZone(members, zoneId, 15_000);
    const t1 = fetchSessionKey(leader.authName, zoneId);
    const t1r = await t1;
    const key = t1r.key;
    const keyPrint = fingerprint(key);
    // Second member (distinct identity, in zone) must receive the same session.
    const t2r = await fetchSessionKey(members[3].authName, zoneId);
    const sameSessionForSecondMember = Boolean(key) && t2r.key === key;
    let marker = null;
    const lines = [];
    if (kind === "marker") {
      marker = `SUSG${g}W${waveIdx}R${runToken}`;
      lines.push([maya, `The Acme Payments Integration workstream ${g} is blocked: the vendor slot identified as ${marker} is missing, so the release stays blocked until it lands.`]);
      lines.push([arjun, `Confirmed from room ${g}: that blocker is still open for this wave.`]);
      lines.push([maya, `We will recheck the ${marker} slot at the next checkpoint.`]);
    } else {
      for (const [name, text] of ACME_LINES) lines.push([name === "Maya" ? maya : arjun, text]);
    }
    // Participant confirmations: every member admits as a capable
    // (endConfirm) connection for this session BEFORE finals/ends, so
    // the server snapshot at end-attempt start includes the group.
    const confirmBase = members.map((c) => ({
      req: c.endRequestsSeen, ready: c.endReadyReplies, unresolved: c.endUnresolvedReplies,
    }));
    if (key) for (const c of members) c.admit(zoneId, key);
    // Admission registration is persisted asynchronously; gate finals
    // and the end snapshot on rows visible in the DB (bounded poll).
    let admissionRows = 0;
    if (key && sql) {
      const admStart = Date.now();
      while (Date.now() - admStart < 10_000) {
        const rows = await sql`SELECT count(*)::int AS n FROM meeting_session_admissions
          WHERE workspace_id = ${WORKSPACE_ID} AND session_id = ${key} AND revoked_at IS NULL`;
        admissionRows = rows[0]?.n ?? 0;
        if (admissionRows >= GROUP_SIZE - 1) break;
        await sleep(250);
      }
    } else {
      await sleep(500);
    }
    // Per-session sender sequences restart at 1 for the new session
    // (server gap detection is per session+track); carrying seq over
    // from a previous session reads as a gap and fails closed (409).
    for (const s of [maya, arjun]) { s.captionSeq = 0; s.finalsSent = 0; s.ackedSegments.clear(); }
    const finalAttempts = [];
    for (const [sender, text] of lines) {
      finalAttempts.push(await sender.sendFinalTracked(text, key));
      await sleep(120);
    }
    const ackWaitMs = finalAttempts.reduce((a, f) => a + (f.attempts ?? 0), 0);
    const pendingAfterWait = maya.pendingFinals() + arjun.pendingFinals();
    await sleep(300);
    const partial = `Maya: partial client copy wave ${waveIdx} group ${g} (must not be saved)`;
    const body = { zoneId, transcript: partial, idempotencyKey: key };
    const [a1, a2] = await Promise.all([
      http(PORT, "POST", "/meetings", { user: "Maya", body }),
      http(PORT, "POST", "/meetings", { user: "Arjun", body }),
    ]);
    const a3 = await http(PORT, "POST", "/meetings", { user: "Maya", body });
    const attempts = [a1, a2, a3];
    const meetingIds = [...new Set(attempts.map((r) => r.json?.meetingId).filter(Boolean))];
    await sleep(400); // let confirmation handlers settle into counters
    const confirmations = {
      requests: members.reduce((a, c, i) => a + (c.endRequestsSeen - confirmBase[i].req), 0),
      ready: members.reduce((a, c, i) => a + (c.endReadyReplies - confirmBase[i].ready), 0),
      unresolved: members.reduce((a, c, i) => a + (c.endUnresolvedReplies - confirmBase[i].unresolved), 0),
    };
    const rec = {
      group: g, zoneId, placed,
      tokenStatus: t1r.status, tokenMs: t1r.ms,
      sessionKeyPresent: Boolean(key), sessionPrint: keyPrint,
      sameSessionForSecondMember,
      confirmations, ackWaitMs, pendingAfterWait, admissionRows,
      finalSendAttempts: finalAttempts.map((f) => f.attempts),
      ackStatusCounts: { maya: maya.ackStatusCounts, arjun: arjun.ackStatusCounts },
      attemptStatuses: attempts.map((r) => r.status),
      attemptLatenciesMs: attempts.map((r) => r.ms),
      proposalCounts: attempts.map((r) => r.json?.proposedChanges?.length ?? null),
      meetingId: meetingIds[0] ?? null,
      distinctMeetingIds: meetingIds.length,
      submitAtEpochMs: waveStart, marker,
    };
    waveMeetings[waveIdx][g] = rec;
    return rec;
  }));
  const allIds = perGroup.map((r) => r.meetingId).filter(Boolean);
  const expectedProposals = kind === "fixture" ? 4 : 0;
  // Product invariant: every connection in the server snapshot for the
  // attempt replied ready (snapshot size itself is server-determined
  // by admission/zone timing and is recorded, not asserted).
  const confirmationsOk = perGroup.every((r) =>
    r.confirmations && r.confirmations.requests >= 1 &&
    r.confirmations.ready === r.confirmations.requests &&
    r.confirmations.unresolved === 0 && r.pendingAfterWait === 0);
  const okGroups = perGroup.every((r) =>
    r.placed >= GROUP_SIZE - 1 && r.tokenStatus === 200 && r.sessionKeyPresent &&
    r.sameSessionForSecondMember && r.distinctMeetingIds === 1 &&
    r.proposalCounts.every((n) => n === expectedProposals) &&
    JSON.stringify([...r.attemptStatuses].sort((x, y) => x - y)) === JSON.stringify([200, 200, 201]));
  check(`wave${waveIdx}_participant_confirmations`, confirmationsOk ? "pass" : "fail", {
    groups: perGroup.map((r) => ({ g: r.group, confirmations: r.confirmations, ackWaitMs: r.ackWaitMs, pendingAfterWait: r.pendingAfterWait })),
    note: "Counts only; ready replies require acked finals. Snapshot = capable admitted in-zone connections at attempt start.",
  });
  check(`wave${waveIdx}_${kind}_concurrent_duplicate_ends`, okGroups ? "pass" : "fail", {
    groups: perGroup.map((r) => ({
      g: r.group, placed: r.placed, tokenStatus: r.tokenStatus,
      sameSessionForSecondMember: r.sameSessionForSecondMember,
      statuses: r.attemptStatuses, latenciesMs: r.attemptLatenciesMs,
      proposalCounts: r.proposalCounts, distinctMeetingIds: r.distinctMeetingIds,
      sessionPrint: r.sessionPrint,
    })),
    distinctMeetingsAcrossGroups: new Set(allIds).size,
    expectedProposalsPerMeeting: expectedProposals,
  });
  const sessionPrints = perGroup.map((r) => r.sessionPrint);
  check(`wave${waveIdx}_distinct_session_per_group`, new Set(sessionPrints).size === 4 ? "pass" : "fail",
    { sessionPrints });
  // Indexing under continued load (timers/sampler keep running; poll here).
  const pollTimeout = Math.min(90_000, Math.max(15_000, Math.round(STEADY_MS * 0.08)));
  let indexedLat = {};
  if (allIds.length === 4 && sql) {
    const doneAt = await pollIndexed(allIds, pollTimeout);
    indexedLat = Object.fromEntries(perGroup.map((r) => [
      `g${r.group}`, r.meetingId && doneAt[r.meetingId] ? doneAt[r.meetingId] - r.submitAtEpochMs : null,
    ]));
    check(`wave${waveIdx}_indexed_under_load`, Object.values(indexedLat).every((v) => v !== null) ? "pass" : "fail", { indexedLatencyMs: indexedLat, pollTimeoutMs: pollTimeout });
  }
  artifact.waves.push({
    waveIdx, kind, atEpochMs: waveStart,
    durationMs: Date.now() - waveStart,
    groups: perGroup.map((r) => ({ ...r, marker: undefined })),
    indexedLatencyMs: indexedLat,
  });
  // Retrieval probe under load after this wave.
  if (sql && allIds.length === 4) {
    const askRes = await askWhy("Arjun");
    const cit = askCitations(askRes, waveIdx);
    check(`wave${waveIdx}_ask_under_load`, askRes.status === 200 ? "observed" : "fail", {
      status: askRes.status, kind: askRes.json?.kind ?? null, ms: askRes.ms, ...cit,
      note: "Booleans only; no claim or excerpt text retained.",
    });
  }
  waveActive = false;
  done({ ok: okGroups, meetings: allIds.length });
  return perGroup;
}

try {
  // Phase 0: server up (Postgres, V2 on, fixture LLM, calls on with dummy creds).
  let done = step("server_start");
  const health = await waitHealth(PORT);
  check("server_health_fixture_calls_on", health.llm === "fixture" && health.calls === "on" ? "pass" : "fail", { health });
  done({ ok: true });
  const postgres = loadPostgresFactory(root);
  sql = postgres(DATABASE_URL, { max: 2 });

  // Phase 1: fully-aligned single-user live smoke in boardroom (warmup only).
  done = step("aligned_warmup_smoke_boardroom");
  const smoke = new Bench(900);
  smoke.authName = "Maya"; smoke.group = -2; smoke.zone = "boardroom"; smoke.continuousMover = false;
  await smoke.join();
  let aligned = { joined: Boolean(smoke.sessionId) };
  if (smoke.sessionId) {
    smoke.teleportTo(ZONE_ENTRY.boardroom);
    const placedSmoke = await pollGroupInZone([smoke], "boardroom", 15_000);
    const tok = await fetchSessionKey("Maya", "boardroom");
    const smokeMarker = `ALIGNEDSMOKE${Math.floor(randomBytes(3).readUIntBE(0, 3))}`;
    if (tok.key) smoke.admit("boardroom", tok.key);
    await sleep(600);
    await smoke.sendFinalTracked(`aligned smoke line ${smokeMarker}`, tok.key);
    await sleep(300);
    const post = await http(PORT, "POST", "/meetings", {
      user: "Maya",
      body: { zoneId: "boardroom", transcript: "Maya: partial aligned client copy", idempotencyKey: tok.key },
    });
    const got = post.json?.meetingId ? await http(PORT, "GET", `/meetings/${post.json.meetingId}`, { user: "Maya" }) : null;
    const savedText = typeof got?.json?.transcript === "string" ? got.json.transcript : "";
    aligned = {
      joined: true, placedSmoke, tokenStatus: tok.status, sessionKeyPresent: Boolean(tok.key),
      confirmations: { requests: smoke.endRequestsSeen, ready: smoke.endReadyReplies, unresolved: smoke.endUnresolvedReplies },
      postStatus: post.status, postMs: post.ms,
      meetingId: post.json?.meetingId ?? null,
      proposalCount: post.json?.proposedChanges?.length ?? null,
      savedHasServerMarker: savedText.includes(smokeMarker),
      savedHasPartialCopy: savedText.includes("partial aligned client copy"),
      savedLineCount: savedText ? savedText.split("\n").length : 0,
    };
    waveMeetings.alignedWarmup = aligned;
    try { await smoke.room.leave(); } catch { /* gone */ }
  }
  check("aligned_warmup_smoke_server_finals_win",
    aligned.joined && aligned.tokenStatus === 200 && aligned.postStatus === 201 &&
    aligned.confirmations?.ready >= 1 && aligned.confirmations?.unresolved === 0 &&
    aligned.savedHasServerMarker && !aligned.savedHasPartialCopy ? "pass" : "fail", aligned);
  done({ ok: aligned.postStatus === 201 });

  // Phase 2: join 100 and place groups.
  phase = "warmup";
  done = step("join_100");
  clients = Array.from({ length: CLIENTS }, (_, i) => new Bench(i));
  allClientsRef.list = clients;
  for (const c of clients) if (c.group >= 0) groupClients[c.group].push(c);
  await joinAll(clients);
  const joined = clients.filter((c) => c.sessionId);
  check("join_100", joined.length === CLIENTS ? "pass" : "fail", {
    joined: joined.length, requested: CLIENTS,
    failures: clients.filter((c) => c.joinError).map((c) => ({ idx: c.idx, error: c.joinError })).slice(0, 5),
    joinMsP50: summarise(clients.map((c) => c.joinMs)).p50,
  });
  done({ ok: joined.length === CLIENTS, joined: joined.length });
  if (joined.length < 90) throw new Error(`only ${joined.length}/100 clients joined; aborting sustained run`);

  done = step("zone_placement_groups");
  for (const c of joined) if (c.group >= 0) c.teleportTo(ZONE_ENTRY[c.zone]);
  const placedPerGroup = [];
  for (let g = 0; g < 4; g += 1) placedPerGroup.push(await pollGroupInZone(groupClients[g], GROUP_ZONES[g], 20_000));
  check("zone_placement_4_groups_of_10", placedPerGroup.every((n) => n >= GROUP_SIZE - 1) ? "pass" : "fail",
    { perGroup: placedPerGroup, zones: GROUP_ZONES });
  done({ ok: placedPerGroup.every((n) => n >= GROUP_SIZE - 1), placedPerGroup });

  // Token pre-checks (warmup): leader + second member share a session; wrong zone 403.
  done = step("warmup_token_precheck");
  const preprints = [];
  let secondMemberSame = true;
  for (let g = 0; g < 4; g += 1) {
    const a = await fetchSessionKey(groupClients[g][2].authName, GROUP_ZONES[g]);
    const b = await fetchSessionKey(groupClients[g][3].authName, GROUP_ZONES[g]);
    preprints.push(fingerprint(a.key));
    if (!(a.key && b.key === a.key)) secondMemberSame = false;
  }
  const wrongZone = await fetchSessionKey(groupClients[0][2].authName, "project_room");
  check("warmup_tokens_shared_session_per_group", secondMemberSame && preprints.every(Boolean) ? "pass" : "fail",
    { sessionPrints: preprints, secondMemberSame });
  check("warmup_token_wrong_zone_forbidden", wrongZone.status === 403 ? "pass" : "fail", { status: wrongZone.status });
  done({ ok: secondMemberSame });

  // Warmup load: continuous movers + group bursts/captions.
  for (const c of joined) if (c.continuousMover) c.startMoving();
  startGroupTimers(groupClients);
  const warmupStart = Date.now();
  while (Date.now() - warmupStart < WARMUP_MS) await sleep(500);
  const warmupAck = summariseCore(joined.flatMap((c) => c.ackLatAll));
  check("warmup_movement_acks", warmupAck.n > 100 ? "pass" : "fail", { ackMs: warmupAck });
  // Reset accumulators/buckets for the steady window.
  for (const c of clients) {
    c.ackLatBucket = []; c.patchGapBucket = []; c.patchesBucket = 0; c.lastPatchPerf = null;
    c.ackLatAll = []; c.patchGapAll = [];
  }
  prevTotals = totalsNow(); prevTransportBytes = transportBytesNow();
  prevServerSample = { ticks: procSample(server.pid).ticks, at: Date.now() };
  prevHarnessCpu = process.cpuUsage();
  done = step("warmup_done");
  done({ ok: true });

  // Phase 3: sustained window.
  phase = "steady";
  steadyStartEpochMs = Date.now();
  artifact.steadyStartEpochMs = steadyStartEpochMs;
  artifact.steadyEndEpochMs = steadyStartEpochMs + STEADY_MS;
  done = step("steady_window_start");
  done({ ok: true });
  let nextWave = 0;
  while (Date.now() - steadyStartEpochMs < STEADY_MS) {
    if (nextWave < WAVE_DEFS.length) {
      const at = steadyStartEpochMs + Math.round(WAVE_DEFS[nextWave].frac * STEADY_MS);
      if (Date.now() >= at) {
        await runWave(nextWave, WAVE_DEFS[nextWave].kind);
        nextWave += 1;
        continue;
      }
    }
    await sleep(500);
  }
  phase = "post";
  for (const c of clients) c.stopMoving();
  stopGroupTimers();
  await sleep(3000); // in-flight acks settle into post sample (not bucketed as steady)
  sampleBucket();

  // Phase 4: post-window verification (labelled post; load has stopped).
  done = step("post_window_verification");
  const allWaveIds = [];
  for (const w of Object.values(waveMeetings)) {
    if (!Array.isArray(w)) continue;
    for (const rec of w) if (rec?.meetingId) allWaveIds.push(rec.meetingId);
  }
  if (sql && allWaveIds.length > 0) {
    const finalDone = await pollIndexed(allWaveIds, 120_000);
    check("post_indexing_all_wave_meetings_done", Object.keys(finalDone).length === allWaveIds.length ? "pass" : "fail",
      { indexed: Object.keys(finalDone).length, expected: allWaveIds.length });
  }
  // Saved-source verification per wave meeting.
  const savedReport = [];
  for (let w = 0; w < WAVE_DEFS.length; w += 1) {
    for (let g = 0; g < 4; g += 1) {
      const rec = waveMeetings[w]?.[g];
      if (!rec?.meetingId) { savedReport.push({ wave: w, g, missing: true }); continue; }
      const got = await http(PORT, "GET", `/meetings/${rec.meetingId}`, { user: "Maya" });
      const text = typeof got.json?.transcript === "string" ? got.json.transcript : "";
      const entry = {
        wave: w, g, kind: WAVE_DEFS[w].kind, status: got.status,
        lineCount: text ? text.split("\n").length : 0,
        transcriptPrint: fingerprint(text),
        partialLeaked: text.includes("partial client copy"),
      };
      if (WAVE_DEFS[w].kind === "marker") {
        entry.ownMarkerPresent = text.includes(rec.marker);
        entry.otherGroupMarkersPresent = [0, 1, 2, 3].filter((og) => og !== g)
          .map((og) => waveMeetings[w]?.[og]?.marker).filter(Boolean)
          .some((m) => text.includes(m));
        entry.expectedLines = 3;
      } else {
        entry.fixtureHashMatches = fingerprint(text) === FIXTURE_HASH;
        entry.expectedLines = 5;
      }
      savedReport.push(entry);
    }
  }
  const savedOk = savedReport.every((e) => !e.missing && e.status === 200 && !e.partialLeaked &&
    e.lineCount === e.expectedLines &&
    (e.kind === "fixture" ? e.fixtureHashMatches : (e.ownMarkerPresent && !e.otherGroupMarkersPresent)));
  check("saved_transcripts_separation_and_server_finals", savedOk ? "pass" : "fail", { meetings: savedReport });
  artifact.savedTranscripts = savedReport;

  if (sql) {
    const meetingIdsAll = [...allWaveIds, ...(waveMeetings.alignedWarmup?.meetingId ? [waveMeetings.alignedWarmup.meetingId] : [])];
    const evRows = await sql`SELECT source_id, count(*)::int AS n FROM evidence_documents
      WHERE workspace_id = ${WORKSPACE_ID} AND source_type = 'meeting' GROUP BY source_id`;
    const evByMeeting = Object.fromEntries(evRows.map((r) => [r.source_id, r.n]));
    const linkRows = await sql`SELECT meeting_id, entity_kind, entity_id, confidence, source FROM entity_links WHERE workspace_id = ${WORKSPACE_ID}`;
    const linksByMeeting = {};
    for (const l of linkRows) (linksByMeeting[l.meeting_id] ??= []).push({ kind: l.entity_kind, entityId: l.entity_id, confidence: l.confidence, source: l.source });
    const jobRows = await sql`SELECT source_id, status FROM indexing_jobs WHERE workspace_id = ${WORKSPACE_ID} AND source_type = 'meeting'`;
    const jobByMeeting = Object.fromEntries(jobRows.map((r) => [r.source_id, r.status]));
    const countRows = await sql`SELECT count(*)::int AS n FROM meetings WHERE workspace_id = ${WORKSPACE_ID}`;
    // Marker evidence sources (booleans only in the artifact).
    const markerEvidence = [];
    for (let w = 0; w < WAVE_DEFS.length; w += 1) {
      if (WAVE_DEFS[w].kind !== "marker") continue;
      for (let g = 0; g < 4; g += 1) {
        const marker = waveMeetings[w]?.[g]?.marker;
        if (!marker) continue;
        const rows = await sql`SELECT source_id FROM evidence_documents WHERE workspace_id = ${WORKSPACE_ID} AND text LIKE ${"%" + marker + "%"}`;
        const sources = [...new Set(rows.map((r) => r.source_id))];
        markerEvidence.push({ wave: w, g, onlyOwnMeeting: sources.length === 1 && sources[0] === waveMeetings[w][g].meetingId });
      }
    }
    const expectedLinksOk = [];
    for (let w = 0; w < WAVE_DEFS.length; w += 1) {
      for (let g = 0; g < 4; g += 1) {
        const rec = waveMeetings[w]?.[g];
        const links = rec ? (linksByMeeting[rec.meetingId] ?? []) : [];
        let ok;
        if (WAVE_DEFS[w].kind === "fixture") {
          ok = links.length === 1 && links[0].kind === "project" && links[0].entityId === DEMO.projectId && links[0].confidence === "explicit";
        } else if (g === 2) {
          ok = links.length === 1 && links[0].kind === "project" && links[0].entityId === DEMO.projectId && links[0].source === "validated-context";
        } else {
          ok = links.length === 0;
        }
        expectedLinksOk.push({ wave: w, g, ok, links });
      }
    }
    check("db_evidence_and_exact_links_per_meeting",
      meetingIdsAll.every((id) => (evByMeeting[id] ?? 0) >= 1) &&
      markerEvidence.every((m) => m.onlyOwnMeeting) &&
      expectedLinksOk.every((e) => e.ok) ? "pass" : "fail", {
        meetingsTotal: countRows[0].n, expectedMeetings: meetingIdsAll.length,
        jobsDone: meetingIdsAll.filter((id) => jobByMeeting[id] === "done").length,
        markerEvidence, links: expectedLinksOk,
      });
    artifact.db = { meetingsTotal: countRows[0].n, evidenceByMeeting: evByMeeting, linksByMeeting };
  }

  // Retrieval after load (second authorised user + non-member isolation).
  const lastMarkerWave = WAVE_DEFS.length - 1;
  const askFinal = await askWhy("Arjun");
  const citFinal = askCitations(askFinal, lastMarkerWave);
  const refsFinal = (askFinal.json?.claims ?? []).flatMap((c) => c.evidence ?? []);
  // Ranking across several equally-scored linked G2 marker meetings is
  // not pinned to the latest wave (observed in smoke), so the pass
  // condition is: at least one linked project_room (g2) marker excerpt
  // is retrieved with its own marker, and no other group's marker
  // excerpt appears. Per-wave citation booleans are recorded under load.
  const g2WavesFound = [];
  const otherGroupExcerptsFound = [];
  for (let w = 0; w < WAVE_DEFS.length; w += 1) {
    if (WAVE_DEFS[w].kind !== "marker") continue;
    for (let g = 0; g < 4; g += 1) {
      const rec = waveMeetings[w]?.[g];
      if (!rec?.marker) continue;
      const hit = refsFinal.filter((r) => r.sourceId === rec.meetingId)
        .some((r) => String(r.excerpt ?? "").includes(rec.marker));
      if (!hit) continue;
      if (g === 2) g2WavesFound.push(w); else otherGroupExcerptsFound.push({ wave: w, g });
    }
  }
  check("ask_second_user_retrieves_linked_project_room_marker",
    askFinal.status === 200 && g2WavesFound.length >= 1 && otherGroupExcerptsFound.length === 0 ? "pass" : "fail", {
      status: askFinal.status, kind: askFinal.json?.kind ?? null, ms: askFinal.ms,
      citedMeetingIdsCount: new Set(refsFinal.filter((r) => r.sourceType === "meeting").map((r) => r.sourceId)).size,
      g2MarkerWavesFound: g2WavesFound, otherGroupMarkerExcerptsFound: otherGroupExcerptsFound,
      citedByGroupLastWave: citFinal.citedByGroup,
    });
  const zoe = await askWhy("Zoe");
  const zoeBody = JSON.stringify(zoe.json ?? {});
  const anyMarker = Object.values(waveMeetings).flatMap((w) => Array.isArray(w) ? w.map((r) => r?.marker) : [])
    .filter(Boolean);
  check("ask_non_member_no_leak",
    (([401, 403, 404].includes(zoe.status)) || (zoe.status === 200 && zoe.json?.kind === "abstained" &&
      !anyMarker.some((m) => zoeBody.includes(m)) && !zoeBody.includes(DEMO.projectId))) ? "pass" : "fail",
    { status: zoe.status, kind: zoe.json?.kind ?? null, markerLeaked: anyMarker.some((m) => zoeBody.includes(m)) });

  // Consolidation: per-marker Ask attribution. For the first and last
  // marker waves, ask as Arjun about each group's unique marker and
  // require the cited evidence to come from THAT group's meeting of
  // that wave (excerpt contains its marker, no other group's marker
  // excerpt in the same answer). Booleans/counts only — the marker
  // literals and question text are never written to the artifact.
  // Non-project-room marker meetings have no entity link (no proposals
  // -> no record-link; bookings create none), so a fail here is a
  // measured retrieval/link boundary, preserved as-is.
  for (const w of [0, WAVE_DEFS.length - 1]) {
    if (WAVE_DEFS[w]?.kind !== "marker") continue;
    for (let g = 0; g < 4; g += 1) {
      const rec = waveMeetings[w]?.[g];
      if (!rec?.marker || !rec?.meetingId) continue;
      const others = [0, 1, 2, 3].filter((og) => og !== g).map((og) => waveMeetings[w]?.[og]?.marker).filter(Boolean);
      const res = await http(PORT, "POST", "/ask/v2", {
        user: "Arjun", body: { question: `Why is the Acme Payments Integration blocked, and what about the vendor slot ${rec.marker}?` },
      });
      const refs = (res.json?.claims ?? []).flatMap((c) => c.evidence ?? []);
      const ownCited = refs.some((r) => r.sourceId === rec.meetingId && String(r.excerpt ?? "").includes(rec.marker));
      const otherLeak = refs.some((r) => others.some((m) => String(r.excerpt ?? "").includes(m)));
      const anyCited = refs.some((r) => r.sourceId === rec.meetingId);
      check(`ask_marker_attribution_w${w}_g${g}`, res.status === 200 && ownCited && !otherLeak ? "pass" : "fail", {
        status: res.status, kind: res.json?.kind ?? null, ms: res.ms,
        ownMeetingCited: anyCited, ownMarkerExcerpt: ownCited, otherMarkerLeaked: otherLeak,
        refsCount: refs.length,
      });
    }
  }
  done({ ok: savedOk });

  // Cleanup (only this harness's clients/server; DB teardown is a runbook step).
  for (const c of clients) { try { await c.room?.leave(); } catch { /* gone */ } }

  // Derived sustained summaries.
  const achievedSeries = buckets.map((b) => b.achievedClients);
  const ackAll = clients.flatMap((c) => c.ackLatAll);
  const gapAll = clients.flatMap((c) => c.patchGapAll);
  const saveLat = waves.flatMap((w) => w.groups.flatMap((g) => g.attemptLatenciesMs ?? []));
  const indexLat = waves.flatMap((w) => Object.values(w.indexedLatencyMs ?? {}).filter((v) => v !== null));
  const transportSteadyBytes = buckets.reduce((a, b) => a + (b.transportReceivedBytesDelta ?? 0), 0);
  const counterTotals = { joinWarmup: null, steady: null, post: null };
  // Final transport snapshot merged from per-client counters (phases are
  // approximate vs the planned window; bucket deltas are the primary series).
  const snaps = clients.map((c) => c.transportCounter?.snapshot()).filter(Boolean);
  artifact.transportFinalSnapshot = {
    mappedClients: snaps.length,
    joinWarmupReceivedBytes: snaps.reduce((a, s) => a + (s.joinWarmup?.received?.bytes ?? 0), 0),
    steadyReceivedBytes: snaps.reduce((a, s) => a + (s.steady?.received?.bytes ?? 0), 0),
    postReceivedBytes: snaps.reduce((a, s) => a + (s.post?.received?.bytes ?? 0), 0),
  };
  artifact.derived = {
    steadyActualMs: steadyStartEpochMs ? Date.now() - steadyStartEpochMs : null,
    buckets: buckets.length,
    achievedClients: summarise(achievedSeries),
    fractionBucketsAt100: achievedSeries.length ? Math.round((achievedSeries.filter((v) => v === 100).length / achievedSeries.length) * 1000) / 10 : null,
    // Overall percentiles use the index-based core summarise (no
    // Math.max(...xs) spread, which overflows V8 on >~120k values);
    // per-bucket summaries above use stats.mjs nearest-rank.
    ackMsOverall: summariseCore(ackAll),
    patchGapMsOverall: summariseCore(gapAll),
    saveLatencyMs: summarise(saveLat),
    indexedLatencyMs: summarise(indexLat),
    transportReceivedBytesSteadyFromBuckets: transportSteadyBytes,
    transportBytesPerClientPerSec: Math.round((transportSteadyBytes / (STEADY_MS / 1000) / CLIENTS) * 10) / 10,
    serverRssPeakMb: buckets.length ? Math.max(...buckets.map((b) => b.serverRssMb ?? 0)) : null,
    serverCpuPctOneCorePeakBucket: buckets.length ? Math.max(...buckets.map((b) => b.serverCpuPctOneCore ?? 0)) : null,
    harnessCpuPctOneCorePeakBucket: buckets.length ? Math.max(...buckets.map((b) => b.harnessCpuPctOneCore ?? 0)) : null,
    firstFailurePreserved: firstFailures[0] ?? null,
  };
  artifact.waveMeetings = strippedWaveMeetings();
  artifact.serverLogTail = server.log.slice(-30);
  const fails = checks.filter((c) => c.status === "fail");
  artifact.verdict = {
    pass: checks.filter((c) => c.status === "pass").length,
    fail: fails.length,
    gap: checks.filter((c) => c.status === "gap").length,
    observed: checks.filter((c) => c.status === "observed").length,
    totalMs: Date.now() - startedAt,
  };
  writeFinal();
  console.log(`[sustained] verdict=${JSON.stringify(artifact.verdict)} -> ${OUT}`);
  await server.stop();
  clearInterval(sampler);
  if (sql) await sql.end().catch(() => undefined);
  process.exit(fails.length > 0 ? 3 : 0);
} catch (err) {
  await failFinish(err);
}
