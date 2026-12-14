// V2-3B spoken demo: generate the synthetic speech clips (sandbox only).
//
// Runs INSIDE the Docker Cloud sandbox. Produces 48 kHz mono WAV files that
// Chrome plays as a fake microphone device via
// `--use-file-for-fake-audio-capture=<file>`. The sentences are synthetic
// test phrases only (no personal data); the generated WAVs are not committed,
// this script regenerates them.
//
// TTS engines, in order:
//   1. `edge-tts` (Python, sandbox venv) — natural neural voices, no account.
//   2. `espeak-ng` / `espeak` binaries if present.
// The raw TTS output is converted to 48 kHz mono PCM WAV with ffmpeg
// (PATH or the Playwright-bundled ffmpeg) and padded with leading/trailing
// silence by a stdlib-Python helper, so each fake-microphone file has a
// known speech window relative to when the track is created:
//
//   probe.wav    2s silence, probe sentence, 3s silence
//   maya.wav     6s silence, suggestion, 6s silence, muted-control, 2s silence
//   arjun.wav   14s silence, confirmation, 3s silence
//
// Usage (sandbox):
//   node scripts/v2-baseline/phase3b/spoken/make-clips.mjs --out <dir> [--only probe]
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

const SENTENCES = {
  probe: "The deadline is November twenty-second, twenty twenty-six.",
  mayaSuggest: "I suggest we move the Acme go-live to December fifth.",
  mayaControl: "This muted sentence must never be heard by anyone.",
  arjunConfirm: "Confirmed. The Acme go-live moves to December twelfth.",
};

const VOICES = {
  // Distinct synthetic voices per speaker so attribution is audible in levels.
  maya: "en-US-AriaNeural",
  arjun: "en-US-ChristopherNeural",
  probe: "en-US-AriaNeural",
};

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const outDir = resolve(arg("--out", join(homedir(), "workspace", "spoken-clips")));
const only = arg("--only", "");
mkdirSync(outDir, { recursive: true });

function findFfmpeg() {
  const onPath = spawnSync("which", ["ffmpeg"], { encoding: "utf8" });
  if (onPath.status === 0 && onPath.stdout.trim()) return onPath.stdout.trim().split("\n")[0];
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const d of readdirSync(cache)) {
      if (!d.startsWith("ffmpeg-")) continue;
      const candidate = join(cache, d, "ffmpeg-linux");
      if (existsSync(candidate)) return candidate;
    }
  }
  throw new Error("ffmpeg not found (PATH or Playwright cache)");
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status}): ${r.stderr?.slice(-500)}`);
  return r.stdout ?? "";
}

function which(bin) {
  const r = spawnSync("which", [bin], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim().split("\n")[0] : null;
}

function edgeTtsBin() {
  return (
    process.env.EDGE_TTS ||
    which("edge-tts") ||
    [
      join(homedir(), "workspace", "spoken-venv", "bin", "edge-tts"),
      join(homedir(), ".local", "bin", "edge-tts"),
    ].find((p) => existsSync(p)) ||
    null
  );
}

function synthRaw(sentence, voice, rawPath) {
  const edge = edgeTtsBin();
  if (edge) {
    execFileSync(edge, ["--voice", voice, "--text", sentence, "--write-media", rawPath], { stdio: "pipe" });
    // edge-tts writes MP3 when --file has no audio-video container hint; force mp3 name.
    return rawPath;
  }
  const espeak = which("espeak-ng") ?? which("espeak");
  if (espeak) {
    execFileSync(espeak, ["-v", "en-us", "-s", "150", "-w", rawPath, sentence], { stdio: "pipe" });
    return rawPath;
  }
  throw new Error(
    "no TTS engine: install edge-tts in a sandbox venv (python3 -m venv ~/workspace/spoken-venv && ~/workspace/spoken-venv/bin/pip install edge-tts) or apt espeak-ng",
  );
}

/** Convert raw TTS (mp3/wav) to 48 kHz mono s16 wav, then pad with silence. */
function toPaddedWav(rawPath, wavPath, leadMs, tailMs, ffmpeg) {
  const tmp = `${wavPath}.raw.wav`;
  execFileSync(ffmpeg, ["-y", "-v", "error", "-i", rawPath, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", tmp], { stdio: "pipe" });
  const py = [
    "import wave,sys",
    "src,dst,lead,tail=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4])",
    "w=wave.open(src); p=w.getparams(); frames=w.readframes(p.framerate*60)",
    "sil=lambda ms: b'\\x00'*((p.nchannels*2*p.framerate*ms)//1000)",
    "o=wave.open(dst,'wb'); o.setparams(p); o.writeframes(sil(lead)+frames+sil(tail)); o.close()",
  ].join("\n");
  execFileSync("python3", ["-c", py, tmp, wavPath, String(leadMs), String(tailMs)], { stdio: "pipe" });
}

const ffmpeg = findFfmpeg();
const engine = edgeTtsBin() ? "edge-tts" : (which("espeak-ng") ?? which("espeak") ?? "none");
const plan = [
  { name: "probe", voice: VOICES.probe, parts: [{ s: SENTENCES.probe, lead: 2000, tail: 3000 }] },
  {
    name: "maya",
    voice: VOICES.maya,
    parts: [
      { s: SENTENCES.mayaSuggest, lead: 6000, tail: 6000 },
      { s: SENTENCES.mayaControl, lead: 0, tail: 2000 },
    ],
  },
  { name: "arjun", voice: VOICES.arjun, parts: [{ s: SENTENCES.arjunConfirm, lead: 14000, tail: 3000 }] },
];

const results = [];
for (const item of plan) {
  if (only && item.name !== only) continue;
  const segments = [];
  item.parts.forEach((part, idx) => {
    const raw = join(outDir, `${item.name}-${idx}.raw`);
    const wav = join(outDir, `${item.name}-${idx}.wav`);
    synthRaw(part.s, item.voice, raw);
    toPaddedWav(raw, wav, part.lead, part.tail, ffmpeg);
    segments.push({ sentence: part.s, leadMs: part.lead, tailMs: part.tail, file: wav, bytes: statSync(wav).size });
  });
  // Concatenate segments into one fake-microphone file (maya.wav = suggest + silence gap + control).
  const out = join(outDir, `${item.name}.wav`);
  if (segments.length === 1) {
    execFileSync("cp", [segments[0].file, out]);
  } else {
    const list = join(outDir, `${item.name}.concat.txt`);
    writeFileSync(list, segments.map((s) => `file '${s.file}'`).join("\n"));
    execFileSync(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c:a", "pcm_s16le", out], { stdio: "pipe" });
  }
  results.push({ name: item.name, voice: item.voice, file: out, bytes: statSync(out).size, segments });
  console.log(`wrote ${out} (${statSync(out).size} bytes)`);
}
writeFileSync(join(outDir, "clips.json"), JSON.stringify({ engine, generatedAt: new Date().toISOString(), clips: results }, null, 2));
console.log(`engine=${engine} out=${outDir}`);
