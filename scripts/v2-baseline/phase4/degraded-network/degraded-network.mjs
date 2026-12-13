// Phase 4A.3 degraded-network check (verification only, no product
// changes): the real built office server + real @colyseus/sdk transport,
// two matched short sessions of 100 joined clients each.
//
//   normal  — all 100 clients connect directly to the server (loopback).
//   delayed — the same 100 clients, except a small impaired cohort (13:
//             10 movers + room-A sender + one receiver in each room)
//             connects through an isolated loopback TCP relay
//             (relay.mjs) adding bounded bidirectional latency + jitter.
//             The other 87 clients are unmodified direct controls in the
//             same session, and the normal session is the matched
//             all-direct control. Clients themselves are never modified.
//
// Both sessions: 20 movers at the product 20 Hz (10 cohort-A + 10
// cohort-B, rotating headings as in the 4A.1/4A.3 harnesses), caption
// probes from meeting_a and meeting_b during the movement window, then
// motion stops with a final zero-direction intent per mover and
// convergence is timed until (a) the mover's own state acks the final
// seq and (b) an independent direct observer client sees the same
// final seq/position, plus a stability recheck after a pause.
//
// Honest labels (repeated in the artifact): this is DELAYED TRANSPORT on
// loopback, not a real WAN (single sandbox, co-resident server+harness);
// the relay adds latency/jitter only — TCP still gives loss-free,
// in-order delivery, so packet loss and reordering are NOT modelled;
// no sender pause is applied (the earlier 4A.3 send-pause was a
// client-side simulation, a different impairment); SDK reconnection is
// disabled in the harness so unexpected leaves are counted, and no
// reconnect is exercised; captions are synthetic interim `caption_send`
// inputs (final:false, no LiveKit/media); placement uses the dev-only
// teleport_admin; the server runs the in-memory repo + FixtureLlm (no
// DATABASE_URL, no provider keys — movement/captions are room-local
// paths, as in the 4A.1 ladder). The shared demo is only health-checked
// (loopback :2567) before/after and never touched. Artifact holds
// aggregate metrics only: no caption text (probe ids + hashes), no
// tokens, no credentials.
//
//   node scripts/v2-baseline/phase4/degraded-network/degraded-network.mjs \
//     --port 3067 --relay-port 3068 --commit <sha> \
//     --move-ms 20000 --base-delay-ms 75 --jitter-ms 50 --seed 12345 \
//     --out docs/benchmarks/v2/phase4-degraded-network/degraded-network.json
//
// Exit: 0 = no failed checks, 3 = finished with failed checks
// (artifact still written, failures preserved), 2 = fatal.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, DEFAULT_LOOK, ZONE_ENTRY,
  sleep, loadSdk, spawnServer, waitHealth, waitPortFree, parseArgs, scrub, hostInfo,
} from "../recovery/server-env.mjs";
import { summarise } from "../stats.mjs";
import { createDelayedRelay } from "./relay.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port ?? 3067);
const RELAY_PORT = Number(args["relay-port"] ?? 3068);
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "docs/benchmarks/v2/phase4-degraded-network/degraded-network.json");
const MOVE_MS = Number(args["move-ms"] ?? 20_000);
const BASE_DELAY_MS = Number(args["base-delay-ms"] ?? 75);
const JITTER_MS = Number(args["jitter-ms"] ?? 50);
const SEED = Number(args.seed ?? 12345);
const DEMO_PORT = Number(args["demo-port"] ?? 2567);
const CLIENTS = 100;

// Cohort layout (identical indices in both sessions).
const MOVER_A = Array.from({ length: 10 }, (_, i) => i); // 0-9
const MOVER_B = Array.from({ length: 10 }, (_, i) => 10 + i); // 10-19
const OBSERVER_IDX = 20;
const ROOM_A_IDX = Array.from({ length: 10 }, (_, i) => 80 + i); // meeting_a
const ROOM_B_IDX = Array.from({ length: 10 }, (_, i) => 90 + i); // meeting_b
const ROOM_A_SENDER = 80;
const ROOM_B_SENDER = 90;
const IMPAIRED_IDX = new Set([...MOVER_A, 80, 82, 92]); // 13 in delayed session
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

