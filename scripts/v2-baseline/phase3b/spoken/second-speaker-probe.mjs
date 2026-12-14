// V2-3B.1 second-speaker isolation probe (sandbox only).
//
// Reproduces the failed two-speaker demonstration's missing Arjun confirmation
// in isolation, WITHOUT the office scene and WITHOUT any hosted LiveKit
// connection. Each run launches cloud Chrome with a fake microphone device
// playing one synthetic clip, acquires either the raw Chrome microphone track
// (`getUserMedia({audio:true})`) or the installed LiveKit SDK's local
// microphone track (`createLocalAudioTrack()` — created locally only, never
// connected or published), and binds the *app* recognizer
// (`apps/web/src/calls/captions/recognizer.ts`, transpiled unchanged) to that
// exact track via `SpeechRecognition.start(track)`.
//
// Timing replicates the failed demonstration: the clip's leading silence is
// relative to track creation, and the recognizer may start only after a delay
// (the demo's transcription opt-in happened well after the microphone was
// published). Runs are separate controlled launches, one condition each:
//
//   arjun/raw/delay0, arjun/raw/delay16s,
//   arjun/livekit/delay0, arjun/livekit/delay16s,
//   maya/raw/delay0 (control), maya/livekit/delay0 (control),
//   arjun/livekit-noprocessing/delay0 (diagnostic, on demand with --only)
//
// Evidence rules (brief step 2): monotonic per-run counters and relative
// millisecond timing for recognizer start/interim/final/end/error, plus
// per-second track loudness buckets. NO transcript text, audio, keys or
// tokens are recorded — segment lengths and error codes only. A locally
// created LiveKit track does not demonstrate publication; that boundary is
// stated in every result artifact.
//
// Usage (sandbox, from a repo checkout with web deps installed):
//   node scripts/v2-baseline/phase3b/spoken/second-speaker-probe.mjs \
//     --clips ~/workspace/spoken-clips --out <result.json> [--only <substr>]
//
// Exit codes: 0 = matrix completed (see per-run classifications in the JSON),
// 2 = harness error.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const clipsDir = resolve(arg("--clips", join(process.env.HOME ?? "", "workspace", "spoken-clips")));
const outPath = resolve(arg("--out", join(process.cwd(), "second-speaker-probe.json")));
const only = arg("--only", "");
const matrixOverride = arg("--observe-ms", "");

// --- resolve Playwright, TypeScript and the LiveKit ESM bundle ---------------
const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const rootRequire = createRequire(join(repoRoot, "package.json"));
const ts = rootRequire("typescript");
if (!ts?.transpileModule) throw new Error("typescript transpileModule not available");

function findLivekitEsm() {
  const pnpmDir = join(repoRoot, "node_modules", ".pnpm");
  for (const entry of readdirSync(pnpmDir)) {
    if (!entry.startsWith("livekit-client@")) continue;
    const candidate = join(pnpmDir, entry, "node_modules", "livekit-client", "dist", "livekit-client.esm.mjs");
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`livekit-client.esm.mjs not found under ${pnpmDir} (run pnpm install)`);
}
const livekitEsmPath = findLivekitEsm();
const livekitEsm = readFileSync(livekitEsmPath, "utf8");

