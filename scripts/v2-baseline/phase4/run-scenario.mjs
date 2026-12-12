// Phase 4 scenario runner (V2-4A.1): one fresh isolated server process per
// (clients x mode) scenario, real shard clients (load-clients.mjs), server
// CPU/RSS and loopback-byte sampling from /proc, merged JSON artifact.
//
// The server is spawned with a *constructed* environment — no inherited
// secrets: no DATABASE_URL (in-memory repo), no LLM_API_KEY (FixtureLlm),
// AUTH_MODE=dev, NODE_ENV=development. Its /health body is recorded in the
// artifact; a non-fixture llm field aborts the run instead of quietly
// measuring the wrong stack. Build the server first:
//   pnpm --filter @office/server build
// then e.g.:
//   node scripts/v2-baseline/phase4/run-scenario.mjs --clients 50 --mode moving \
//     --label clients50-moving-r1 --port 3467 --out artifacts/phase4/clients50-moving-r1.json
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { summarise, poolSummaries, countBy, sumField, round } from "./stats.mjs";
import { mergeTransportSnapshots } from "./transport-count.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const clients = Number(args.clients ?? 10);
const mode = args.mode ?? "idle";
const label = args.label ?? `clients${clients}-${mode}`;
const port = Number(args.port ?? 3467);
const durationS = Number(args["duration-s"] ?? 20);
const outFile = args.out ?? path.join(repoRoot, "artifacts/phase4", `${label}.json`);
const serverDist = args["server-dist"] ?? path.join(repoRoot, "apps/server/dist/index.js");
const commit = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const v2Enabled = args["v2-enabled"] === "1";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const totalMemMb = Math.round(os.totalmem() / 1024 / 1024);

function clockTicksPerSecond() {
  try {
    const v = execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim();
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 100;
  } catch {
    return 100;
  }
}
const CLK = clockTicksPerSecond();

function readProcStat(pid) {
  try {
    const fields = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(" ");
    // utime is field 14, stime field 15 (1-based) -> indexes 13, 14.
    return Number(fields[13]) + Number(fields[14]);
  } catch {
    return null;
  }
}
function readRssKb(pid) {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/^VmRSS:\s+(\d+) kB/m);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}
function readLoopback() {
  try {
    const line = fs.readFileSync("/proc/net/dev", "utf8").split("\n").find((l) => l.trim().startsWith("lo:"));
    if (!line) return null;
    const nums = line.split(":")[1].trim().split(/\s+/).map(Number);
    return { rxBytes: nums[0], txBytes: nums[8] };
  } catch {
    return null;
  }
}

async function waitHealth(timeoutMs = 30_000) {
  const t0 = Date.now();
  let lastErr = "";
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return await res.json();
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await sleep(250);
  }
  throw new Error(`server did not become healthy on :${port} (${lastErr})`);
}

// --- Spawn the isolated server ------------------------------------------------
if (!fs.existsSync(serverDist)) {
  console.error(`server build missing: ${serverDist} (run: pnpm --filter @office/server build)`);
  process.exit(2);
}
const serverEnv = {
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  LANG: "C.UTF-8",
  NODE_ENV: "development",
  AUTH_MODE: "dev",
  PORT: String(port),
  GIT_COMMIT: commit,
  ...(v2Enabled ? { V2_ENABLED: "1" } : {}),
  // Deliberately absent: DATABASE_URL, LLM_API_KEY, SUPABASE_*, LIVEKIT_*.
};
const serverLog = [];
const server = spawn(process.execPath, [serverDist], { cwd: repoRoot, env: serverEnv, stdio: ["ignore", "pipe", "pipe"] });
server.stdout.on("data", (d) => serverLog.push(String(d).trim()));
server.stderr.on("data", (d) => serverLog.push(String(d).trim()));

let shards = [];
let sampler = null;
const samples = [];
let shardPids = [];
let exitCode = 0;

async function cleanupServer() {
  if (server.exitCode !== null) return;
  server.kill("SIGTERM");
  await sleep(800);
  if (server.exitCode === null) server.kill("SIGKILL");
}