const startedAt = Date.now();
const checks = [];
const steps = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[degraded] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  checks.push({ name, status, evidence });
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 260)}`);
}

async function demoHealth() {
  try {
    const res = await fetch(`http://127.0.0.1:${DEMO_PORT}/health`, { signal: AbortSignal.timeout(3000) });
    const json = await res.json().catch(() => null);
    return {
      reachable: true, status: res.status, ok: json?.ok ?? null,
      version: json?.version ?? null, authMode: json?.authMode ?? null,
      llm: json?.llm ?? null, calls: json?.calls ?? null,
    };
  } catch (err) {
    return { reachable: false, error: err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120) };
  }
}

/** Raw-socket HTTP health round trip timed on this loopback (direct or via relay). */
function rawHealthRtt(port) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.connect({ host: "127.0.0.1", port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch { /* gone */ }
      resolve(ok ? Date.now() - t0 : null);
    };
    const timer = setTimeout(() => finish(false), 5000);
    sock.once("connect", () => {
      sock.write("GET /health HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    });
    sock.on("data", () => { /* wait for close */ });
    sock.once("close", () => { clearTimeout(timer); finish(true); });
    sock.once("error", () => { clearTimeout(timer); finish(false); });
  });
}

async function relayRttProbe() {
  const direct = [];
  const relayed = [];
  for (let i = 0; i < 5; i += 1) {
    const d = await rawHealthRtt(PORT);
    if (d !== null) direct.push(d);
    const r = await rawHealthRtt(RELAY_PORT);
    if (r !== null) relayed.push(r);
  }
  const directMs = summarise(direct);
  const relayMs = summarise(relayed);
  return {
    directSamplesMs: direct,
    relaySamplesMs: relayed,
    directMedianMs: directMs.p50,
    relayMedianMs: relayMs.p50,
    addedRttMedianMs: directMs.p50 !== null && relayMs.p50 !== null
      ? Math.round((relayMs.p50 - directMs.p50) * 10) / 10 : null,
    nominalAddedRttMs: { min: 2 * BASE_DELAY_MS, max: 2 * (BASE_DELAY_MS + JITTER_MS) },
    note: "raw loopback HTTP/1.0 health request/response; relay median minus direct median estimates the added round-trip delay through the relay (server processing is common to both)",
  };
}

function machineInfo() {
  const info = { host: hostInfo() };
  try {
    const mem = fs.readFileSync("/proc/meminfo", "utf8");
    const total = mem.match(/^MemTotal:\s+(\d+) kB/m);
    info.memTotalMb = total ? Math.round(Number(total[1]) / 1024) : null;
  } catch { info.memTotalMb = null; }
  try {
    const cpu = fs.readFileSync("/proc/cpuinfo", "utf8");
    info.cpuModel = cpu.match(/model name\s+:\s+(.+)/)?.[1]?.trim() ?? null;
  } catch { info.cpuModel = null; }
  try { info.loadavgAtStart = os.loadavg().map((v) => Math.round(v * 100) / 100); } catch { info.loadavgAtStart = null; }
  return info;
}

// --- Bench client -------------------------------------------------------------
const { Client } = loadSdk(root);

class Bench {
  constructor(idx, delayedSession) {
    this.idx = idx;
    this.name = `deg-${idx}`;
    this.delayed = delayedSession && IMPAIRED_IDX.has(idx);
    this.moverA = MOVER_A.includes(idx);
    this.moverB = MOVER_B.includes(idx);
    this.mover = this.moverA || this.moverB;
    this.seq = 0;
    this.pending = new Map();
    this.ackLat = [];
    this.sentTotal = 0;
    this.errorCodes = [];
    this.leavesTotal = 0;
    this.unexpectedLeaves = 0;
    this.intentionalLeave = false;
    this.zoneEvents = 0;
    this.captionsReceived = []; // {probeId, delayMs, zoneAtReceipt, recvAtEpochMs}
    this.sessionId = null;
    this.ownZone = null;
    this.ownLastSeq = null;
    this.ownPos = null;
    this.playersSeenMax = 0;
    this.timer = null;
    this.joinMs = null;
    this.joinError = null;
    this.left = false;
    this.latestSeen = new Map(); // observer only: sessionId -> {x,z,lastSeq,atEpochMs}
  }

  attach(room) {
    this.room = room;
    this.sessionId = room.sessionId;
    if (typeof room.onLeave === "function") {
      room.onLeave(() => {
        this.leavesTotal += 1;
        this.left = true;
        if (!this.intentionalLeave) this.unexpectedLeaves += 1;
      });
    }
    room.onMessage("error", (m) => {
      this.errorCodes.push(m && typeof m === "object" && "code" in m ? String(m.code) : "unknown");
    });
    room.onMessage("zone_event", () => { this.zoneEvents += 1; });
    room.onMessage("records_changed", () => {});
    room.onMessage("chat", () => {});
    room.onMessage("chat_history", () => {});
    room.onMessage("meeting_invite", () => {});
    room.onMessage("caption", (msg) => {
      try {
        const text = typeof msg?.text === "string" ? msg.text : "";
        const match = /DegradedNetProbe ([A-Z]\d+)/.exec(text);
        this.captionsReceived.push({
          probeId: match ? match[1] : "unknown",
          delayMs: typeof msg?.ts === "number" ? Date.now() - msg.ts : null,
          zoneAtReceipt: this.ownZone,
          recvAtEpochMs: Date.now(),
        });
      } catch { /* absence counted in tally */ }
    });
    room.onStateChange((state) => {
      try {
        const players = state.players;
        if (players && typeof players.size === "number" && players.size > this.playersSeenMax) {
          this.playersSeenMax = players.size;
        }
        if (this.idx === OBSERVER_IDX && players) {
          const now = Date.now();
          for (const sid of [...MOVER_A, ...MOVER_B].map((i) => this.sessionIdByIdx?.[i]).filter(Boolean)) {
            const p = players.get(sid);
            if (p && typeof p.lastSeq === "number") {
              this.latestSeen.set(sid, { x: p.x, z: p.z, lastSeq: p.lastSeq, atEpochMs: now });
            }
          }
        }
        const me = players?.get?.(this.sessionId);
        if (!me) return;
        this.ownZone = me.zoneId || null;
        if (typeof me.x === "number" && typeof me.z === "number") this.ownPos = { x: me.x, z: me.z };
        if (typeof me.lastSeq === "number") {
          this.ownLastSeq = me.lastSeq;
          if (this.pending.size > 0) {
            const now = Date.now();
            for (const [s, sentAt] of this.pending) {
              if (s <= me.lastSeq) { this.ackLat.push(now - sentAt); this.pending.delete(s); }
              else break;
            }
          }
        }
      } catch { /* gaps surface as absences */ }
    });
  }

  async join(serverPort, relayPort) {
    const url = this.delayed ? `http://127.0.0.1:${relayPort}` : `http://127.0.0.1:${serverPort}`;
    const client = new Client(url);
    client.auth.token = `dev:${this.name}`;
    this.client = client;
    const t0 = Date.now();
    try {
      const room = await client.joinOrCreate("office", {
        protocol: PROTOCOL_VERSION, workspaceId: WORKSPACE_ID,
        displayName: this.name, look: DEFAULT_LOOK,
      });
      room.reconnection.enabled = false; // counted, not masked; no reconnect exercised here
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
      if (this.pending.size > 2000) this.pending.delete(this.pending.keys().next().value);
    }, 50);
  }

  stopMoving() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  teleportTo(entry) {
    try { this.room?.send("teleport_admin", { x: entry.x, z: entry.z }); } catch { /* poll below */ }
  }
}

