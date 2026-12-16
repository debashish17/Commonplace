// Phase 4A.3 populated-browser measurement (verification only, no product
// changes): the ACTUAL production-built office in ONE headless Chromium page,
// measured (a) alone (one-person baseline), (b) with 99 other real
// @colyseus/sdk clients crowded into the browser page's visible area, moving,
// and (c) with the same 99 dispersed across the floor. Crowded is measured
// before dispersed on purpose: smoke runs showed the page's patch-processing
// backlog grows during a 100-player moving phase under sandbox CPU
// saturation, after which rendered positions lag server truth for minutes;
// crowded-first measures the full visible crowd while the queue is empty,
// and DOM-vs-geometric divergence during the moving windows records the lag
// growth in both later phases. One warmed page for
// all three scenarios: navigate once, join as Maya, wait for __officeReady,
// then add the SDK population around the already-running page.
//
// Player counts and rendered-avatar counts are verified SEPARATELY and never
// conflated: server player-map size comes from SDK state; mounted remote
// avatars come from the page DOM ([data-testid="remote-name"] pills — one per
// mounted remote Person) and in-viewport pills from their bounding rects.
// Draw calls/triangles are counted by a harness-injected WebGL prototype
// wrapper (CDP addScriptToEvaluateOnNewDocument — no product instrumentation,
// ordinary assets/camera/animation/quality untouched). Rendering here is
// SwiftShader software rendering in the sandbox: NOT a GPU benchmark, and
// every artifact labels it so. Placement uses the dev-only teleport_admin
// message (labelled); crowd targets are generated in the walking camera's
// screen basis around the clamped view target at spawn.
//
//   node scripts/.../populated-browser.mjs --commit <sha> \
//     --out docs/benchmarks/v2/phase4-populated-browser/populated-browser.json
//
// Builds must already exist (see run.sh): server dist + web dist built with
// VITE_SERVER_URL pointing at the bench server port. This harness spawns its
// own isolated server + vite preview on the given ports and cleans them up;
// it never touches the shared demo ports/database.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { summarise, round, countBy } from "../stats.mjs";
import {
  WORKSPACE_ID, PROTOCOL_VERSION, DEFAULT_LOOK,
  sleep, loadSdk, spawnServer, waitHealth, hostInfo, procSample, parseArgs, scrub,
} from "../recovery/server-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const args = parseArgs(process.argv.slice(2));
const SERVER_PORT = Number(args["server-port"] ?? 3467);
const WEB_PORT = Number(args["web-port"] ?? 5473);
const DEBUG_PORT = Number(args["debug-port"] ?? 9641);
const COMMIT = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";
const OUT = args.out ?? path.join(root, "docs/benchmarks/v2/phase4-populated-browser/populated-browser.json");
const SHOTS_DIR = args["shots-dir"] ?? path.join(path.dirname(path.resolve(OUT)), "shots");
const CLIENTS = Number(args.clients ?? 99);
const WINDOW_MS = Number(args["window-s"] ?? 25) * 1000;
const READY_TIMEOUT_MS = Number(args["ready-timeout-ms"] ?? 240_000);
const INPUT_TIMEOUT_MS = Number(args["input-timeout-ms"] ?? 20_000);
const WIDTH = 1440;
const HEIGHT = 810;
// Walking camera at spawn: avatar spawns at WORLD.spawn (x=14.75, z=37.4);
// CameraRig clamps the view target to z<=34 (KEEP_IN south=6 of depth 40).
const VIEW_TARGET = { x: 14.75, z: 34 };
const SQRT1_2 = Math.SQRT1_2;

const steps = [];
const checks = [];
const firstFailures = [];
function step(name) {
  const t0 = Date.now();
  return (detail = {}) => {
    const rec = { name, ms: Date.now() - t0, atEpochMs: t0, ...detail };
    steps.push(rec);
    console.log(`[populated] ${name} (${rec.ms}ms) ${detail.ok === false ? "FAILED" : "ok"}`);
    return rec;
  };
}
function check(name, status, evidence) {
  checks.push({ name, status, evidence });
  if (status === "fail" && firstFailures.length < 20) firstFailures.push({ name, atEpochMs: Date.now(), evidence });
  console.log(`[check] ${status.toUpperCase()} ${name}: ${JSON.stringify(evidence).slice(0, 260)}`);
}

// --- CPU sampling ---------------------------------------------------------------
let serverPid = null;
let chromePid = null;
const cpuSamples = [];
function ticksOf(pid) {
  if (!pid) return null;
  if (pid === process.pid) {
    try {
      const f = fs.readFileSync("/proc/self/stat", "utf8").split(" ");
      return Number(f[13]) + Number(f[14]);
    } catch { return null; }
  }
  return procSample(pid).ticks;
}
const sampler = setInterval(() => {
  cpuSamples.push({
    t: Date.now(),
    serverTicks: ticksOf(serverPid),
    harnessTicks: ticksOf(process.pid),
    chromeTicks: ticksOf(chromePid),
    loadavg: os.loadavg().map((v) => Math.round(v * 100) / 100),
  });
}, 500);
function cpuWindow(t0, t1) {
  const inWin = cpuSamples.filter((s) => s.t >= t0 && s.t <= t1);
  const pct = (key) => {
    const xs = inWin.filter((s) => s[key] !== null);
    if (xs.length < 2) return null;
    const wallS = (xs[xs.length - 1].t - xs[0].t) / 1000;
    if (wallS <= 0) return null;
    return round((((xs[xs.length - 1][key] - xs[0][key]) / 100) / wallS) * 100, 2);
  };
  return {
    serverPctOfOneCore: pct("serverTicks"),
    harnessPctOfOneCore: pct("harnessTicks"),
    chromeMainPidPctOfOneCore: pct("chromeTicks"),
    loadavgMean: inWin.length ? round(inWin.reduce((a, s) => a + s.loadavg[0], 0) / inWin.length, 2) : null,
    note: "100 ticks/s /proc deltas over the window samples; chrome figure is the main browser pid only (children excluded).",
  };
}

