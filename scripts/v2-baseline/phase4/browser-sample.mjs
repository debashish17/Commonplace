// Browser rendering sample for Phase 4 (V2-4A.1), via raw Chrome DevTools
// Protocol — the same no-new-dependency pattern as
// apps/web/scripts/screenshot.mjs. Headless Chromium in the sandbox renders
// with SwiftShader (software): every number here is a SOFTWARE-RENDERER
// sample and must never be presented as a laptop-GPU benchmark (master plan
// Phase 4 acceptance). It still measures real product behaviour on that
// renderer: page/asset transfer, frame-time distribution at idle and while
// walking (real ArrowRight keys through CDP Input), and multi-page contention.
//
//   node scripts/v2-baseline/phase4/browser-sample.mjs --url http://127.0.0.1:5473/ \
//     --pages 1 --out artifacts/phase4/browser-1page.json
//
// Chrome binary resolution: --chrome, $CHROME, then the Playwright cache in
// ~/.cache/ms-playwright (chromium-* / headless shell), then PATH names.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { summarise, round } from "./stats.mjs";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const url = args.url ?? "http://127.0.0.1:5473/";
const outFile = args.out ?? "artifacts/phase4/browser-sample.json";
const pages = Number(args.pages ?? 1);
const idleS = Number(args["idle-s"] ?? 15);
const walkS = Number(args["walk-s"] ?? 5);
const width = Number(args.width ?? 1440);
const height = Number(args.height ?? 810);
const baseDebugPort = Number(args["debug-port"] ?? 9541);
const commit = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [];
  if (args.chrome) candidates.push(args.chrome);
  if (process.env.CHROME) candidates.push(process.env.CHROME);
  const cacheDir = path.join(os.homedir(), ".cache/ms-playwright");
  try {
    for (const entry of fs.readdirSync(cacheDir).sort().reverse()) {
      // Playwright cache layouts vary by version (chrome-linux vs chrome-linux64).
      for (const sub of ["chrome-linux", "chrome-linux64", "chrome-headless-shell-linux64"]) {
        candidates.push(path.join(cacheDir, entry, sub, "chrome"));
        candidates.push(path.join(cacheDir, entry, sub, "headless_shell"));
      }
    }
  } catch {
    // No Playwright cache here; fall through to PATH names.
  }
  candidates.push("google-chrome", "chromium", "chromium-browser");
  for (const c of candidates) {
    try {
      if (c.includes(path.sep) && fs.existsSync(c)) return c;
    } catch {
      // try next
    }
  }
  return candidates.find((c) => !c.includes(path.sep)) ?? candidates[0];
}

async function connectCdp(port) {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    await sleep(250);
    target = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((r) => r.json())
      .then((list) => list.find((t) => t.type === "page"))
      .catch(() => undefined);
  }
  if (!target) throw new Error(`chrome did not start (debug port ${port})`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const onMessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id !== id) return;
        ws.removeEventListener("message", onMessage);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      };
      ws.addEventListener("message", onMessage);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  return { ws, send, evaluate };
}

const FRAME_SAMPLE_FN = `(ms) => new Promise((done) => {
  const deltas = [];
  let last = performance.now();
  const t0 = last;
  const tick = (t) => {
    deltas.push(t - last);
    last = t;
    if (t - t0 < ms) requestAnimationFrame(tick);
    else done(deltas);
  };
  requestAnimationFrame(tick);
})`;