async function joinAll(clients, serverPort, relayPort) {
  for (let i = 0; i < clients.length; i += 20) {
    await Promise.all(clients.slice(i, i + 20).map((c) => c.join(serverPort, relayPort)));
    await sleep(120);
  }
  const byIdx = {};
  for (const c of clients) if (c.sessionId) byIdx[c.idx] = c.sessionId;
  for (const c of clients) c.sessionIdByIdx = byIdx;
}

async function pollInZone(members, zoneId, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const n = members.filter((c) => c.ownZone === zoneId).length;
    if (n >= members.length) return n;
    await sleep(300);
  }
  return members.filter((c) => c.ownZone === zoneId).length;
}

// --- Artifact -------------------------------------------------------------------
const artifact = {
  kind: "phase4a3-degraded-network",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  config: {
    clients: CLIENTS,
    movers: { cohortAIdx: MOVER_A, cohortBIdx: MOVER_B, moverRateHz: 20 },
    impairedIdxInDelayedSession: [...IMPAIRED_IDX].sort((a, b) => a - b),
    impairedCount: IMPAIRED_IDX.size,
    rooms: {
      meeting_a: { zoneId: "meeting_a", participantIdx: ROOM_A_IDX, senderIdx: ROOM_A_SENDER },
      meeting_b: { zoneId: "meeting_b", participantIdx: ROOM_B_IDX, senderIdx: ROOM_B_SENDER },
    },
    moveMs: MOVE_MS,
    relay: { baseDelayMsPerDirection: BASE_DELAY_MS, jitterMsPerDirection: JITTER_MS, seed: SEED, listenPort: RELAY_PORT, targetPort: PORT },
    serverPort: PORT,
  },
  machine: machineInfo(),
  labelling: {
    impairment: "delayed transport only: isolated loopback TCP relay adds bounded per-direction latency+jitter to impaired clients; byte order preserved (monotonic release clamp), queue bound pauses source (backpressure); no loss/reordering/duplication/bandwidth cap added",
    notASenderPause: "no client send-pause is applied here; the earlier 4A.3 send-pause degraded a sender's own sends locally and was labelled simulated — a different impairment from transport delay",
    notPacketLoss: "loopback TCP is reliable and ordered; loss/reordering impairments are not modelled or claimed",
    notReconnect: "SDK reconnection disabled in this harness; no disconnect/reconnect is exercised; unexpected leaves are counted",
    notAWan: "single Docker Cloud sandbox, loopback relay between harness clients and server on the same VM; no Internet/WAN path, ISP jitter/loss, or separate load-generator machine",
    controls: "normal session (all direct) plus, inside the delayed session, the 87 direct clients including matched cohort-B movers and direct caption receivers",
    captions: "synthetic interim caption_send inputs (final:false) over the real SDK transport; server broadcasts within the speaker zone; no LiveKit/media, no provider calls",
    server: "built product server, in-memory repo + FixtureLlm (no DATABASE_URL / provider keys; movement and captions are room-local paths, as in the 4A.1 ladder); dev teleport_admin placement labelled",
    placement: "dev teleport_admin to zone entries for the two caption rooms; zone membership polled from server state",
    demo: "shared demo on :2567 only health-checked before/after; machine network settings untouched; relay binds loopback only",
  },
  checks, steps,
  sessions: {},
};
function writeArtifact(final = false) {
  try {
    fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
    if (final) artifact.finishedAtEpochMs = Date.now();
    fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  } catch { /* final write attempted again by caller */ }
}