// --- Chrome discovery (same pattern as browser-sample.mjs) -----------------------
function findChrome() {
  const candidates = [];
  if (process.env.CHROME) candidates.push(process.env.CHROME);
  const cacheDir = path.join(os.homedir(), ".cache/ms-playwright");
  try {
    for (const entry of fs.readdirSync(cacheDir).sort().reverse()) {
      for (const sub of ["chrome-linux", "chrome-linux64", "chrome-headless-shell-linux64"]) {
        candidates.push(path.join(cacheDir, entry, sub, "chrome"));
        candidates.push(path.join(cacheDir, entry, sub, "headless_shell"));
      }
    }
  } catch { /* fall through */ }
  candidates.push("google-chrome", "chromium", "chromium-browser");
  for (const c of candidates) {
    try { if (c.includes(path.sep) && fs.existsSync(c)) return c; } catch { /* next */ }
  }
  return candidates.find((c) => !c.includes(path.sep)) ?? candidates[0];
}
function viteBin() {
  const candidates = [
    path.join(root, "apps/web/node_modules/vite/bin/vite.js"),
    path.join(root, "node_modules/vite/bin/vite.js"),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error(`vite binary not found (run pnpm install first): ${candidates.join(", ")}`);
}

// --- CDP -------------------------------------------------------------------------
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.eventHandlers = [];
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.eventHandlers) { try { h(msg); } catch { /* ignore */ } }
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.nextId;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return p;
  }
  async evaluate(expression, timeoutMs = 120_000) {
    const call = this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    const raced = await Promise.race([
      call.then((r) => ({ ok: true, value: r?.result?.value ?? null, exception: r?.exceptionDetails?.text ?? null })),
      sleep(timeoutMs).then(() => ({ ok: false, timeout: true })),
    ]);
    if (raced.timeout) {
      // Detach the abandoned call so its late reply cannot resolve a dead waiter.
      call.catch(() => {});
      const err = new Error(`evaluate timed out after ${timeoutMs}ms`);
      err.timeoutMs = timeoutMs;
      throw err;
    }
    if (raced.exception) throw new Error(`evaluate exception: ${raced.exception}`);
    return raced.value;
  }
}
async function connectCdp(port) {
  let target;
  for (let i = 0; i < 80 && !target; i += 1) {
    await sleep(250);
    target = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((r) => r.json())
      .then((list) => list.find((t) => t.type === "page"))
      .catch(() => undefined);
  }
  if (!target) throw new Error(`chrome did not start (debug port ${port})`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  return new Cdp(ws);
}

// --- SDK bench clients -----------------------------------------------------------
const { Client } = loadSdk(root);
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
function playersOf(state) {
  const out = [];
  try {
    const players = state?.players;
    if (!players) return out;
    if (typeof players.forEach === "function") {
      players.forEach((p, id) => out.push({ id, ...plainPlayer(p) }));
    } else if (typeof players.entries === "function") {
      for (const [id, p] of players.entries()) out.push({ id, ...plainPlayer(p) });
    }
  } catch { /* absence shows up as an empty list */ }
  return out;
}
function plainPlayer(p) {
  return {
    name: p?.name ?? null, x: p?.x ?? null, z: p?.z ?? null,
    speed: p?.speed ?? null, pose: p?.pose ?? null, zoneId: p?.zoneId ?? null,
    lastSeq: p?.lastSeq ?? null,
  };
}
class Bench {
  constructor(idx) {
    this.idx = idx;
    this.name = `pb-${idx}`;
    this.seq = 0;
    this.timer = null;
    this.room = null;
    this.sessionId = null;
    this.joinMs = null;
    this.joinError = null;
    this.state = null;
    this.playersSizeMax = 0;
    this.errorsTotal = 0;
    this.errorCodes = {};
    this.leavesTotal = 0;
    this.sentTotal = 0;
  }
  async join() {
    const client = new Client(`http://127.0.0.1:${SERVER_PORT}`);
    client.auth.token = `dev:${this.name}`;
    const t0 = Date.now();
    try {
      const room = await client.joinOrCreate("office", {
        protocol: PROTOCOL_VERSION, workspaceId: WORKSPACE_ID,
        displayName: this.name, look: DEFAULT_LOOK,
      });
      room.reconnection.enabled = false;
      this.room = room;
      this.sessionId = room.sessionId;
      if (typeof room.onLeave === "function") room.onLeave(() => { this.leavesTotal += 1; });
      room.onMessage("error", (m) => {
        if (m && typeof m === "object" && "code" in m) {
          this.errorsTotal += 1;
          const code = String(m.code);
          this.errorCodes[code] = (this.errorCodes[code] ?? 0) + 1;
        }
      });
      room.onMessage("zone_event", () => {});
      room.onStateChange((state) => {
        this.state = state;
        try { if (state.players?.size > this.playersSizeMax) this.playersSizeMax = state.players.size; } catch { /* ignore */ }
      });
      this.joinMs = Date.now() - t0;
    } catch (err) {
      this.joinError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
    }
  }
  ownPos() {
    const me = this.state?.players?.get?.(this.sessionId);
    return me ? { x: me.x, z: me.z } : null;
  }
  playersList() { return playersOf(this.state); }
  startMoving() {
    if (this.timer || !this.room) return;
    const offset = this.idx % DIRS.length;
    this.timer = setInterval(() => {
      this.seq += 1;
      const [dx, dz] = DIRS[(Math.floor(this.seq / 40) + offset) % DIRS.length];
      try { this.room.send("move_intent", { seq: this.seq, dx, dz, run: false }); } catch { return; }
      this.sentTotal += 1;
    }, 50);
  }
  stopMoving() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
  teleportTo(x, z) {
    try { this.room?.send("teleport_admin", { x, z }); } catch { /* polled below */ }
  }
  async leave() {
    this.stopMoving();
    try { await this.room?.leave(); } catch { /* gone */ }
    this.room = null;
  }
}
async function joinBatch(clients) {
  for (let i = 0; i < clients.length; i += 20) {
    await Promise.all(clients.slice(i, i + 20).map((c) => c.join()));
    await sleep(150);
  }
}

// Placement: parallel teleport rounds with deterministic fallback offsets;
// a client counts placed only when its own server position matches the target.
const PLACE_OFFSETS = [
  [0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8],
  [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6], [1.6, 1.6], [-1.6, -1.6], [2.4, 0], [0, 2.4],
];
async function placeClients(clients, targets, label) {
  let pending = new Map(clients.map((c, i) => [c, targets[i]]));
  const attempts = new Map(clients.map((c) => [c, 0]));
  const placedAt = new Map();
  for (let round = 0; round < PLACE_OFFSETS.length && pending.size > 0; round += 1) {
    const [ox, oz] = PLACE_OFFSETS[round];
    for (const [c, t] of pending) {
      attempts.set(c, attempts.get(c) + 1);
      c.teleportTo(t.x + ox, t.z + oz);
    }
    await sleep(900);
    const next = new Map();
    for (const [c, t] of pending) {
      const pos = c.ownPos();
      const want = { x: t.x + ox, z: t.z + oz };
      if (pos && Math.hypot(pos.x - want.x, pos.z - want.z) <= 0.3) {
        placedAt.set(c.idx, { target: want, round });
      } else {
        next.set(c, t);
      }
    }
    pending = next;
    console.log(`[populated] place ${label} round=${round} placed=${placedAt.size}/${clients.length} pending=${pending.size}`);
  }
  return {
    placed: placedAt.size,
    failedIdx: [...pending.keys()].map((c) => c.idx),
    attemptsPerClientMax: Math.max(0, ...attempts.values()),
    targets,
  };
}
function spreadPick(cands, n) {
  // Even fractional-stride selection so any shortfall spreads over the whole set.
  const out = [];
  const seen = new Set();
  for (let i = 0; i < n; i += 1) {
    const idx = Math.min(cands.length - 1, Math.floor((i * cands.length) / n));
    if (!seen.has(idx)) { seen.add(idx); out.push(cands[idx]); }
  }
  for (let i = 0; out.length < n; i += 1) out.push(cands[i % cands.length]);
  return out.slice(0, n);
}
function dispersedTargets(n) {
  const pts = [];
  for (const z of [3, 8, 13, 18, 23, 28, 33, 38]) {
    for (let x = 3; x <= 62; x += 5) pts.push({ x, z });
  }
  return spreadPick(pts, n);
}
function crowdedTargets(n) {
  // Screen-basis grid around the clamped view target: u along screen-right
  // (world (1,0,1)/sqrt2), v along the other ground diagonal (1,0,-1)/sqrt2
  // (screen-up factor 0.577*zoom). Half-extents at zoom 62, 1440x810:
  // u +/-11.6 m, v +/-11.3 m. Use a tighter box (u +/-9, v +/-8; pill centre
  // also offset ~100 px up by person height) so moving drift of a few metres
  // during the window keeps most avatars in frame; still labelled crowded.
  const cands = [];
  for (let u = -9; u <= 9.01; u += 1.5) {
    for (let v = -8; v <= 8.01; v += 1.6) {
      const x = VIEW_TARGET.x + (u + v) * SQRT1_2;
      const z = VIEW_TARGET.z + (u - v) * SQRT1_2;
      if (x >= 1.5 && x <= 62.5 && z >= 1.5 && z <= 39) cands.push({ x: round(x, 2), z: round(z, 2), u, v });
    }
  }
  return spreadPick(cands, n).map(({ x, z }) => ({ x, z }));
}

// --- Page-side snippets ------------------------------------------------------------
const GL_COUNTER_SNIPPET = `(() => {
  window.__benchGl = { calls: 0, tris: 0, drawElements: 0, drawArrays: 0, drawElementsInstanced: 0, drawArraysInstanced: 0 };
  const wrap = (proto, name, isElements, isInstanced) => {
    const orig = proto && proto[name];
    if (!orig || orig.__bench) return;
    const w = function (mode, a, b, c, inst) {
      try {
        const g = window.__benchGl;
        g.calls += 1;
        g[name] += 1;
        if (mode === 4) {
          // drawElements(mode,count,...) / drawArrays(mode,first,count,...);
          // instanced variants carry instanceCount as the last argument
          // (5th for elements, 4th for arrays).
          const verts = isElements ? a : b;
          const copies = !isInstanced ? 1 : (isElements ? (inst || 1) : (c || 1));
          g.tris += (verts / 3) * copies;
        }
      } catch (e) { /* counting must never break rendering */ }
      return orig.apply(this, arguments);
    };
    w.__bench = 1;
    proto[name] = w;
  };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    wrap(C.prototype, 'drawElements', true, false);
    wrap(C.prototype, 'drawArrays', false, false);
    wrap(C.prototype, 'drawElementsInstanced', true, true);
    wrap(C.prototype, 'drawArraysInstanced', false, true);
  }
})()`;
const FRAME_SAMPLER = `(ms) => new Promise((done) => {
  const g0 = { ...window.__benchGl };
  const deltas = [];
  let last = performance.now();
  const t0 = last;
  const tick = (t) => {
    deltas.push(t - last);
    last = t;
    if (t - t0 < ms) requestAnimationFrame(tick);
    else {
      const g1 = window.__benchGl;
      done({
        deltas,
        frames: deltas.length,
        wallMs: Math.round(t - t0),
        gl: { calls: g1.calls - g0.calls, tris: g1.tris - g0.tris, drawElements: g1.drawElements - g0.drawElements, drawArrays: g1.drawArrays - g0.drawArrays, drawElementsInstanced: g1.drawElementsInstanced - g0.drawElementsInstanced, drawArraysInstanced: g1.drawArraysInstanced - g0.drawArraysInstanced },
      });
    }
  };
  requestAnimationFrame(tick);
})`;
// NOTE: Players.tsx renders the SAME [data-testid="remote-name"] pill for NPC
// remotes (kind="npc") as for bench players, so the testid total = bench
// players + NPCs. Bench SDK clients are named pb-<idx> (their pill text),
// which separates them from the preset-name NPCs without touching the product.
const DOM_COUNTS = `(() => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0
      && r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0;
  };
  const isBench = (el) => /^pb-\\d+$/.test(el.textContent.trim());
  const remote = [...document.querySelectorAll('[data-testid="remote-name"]')];
  const coll = [...document.querySelectorAll('.office-name.colleague')];
  const local = [...document.querySelectorAll('.office-name:not(.colleague)')];
  const bench = remote.filter(isBench);
  const npc = remote.filter((el) => !isBench(el));
  const benchVis = bench.filter(vis);
  const npcVis = npc.filter(vis);
  return {
    remoteMountedTotal: remote.length,
    benchMounted: bench.length,
    benchInViewport: benchVis.length,
    npcMounted: npc.length,
    npcInViewport: npcVis.length,
    npcNames: npc.map((e) => e.textContent.trim().slice(0, 40)),
    colleagueMountedTotal: coll.length,
    localPills: local.length,
    localNames: local.map((e) => e.textContent.trim().slice(0, 40)),
    benchInViewportSample: benchVis.slice(0, 5).map((e) => e.textContent.trim().slice(0, 40)),
  };
})()`;

const PILL_RECTS = `(() => {
  const isBench = (el) => /^pb-\\d+$/.test(el.textContent.trim());
  return [...document.querySelectorAll('[data-testid="remote-name"]')]
    .filter(isBench)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.textContent.trim(), cx: Math.round((r.left + r.width / 2) * 10) / 10, cy: Math.round((r.top + r.height / 2) * 10) / 10, w: Math.round(r.width), h: Math.round(r.height) };
    });
})()`;
function predictedPillCentres(positions, mayaPos) {
  if (!positions || !mayaPos) return null;
  const tx = Math.min(61.5, Math.max(6, mayaPos.x));
  const tz = Math.min(34, Math.max(2, mayaPos.z));
  const zoom = 62;
  const out = {};
  for (const p of positions) {
    const dx = p.x - tx;
    const dz = p.z - tz;
    out[p.name] = {
      sx: round(WIDTH / 2 + (zoom * (dx + dz)) / Math.SQRT2, 1),
      sy: round(HEIGHT / 2 - 0.577 * zoom * ((dx - dz) / Math.SQRT2) - 1.98 * 0.816 * zoom, 1),
    };
  }
  return out;
}
async function demoHealth() {
  try {
    const res = await fetch("http://127.0.0.1:2567/health", { signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : { status: res.status };
  } catch (err) {
    return { unreachable: String(err?.cause?.code ?? err?.message ?? err).slice(0, 80) };
  }
}
function machineInfo() {
  const info = { host: hostInfo() };
  try {
    const cpu = fs.readFileSync("/proc/cpuinfo", "utf8");
    info.cpuModel = cpu.match(/model name\s+:\s+(.+)/)?.[1]?.trim() ?? null;
  } catch { info.cpuModel = null; }
  try {
    const mem = fs.readFileSync("/proc/meminfo", "utf8");
    info.memTotalMb = mem.match(/^MemTotal:\s+(\d+) kB/m) ? Math.round(Number(mem.match(/^MemTotal:\s+(\d+) kB/m)[1]) / 1024) : null;
  } catch { info.memTotalMb = null; }
  return info;
}

// --- Main -----------------------------------------------------------------------------
const startedAt = Date.now();
const artifact = {
  kind: "phase4a3-populated-browser",
  commit: COMMIT,
  startedAtEpochMs: startedAt,
  viewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
  clientsRequested: CLIENTS,
  windowMsRequested: WINDOW_MS,
  machine: machineInfo(),
  labelling: {
    renderer: "headless Chromium SwiftShader software rendering in sandbox (NOT a GPU benchmark)",
    server: "built server, constructed env: AUTH_MODE=dev, NODE_ENV=development, no DATABASE_URL (in-memory), no LLM_API_KEY (FixtureLlm), isolated loopback port; health recorded",
    web: "production build (vite build with VITE_SERVER_URL at the bench server) served by vite preview; ordinary assets/camera/animation/quality preserved (no ?noao/?noshadow, no zoom/quality changes)",
    placement: "dev-only teleport_admin (labelled synthetic placement); movement is real 20 Hz move_intent from SDK clients",
    looks: "all SDK clients use the product DEFAULT_LOOK transcribed from packages/shared/src/people/look.ts (same convention as earlier phase4 harnesses)",
    network: "loopback inside one sandbox; server + SDK clients + Chromium share the sandbox CPUs (per-process CPU reported)",
    glCounters: "harness-injected WebGL prototype counters via CDP (draw calls incl. postprocessing passes; tris = index/vertex count/3 for TRIANGLES modes, instanced multiplied); no product instrumentation",
    avatarCounts: "server player-map size from SDK state; mounted remote avatars = [data-testid=remote-name] DOM pills split by pill text (bench pb-<idx> vs preset-name NPCs — Players.tsx uses the same testid for both); in-viewport = pill bounding rect intersects the viewport; geometric cross-check projects observer-seen server positions through the walking-camera model (zoom 62) in Node. Divergence between DOM and geometric counts at a static settle measures browser rendering lag vs server truth on this hardware.",
  },
  steps, checks, firstFailures,
  scenarios: {},
  demoHealthAtStart: null,
  demoHealthAtEnd: null,
};
function writeArtifact() {
  try {
    fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  } catch { /* final write retried in finally */ }
}

let server = null;
let preview = null;
let chromeProc = null;
let chromeProfile = null;
let cdp = null;
let clients = [];
let probe = null;
const probeBench = new Bench(9000);
probeBench.name = "pb-probe";
const browserErrors = { consoleError: 0, consoleWarning: 0, exceptions: 0, logErrors: 0, samples: [] };
function recordBrowserEvent(msg) {
  const keep = (text) => {
    if (browserErrors.samples.length < 20) browserErrors.samples.push(scrub(String(text)).slice(0, 200));
  };
  if (msg.method === "Runtime.consoleAPICalled") {
    const type = msg.params?.type;
    if (type === "error") { browserErrors.consoleError += 1; keep(msg.params?.args?.map((a) => a.value ?? a.description ?? "").join(" ")); }
    else if (type === "warning") browserErrors.consoleWarning += 1;
  } else if (msg.method === "Runtime.exceptionThrown") {
    browserErrors.exceptions += 1;
    keep(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? "exception");
  } else if (msg.method === "Log.entryAdded") {
    if (msg.params?.entry?.level === "error") { browserErrors.logErrors += 1; keep(msg.params?.entry?.text); }
  }
}
function browserErrorSnapshot() {
  return {
    consoleError: browserErrors.consoleError,
    consoleWarning: browserErrors.consoleWarning,
    exceptions: browserErrors.exceptions,
    logErrors: browserErrors.logErrors,
  };
}

async function domCounts(timeoutMs = 45_000) {
  try {
    return await cdp.evaluate(DOM_COUNTS, timeoutMs);
  } catch (err) {
    return { evaluateError: err instanceof Error ? err.message.slice(0, 200) : String(err) };
  }
}
// Under SwiftShader the page main thread can stay busy for tens of seconds
// while 99 remote Persons mount; poll (bounded) instead of one long evaluate.
async function pollDomSettled(label, timeoutMs = 150_000) {
  const t0 = Date.now();
  let attempts = 0;
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    attempts += 1;
    try {
      last = await cdp.evaluate(DOM_COUNTS, 25_000);
      if (last && last.benchMounted >= CLIENTS) break;
    } catch (err) {
      last = { evaluateError: err instanceof Error ? err.message.slice(0, 200) : String(err) };
    }
    await sleep(2000);
  }
  const out = { label, counts: last, attempts, waitedMs: Date.now() - t0 };
  console.log(`[populated] pollDomSettled ${label}: attempts=${attempts} waited=${out.waitedMs}ms benchMounted=${last?.benchMounted ?? "n/a"}`);
  return out;
}
function benchPositions(observer) {
  if (!observer) return null;
  return observer.playersList()
    .filter((p) => /^pb-\d+$/.test(p.name ?? ""))
    .map((p) => ({ name: p.name, x: round(p.x, 2), z: round(p.z, 2) }));
}
// Geometric cross-check of the DOM pill counts: walking camera (zoom 62,
// target = clamped Maya position) screen-basis projection, computed in Node
// from observer-observed server positions. Pill centre sits ~1.98 m above
// the feet (look.height + 0.3); body spans feet..head (~1.68 m).
function geometricInFrame(positions, mayaPos) {
  if (!positions || !mayaPos) return null;
  const tx = Math.min(61.5, Math.max(6, mayaPos.x));
  const tz = Math.min(34, Math.max(2, mayaPos.z));
  const zoom = 62;
  const upPerV = 0.577 * zoom;
  const pillUpPx = 1.98 * 0.816 * zoom;
  const headUpPx = 1.68 * 0.816 * zoom;
  let pillIn = 0;
  let bodyIn = 0;
  let feetIn = 0;
  for (const p of positions) {
    const dx = p.x - tx;
    const dz = p.z - tz;
    const sx = WIDTH / 2 + (zoom * (dx + dz)) / Math.SQRT2;
    const syFeet = HEIGHT / 2 - upPerV * ((dx - dz) / Math.SQRT2);
    const syPill = syFeet - pillUpPx;
    const syHead = syFeet - headUpPx;
    if (sx >= 0 && sx <= WIDTH) {
      if (syPill >= 0 && syPill <= HEIGHT) pillIn += 1;
      if (syFeet >= 0 && syFeet <= HEIGHT) feetIn += 1;
      if (syHead <= HEIGHT && syFeet >= 0) bodyIn += 1;
    }
  }
  return { target: { x: round(tx, 2), z: round(tz, 2) }, zoom, pillCentreInViewport: pillIn, feetInViewport: feetIn, bodySpanIntersecting: bodyIn, total: positions.length };
}
async function takeScreenshot(shotFile) {
  try {
    const shot = await Promise.race([
      cdp.send("Page.captureScreenshot", { format: "png" }),
      sleep(90_000).then(() => { throw new Error("captureScreenshot timed out after 90000ms"); }),
    ]);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    const file = path.join(SHOTS_DIR, shotFile);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    return { file: path.relative(root, file), bytes: fs.statSync(file).size };
  } catch (err) {
    return { error: err instanceof Error ? err.message.slice(0, 200) : String(err) };
  }
}
function findMaya(observer) {
  if (!observer) return null;
  return observer.playersList().find((p) => p.name === "Maya") ?? null;
}
async function mayaPos(observer) {
  const m = findMaya(observer);
  return m && m.x !== null ? { x: m.x, z: m.z, speed: m.speed } : null;
}
async function inputTest(observer, label) {
  const start = await mayaPos(observer);
  if (!start) return { label, error: "Maya player not found in observer state" };
  const t0 = Date.now();
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38,
  });
  let latencyMs = null;
  let endPos = null;
  const deadline = t0 + INPUT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(100);
    const p = await mayaPos(observer);
    if (p && (Math.hypot(p.x - start.x, p.z - start.z) > 0.1 || (p.speed ?? 0) > 0.05)) {
      latencyMs = Date.now() - t0;
      endPos = p;
      break;
    }
  }
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38,
  });
  const upAt = Date.now();
  let stopLatencyMs = null;
  while (Date.now() - upAt < 10_000) {
    const p = await mayaPos(observer);
    if (p && (p.speed ?? 0) <= 0.05) { stopLatencyMs = Date.now() - upAt; break; }
    await sleep(150);
  }
  return {
    label,
    key: "ArrowUp (screen up) held via CDP Input",
    startPos: start,
    movedPos: endPos,
    firstMovementLatencyMs: latencyMs,
    timeoutMs: latencyMs === null ? INPUT_TIMEOUT_MS : null,
    pollGranularityMs: 100,
    stopLatencyMs,
    note: "Latency = CDP dispatch -> observer SDK patch showing Maya moved >0.1 m or speed>0.05 (includes page frame cadence at 20 Hz intent ticks and patch broadcast).",
  };
}

