// V2-3B.1 spoken demo — independent real-LiveKit media check (sandbox only).
//
// Two Chrome contexts with distinct fake-microphone clips connect to the
// real LiveKit Cloud project through the app's own LiveCallRoom adapter
// (`/src/calls/liveRoom.ts` served by the isolated web stack), publish
// microphone audio, and verify each receives the other's speech (analyser
// RMS on the subscribed remote tracks). This isolates real media transport
// from the office UI/token-endpoint bridge. Connected time is kept short
// (~30s of audio observation) and recorded in the result JSON.
//
// Usage (sandbox):
//   node scripts/v2-baseline/phase3b/spoken/livekit-media.mjs \
//     --tokens <temp-file> --clips ~/workspace/spoken-clips --out <result.json>
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";
import {
  armHostedDeadline,
  assertHostedRunAllowed,
  participantMinutesSince,
  recordHostedUsage,
} from "./hosted-guard.mjs";

const repoRoot = resolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const tokensPath = resolve(arg("--tokens", ""));
const clipsDir = resolve(arg("--clips", join(process.env.HOME ?? "", "workspace", "spoken-clips")));
const outPath = resolve(arg("--out", join(process.cwd(), "livekit-media-result.json")));
const serverPort = Number(arg("--server-port", "3794"));
const webPort = Number(arg("--web-port", "5794"));
// Aggregate hosted-usage preflight: refuses BEFORE the tokens file is read.
assertHostedRunAllowed({
  script: "livekit-media.mjs",
  participants: ["maya", "arjun"],
  plannedMaxMinutesPerParticipant: 2,
});
if (!existsSync(tokensPath)) throw new Error(`tokens file not found: ${tokensPath}`);
const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const pw = await import(pathToFileURL(webRequire.resolve("@playwright/test")).href);
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("Playwright chromium export not found");