try {
  const health = await waitHealth();
  if (health.llm !== "fixture") {
    throw new Error(`expected fixture llm in isolated server, health=${JSON.stringify(health)}`);
  }
  console.log(`[scenario ${label}] server pid=${server.pid} health=${JSON.stringify(health)}`);

  // Sharding: real browsers each decode their own patch stream on their own
  // machine; a shard process approximates that better than one process holding
  // every client. Rule: one shard per 25 clients, at most 4.
  const shardCount = Math.max(1, Math.min(4, Math.ceil(clients / 25)));
  const joinBudgetMs = Math.min(15_000, 4_000 + clients * 80);
  const windowStart = Date.now() + joinBudgetMs;
  const windowEnd = windowStart + durationS * 1000;
  const perShard = Math.ceil(clients / shardCount);
  const shardFiles = [];
  for (let s = 0; s < shardCount; s += 1) {
    const n = Math.min(perShard, clients - s * perShard);
    if (n <= 0) break;
    const f = outFile.replace(/\.json$/, `.shard${s}.json`);
    shardFiles.push(f);
    const child = spawn(
      process.execPath,
      [
        path.join(here, "load-clients.mjs"),
        "--url", `http://127.0.0.1:${port}`,
        "--clients", String(n),
        "--start-index", String(s * perShard),
        "--mode", mode,
        "--start-at", String(windowStart),
        "--duration-ms", String(durationS * 1000),
        "--out", f,
      ],
      { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", (d) => process.stdout.write(String(d)));
    child.stderr.on("data", (d) => process.stderr.write(String(d)));
    shards.push(child);
    shardPids.push(child.pid);
  }

  // Proc sampler: server + shard CPU ticks, RSS, sandbox loopback bytes.
  sampler = setInterval(() => {
    const serverTicks = readProcStat(server.pid);
    const rssKb = readRssKb(server.pid);
    const lo = readLoopback();
    let clientTicks = 0;
    let anyClient = false;
    for (const pid of shardPids) {
      const t = readProcStat(pid);
      if (t !== null) {
        clientTicks += t;
        anyClient = true;
      }
    }
    samples.push({
      t: Date.now(),
      serverTicks,
      rssKb,
      loRx: lo?.rxBytes ?? null,
      loTx: lo?.txBytes ?? null,
      clientTicks: anyClient ? clientTicks : null,
    });
  }, 250);

  // Wait for shards (deadline: window end + grace).
  const deadline = windowEnd + 45_000;
  const exits = shards.map(
    (c) =>
      new Promise((resolve) => {
        c.on("exit", (code) => resolve(code ?? -1));
      }),
  );
  const timeout = sleep(Math.max(1, deadline - Date.now())).then(() => {
    for (const c of shards) if (c.exitCode === null) c.kill("SIGKILL");
    return -9;
  });
  const codes = await Promise.race([Promise.all(exits), timeout.then(() => Promise.all(exits))]);
  if (sampler) clearInterval(sampler);
  sampler = null;

  // --- Merge shard artifacts ------------------------------------------------
  const shardData = shardFiles
    .filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const joinedTotal = sumField(shardData, "joined");
  const insideWindow = samples.filter((s) => s.t >= windowStart && s.t <= windowEnd);
  const first = insideWindow[0];
  const last = insideWindow[insideWindow.length - 1];
  let cpuWindow = { serverPctOfOneCore: null, serverPctOfAllCores: null, clientPctOfOneCore: null };
  let loopbackWindow = { bytesPerSecond: null, rxBytesPerSecond: null, txBytesPerSecond: null };
  if (first && last && last.t > first.t) {
    const wallS = (last.t - first.t) / 1000;
    if (first.serverTicks !== null && last.serverTicks !== null) {
      const pct = (((last.serverTicks - first.serverTicks) / CLK) / wallS) * 100;
      cpuWindow = {
        serverPctOfOneCore: round(pct, 2),
        serverPctOfAllCores: round(pct / Math.max(1, os.cpus().length), 2),
        clientPctOfOneCore:
          first.clientTicks !== null && last.clientTicks !== null
            ? round((((last.clientTicks - first.clientTicks) / CLK) / wallS) * 100, 2)
            : null,
      };
    }
    if (first.loRx !== null && last.loRx !== null) {
      loopbackWindow = {
        bytesPerSecond: round(((last.loRx - first.loRx + (last.loTx - first.loTx)) / wallS) * 1000, 0) / 1000,
        rxBytesPerSecond: round(((last.loRx - first.loRx) / wallS) * 1000, 0) / 1000,
        txBytesPerSecond: round(((last.loTx - first.loTx) / wallS) * 1000, 0) / 1000,
      };
    }
  }
  const rssValues = insideWindow.map((s) => s.rssKb).filter((v) => v !== null);
  const allClients = shardData.flatMap((s) => s.clients ?? []);

  // --- Transport attribution (V2-4A.2): per-client received bytes by Colyseus
  // protocol category and phase, counted at the WebSocket layer in the shards
  // (transport-count.mjs). Steady-window rates are per connected user. The
  // loopback cross-check uses TX only: on the shared loopback interface TX
  // counts every byte transmitted in the netns (both directions, plus
  // TCP/IP and WebSocket framing and any non-bench processes), while the
  // client totals are WebSocket payload bytes actually received/sent by the
  // bench clients — so the client total should sit below loopback TX, with
  // the residual being framing and other local traffic.
  const transportTotals = mergeTransportSnapshots(allClients.map((c) => c.transport));
  const transportAvailable =
    shardData.length > 0 && shardData.every((s) => s.transport?.available === true);
  const mappedClients = allClients.filter((c) => c.transportMapped).length;
  const steadyCatRates = {};
  for (const [name, cat] of Object.entries(transportTotals.steady.received.categories)) {
    steadyCatRates[name] = {
      frames: cat.frames,
      bytes: cat.bytes,
      overheadBytes: cat.overheadBytes,
      payloadBytes: cat.payloadBytes,
      emptyFrames: cat.emptyFrames,
      bytesPerConnectedUserPerSecond:
        joinedTotal > 0 ? round(cat.bytes / joinedTotal / durationS, 1) : null,
      framesPerConnectedUserPerSecond:
        joinedTotal > 0 ? round(cat.frames / joinedTotal / durationS, 2) : null,
    };
  }
  const steadyReceivedBps = durationS > 0 ? transportTotals.steady.received.bytes / durationS : null;
  const steadySentBps = durationS > 0 ? transportTotals.steady.sent.bytes / durationS : null;
  const clientWsSteadyBps =
    steadyReceivedBps !== null && steadySentBps !== null ? steadyReceivedBps + steadySentBps : null;
  const joinWarmupJoinBytes =
    joinedTotal > 0
      ? (transportTotals.joinWarmup.received.categories.join_room?.bytes ?? 0) +
        (transportTotals.joinWarmup.received.categories.initial_state?.bytes ?? 0)
      : 0;
  const transportBlock = {
    available: transportAvailable,
    mappedClients,
    unmappedSockets: shardData.reduce((a, s) => a + (s.transport?.unmappedSockets ?? 0), 0),
    note:
      "WebSocket payload bytes received per bench client, classified by Colyseus protocol category (transport-count.mjs). " +
      "Protocol overhead = the code byte (+TIMED/UNRELIABLE prefix), ROOM_DATA message-type encoding, and JOIN_ROOM " +
      "token/serializer/reflection-length framing; payload = schema / msgpack / reflection bytes. " +
      "joinWarmup = before the steady window (joins + initial state + warm-up movement); steady = the measured window.",
    phases: transportTotals,
    steadyPerConnectedUser: {
      receivedBytesPerSecond: joinedTotal > 0 ? round(steadyReceivedBps / joinedTotal, 1) : null,
      sentBytesPerSecond: joinedTotal > 0 ? round(steadySentBps / joinedTotal, 1) : null,
      receivedOverheadBytesPerSecond: joinedTotal > 0 ? round(transportTotals.steady.received.overheadBytes / joinedTotal / durationS, 1) : null,
      receivedPayloadBytesPerSecond: joinedTotal > 0 ? round(transportTotals.steady.received.payloadBytes / joinedTotal / durationS, 1) : null,
      categories: steadyCatRates,
    },
    joinControl: {
      bytesPerJoinedClientJoinRoomPlusInitialState: joinedTotal > 0 ? round(joinWarmupJoinBytes / joinedTotal, 0) : null,
      zoneEventsReceivedTotal: sumField(allClients, "zoneEvents"),
    },
    crossCheckLoopbackTx: {
      steadyClientReceivedBytesPerSecond: steadyReceivedBps !== null ? round(steadyReceivedBps, 0) : null,
      steadyClientSentBytesPerSecond: steadySentBps !== null ? round(steadySentBps, 0) : null,
      steadyClientWebSocketBytesPerSecond: clientWsSteadyBps !== null ? round(clientWsSteadyBps, 0) : null,
      loopbackTxBytesPerSecond: loopbackWindow.txBytesPerSecond,
      clientWebSocketToLoopbackTxRatio:
        clientWsSteadyBps !== null && loopbackWindow.txBytesPerSecond
          ? round(clientWsSteadyBps / loopbackWindow.txBytesPerSecond, 3)
          : null,
      note: "Loopback TX only (never RX+TX, which double-counts on lo). Client WS payload excludes TCP/IP and WebSocket framing, so ratio < 1 is expected; a ratio far from the framing overhead share indicates a counting gap.",
    },
  };
  const merged = {
    kind: "phase4-scenario",
    label,
    commit,
    measuredAtEpochMs: Date.now(),
    mode,
    clientsRequested: clients,
    joined: joinedTotal,
    joinFailures: sumField(shardData, "joinFailures"),
    shards: shardCount,
    shardExitCodes: codes,
    durationS,
    windowStartEpochMs: windowStart,
    v2Enabled,
    host: {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      cpus: os.cpus().length,
      totalMemMb,
      nodeVersion: process.version,
      clkTicksPerSecond: CLK,
    },
    server: {
      pid: server.pid,
      port,
      health,
      envNote: "constructed env: AUTH_MODE=dev, no DATABASE_URL, no LLM_API_KEY (fixture), isolated port",
      cpuWindow,
      rss: {
        peakMb: rssValues.length ? round(Math.max(...rssValues) / 1024, 2) : null,
        meanMb: rssValues.length ? round(rssValues.reduce((a, b) => a + b, 0) / rssValues.length / 1024, 2) : null,
      },
      loopback: {
        ...loopbackWindow,
        note: "sandbox netns lo total during window (bench traffic dominant; pre-existing demo idle on other ports)",
      },
      samplesInWindow: insideWindow.length,
    },
    results: {
      joinMs: summarise(allClients.map((c) => c.joinMs)),
      ackLatencyMs: poolSummaries(shardData.map((s) => s.ackLatencyRawMs)),
      patchGapMs: poolSummaries(shardData.map((s) => s.patchGapRawMs)),
      patchesPerClientPerSecond:
        joinedTotal > 0 ? round(sumField(shardData, "patchesInWindowTotal") / joinedTotal / durationS, 2) : null,
      sentTotal: sumField(allClients, "sent"),
      ackedTotal: sumField(allClients, "acked"),
      unackedAtEndTotal: sumField(allClients, "unackedAtEnd"),
      playersSeenMax: allClients.reduce((a, c) => Math.max(a, c.playersSeenMax ?? 0), 0),
      npcsSeenMax: allClients.reduce((a, c) => Math.max(a, c.npcsSeenMax ?? 0), 0),
      leavesTotal: sumField(allClients, "leaves"),
      errorCodes: countBy(
        allClients.flatMap((c) => Object.entries(c.errorCodes ?? {}).flatMap(([k, n]) => Array(n).fill(k))),
      ),
      perClientAckP50Ms: allClients.map((c) => c.ackLatencyMs?.p50 ?? null),
    },
    transport: transportBlock,
    serverLogTail: serverLog.slice(-30),
    limits: [
      "loopback inside one sandbox: network latency ~0 by construction; this measures server/tick/patch cost, not WAN behaviour",
      "server and client shards share the sandbox CPUs; per-process CPU is reported so contention is visible",
      "20 s steady window after joins; join storms are reported via joinMs, not averaged into the window",
    ],
  };
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(merged, null, 2));
  console.log(
    `[scenario ${label}] joined=${joinedTotal}/${clients} ackP50=${merged.results.ackLatencyMs.p50}ms ` +
      `ackP95=${merged.results.ackLatencyMs.p95}ms patchGapP95=${merged.results.patchGapMs.p95}ms ` +
      `serverCpu=${cpuWindow.serverPctOfOneCore}% rssPeak=${merged.server.rss.peakMb}MB -> ${outFile}`,
  );
  if (joinedTotal !== clients) exitCode = 3;
} catch (err) {
  console.error(`[scenario ${label}] FAILED: ${err instanceof Error ? err.message : err}`);
  exitCode = 2;
} finally {
  if (sampler) clearInterval(sampler);
  for (const c of shards) if (c.exitCode === null) c.kill("SIGKILL");
  await cleanupServer();
}
process.exit(exitCode);