async function measureScenario(name, { observer, shotFile, inputObserver }) {
  const winStart = Date.now();
  const countsBefore = await domCounts();
  const heapBefore = await cdp.evaluate(`(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 100) / 100 : null)()`, 30_000).catch(() => null);
  const errBefore = browserErrorSnapshot();
  const playersBefore = observer
    ? { size: observer.state?.players?.size ?? null, npcsSize: observer.state?.npcs?.size ?? null }
    : { size: 1, npcsSize: null, note: "no SDK clients joined yet (one-person baseline by construction; probe verified separately)" };
  const positionsBefore = observer ? benchPositions(observer) : null;
  const mayaBefore = observer ? await mayaPos(observer) : null;
  const framePromise = cdp.evaluate(`(${FRAME_SAMPLER})(${WINDOW_MS})`, WINDOW_MS + 150_000)
    .then((v) => ({ ok: true, value: v }))
    .catch((err) => ({ ok: false, error: err instanceof Error ? err.message.slice(0, 200) : String(err) }));
  await sleep(Math.round(WINDOW_MS / 2));
  const countsMid = await domCounts();
  const screenshot = await takeScreenshot(shotFile);
  const positionsMid = observer ? benchPositions(observer) : null;
  const frameRes = await framePromise;
  const winEnd = Date.now();
  const countsAfter = await domCounts();
  const heapAfter = await cdp.evaluate(`(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 100) / 100 : null)()`, 30_000).catch(() => null);
  const errAfter = browserErrorSnapshot();
  let input = null;
  if (inputObserver) input = await inputTest(inputObserver, name);
  const frame = frameRes.ok ? frameRes.value : null;
  // Drop the first delta: its RAF timestamp predates the sampler's
  // performance.now() origin (observed negative first deltas in smoke).
  const deltas = (frame?.deltas ?? []).slice(1);
  const positionsAfter = observer ? benchPositions(observer) : null;
  const mayaAfter = observer ? await mayaPos(observer) : null;
  const gl = frame?.gl ?? null;
  const scenario = {
    name,
    windowStartEpochMs: winStart,
    windowEndEpochMs: winEnd,
    windowActualMs: winEnd - winStart,
    playersObserved: playersBefore,
    counts: { before: countsBefore, mid: countsMid, after: countsAfter },
    positions: {
      before: positionsBefore,
      mid: positionsMid,
      after: positionsAfter,
      geometricBefore: geometricInFrame(positionsBefore, mayaBefore),
      geometricAfter: geometricInFrame(positionsAfter, mayaAfter),
      mayaBefore,
      mayaAfter,
    },
    frameMs: summarise(deltas),
    frameFpsMean: deltas.length ? round(1000 / (deltas.reduce((a, b) => a + b, 0) / deltas.length), 3) : null,
    glCountersWindow: gl ? {
      ...gl,
      perFrame: frame.frames ? {
        calls: round(gl.calls / frame.frames, 2),
        tris: round(gl.tris / frame.frames, 1),
      } : null,
      framesInWindow: frame.frames,
      note: "Includes every pipeline pass (scene + shadows + postprocessing composer); delta vs baseline attributes the added persons pipeline share.",
    } : null,
    frameSamplerError: frameRes.ok ? null : frameRes.error,
    heapMb: { before: heapBefore, after: heapAfter },
    cpu: cpuWindow(winStart, winEnd),
    browserErrorsDelta: {
      consoleError: errAfter.consoleError - errBefore.consoleError,
      consoleWarning: errAfter.consoleWarning - errBefore.consoleWarning,
      exceptions: errAfter.exceptions - errBefore.exceptions,
      logErrors: errAfter.logErrors - errBefore.logErrors,
    },
    inputResponsiveness: input,
    screenshot,
  };
  artifact.scenarios[name] = scenario;
  writeArtifact();
  return scenario;
}