const SERVER = `http://127.0.0.1:${serverPort}`;
const WEB = `http://127.0.0.1:${webPort}`;
const t0 = Date.now();
const elapsed = () => Date.now() - t0;
const result = { startedAt: new Date().toISOString(), room: tokens.room, steps: {}, rms: {}, console: [], connectedSec: null };
let serverProc = null;
let webProc = null;
let browsers = [];
let connectedAt = null;
function redact(s) {
  return String(s).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]").slice(0, 400);
}
function startStack() {
  serverProc = spawn(process.execPath, ["--import", "./apps/server/node_modules/tsx/dist/loader.mjs", "apps/server/src/index.ts"], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(serverPort), AUTH_MODE: "dev", NODE_ENV: "development", V2_ENABLED: "1", WS_PING_RELAXED: "1", ALLOWED_ORIGINS: WEB, LLM_API_KEY: "", LIVEKIT_URL: "", LIVEKIT_API_KEY: "", LIVEKIT_API_SECRET: "" },
    detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
  webProc = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"], {
    cwd: join(repoRoot, "apps", "web"),
    env: { ...process.env, VITE_SERVER_URL: SERVER, VITE_API: "http" },
    detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
}
async function waitHttp(url, label, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); if (r.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${label} never ready`);
}
// Hosted accounting starts at the first join ATTEMPT (below), with a hard
// elapsed cutoff armed there; partial joins/crashes still count.
let accountingStartAt = null;
let hostedDeadline = null;
try {
  startStack();
  await waitHttp(`${SERVER}/health`, "server");
  await waitHttp(`${WEB}/`, "web");
  accountingStartAt = Date.now();
  hostedDeadline = armHostedDeadline({
    plannedMaxMinutesPerParticipant: 2,
    onExceeded: () => {
      // Force pending browser waits to reject so the finally block records
      // usage (from the accounting start) and cleans up.
      result.cutoffExceeded = true;
      for (const b of browsers) void b.close().catch(() => {});
    },
  });
  // Connect through the adapter and keep the handle on window for publish/RMS.
  async function joinRoom(name, clip, entry) {
    const browser = await chromium.launch({
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${join(clipsDir, clip)}`, "--autoplay-policy=no-user-gesture-required"],
    });
    browsers.push(browser);
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, permissions: ["microphone"] });
    const page = await context.newPage();
    page.on("console", (m) => result.console.push({ who: name, tMs: elapsed(), type: m.type(), text: redact(m.text()) }));
    page.on("pageerror", (e) => result.console.push({ who: name, tMs: elapsed(), type: "pageerror", text: redact(e.message) }));
    await page.goto(`${WEB}/?name=${name}&noao&noshadow`);
    await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 180_000, polling: 1000 });
    const info = await page.evaluate(async ({ url, tok }) => {
      const t0 = performance.now();
      const mod = await import("/src/calls/liveRoom.ts");
      const tImport = Math.round(performance.now() - t0);
      const t1 = performance.now();
      const room = await mod.createLiveRoom(url, tok);
      const tConnect = Math.round(performance.now() - t1);
      window.__spokenRoom = room;
      const t2 = performance.now();
      await room.setMicrophoneEnabled(true);
      const tPublish = Math.round(performance.now() - t2);
      return { tImport, tConnect, tPublish, identity: room.localIdentity, sessionId: room.sessionId };
    }, { url: tokens.url, tok: entry.token });
    result.steps[name] = info;
    return { browser, context, page };
  }
  const maya = await joinRoom("Maya", "maya.wav", tokens.participants.maya);
  const arjun = await joinRoom("Arjun", "arjun.wav", tokens.participants.arjun);
  connectedAt = Date.now();
  // Remote-audio RMS on each page (subscribed track elements in the adapter's audio box).
  for (const [name, u] of [["Maya", maya], ["Arjun", arjun]]) {
    const started = await u.page.evaluate(() => {
      const els = [...document.querySelectorAll("audio")].filter((e) => e.srcObject);
      if (!els.length) return { ok: false, elements: 0 };
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(els[0].srcObject);
      const an = ctx.createAnalyser(); an.fftSize = 512;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(an); an.connect(g); g.connect(ctx.destination);
      const buf = new Float32Array(512);
      window.__mediaRms = [];
      window.__mediaTimer = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let s = 0; for (const v of buf) s += v * v;
        window.__mediaRms.push({ t: Date.now(), rms: Math.round(Math.sqrt(s / buf.length) * 10000) / 10000 });
      }, 250);
      return { ok: true, elements: els.length };
    });
    result.rms[name + "Setup"] = started;
  }
  await maya.page.waitForTimeout(32000);
  for (const [name, u] of [["Maya", maya], ["Arjun", arjun]]) {
    const samples = await u.page.evaluate(() => window.__mediaRms ?? []).catch(() => []);
    const max = samples.reduce((m, s) => Math.max(m, s.rms), 0);
    result.rms[name + "ReceivingRemoteMax"] = { max, samples: samples.length };
  }
  result.checks = {
    mayaReceivesArjun: (result.rms.MayaReceivingRemoteMax?.max ?? 0) > 0.03,
    arjunReceivesMaya: (result.rms.ArjunReceivingRemoteMax?.max ?? 0) > 0.03,
  };
} catch (err) {
  result.harnessError = result.cutoffExceeded
    ? "hosted elapsed cutoff exceeded (planned 2min/participant)"
    : redact(err?.stack ?? err);
} finally {
  hostedDeadline?.stop();
  if (connectedAt) result.connectedSec = Math.round((Date.now() - connectedAt) / 1000);
  const accountedMinutes = accountingStartAt ? participantMinutesSince(accountingStartAt) : 0;
  if (accountedMinutes > 0) {
    try {
      recordHostedUsage({
        script: "livekit-media.mjs",
        runId: tokens.runId,
        connectedMinutesPerParticipant: {
          maya: accountedMinutes,
          arjun: accountedMinutes,
        },
        source: `accounted from first join attempt; connectedSec=${result.connectedSec}`,
      });
      result.hostedUsageRecorded = true;
    } catch (err) {
      result.hostedUsageError = String(err?.message ?? err);
    }
  }
  for (const b of browsers) await b.close().catch(() => {});
  rmSync(tokensPath, { force: true });
  result.cleanup = { browsersClosed: true, tokensFileDeleted: !existsSync(tokensPath) };
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* ignore */ } }
  }
  await new Promise((r) => setTimeout(r, 2000));
  for (const proc of [serverProc, webProc]) {
    if (!proc?.pid) continue;
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* ignore */ } }
  result.elapsedMs = elapsed();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ out: outPath, steps: result.steps, checks: result.checks, connectedSec: result.connectedSec, error: result.harnessError ?? null }));
}