// --- One session ------------------------------------------------------------------
async function runSession(label, delayed) {
  const done = step(`session_${label}`);
  let server = spawnServer({ root, port: PORT, commit: COMMIT });
  let relay = null;
  let clients = [];
  const session = { label, delayed, startedAtEpochMs: Date.now() };
  const probeTimers = [];
  try {
    const health = await waitHealth(PORT);
    session.health = { ok: health.ok ?? null, version: health.version ?? null, llm: health.llm ?? null, calls: health.calls ?? null, authMode: health.authMode ?? null };
    check(`${label}_server_health_fixture`, health.llm === "fixture" ? "pass" : "fail", { health: session.health });

    if (delayed) {
      relay = await createDelayedRelay({
        listenPort: RELAY_PORT, targetPort: PORT,
        baseDelayMs: BASE_DELAY_MS, jitterMs: JITTER_MS, seed: SEED,
      });
      session.relayRttProbe = await relayRttProbe();
      check(`${label}_relay_added_rtt_in_band`,
        session.relayRttProbe.addedRttMedianMs !== null &&
        session.relayRttProbe.addedRttMedianMs >= session.relayRttProbe.nominalAddedRttMs.min - 60 &&
        session.relayRttProbe.addedRttMedianMs <= session.relayRttProbe.nominalAddedRttMs.max + 120
          ? "pass" : "fail",
        session.relayRttProbe);
    }

    clients = Array.from({ length: CLIENTS }, (_, i) => new Bench(i, delayed));
    const tJoin = Date.now();
    await joinAll(clients, PORT, RELAY_PORT);
    session.joinWallMs = Date.now() - tJoin;
    const joined = clients.filter((c) => c.sessionId);
    const routeOf = (c) => (c.delayed ? "impaired" : "direct");
    check(`${label}_join_${CLIENTS}`, joined.length === CLIENTS ? "pass" : "fail", {
      joined: joined.length,
      requested: CLIENTS,
      joinFailures: clients.filter((c) => c.joinError).map((c) => ({ idx: c.idx, route: routeOf(c), error: c.joinError })).slice(0, 6),
      joinMsByRoute: {
        impaired: summarise(clients.filter((c) => c.delayed).map((c) => c.joinMs)),
        direct: summarise(clients.filter((c) => !c.delayed).map((c) => c.joinMs)),
      },
    });
    if (joined.length < 90) throw new Error(`session ${label}: only ${joined.length}/${CLIENTS} joined`);

    // Place caption rooms (dev teleport labelled); observer stays at spawn.
    for (const c of clients) {
      if (ROOM_A_IDX.includes(c.idx)) c.teleportTo(ZONE_ENTRY.meeting_a);
      if (ROOM_B_IDX.includes(c.idx)) c.teleportTo(ZONE_ENTRY.meeting_b);
    }
    const placedA = await pollInZone(clients.filter((c) => ROOM_A_IDX.includes(c.idx)), "meeting_a");
    const placedB = await pollInZone(clients.filter((c) => ROOM_B_IDX.includes(c.idx)), "meeting_b");
    session.placement = {
      meeting_a: placedA, meeting_b: placedB,
      observerZone: clients[OBSERVER_IDX].ownZone,
      observerIdx: OBSERVER_IDX,
    };
    check(`${label}_caption_room_placement`, placedA === ROOM_A_IDX.length && placedB === ROOM_B_IDX.length ? "pass" : "fail",
      { meeting_a: placedA, meeting_b: placedB, expectedEach: 10 });

    // Movement window with caption probes inside it.
    const probes = [];
    const sendProbe = (roomLabel, senderIdx) => {
      const sender = clients[senderIdx];
      const n = probes.filter((p) => p.room === roomLabel).length + 1;
      const probeId = `${roomLabel === "meeting_a" ? "A" : "B"}${n}`;
      const token = randomBytes(4).toString("hex");
      const text = `DegradedNetProbe ${probeId}:${token}`;
      const ts = Date.now();
      try { sender.room?.send("caption_send", { text, final: false, ts }); } catch { /* tally shows absence */ }
      probes.push({ probeId, room: roomLabel, senderIdx, senderRoute: routeOf(sender), sentAtEpochMs: ts });
    };
    const movers = clients.filter((c) => c.mover);
    const moveStart = Date.now();
    session.moveStartEpochMs = moveStart;
    for (const c of movers) c.startMoving();
    for (const frac of [0.2, 0.45, 0.7]) {
      probeTimers.push(setTimeout(() => sendProbe("meeting_a", ROOM_A_SENDER), Math.round(MOVE_MS * frac)));
      probeTimers.push(setTimeout(() => sendProbe("meeting_b", ROOM_B_SENDER), Math.round(MOVE_MS * frac) + 700));
    }
    await sleep(MOVE_MS);
    for (const t of probeTimers) clearTimeout(t);
    for (const c of movers) c.stopMoving();
    await sleep(900); // in-flight window acks settle (delayed RTT well under this)
    session.moveEndEpochMs = Date.now();

    // Freeze movement window ack stats (before final stop intents).
    const ackWindowByIdx = {};
    for (const c of movers) ackWindowByIdx[c.idx] = c.ackLat.slice();
    const unackedByIdx = Object.fromEntries(movers.map((c) => [c.idx, c.pending.size]));

    // Convergence: final zero-direction intent, then own ack + observer ack.
    const observer = clients[OBSERVER_IDX];
    const conv = new Map();
    for (const c of movers) {
      c.seq += 1;
      const sentAt = Date.now();
      try { c.room?.send("move_intent", { seq: c.seq, dx: 0, dz: 0, run: false }); } catch { /* conv polls show it */ }
      conv.set(c.idx, {
        idx: c.idx, cohort: c.moverA ? "A" : "B", route: routeOf(c),
        finalSeq: c.seq, finalSentAtEpochMs: sentAt,
        ownAckMs: null, observerAckMs: null, converged: false, stable: false,
        observerPosAtConvergence: null,
      });
    }
    const convDeadline = Date.now() + 12_000;
    while (Date.now() < convDeadline) {
      let all = true;
      for (const c of movers) {
        const rec = conv.get(c.idx);
        if (rec.ownAckMs === null && c.ownLastSeq !== null && c.ownLastSeq >= rec.finalSeq) {
          rec.ownAckMs = Date.now() - rec.finalSentAtEpochMs;
        }
        const obs = observer.latestSeen.get(c.sessionId);
        if (rec.observerAckMs === null && obs && obs.lastSeq >= rec.finalSeq) {
          rec.observerAckMs = Date.now() - rec.finalSentAtEpochMs;
          rec.observerPosAtConvergence = { x: obs.x, z: obs.z };
        }
        if (rec.ownAckMs === null || rec.observerAckMs === null) all = false;
        else rec.converged = true;
      }
      if (all) break;
      await sleep(100);
    }
    await sleep(900); // stability window: positions must not drift after final ack
    for (const c of movers) {
      const rec = conv.get(c.idx);
      const obs = observer.latestSeen.get(c.sessionId);
      rec.stable = Boolean(rec.converged && rec.observerPosAtConvergence && obs &&
        Math.abs(obs.x - rec.observerPosAtConvergence.x) < 1e-9 &&
        Math.abs(obs.z - rec.observerPosAtConvergence.z) < 1e-9 &&
        obs.lastSeq >= rec.finalSeq);
      rec.ownPosAtEnd = c.ownPos;
      rec.observerPosAtEnd = obs ? { x: obs.x, z: obs.z, lastSeq: obs.lastSeq } : null;
    }
    await sleep(600); // caption grace (last probe was at 0.7*MOVE_MS)
    const convergence = [...conv.values()];
    session.convergence = convergence;
    check(`${label}_convergence_all_movers`,
      convergence.every((r) => r.converged) ? "pass" : "fail", {
        converged: convergence.filter((r) => r.converged).length, movers: convergence.length,
        ownAckMs: summarise(convergence.map((r) => r.ownAckMs)),
        observerAckMs: summarise(convergence.map((r) => r.observerAckMs)),
        delayedObserverAckMs: summarise(convergence.filter((r) => r.route === "impaired").map((r) => r.observerAckMs)),
        directObserverAckMs: summarise(convergence.filter((r) => r.route === "direct").map((r) => r.observerAckMs)),
      });
    check(`${label}_convergence_positions_stable`,
      convergence.every((r) => r.stable) ? "pass" : "fail", {
        stable: convergence.filter((r) => r.stable).length, movers: convergence.length,
        unstableIdx: convergence.filter((r) => !r.stable).map((r) => r.idx),
      });

    // Caption tally: delivery completeness + isolation + per-path delay.
    const inZoneAtTally = (roomLabel) => clients
      .filter((c) => c.ownZone === roomLabel).map((c) => c.idx);
    const probeResults = [];
    const byPath = {};
    let isolationBreaches = 0;
    let inZoneNonParticipantReceipts = [];
    for (const probe of probes) {
      const expected = inZoneAtTally(probe.room);
      const receipts = {};
      const dupes = [];
      for (const c of clients) {
        for (const r of c.captionsReceived) {
          if (r.probeId !== probe.probeId) continue;
          if (receipts[c.idx]) dupes.push(c.idx);
          receipts[c.idx] = r;
          const receiverRoute = c.delayed ? "impaired" : "direct";
          const key = `${probe.room} ${probe.senderRoute}->${receiverRoute}`;
          (byPath[key] ??= []).push(r.delayMs);
          if (!expected.includes(c.idx)) {
            if (r.zoneAtReceipt === probe.room) {
              inZoneNonParticipantReceipts.push({ probeId: probe.probeId, idx: c.idx });
            } else {
              isolationBreaches += 1;
            }
          }
        }
      }
      probeResults.push({
        ...probe,
        tokenKept: false,
        expectedReceiverIdx: expected,
        receivedByIdx: Object.keys(receipts).map(Number).sort((a, b) => a - b),
        missingIdx: expected.filter((i) => !(i in receipts)),
        duplicateReceiptIdx: dupes,
      });
    }
    const captionComplete = probeResults.every((p) =>
      p.missingIdx.length === 0 && p.duplicateReceiptIdx.length === 0);
    session.captions = {
      probes: probeResults,
      byPathDelaysMs: Object.fromEntries(Object.entries(byPath).map(([k, v]) => [k, summarise(v)])),
      byPathDelayValuesMs: byPath,
      isolationBreaches,
      inZoneNonParticipantReceipts,
    };
    check(`${label}_caption_delivery_complete`, captionComplete ? "pass" : "fail", {
      probes: probeResults.map((p) => ({
        probeId: p.probeId, room: p.room, delivered: p.receivedByIdx.length,
        expected: p.expectedReceiverIdx.length, missingIdx: p.missingIdx, dupes: p.duplicateReceiptIdx,
      })),
    });
    check(`${label}_caption_isolation`, isolationBreaches === 0 ? "pass" : "fail", {
      breaches: isolationBreaches,
      definition: "receipt by a client whose zone at receipt was not the probe room (other placed room, observer/open floor, or any non-member)",
      inZoneNonParticipantReceipts,
    });

    // Per-cohort movement summaries (window only, frozen above).
    const ackOf = (idxs) => idxs.flatMap((i) => ackWindowByIdx[i] ?? []);
    session.movement = {
      cohortA: { route: delayed ? "impaired" : "direct", ackMs: summarise(ackOf(MOVER_A)) },
      cohortB: { route: "direct", ackMs: summarise(ackOf(MOVER_B)) },
      allMoversAckMs: summarise(ackOf([...MOVER_A, ...MOVER_B])),
      unackedAtWindowEndByIdx: unackedByIdx,
    };
    session.clients = clients.map((c) => ({
      idx: c.idx, route: routeOf(c),
      cohort: c.moverA ? "moverA" : c.moverB ? "moverB" : ROOM_A_IDX.includes(c.idx) ? "roomA" : ROOM_B_IDX.includes(c.idx) ? "roomB" : "idle",
      joined: Boolean(c.sessionId), joinMs: c.joinMs, joinError: c.joinError,
      sent: c.sentTotal,
      ackedInWindow: (ackWindowByIdx[c.idx] ?? []).length,
      unackedAtWindowEnd: unackedByIdx[c.idx] ?? null,
      errorsTotal: c.errorCodes.length,
      errorCodes: [...new Set(c.errorCodes)],
      unexpectedLeavesBeforeTeardown: c.unexpectedLeaves,
      zoneEvents: c.zoneEvents,
      playersSeenMax: c.playersSeenMax,
      ownZoneAtEnd: c.ownZone,
    }));

    const totalErrors = clients.reduce((a, c) => a + c.errorCodes.length, 0);
    const totalUnexpected = clients.reduce((a, c) => a + c.unexpectedLeaves, 0);
    check(`${label}_no_unexpected_disconnects`, totalUnexpected === 0 ? "pass" : "fail", {
      unexpectedLeaves: totalUnexpected,
      unexpectedByIdx: clients.filter((c) => c.unexpectedLeaves > 0).map((c) => ({ idx: c.idx, n: c.unexpectedLeaves })),
    });
    check(`${label}_errors_zero`, totalErrors === 0 ? "pass" : "fail", {
      totalErrors,
      byCode: clients.flatMap((c) => c.errorCodes).reduce((acc, code) => { acc[code] = (acc[code] ?? 0) + 1; return acc; }, {}),
    });

    // Teardown this session only.
    for (const t of probeTimers) clearTimeout(t);
    for (const c of clients) c.stopMoving();
    for (const c of clients) {
      c.intentionalLeave = true;
      try { await c.room?.leave(); } catch { /* gone */ }
    }
    await sleep(400);
    if (relay) session.relayStats = relay.stats();
    session.serverLogTail = server.log.slice(-30);
    session.finishedAtEpochMs = Date.now();
    artifact.sessions[label] = session;
    done({ ok: true, joined: joined.length });
    writeArtifact();
    return session;
  } finally {
    for (const t of probeTimers) clearTimeout(t);
    for (const c of clients) { c.stopMoving(); c.intentionalLeave = true; }
    for (const c of clients) { try { await c.room?.leave(); } catch { /* gone */ } }
    if (relay) await relay.close().catch(() => undefined);
    await server.stop().catch(() => undefined);
    await waitPortFree(PORT).catch(() => undefined);
  }
}