async function probeVerify(label) {
  probe = probeBench;
  if (!probe.sessionId) await probe.join();
  await sleep(600);
  const list = probe.playersList();
  const maya = list.find((p) => p.name === "Maya") ?? null;
  const evidence = {
    label,
    probeJoined: Boolean(probe.sessionId),
    playersSize: probe.state?.players?.size ?? null,
    npcsSize: probe.state?.npcs?.size ?? null,
    mayaPresent: Boolean(maya),
    mayaPos: maya ? { x: maya.x, z: maya.z } : null,
  };
  return evidence;
}
async function probeLeave() {
  if (probe?.sessionId) await probe.leave();
  probe = null;
  await sleep(1200);
}

async function main() {
  artifact.demoHealthAtStart = await demoHealth();
  let done = step("server_start");
  server = spawnServer({ root, port: SERVER_PORT, commit: COMMIT, v2: false });
  serverPid = server.pid;
  const health = await waitHealth(SERVER_PORT);
  check("server_health_fixture", health.llm === "fixture" ? "pass" : "fail", { health });
  artifact.serverHealth = health;
  done({ ok: health.llm === "fixture" });

  done = step("web_preview_start");
  const distDir = path.join(root, "apps/web/dist/index.html");
  if (!fs.existsSync(distDir)) throw new Error(`web build missing: ${distDir} (run VITE_SERVER_URL=http://127.0.0.1:${SERVER_PORT} pnpm --filter @office/web build)`);
  preview = spawn(process.execPath, [viteBin(), "preview", "--port", String(WEB_PORT), "--host", "127.0.0.1", "--strictPort"], {
    cwd: path.join(root, "apps/web"),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const previewLog = [];
  preview.stdout.on("data", (d) => previewLog.push(String(d).trim()));
  preview.stderr.on("data", (d) => previewLog.push(String(d).trim()));
  let webOk = false;
  for (let i = 0; i < 80 && !webOk; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${WEB_PORT}/`, { signal: AbortSignal.timeout(2000) });
      webOk = r.ok;
    } catch { /* retry */ }
    if (!webOk) await sleep(250);
  }
  if (!webOk) throw new Error(`vite preview did not come up on :${WEB_PORT}: ${previewLog.slice(-5).join(" | ")}`);
  done({ ok: true, previewPid: preview.pid });

  done = step("chromium_launch_and_ready");
  const chromePath = findChrome();
  chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), "populated-chrome-"));
  chromeProc = spawn(chromePath, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${chromeProfile}`,
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--hide-scrollbars",
    `--window-size=${WIDTH},${HEIGHT}`,
    "about:blank",
  ], { stdio: "ignore" });
  chromePid = chromeProc.pid;
  cdp = await connectCdp(DEBUG_PORT);
  cdp.eventHandlers.push(recordBrowserEvent);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: GL_COUNTER_SNIPPET });
  const url = `http://127.0.0.1:${WEB_PORT}/`;
  const navT0 = Date.now();
  await cdp.send("Page.navigate", { url });
  let ready = false;
  let joinedAs = null;
  while (Date.now() - navT0 < READY_TIMEOUT_MS) {
    ready = await cdp.evaluate("Boolean(window.__officeReady)", 10_000).catch(() => false);
    if (ready) break;
    if (!joinedAs) {
      joinedAs = await cdp.evaluate(`(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Join as'));
        if (!btn) return null;
        btn.click();
        return btn.textContent.trim();
      })()`, 10_000).catch(() => null);
    }
    await sleep(500);
  }
  const readyWaitMs = Date.now() - navT0;
  check("browser_office_ready", ready ? "pass" : "fail", { readyWaitMs, readyTimeoutMs: READY_TIMEOUT_MS, joinedAs, chromeBinary: path.basename(chromePath) });
  if (!ready) throw new Error(`__officeReady not seen within ${READY_TIMEOUT_MS}ms (joinedAs=${JSON.stringify(joinedAs)})`);
  artifact.browserLoad = { readyWaitMs, joinedAs, url };
  done({ ok: true, readyWaitMs });

  artifact.renderer = await cdp.evaluate(`(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return { webgl: false };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl: true,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      version: gl.getParameter(gl.VERSION),
    };
  })()`, 30_000).catch((err) => ({ evaluateError: err.message }));
  artifact.navigation = await cdp.evaluate(`(() => {
    const n = performance.getEntriesByType('navigation')[0];
    return n ? { durationMs: Math.round(n.duration), responseEndMs: Math.round(n.responseEnd), transferSize: n.transferSize ?? null } : null;
  })()`, 30_000).catch(() => null);
  artifact.resources = await cdp.evaluate(`(() => {
    const rs = performance.getEntriesByType('resource');
    const rows = rs.map((r) => ({
      name: (() => { try { const u = new URL(r.name); return u.pathname; } catch { return r.name.split('?')[0]; } })(),
      transferSize: r.transferSize || r.encodedBodySize || 0,
      encodedBodySize: r.encodedBodySize || 0,
      decodedBodySize: r.decodedBodySize || 0,
    }));
    rows.sort((a, b) => b.transferSize - a.transferSize);
    return {
      count: rows.length,
      transferSizeTotal: rows.reduce((s, r) => s + r.transferSize, 0),
      decodedBodySizeTotal: rows.reduce((s, r) => s + r.decodedBodySize, 0),
      largest: rows.slice(0, 8),
    };
  })()`, 30_000).catch(() => null);
  artifact.glCountersInstalled = await cdp.evaluate(`Boolean(window.__benchGl)`, 10_000).catch(() => null);
  await sleep(3000); // settle late textures/shadows on the warmed page

  // --- Baseline: one person (the browser), probe verification outside window ---
  done = step("baseline_probe_verify");
  const baseProbe1 = await probeVerify("baseline_before_window");
  check("baseline_probe_sees_only_browser_plus_probe", baseProbe1.mayaPresent && baseProbe1.playersSize === 2 ? "pass" : "fail", baseProbe1);
  await probeLeave();
  artifact.baselineProbeBeforeWindow = baseProbe1;
  done({ ok: baseProbe1.mayaPresent });
  const baseProbeLeaveAt = Date.now();
  await sleep(1000);
  done = step("baseline_window");
  const baseInputProbe = await (async () => {
    // Probe rejoins only for the input-responsiveness tail of the baseline
    // scenario (observer), labelled in the scenario record; it is absent
    // during the frame window itself.
    return probeBench;
  })();
  const baseline = await measureScenario("baseline", {
    observer: null,
    shotFile: "baseline.png",
    inputObserver: null, // filled below via a dedicated probe join
  });
  baseline.inputResponsivenessNote = "Baseline input test ran with a temporary probe client joined as observer (players=2 during the test only); see baselineInputTest.";
  done({ ok: true, frameP50: baseline.frameMs.p50 });
  done = step("baseline_input_test_probe");
  await probeBench.join();
  await sleep(600);
  const baseInput = await inputTest(probeBench, "baseline");
  const baseInputInfo = await probeVerify("baseline_input_test");
  await probeBench.leave();
  await sleep(1200);
  artifact.baselineInputTest = { input: baseInput, probeDuringInputTest: baseInputInfo };
  artifact.scenarios.baseline.inputResponsiveness = baseInput;
  check("baseline_input_responsiveness_observed", baseInput.firstMovementLatencyMs !== null ? "observed" : "fail", baseInput);
  writeArtifact();
  done({ ok: baseInput.firstMovementLatencyMs !== null });

  // --- Join the 99 SDK clients ---
  done = step("join_99_clients");
  clients = Array.from({ length: CLIENTS }, (_, i) => new Bench(i));
  await joinBatch(clients);
  const joinedClients = clients.filter((c) => c.sessionId);
  const joinMsSummary = summarise(joinedClients.map((c) => c.joinMs));
  await sleep(1500);
  const playersSizeAfterJoin = joinedClients[0]?.state?.players?.size ?? null;
  check("sdk_99_joined_and_players100", joinedClients.length === CLIENTS && playersSizeAfterJoin === CLIENTS + 1 ? "pass" : "fail", {
    joined: joinedClients.length, requested: CLIENTS, joinMs: joinMsSummary, playersSizeObservedByFirstClient: playersSizeAfterJoin,
    failures: clients.filter((c) => c.joinError).map((c) => ({ idx: c.idx, error: c.joinError })).slice(0, 5),
  });
  artifact.clients = {
    requested: CLIENTS,
    joined: joinedClients.length,
    joinMs: joinMsSummary,
    playersSizeAfterJoin,
    joinFailures: clients.filter((c) => c.joinError).map((c) => ({ idx: c.idx, error: c.joinError })),
  };
  if (joinedClients.length < CLIENTS - 5) throw new Error(`only ${joinedClients.length}/${CLIENTS} SDK clients joined; aborting populated scenarios`);
  done({ ok: joinedClients.length === CLIENTS, joined: joinedClients.length });

  // --- Crowded visible area (measured FIRST, while the browser's patch
  // queue is still empty: smoke runs showed that after a moving phase at
  // 100 players the page's patch processing lags server truth by minutes
  // under sandbox CPU saturation, so rendered positions no longer converge
  // within 180 s of idle. Crowded-first keeps the queue empty at settle;
  // the dispersed phase afterwards still measures frame/GL/counters with
  // its ~14 visible avatars, and DOM-vs-geometric divergence during the
  // moving windows records the lag growth honestly.) ---
  done = step("crowded_placement");
  const crowdTargets = crowdedTargets(CLIENTS);
  const crowdPlacement = await placeClients(joinedClients, crowdTargets.slice(0, joinedClients.length), "crowded");
  artifact.clients.crowdedPlacement = crowdPlacement;
  check("crowded_placement_placed", crowdPlacement.placed === joinedClients.length ? "pass" : "fail", {
    placed: crowdPlacement.placed, requested: joinedClients.length, failedIdx: crowdPlacement.failedIdx.slice(0, 10),
    viewTarget: VIEW_TARGET,
  });
  const crowdSeries = [];
  const crowdT0 = Date.now();
  let crowdSettleCounts = null;
  let crowdPositionsStatic = null;
  let crowdMayaStatic = null;
  let crowdGeometricStatic = null;
  let crowdedConverged = false;
  while (Date.now() - crowdT0 < 180_000) {
    crowdSettleCounts = await domCounts(30_000);
    crowdPositionsStatic = benchPositions(joinedClients[0]);
    crowdMayaStatic = await mayaPos(joinedClients[0]);
    crowdGeometricStatic = geometricInFrame(crowdPositionsStatic, crowdMayaStatic);
    const domIn = crowdSettleCounts?.benchInViewport ?? null;
    const geoIn = crowdGeometricStatic?.pillCentreInViewport ?? null;
    crowdSeries.push({ atEpochMs: Date.now(), domBenchInViewport: domIn, geometricPillInViewport: geoIn, benchMounted: crowdSettleCounts?.benchMounted ?? null });
    console.log(`[populated] crowded convergence t=${Date.now() - crowdT0}ms dom=${domIn} geo=${geoIn} mounted=${crowdSettleCounts?.benchMounted ?? "n/a"}`);
    if (domIn !== null && geoIn !== null && crowdSettleCounts.benchMounted >= CLIENTS && Math.abs(domIn - geoIn) <= 10) {
      crowdedConverged = true;
      break;
    }
    await sleep(5000);
  }
  // Per-person diagnostic: actual pill rect centres vs camera-model predictions
  // from observer-seen server positions (classifies rendered-vs-server lag per person).
  const pillRects = await cdp.evaluate(PILL_RECTS, 45_000).catch((err) => ({ evaluateError: err.message }));
  const predictedCentres = predictedPillCentres(crowdPositionsStatic, crowdMayaStatic);
  let pillRectMatch = null;
  if (Array.isArray(pillRects) && predictedCentres) {
    let matched = 0;
    const mismatched = [];
    for (const r of pillRects) {
      const pred = predictedCentres[r.name];
      if (!pred) continue;
      const d = Math.hypot(r.cx - pred.sx, r.cy - pred.sy);
      if (d <= 60) matched += 1;
      else mismatched.push({ name: r.name, actual: { cx: r.cx, cy: r.cy }, predicted: pred, distPx: round(d, 1) });
    }
    pillRectMatch = { matchedWithin60px: matched, totalCompared: pillRects.length, mismatchedSample: mismatched.slice(0, 10), mismatchedCount: mismatched.length };
  }
  const crowdSettleShot = await takeScreenshot("crowded-settled.png");
  artifact.crowdedStaticSettle = {
    convergenceSeries: crowdSeries,
    converged: crowdedConverged,
    counts: crowdSettleCounts,
    positions: crowdPositionsStatic,
    geometric: crowdGeometricStatic,
    pillRects,
    pillRectMatch,
    screenshot: crowdSettleShot,
  };
  check("crowded_dom_bench_mounted_99", crowdSettleCounts?.benchMounted === CLIENTS ? "pass" : "fail", crowdSettleCounts);
  check("crowded_browser_converged_to_server_positions", crowdedConverged ? "pass" : "fail", {
    converged: crowdedConverged,
    series: crowdSeries.length,
    pillRectMatch,
    note: "Static phase (clients idle): DOM in-viewport vs geometric-from-server-positions pill counts should agree within 10, and per-person pill rects should sit within 60 px of camera-model predictions. Non-convergence within 180 s is recorded as measured browser lag on this renderer/CPU, not hidden.",
  });
  check("crowded_in_viewport_at_settle", (crowdSettleCounts?.benchInViewport ?? 0) >= 90 ? "pass" : "fail", {
    benchInViewport: crowdSettleCounts?.benchInViewport, benchMounted: crowdSettleCounts?.benchMounted,
    geometricPillCentreInViewportStatic: crowdGeometricStatic?.pillCentreInViewport ?? null,
    threshold: ">=90 of 99 bench pills intersecting the viewport at static settle (before movement starts)",
  });
  for (const c of joinedClients) c.startMoving();
  await sleep(3000);
  done({ ok: crowdPlacement.placed === joinedClients.length });
  done = step("crowded_window");
  const crowded = await measureScenario("crowded", {
    observer: joinedClients[0],
    shotFile: "crowded.png",
    inputObserver: joinedClients[0],
  });
  check("crowded_input_responsiveness_observed", crowded.inputResponsiveness?.firstMovementLatencyMs !== null && crowded.inputResponsiveness?.firstMovementLatencyMs !== undefined ? "observed" : "fail", crowded.inputResponsiveness);
  done({ ok: true, frameP50: crowded.frameMs.p50 });

  // --- Dispersed ---
  done = step("dispersed_placement");
  for (const c of joinedClients) c.stopMoving();
  await sleep(600);
  const dispTargets = dispersedTargets(CLIENTS);
  const dispPlacement = await placeClients(joinedClients, dispTargets.slice(0, joinedClients.length), "dispersed");
  artifact.clients.dispersedPlacement = dispPlacement;
  check("dispersed_placement_placed", dispPlacement.placed === joinedClients.length ? "pass" : "fail", {
    placed: dispPlacement.placed, requested: joinedClients.length, failedIdx: dispPlacement.failedIdx.slice(0, 10),
  });
  // Static settle before movement. After the crowded moving phase the page
  // may carry a patch-processing backlog; poll (bounded 240 s) until DOM
  // in-viewport converges with the geometric count from server positions.
  // If it does not converge, the dispersed window below is labelled
  // lag-contaminated in the artifact (rendered state != server state) —
  // retained as a measured first failure, not hidden.
  const dispSeries = [];
  const dispT0 = Date.now();
  let dispSettleCounts = null;
  let dispPositionsStatic = null;
  let dispMayaStatic = null;
  let dispGeometricStatic = null;
  let dispersedConverged = false;
  while (Date.now() - dispT0 < 240_000) {
    dispSettleCounts = await domCounts(45_000);
    dispPositionsStatic = benchPositions(joinedClients[0]);
    dispMayaStatic = await mayaPos(joinedClients[0]);
    dispGeometricStatic = geometricInFrame(dispPositionsStatic, dispMayaStatic);
    const domIn = dispSettleCounts?.benchInViewport ?? null;
    const geoIn = dispGeometricStatic?.pillCentreInViewport ?? null;
    dispSeries.push({ atEpochMs: Date.now(), domBenchInViewport: domIn, geometricPillInViewport: geoIn, benchMounted: dispSettleCounts?.benchMounted ?? null, evaluateError: dispSettleCounts?.evaluateError ?? null });
    console.log(`[populated] dispersed convergence t=${Date.now() - dispT0}ms dom=${domIn} geo=${geoIn} mounted=${dispSettleCounts?.benchMounted ?? "n/a"}`);
    if (domIn !== null && geoIn !== null && dispSettleCounts.benchMounted >= CLIENTS && Math.abs(domIn - geoIn) <= 10) {
      dispersedConverged = true;
      break;
    }
    await sleep(5000);
  }
  artifact.dispersedStaticSettle = {
    convergenceSeries: dispSeries,
    converged: dispersedConverged,
    counts: dispSettleCounts,
    positions: dispPositionsStatic,
    geometric: dispGeometricStatic,
  };
  check("dispersed_dom_bench_mounted_99", dispSettleCounts?.benchMounted === CLIENTS ? "pass" : "fail", dispSettleCounts);
  check("dispersed_browser_converged_to_server_positions", dispersedConverged ? "pass" : "fail", {
    converged: dispersedConverged,
    series: dispSeries.length,
    waitedMs: Date.now() - dispT0,
    note: "If false, the dispersed moving window's rendered state lagged server truth (DOM-vs-geometric divergence recorded per count in the scenario); its frame/GL numbers then describe the lagged rendering, labelled as such in the report.",
  });
  for (const c of joinedClients) c.startMoving();
  await sleep(3000);
  done({ ok: dispPlacement.placed === joinedClients.length });
  done = step("dispersed_window");
  const dispersed = await measureScenario("dispersed", {
    observer: joinedClients[0],
    shotFile: "dispersed.png",
    inputObserver: joinedClients[0],
  });
  check("dispersed_input_responsiveness_observed", dispersed.inputResponsiveness?.firstMovementLatencyMs !== null && dispersed.inputResponsiveness?.firstMovementLatencyMs !== undefined ? "observed" : "fail", dispersed.inputResponsiveness);
  done({ ok: true, frameP50: dispersed.frameMs.p50 });

  // --- Crowded visible area (legacy order, kept only if the crowded-first
  // measurement above did not run) ---
  if (!artifact.crowdedStaticSettle) {
  done = step("crowded_placement");
  for (const c of joinedClients) c.stopMoving();
  await sleep(600);
  const crowdTargets = crowdedTargets(CLIENTS);
  const crowdPlacement = await placeClients(joinedClients, crowdTargets.slice(0, joinedClients.length), "crowded");
  artifact.clients.crowdedPlacement = crowdPlacement;
  check("crowded_placement_placed", crowdPlacement.placed === joinedClients.length ? "pass" : "fail", {
    placed: crowdPlacement.placed, requested: joinedClients.length, failedIdx: crowdPlacement.failedIdx.slice(0, 10),
    viewTarget: VIEW_TARGET,
  });
  // Static settle before movement. With clients idle the patch stream is
  // mostly empty deltas, so the page can drain any processing backlog built
  // up during the dispersed moving phase; poll (bounded) until the DOM
  // in-viewport count converges with the observer-geometric count computed
  // from server positions. The convergence series itself measures browser
  // rendering lag vs server truth (divergence retained if it never converges).
  const crowdSeries = [];
  const crowdT0 = Date.now();
  let crowdSettleCounts = null;
  let crowdPositionsStatic = null;
  let crowdMayaStatic = null;
  let crowdGeometricStatic = null;
  let crowdedConverged = false;
  while (Date.now() - crowdT0 < 180_000) {
    crowdSettleCounts = await domCounts(30_000);
    crowdPositionsStatic = benchPositions(joinedClients[0]);
    crowdMayaStatic = await mayaPos(joinedClients[0]);
    crowdGeometricStatic = geometricInFrame(crowdPositionsStatic, crowdMayaStatic);
    const domIn = crowdSettleCounts?.benchInViewport ?? null;
    const geoIn = crowdGeometricStatic?.pillCentreInViewport ?? null;
    crowdSeries.push({ atEpochMs: Date.now(), domBenchInViewport: domIn, geometricPillInViewport: geoIn, benchMounted: crowdSettleCounts?.benchMounted ?? null });
    console.log(`[populated] crowded convergence t=${Date.now() - crowdT0}ms dom=${domIn} geo=${geoIn} mounted=${crowdSettleCounts?.benchMounted ?? "n/a"}`);
    if (domIn !== null && geoIn !== null && crowdSettleCounts.benchMounted >= CLIENTS && Math.abs(domIn - geoIn) <= 10) {
      crowdedConverged = true;
      break;
    }
    await sleep(5000);
  }
  const crowdSettleShot = await takeScreenshot("crowded-settled.png");
  artifact.crowdedStaticSettle = {
    convergenceSeries: crowdSeries,
    converged: crowdedConverged,
    counts: crowdSettleCounts,
    positions: crowdPositionsStatic,
    geometric: crowdGeometricStatic,
    screenshot: crowdSettleShot,
  };
  check("crowded_dom_bench_mounted_99", crowdSettleCounts?.benchMounted === CLIENTS ? "pass" : "fail", crowdSettleCounts);
  check("crowded_browser_converged_to_server_positions", crowdedConverged ? "pass" : "fail", {
    converged: crowdedConverged,
    series: crowdSeries.length,
    note: "Static phase (clients idle): DOM in-viewport vs geometric-from-server-positions pill counts should agree within 10. Non-convergence within 180 s is recorded as measured browser lag on this renderer/CPU, not hidden.",
  });
  check("crowded_in_viewport_at_settle", (crowdSettleCounts?.benchInViewport ?? 0) >= 90 ? "pass" : "fail", {
    benchInViewport: crowdSettleCounts?.benchInViewport, benchMounted: crowdSettleCounts?.benchMounted,
    geometricPillCentreInViewportStatic: crowdGeometricStatic?.pillCentreInViewport ?? null,
    threshold: ">=90 of 99 bench pills intersecting the viewport at static settle (before movement starts)",
  });
  for (const c of joinedClients) c.startMoving();
  await sleep(3000);
  done({ ok: crowdPlacement.placed === joinedClients.length });
  done = step("crowded_window");
  const crowded = await measureScenario("crowded", {
    observer: joinedClients[0],
    shotFile: "crowded.png",
    inputObserver: joinedClients[0],
  });
  check("crowded_input_responsiveness_observed", crowded.inputResponsiveness?.firstMovementLatencyMs !== null && crowded.inputResponsiveness?.firstMovementLatencyMs !== undefined ? "observed" : "fail", crowded.inputResponsiveness);
  done({ ok: true, frameP50: crowded.frameMs.p50 });
  } // end legacy crowded block

  // --- Tally SDK-side errors/leaves; browser errors were collected live ---
  const sdkErrorCodes = {};
  for (const c of clients) for (const [code, n] of Object.entries(c.errorCodes)) sdkErrorCodes[code] = (sdkErrorCodes[code] ?? 0) + n;
  const sdkLeaves = clients.reduce((a, c) => a + c.leavesTotal, 0);
  artifact.clients.sdkErrorCodes = sdkErrorCodes;
  artifact.clients.sdkLeaves = sdkLeaves;
  artifact.clients.sentMoveIntentsTotal = clients.reduce((a, c) => a + c.sentTotal, 0);
  artifact.clients.playersSizeMaxObserved = Math.max(0, ...clients.map((c) => c.playersSizeMax));
  artifact.browserErrors = browserErrorSnapshot();
  artifact.browserErrorSamples = browserErrors.samples;
  // `unwalkable` errors are the expected placement-probe rejections during
  // teleport fallback rounds (labelled); any other SDK error code is a fault.
  const unexpectedCodes = Object.keys(sdkErrorCodes).filter((code) => code !== "unwalkable");
  check("sdk_no_unexpected_errors_no_leaves", sdkLeaves === 0 && unexpectedCodes.length === 0 ? "pass" : "fail", {
    sdkLeaves, sdkErrorCodes, unexpectedCodes,
    note: "unwalkable = teleport_admin placement probes rejected by the server (expected, counted); leaves must stay 0.",
  });
  check("browser_no_exceptions", browserErrors.exceptions === 0 ? "pass" : "fail", browserErrorSnapshot());
  artifact.serverLogTail = (server?.log ?? []).slice(-30);
  const fails = checks.filter((c) => c.status === "fail");
  artifact.verdict = {
    pass: checks.filter((c) => c.status === "pass").length,
    fail: fails.length,
    observed: checks.filter((c) => c.status === "observed").length,
    totalMs: Date.now() - startedAt,
  };
  console.log(`[populated] verdict=${JSON.stringify(artifact.verdict)}`);
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err instanceof Error ? err.message : String(err);
  artifact.fatal = scrub(fatal).slice(0, 500);
  if (firstFailures.length < 20) firstFailures.push({ name: "harness_fatal", atEpochMs: Date.now(), evidence: artifact.fatal });
  console.error(`[populated] FATAL: ${artifact.fatal}`);
} finally {
  clearInterval(sampler);
  // Clean up only this harness's own processes (server, preview, chrome, clients).
  for (const c of clients) { try { c.stopMoving(); } catch { /* ignore */ } }
  for (const c of clients) { try { await c.leave(); } catch { /* ignore */ } }
  try { await probeBench.leave(); } catch { /* ignore */ }
  try { cdp?.ws?.close(); } catch { /* ignore */ }
  if (chromeProc && chromeProc.exitCode === null) {
    chromeProc.kill("SIGKILL");
    await sleep(400);
  }
  if (chromeProfile) { try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch { /* harmless */ } }
  if (preview && preview.exitCode === null) {
    preview.kill("SIGTERM");
    await sleep(800);
    if (preview.exitCode === null) preview.kill("SIGKILL");
  }
  if (server) await server.stop().catch(() => undefined);
  const portFree = async (port) => {
    try {
      await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
      return false;
    } catch { return true; }
  };
  artifact.cleanup = {
    serverPortFree: await portFree(SERVER_PORT),
    webPortFree: await (async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${WEB_PORT}/`, { signal: AbortSignal.timeout(1500) });
        return !r.ok;
      } catch { return true; }
    })(),
  };
  artifact.demoHealthAtEnd = await demoHealth();
  if (!artifact.verdict) {
    const fails = checks.filter((c) => c.status === "fail");
    artifact.verdict = {
      pass: checks.filter((c) => c.status === "pass").length,
      fail: fails.length + (fatal ? 1 : 0),
      observed: checks.filter((c) => c.status === "observed").length,
      fatal: artifact.fatal ?? null,
      totalMs: Date.now() - startedAt,
    };
  }
  writeArtifact();
  console.log(`[populated] artifact -> ${OUT} cleanup=${JSON.stringify(artifact.cleanup)} demoAfter=${JSON.stringify(artifact.demoHealthAtEnd)}`);
}
process.exit(fatal ? 2 : (checks.some((c) => c.status === "fail") ? 3 : 0));
