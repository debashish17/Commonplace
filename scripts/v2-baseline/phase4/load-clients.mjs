// One shard of *real* connected clients for the Phase 4 benchmark (V2-4A.1).
//
// Each client is a genuine @colyseus/sdk Client joining the product's "office"
// room with the product's JoinOptions shape (protocol 2, the demo workspace,
// the default look), over a real WebSocket to the real server process. Moving
// clients send `move_intent` at the product's own rate (20 Hz, TICK_HZ in
// packages/shared/src/net/index.ts) with the direction rotating every 2 s.
// This is NOT a loop over the sim: positions are decided by the server.
//
// Ack latency = time from sending a seq until a state patch shows that seq as
// the player's lastSeq (i.e. the server applied it and broadcast it back) —
// the end-to-end tick/update delay a user feels, measured on loopback.
//
// Received bytes are attributed at the WebSocket layer (transport-count.mjs):
// every frame a client's socket receives is classified by Colyseus protocol
// category (join handshake, initial state, patches, zone events, other room
// messages) and by phase (join/warm-up, steady window, post), with protocol
// overhead split from payload. Zone events are counted by a registered
// handler so the SDK does not warn per event; payloads are never retained.
//
// Run after `pnpm install` (the SDK is resolved through apps/web, which owns
// the dependency; no new dependency is added):
//   node scripts/v2-baseline/phase4/load-clients.mjs --url http://127.0.0.1:3467 \
//     --clients 25 --start-index 0 --mode moving --start-at <epoch-ms> \
//     --duration-ms 20000 --out shard.json
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { summarise, countBy, round } from "./stats.mjs";
import { installCountingWebSocket, mergeTransportSnapshots } from "./transport-count.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

// --- Contract constants, transcribed from the product sources (cited) -------
// packages/shared/src/net/index.ts: PROTOCOL_VERSION = 2, TICK_HZ = 20.
const PROTOCOL_VERSION = 2;
// packages/shared/src/index.ts: WORKSPACE_ID.
const WORKSPACE_ID = "northwind-demo";
// packages/shared/src/people/look.ts: DEFAULT_LOOK = LOOK_PRESETS[0] ("maya").
const DEFAULT_LOOK = {
  body: "casual",
  top: "#f2f2ef",
  accent: "#f2f2ef",
  bottom: "#34495e",
  shoes: "#24262a",
  height: 1.68,
};
const TICK_MS = 50; // 20 Hz held-key intents, as the web client sends them.
const DIRECTION_ROTATE_TICKS = 40; // 2 s per heading, offset per client.
const DIRS = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];

// --- Resolve the installed Colyseus SDK (owned by apps/web) ------------------
function loadSdk() {
  const attempts = [
    () => createRequire(import.meta.url)("@colyseus/sdk"),
    () => createRequire(path.join(repoRoot, "apps/web/package.json"))("@colyseus/sdk"),
    () => createRequire(path.join(repoRoot, "apps/server/package.json"))("@colyseus/sdk"),
  ];
  let lastErr;
  for (const attempt of attempts) {
    try {
      const sdk = attempt();
      if (sdk && sdk.Client) return sdk;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `cannot resolve @colyseus/sdk (run pnpm install first): ${lastErr instanceof Error ? lastErr.message : lastErr}`,
  );
}

// --- Args --------------------------------------------------------------------
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) out[a.slice(2)] = argv[i + 1];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const url = args.url ?? "http://127.0.0.1:3467";
const clientCount = Number(args.clients ?? 10);
const startIndex = Number(args["start-index"] ?? 0);
const mode = args.mode ?? "idle"; // idle | moving
const durationMs = Number(args["duration-ms"] ?? 20_000);
// Measurement window start (epoch ms), shared across shards by the runner so
// every shard measures the same wall-clock window.
const windowStart = Number(args["start-at"] ?? Date.now() + 5_000);
const windowEnd = windowStart + durationMs;
const outFile = args.out ?? "shard.json";