async function samplePage(index, chromePath) {
  const port = baseDebugPort + index;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-chrome-"));
  const browser = spawn(
    chromePath,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const result = { page: index, debugPort: port };
  try {
    const { ws, send, evaluate } = await connectCdp(port);
    try {
      await send("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: false,
      });
      await send("Page.enable");
      await send("Runtime.enable");
      const navT0 = Date.now();
      await send("Page.navigate", { url });
      // Production builds gate first visit on the "Who are you?" screen
      // (apps/web/src/auth/AuthGate.tsx DevGate): the office mounts only after
      // joining. Click the demo's Join button like a real first-time user;
      // the button appears only after React mounts, so retry inside the poll.
      result.joinedAs = null;
      let ready = false;
      while (Date.now() - navT0 < 180_000) {
        ready = await evaluate("Boolean(window.__officeReady)").catch(() => false);
        if (ready) break;
        if (!result.joinedAs) {
          result.joinedAs = await evaluate(`(() => {
            const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Join as'));
            if (!btn) return null;
            btn.click();
            return btn.textContent.trim();
          })()`).catch(() => null);
        }
        await sleep(500);
      }
      result.officeReady = ready;
      result.readyWaitMs = Date.now() - navT0;
      if (!ready) throw new Error(`page ${index}: __officeReady not seen within 180 s (joinedAs=${JSON.stringify(result.joinedAs)})`);

      result.renderer = await evaluate(`(() => {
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
      })()`);

      result.r3fRenderInfo = await evaluate(`(() => {
        try {
          const canvas = document.querySelector('canvas');
          const root = canvas && canvas.__r3f;
          const gl = root && root.state && root.state.gl;
          if (!gl || !gl.info || !gl.info.render) return null;
          return { calls: gl.info.render.calls, triangles: gl.info.render.triangles, points: gl.info.render.points };
        } catch { return null; }
      })()`);

      const nav = await evaluate(`(() => {
        const n = performance.getEntriesByType('navigation')[0];
        return n ? { durationMs: Math.round(n.duration), responseEndMs: Math.round(n.responseEnd), transferSize: n.transferSize ?? null } : null;
      })()`);
      result.navigation = nav;

      result.resources = await evaluate(`(() => {
        const rs = performance.getEntriesByType('resource');
        const rows = rs.map(r => ({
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
          largest: rows.slice(0, 10),
        };
      })()`);

      result.heapMb = await evaluate(`(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 100) / 100 : null)()`);

      await sleep(2000); // settle after load (late textures/shadows)
      const idleDeltas = await evaluate(`(${FRAME_SAMPLE_FN})(${idleS * 1000})`);
      result.idleFrameMs = summarise(idleDeltas);
      result.idleFpsMean = idleDeltas && idleDeltas.length ? round(1000 / (idleDeltas.reduce((a, b) => a + b, 0) / idleDeltas.length), 2) : null;

      if (index === 0 && walkS > 0) {
        await send("Page.bringToFront");
        await send("Input.dispatchKeyEvent", {
          type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39,
        });
        const walkDeltas = await evaluate(`(${FRAME_SAMPLE_FN})(${walkS * 1000})`);
        await send("Input.dispatchKeyEvent", {
          type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39,
        });
        result.walkFrameMs = summarise(walkDeltas);
        result.walkFpsMean = walkDeltas && walkDeltas.length ? round(1000 / (walkDeltas.reduce((a, b) => a + b, 0) / walkDeltas.length), 2) : null;
      }
    } finally {
      ws.close();
    }
  } finally {
    browser.kill("SIGKILL");
    await sleep(300);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      // temp leftovers are harmless
    }
  }
  return result;
}

const chromePath = findChrome();
const t0 = Date.now();
const pageResults = await Promise.all(Array.from({ length: pages }, (_, i) => samplePage(i, chromePath)));
const artifact = {
  kind: "phase4-browser-sample",
  commit,
  measuredAtEpochMs: Date.now(),
  wallMs: Date.now() - t0,
  url,
  viewport: { width, height },
  pages: pageResults,
  host: {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    cpus: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / 1024 / 1024),
    nodeVersion: process.version,
    chromeBinary: path.basename(chromePath),
  },
  note:
    "Headless Chromium with SwiftShader software rendering — NOT a GPU benchmark. " +
    "Frame samples are RAF deltas in-page; assets are PerformanceResourceTiming of the production preview build. " +
    "r3fRenderInfo is null when the R3F root is not reachable from the canvas (no product instrumentation added).",
};
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2));
const p0 = pageResults[0];
console.log(
  `[browser] pages=${pages} renderer=${JSON.stringify(p0?.renderer?.renderer ?? null)} ` +
    `idleP50=${p0?.idleFrameMs?.p50}ms idleFPS=${p0?.idleFpsMean} walkP50=${p0?.walkFrameMs?.p50 ?? "n/a"}ms ` +
    `resources=${p0?.resources?.count} transfer=${p0?.resources?.transferSizeTotal}B -> ${outFile}`,
);