// --- Main -------------------------------------------------------------------------
let fatal = null;
try {
  artifact.demoHealthBefore = await demoHealth();
  check("demo_health_before_observed", artifact.demoHealthBefore.reachable ? "observed" : "fail",
    { before: artifact.demoHealthBefore, note: "shared demo health only; never contacted beyond GET /health" });

  const normal = await runSession("normal", false);
  const delayed = await runSession("delayed", true);

  // Relay actual applied delay (per-direction chunk release delays).
  const up = delayed.relayStats?.clientToServer?.actualDelayMs;
  const down = delayed.relayStats?.serverToClient?.actualDelayMs;
  const inBand = (s) => s && s.p50 !== null && s.p50 >= BASE_DELAY_MS - 20 && s.p50 <= BASE_DELAY_MS + JITTER_MS + 25;
  check("delayed_relay_actual_delay_in_band", inBand(up) && inBand(down) ? "pass" : "fail", {
    configuredPerDirectionMs: { base: BASE_DELAY_MS, jitter: JITTER_MS },
    clientToServer: up, serverToClient: down,
    connectionsAccepted: delayed.relayStats?.connectionsAccepted ?? null,
    errors: delayed.relayStats?.errors ?? null,
    backpressurePauses: {
      up: delayed.relayStats?.clientToServer?.backpressurePauses ?? null,
      down: delayed.relayStats?.serverToClient?.backpressurePauses ?? null,
    },
  });

  // The impairment must actually show up end-to-end (sanity, not a claim):
  // cohort-A ack p50 rises in the delayed session vs its normal self and
  // vs matched direct cohort-B movers in the same delayed session.
  const aNormal = normal.movement.cohortA.ackMs.p50;
  const aDelayed = delayed.movement.cohortA.ackMs.p50;
  const bDelayed = delayed.movement.cohortB.ackMs.p50;
  check("delayed_impaired_ack_shift_visible",
    aNormal !== null && aDelayed !== null && bDelayed !== null &&
    aDelayed - aNormal >= 80 && aDelayed - bDelayed >= 80 ? "pass" : "fail", {
      cohortA_p50_normalMs: aNormal,
      cohortA_p50_delayedMs: aDelayed,
      cohortB_p50_delayedMs: bDelayed,
      shiftVsOwnNormalMs: aNormal !== null && aDelayed !== null ? aDelayed - aNormal : null,
      shiftVsMatchedControlMs: aDelayed !== null && bDelayed !== null ? aDelayed - bDelayed : null,
      thresholdMs: 80,
      note: "sanity that the relay delay reached the SDK transport; ack also includes one server tick + patch interval even on loopback",
    });

  check("delayed_control_ack_stability_observed", "observed", {
    cohortB_p50_normalMs: normal.movement.cohortB.ackMs.p50,
    cohortB_p50_delayedMs: bDelayed,
    cohortA_full: { normal: normal.movement.cohortA.ackMs, delayed: delayed.movement.cohortA.ackMs },
    cohortB_full: { normal: normal.movement.cohortB.ackMs, delayed: delayed.movement.cohortB.ackMs },
    note: "direct controls share the sandbox with server+relay+harness; absolute loopback ack includes tick/patch cadence",
  });

  // Caption delay by path (small-n probe medians; evidence, not a capacity claim).
  check("caption_delay_by_path_observed", "observed", {
    normal: normal.captions.byPathDelaysMs,
    delayed: delayed.captions.byPathDelaysMs,
    note: "sender ts is stamped in the harness process before caption_send; receiver delay includes relay direction(s) on the path plus server broadcast; direct->direct is the in-session control path",
  });

  artifact.demoHealthAfter = await demoHealth();
  check("demo_health_after_observed", artifact.demoHealthAfter.reachable ? "observed" : "fail",
    { after: artifact.demoHealthAfter });
} catch (err) {
  fatal = scrub(err instanceof Error ? err.message : String(err)).slice(0, 500);
  artifact.fatal = fatal;
  console.error(`[degraded] FATAL: ${fatal}`);
}

const fails = checks.filter((c) => c.status === "fail");
artifact.verdict = {
  pass: checks.filter((c) => c.status === "pass").length,
  fail: fails.length,
  observed: checks.filter((c) => c.status === "observed").length,
  totalChecks: checks.length,
  totalMs: Date.now() - startedAt,
  firstFailures: fails,
};
writeArtifact(true);
console.log(`[degraded] verdict=${JSON.stringify(artifact.verdict)} -> ${OUT}`);
process.exit(fatal ? 2 : fails.length > 0 ? 3 : 0);