// Received-byte attribution (V2-4A.2): the SDK captures globalThis.WebSocket
// at import time, so the counting subclass must be installed before loadSdk()
// requires it. Each socket gets its own counter; after a join we map the
// room's socket back to that client's record (see runClient), which also
// attributes the JOIN_ROOM / initial-state frames received before the join
// promise resolved.
const counting = installCountingWebSocket(windowStart, windowEnd);

const { Client } = loadSdk();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runClient(globalIdx) {
  const name = `bench-${globalIdx}`;
  const rec = {
    idx: globalIdx,
    name,
    joinMs: null,
    joinError: null,
    sent: 0,
    acked: 0,
    unackedAtEnd: 0,
    ackLatencyRaw: [],
    patchesInWindow: 0,
    patchGapRaw: [],
    playersSeenMax: 0,
    npcsSeenMax: 0,
    errorCodes: [],
    leaves: 0,
    zoneEvents: 0,
    transportCounter: null,
    transportMapped: false,
  };
  const client = new Client(url);
  client.auth.token = `dev:${name}`;
  const joinT0 = Date.now();
  let room;
  try {
    room = await client.joinOrCreate("office", {
      protocol: PROTOCOL_VERSION,
      workspaceId: WORKSPACE_ID,
      displayName: name,
      look: DEFAULT_LOOK,
    });
  } catch (err) {
    rec.joinError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
    return { rec, room: null, cleanup: async () => {} };
  }
  rec.joinMs = Date.now() - joinT0;

  // Attribute every frame this client's socket received (including the join
  // handshake frames that arrived before joinOrCreate resolved) to this
  // record. The counter object keeps accumulating for the socket's lifetime.
  const socket = room.connection?.transport?.ws;
  const counter = socket ? counting.counters.get(socket) : undefined;
  if (counter) {
    rec.transportCounter = counter;
    rec.transportMapped = true;
  }

  const pending = new Map(); // seq -> sent epoch ms (measurement window only)
  let seq = 0;
  let lastPatchPerf = null;

  room.onStateChange((state) => {
    const now = Date.now();
    const perf = performance.now();
    try {
      const players = state.players;
      if (players && typeof players.size === "number" && players.size > rec.playersSeenMax) {
        rec.playersSeenMax = players.size;
      }
      const npcs = state.npcs;
      if (npcs && typeof npcs.size === "number" && npcs.size > rec.npcsSeenMax) {
        rec.npcsSeenMax = npcs.size;
      }
      if (now >= windowStart && now <= windowEnd) {
        rec.patchesInWindow += 1;
        if (lastPatchPerf !== null) rec.patchGapRaw.push(perf - lastPatchPerf);
        lastPatchPerf = perf;
      }
      const me = players?.get?.(room.sessionId);
      if (me && typeof me.lastSeq === "number") {
        for (const [s, sentAt] of pending) {
          if (s <= me.lastSeq) {
            rec.ackLatencyRaw.push(now - sentAt);
            rec.acked += 1;
            pending.delete(s);
          } else {
            break;
          }
        }
      }
    } catch {
      // A malformed snapshot must not kill the shard; gaps show up as absences.
    }
  });
  room.onMessage("error", (msg) => {
    rec.errorCodes.push(msg && typeof msg === "object" && "code" in msg ? String(msg.code) : "unknown");
  });
  // Count zone events without the SDK's unhandled-message console warning per
  // event. The payload is deliberately not retained or printed; the transport
  // counter attributes their bytes by category.
  room.onMessage("zone_event", () => {
    rec.zoneEvents += 1;
  });
  if (typeof room.onLeave === "function") {
    room.onLeave(() => {
      rec.leaves += 1;
    });
  }

  let timer = null;
  if (mode === "moving") {
    const offset = Math.abs(globalIdx) % DIRS.length;
    timer = setInterval(() => {
      seq += 1;
      const dirIdx = (Math.floor(seq / DIRECTION_ROTATE_TICKS) + offset) % DIRS.length;
      const [dx, dz] = DIRS[dirIdx];
      const sentAt = Date.now();
      try {
        room.send("move_intent", { seq, dx, dz, run: false });
      } catch {
        return;
      }
      rec.sent += 1;
      if (sentAt >= windowStart && sentAt <= windowEnd) pending.set(seq, sentAt);
    }, TICK_MS);
  }

  return {
    rec,
    room,
    pending,
    stopTimer: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

const started = Date.now();
const sessions = await Promise.all(
  Array.from({ length: clientCount }, (_, i) => runClient(startIndex + i)),
);

function finalise(session) {
  const { rec } = session;
  if (session.pending) rec.unackedAtEnd = session.pending.size;
  const summary = {
    idx: rec.idx,
    name: rec.name,
    joinMs: rec.joinMs,
    joinError: rec.joinError,
    sent: rec.sent,
    acked: rec.acked,
    unackedAtEnd: rec.unackedAtEnd,
    ackLatencyMs: summarise(rec.ackLatencyRaw),
    patchesInWindow: rec.patchesInWindow,
    patchGapMs: summarise(rec.patchGapRaw),
    playersSeenMax: rec.playersSeenMax,
    npcsSeenMax: rec.npcsSeenMax,
    errorCodes: countBy(rec.errorCodes),
    leaves: rec.leaves,
    zoneEvents: rec.zoneEvents,
    transportMapped: rec.transportMapped,
    transport: rec.transportCounter ? rec.transportCounter.snapshot() : null,
  };
  return { summary, ackLatencyRaw: rec.ackLatencyRaw, patchGapRaw: rec.patchGapRaw };
}

// Wait for the measurement window to end, then a short grace for in-flight acks.
const waitMs = Math.max(0, windowEnd - Date.now()) + 700;
await sleep(waitMs);
for (const s of sessions) s.stopTimer?.();

const results = sessions.map(finalise);
for (const s of sessions) {
  try {
    await s.room?.leave();
  } catch {
    // Already gone; the leave count above records it.
  }
}

const joined = results.filter((r) => r.summary.joinMs !== null).length;
// Sockets whose counters were never mapped to a joined client (failed joins):
// reported separately so mapped totals stay per-connected-user clean.
const mappedCounters = new Set(sessions.map((s) => s.rec.transportCounter).filter(Boolean));
const unmappedSnapshots = [...counting.counters.values()]
  .filter((c) => !mappedCounters.has(c))
  .map((c) => c.snapshot());
const shard = {
  kind: "phase4-load-shard",
  url,
  mode,
  startIndex,
  clientsRequested: clientCount,
  joined,
  joinFailures: results.filter((r) => r.summary.joinError !== null).length,
  windowStartEpochMs: windowStart,
  durationMs,
  wallMs: Date.now() - started,
  clients: results.map((r) => r.summary),
  ackLatencyRawMs: results.flatMap((r) => r.ackLatencyRaw),
  patchGapRawMs: results.flatMap((r) => r.patchGapRaw),
  patchesInWindowTotal: results.reduce((a, r) => a + r.summary.patchesInWindow, 0),
  errorCodes: countBy(results.flatMap((r) => Object.entries(r.summary.errorCodes).flatMap(([k, n]) => Array(n).fill(k)))),
  transport: {
    available: counting.available,
    mappedClients: mappedCounters.size,
    totals: mergeTransportSnapshots(results.map((r) => r.summary.transport)),
    unmappedSockets: unmappedSnapshots.length,
    unmapped: mergeTransportSnapshots(unmappedSnapshots),
  },
};
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(shard, null, 2));
console.log(
  `[shard ${startIndex}..${startIndex + clientCount - 1}] joined=${joined}/${clientCount} ` +
    `sent=${shard.clients.reduce((a, c) => a + c.sent, 0)} acked=${shard.clients.reduce((a, c) => a + c.acked, 0)} ` +
    `patches=${shard.patchesInWindowTotal} ackP50=${round(shard.clients[0]?.ackLatencyMs.p50 ?? null, 1)}ms -> ${outFile}`,
);
process.exit(joined === clientCount ? 0 : 3);