// --- transpile the app recognizer unchanged ----------------------------------
const recognizerTsPath = join(repoRoot, "apps", "web", "src", "calls", "captions", "recognizer.ts");
const recognizerSrc = readFileSync(recognizerTsPath, "utf8");
const transpiled = ts.transpileModule(recognizerSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: "recognizer.ts",
}).outputText;
if (/\brequire\s*\(/.test(transpiled)) {
  throw new Error("transpiled recognizer unexpectedly requires modules; probe expects a self-contained recognizer.ts");
}
const recognizerJs = [
  "window.__AppRecognizer = (() => {",
  "  const module = { exports: {} };",
  "  const exports = module.exports;",
  transpiled,
  "  return module.exports;",
  "})();",
].join("\n");

// --- loopback page server ------------------------------------------------------
const PAGE = [
  "<!doctype html><title>second speaker probe</title><p>probe</p>",
  `<script>${recognizerJs}</script>`,
].join("\n");
const server = createServer((req, res) => {
  if (req.url === "/livekit.esm.mjs") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(livekitEsm);
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const PAGE_URL = `http://127.0.0.1:${port}/`;

// --- in-page run (self-contained; driven by page.evaluate) ---------------------
async function inPageRun({ kind, delayMs, observeMs }) {
  const t0 = performance.now();
  const stamp = () => Math.round(performance.now() - t0);
  const events = [];
  const counts = {
    engineStart: 0, engineEnd: 0, engineError: 0,
    engineInterim: 0, engineFinal: 0,
    appInterim: 0, appFinal: 0, appError: 0, appStartCalls: 0,
  };
  const errorCodes = [];
  const ua = navigator.userAgent;

  // Count engine-level events by subclassing the constructor when Chrome
  // allows it; fall back to counting start() calls on the prototype. The app
  // recognizer reads window.SpeechRecognition at construction time, so the
  // wrapper must be installed before createCaptionRecognizer runs.
  const Orig = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
  let wrapOk = false;
  if (Orig) {
    try {
      class CountingRecognition extends Orig {
        constructor() {
          super();
          this.addEventListener("start", () => { counts.engineStart += 1; events.push({ t: stamp(), type: "engine-start" }); });
          this.addEventListener("end", () => { counts.engineEnd += 1; events.push({ t: stamp(), type: "engine-end" }); });
          this.addEventListener("error", (e) => {
            counts.engineError += 1;
            const code = e.error ?? "unknown-error";
            errorCodes.push({ t: stamp(), code, src: "engine" });
            events.push({ t: stamp(), type: "engine-error", code });
          });
          this.addEventListener("result", (e) => {
            for (let i = e.resultIndex; i < e.results.length; i += 1) {
              const r = e.results[i];
              const isFinal = !!r.isFinal;
              counts[isFinal ? "engineFinal" : "engineInterim"] += 1;
              events.push({ t: stamp(), type: isFinal ? "engine-final" : "engine-interim", len: (r[0]?.transcript ?? "").length });
            }
          });
        }
      }
      window.SpeechRecognition = CountingRecognition;
      window.webkitSpeechRecognition = CountingRecognition;
      wrapOk = true;
    } catch {
      wrapOk = false;
    }
    if (!wrapOk) {
      const origStart = Orig.prototype.start;
      Orig.prototype.start = function patchedStart(track) {
        counts.appStartCalls += 1;
        events.push({ t: stamp(), type: "engine-start-call", argKind: track?.kind ?? String(track) });
        return origStart.call(this, track);
      };
    }
  }

  // Acquire the track under test (locally only; nothing is connected/published).
  let track = null;
  let stream = null;
  let lkTrack = null;
  if (kind === "raw") {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    track = stream.getAudioTracks()[0];
  } else {
    const lk = await import("/livekit.esm.mjs");
    const options = kind === "livekit-noprocessing"
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : undefined;
    lkTrack = await lk.createLocalAudioTrack(options);
    track = lkTrack.mediaStreamTrack;
    stream = new MediaStream([track]);
  }
  let settings = null;
  try { settings = track.getSettings(); } catch { settings = null; }
  events.push({
    t: stamp(), type: "track-acquired", kind: track?.kind,
    readyState: track?.readyState, muted: track?.muted, enabled: track?.enabled,
  });
  for (const name of ["mute", "unmute", "ended"]) {
    track.addEventListener?.(name, () => events.push({ t: stamp(), type: `track-${name}-event` }));
  }

  // Loudness + track-state sampling: proves speech energy present on the track
  // independently of the recognizer, and records muted transitions on silence.
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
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
    let sum = 0;
    for (const v of buf) sum += v * v;
    samples.push({
      t: stamp(),
      rms: Math.round(Math.sqrt(sum / buf.length) * 10000) / 10000,
      muted: !!track.muted,
      readyState: track.readyState,
    });
  }, 250);

  if (delayMs > 0) {
    events.push({ t: stamp(), type: "recognizer-delay-begin", delayMs });
    await new Promise((r) => setTimeout(r, delayMs));
    events.push({ t: stamp(), type: "recognizer-delay-end" });
  }

  const rec = window.__AppRecognizer.createCaptionRecognizer(
    (text, final) => {
      counts[final ? "appFinal" : "appInterim"] += 1;
      events.push({ t: stamp(), type: final ? "app-final" : "app-interim", len: text.length });
    },
    {
      onError: (code) => {
        counts.appError += 1;
        errorCodes.push({ t: stamp(), code, src: "app" });
        events.push({ t: stamp(), type: "app-error", code });
      },
    },
  );
  events.push({ t: stamp(), type: "app-start-called", supported: rec.supported, delayMs });
  rec.start(track);

  const deadline = t0 + observeMs;
  while (performance.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }
  clearInterval(timer);
  try { rec.stop(); } catch { /* already stopped */ }
  events.push({ t: stamp(), type: "app-stop-called" });
  await new Promise((r) => setTimeout(r, 600));
  try { lkTrack?.stop(); } catch { /* ignore */ }
  try { track?.stop(); } catch { /* ignore */ }
  await ctx.close().catch(() => {});
  return { wrapOk, ua, settings, counts, errorCodes, events, samples };
}

// --- run matrix ------------------------------------------------------------------
const MATRIX = [
  { id: "arjun-raw-delay0", speaker: "arjun", clip: "arjun.wav", kind: "raw", delayMs: 0, observeMs: 70_000 },
  { id: "arjun-raw-delay16s", speaker: "arjun", clip: "arjun.wav", kind: "raw", delayMs: 16_000, observeMs: 70_000 },
  { id: "arjun-livekit-delay0", speaker: "arjun", clip: "arjun.wav", kind: "livekit", delayMs: 0, observeMs: 70_000 },
  { id: "arjun-livekit-delay16s", speaker: "arjun", clip: "arjun.wav", kind: "livekit", delayMs: 16_000, observeMs: 70_000 },
  { id: "maya-raw-delay0", speaker: "maya", clip: "maya.wav", kind: "raw", delayMs: 0, observeMs: 50_000 },
  { id: "maya-livekit-delay0", speaker: "maya", clip: "maya.wav", kind: "livekit", delayMs: 0, observeMs: 50_000 },
  { id: "arjun-livekit-noprocessing-delay0", speaker: "arjun", clip: "arjun.wav", kind: "livekit-noprocessing", delayMs: 0, observeMs: 70_000 },
];

function rmsBuckets(samples) {
  // Per-second max loudness + muted fraction; compact and text-free.
  const buckets = new Map();
  for (const s of samples) {
    const sec = Math.floor(s.t / 1000);
    const b = buckets.get(sec) ?? { sec, maxRms: 0, mutedTicks: 0, ticks: 0 };
    b.maxRms = Math.max(b.maxRms, s.rms);
    b.ticks += 1;
    if (s.muted) b.mutedTicks += 1;
    buckets.set(sec, b);
  }
  return [...buckets.values()].sort((a, b) => a.sec - b.sec);
}

const result = {
  startedAt: new Date().toISOString(),
  boundary: "Isolated recognizer runs only: raw getUserMedia track vs locally created LiveKit SDK track (createLocalAudioTrack, never connected or published). No hosted LiveKit, no office scene, no transcript text recorded.",
  appRecognizer: "apps/web/src/calls/captions/recognizer.ts (transpiled unchanged at runtime)",
  livekitEsm: livekitEsmPath.replaceAll(repoRoot, "<repo>"),
  clipsDir,
  runs: [],
};
const t0 = Date.now();
function save() {
  result.elapsedMs = Date.now() - t0;
  writeFileSync(outPath, JSON.stringify(result, null, 2));
}

let harnessError = null;
try {
  for (const run of MATRIX) {
    if (only && !run.id.includes(only)) continue;
    const clipPath = join(clipsDir, run.clip);
    if (!existsSync(clipPath)) throw new Error(`clip not found: ${clipPath} (run make-clips.mjs)`);
    const observeMs = matrixOverride ? Number(matrixOverride) : run.observeMs;
    const startedAt = Date.now();
    console.error(`[second-speaker] ${run.id} starting (observe ${observeMs}ms)`);
    let browser;
    try {
      browser = await chromium.launch({
        args: [
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream",
          `--use-file-for-fake-audio-capture=${clipPath}`,
          "--autoplay-policy=no-user-gesture-required",
        ],
      });
      const context = await browser.newContext({ permissions: ["microphone"] });
      const page = await context.newPage();
      await page.goto(PAGE_URL);
      const probe = await page.evaluate(inPageRun, {
        kind: run.kind, delayMs: run.delayMs, observeMs,
      });
      const buckets = rmsBuckets(probe.samples);
      const speechOnTrack = buckets.some((b) => b.maxRms > 0.05);
      const finals = probe.counts.appFinal;
      result.runs.push({
        id: run.id, speaker: run.speaker, clip: run.clip, kind: run.kind,
        delayMs: run.delayMs, observeMs, startedAt: new Date(startedAt).toISOString(),
        wallMs: Date.now() - startedAt,
        classification: finals > 0 ? "finals-received" : "no-finals",
        speechOnTrack,
        wrapOk: probe.wrapOk,
        ua: probe.ua,
        settings: probe.settings,
        counts: probe.counts,
        errorCodes: probe.errorCodes,
        events: probe.events,
        rmsBuckets: buckets,
      });
      console.error(
        `[second-speaker] ${run.id} done: finals=${finals} interims=${probe.counts.appInterim} ` +
        `engineEnds=${probe.counts.engineEnd} errors=${JSON.stringify(probe.errorCodes)} speechOnTrack=${speechOnTrack}`,
      );
    } catch (err) {
      result.runs.push({
        id: run.id, speaker: run.speaker, clip: run.clip, kind: run.kind,
        delayMs: run.delayMs, observeMs, startedAt: new Date(startedAt).toISOString(),
        classification: "harness-error",
        error: String(err?.message ?? err).slice(0, 500),
      });
      console.error(`[second-speaker] ${run.id} harness error: ${String(err?.message ?? err).slice(0, 300)}`);
    } finally {
      try { await browser?.close(); } catch { /* ignore */ }
      save();
    }
  }
} catch (err) {
  harnessError = String(err?.message ?? err).slice(0, 1000);
  result.harnessError = harnessError;
} finally {
  server.close();
  save();
  console.log(JSON.stringify({
    out: outPath,
    runs: result.runs.map((r) => ({ id: r.id, classification: r.classification, finals: r.counts?.appFinal ?? null })),
    ...(harnessError ? { harnessError } : {}),
  }));
}
process.exit(harnessError ? 2 : 0);
