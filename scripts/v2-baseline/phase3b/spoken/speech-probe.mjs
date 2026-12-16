// V2-3B.1 spoken demo — STEP 1 (run this first): native synthetic speech
// feasibility in cloud Chrome.
//
// Runs INSIDE the Docker Cloud sandbox on loopback only. Launches the
// Playwright-bundled full Chrome (>=135) with the fake microphone device
// playing a synthetic TTS WAV (`--use-file-for-fake-audio-capture`), takes
// that exact MediaStreamTrack, and calls the Web Speech API the same way
// the app recognizer does (`SpeechRecognition.start(track)`, never bare).
// It also samples the track's audio level so "no speech" can be separated
// from "track carried no audio".
//
// This is the independent browser speech check. It does NOT prove the app
// recognizer, LiveKit transport, or extraction. One bounded attempt only:
// if the recognizer fails, the actual error is recorded and the caller
// must not loop-retry the same failure.
//
// Usage (sandbox, from a repo checkout with web deps installed):
//   node scripts/v2-baseline/phase3b/spoken/speech-probe.mjs \
//     --wav ~/workspace/spoken-clips/probe.wav --out <result.json> [--wait-ms 30000]
//
// Exit codes: 0 = final result received, 3 = recognition did not produce
// a final (see result JSON), 2 = probe harness error.
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const here = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "..");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const wavPath = resolve(arg("--wav", ""));
const outPath = resolve(arg("--out", join(process.cwd(), "speech-probe-result.json")));
const waitMs = Number(arg("--wait-ms", "30000"));
if (!existsSync(wavPath)) {
  console.error(`wav not found: ${wavPath} (run make-clips.mjs first)`);
  process.exit(2);
}

// Resolve Playwright the same way scripts/livekit-pilot.mjs resolves deps:
// from the web workspace, so this runs from any checkout root.
const webRequire = createRequire(join(here, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const PAGE = `<!doctype html><title>speech probe</title><p>probe</p>`;

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const startedAt = new Date().toISOString();
const t0 = Date.now();
let browser;
const result = { startedAt, wav: wavPath, waitMs, events: [], rmsSamples: [] };
try {
  browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wavPath}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const context = await browser.newContext({ permissions: ["microphone"] });
  const page = await context.newPage();
  page.on("console", (m) => result.events.push({ tMs: Date.now() - t0, type: "console", text: m.text().slice(0, 300) }));
  await page.goto(`http://127.0.0.1:${port}/`);
  const probe = await page.evaluate(async ({ budgetMs, countMode }) => {
    const tStart = performance.now();
    const events = [];
    const stamp = () => Math.round(performance.now() - tStart);
    const ua = navigator.userAgent;
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
    // Mirror apps/web/src/calls/captions/recognizer.ts gate (Chrome/Chromium >=135,
    // forks excluded) — recorded here, not imported, so the probe stays standalone.
    const version = /\b(?:HeadlessChrome|Chrome|Chromium)\/(\d+)\b/.exec(ua);
    const gate = !/Edg\/|OPR\/|SamsungBrowser\/|YaBrowser\//.test(ua) && !!version && Number(version[1]) >= 135;
    const info = {
      ua,
      hasCtor: !!Ctor,
      ctorName: Ctor ? Ctor.name : null,
      startLength: Ctor ? Ctor.prototype?.start?.length ?? null : null,
      gatePass: gate,
      secureContext: window.isSecureContext,
    };
    let trackInfo = null;
    let firstFinal = null;
    let error = null;
    let ended = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      trackInfo = {
        kind: track.kind,
        readyState: track.readyState,
        enabled: track.enabled,
        muted: track.muted,
        settings: track.getSettings ? { sampleRate: track.getSettings().sampleRate, channelCount: track.getSettings().channelCount } : null,
      };
      // Audio level sampling: proves the fake file actually flows on the track.
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(analyser);
      analyser.connect(gain);
      gain.connect(ctx.destination);
      const buf = new Float32Array(analyser.fftSize);
      const rmsTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        events.push({ tMs: stamp(), type: "rms", rms: Math.round(Math.sqrt(sum / buf.length) * 10000) / 10000 });
      }, 250);

      if (Ctor) {
        const rec = new Ctor();
        rec.lang = "en-US";
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (e) => {
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            const text = r[0]?.transcript ?? "";
            events.push({ tMs: stamp(), type: r.isFinal ? "final" : "interim", text });
            if (r.isFinal && !firstFinal) firstFinal = { tMs: stamp(), text };
          }
        };
        rec.onerror = (e) => {
          error = e.error ?? "unknown-error";
          events.push({ tMs: stamp(), type: "error", error });
        };
        rec.onend = () => {
          ended = true;
          events.push({ tMs: stamp(), type: "end" });
        };
        try {
          rec.start(track);
          events.push({ tMs: stamp(), type: "started", withTrack: track.kind });
        } catch (err) {
          error = err?.name ?? "start-threw";
          events.push({ tMs: stamp(), type: "start-threw", error });
        }
      }
      const deadline = tStart + budgetMs;
      while (performance.now() < deadline && (countMode || !firstFinal)) {
        await new Promise((r) => setTimeout(r, 200));
      }
      clearInterval(rmsTimer);
      try { rec?.stop?.(); } catch { /* already stopped */ }
      track.stop();
      await ctx.close().catch(() => {});
      void ended;
    } catch (err) {
      error = err?.name ?? "probe-error";
      events.push({ tMs: stamp(), type: "probe-error", error: String(err?.message ?? err).slice(0, 200) });
    }
    return { info, trackInfo, firstFinal, error, events };
  }, { budgetMs: waitMs, countMode: process.argv.includes("--count-finals") });
  Object.assign(result, probe);
  result.elapsedMs = Date.now() - t0;
  result.classification = probe.firstFinal ? "final-received" : "no-final";
  console.log(JSON.stringify({ ua: probe.info.ua, gatePass: probe.info.gatePass, hasCtor: probe.info.hasCtor, classification: result.classification, firstFinal: probe.firstFinal, error: probe.error }));
} catch (err) {
  result.classification = "harness-error";
  result.error = String(err?.message ?? err).slice(0, 500);
  result.elapsedMs = Date.now() - t0;
  console.error("speech-probe harness error:", result.error);
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  server.close();
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`wrote ${outPath} classification=${result.classification}`);
}
process.exit(result.classification === "final-received" ? 0 : result.classification === "no-final" ? 3 : 2);
