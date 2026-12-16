// V2-3B live validation — synthetic live-run speech clips (sandbox only).
//
// Generates looping fake-microphone WAVs whose wording uses NUMERIC dates
// with explicit years (product date grounding recognises numeric dates;
// the earlier "December fifth/twelfth" clips could not ground):
//   maya-live.wav   3s silence, suggest 5 Dec 2026, 6s silence,
//                   suggest again, 3s silence (~20s loop)
//   arjun-live.wav  5s silence, confirm 12 Dec 2026, 6s silence,
//                   confirm again, 3s silence (~22s loop)
// Engines: edge-tts (preferred) or espeak-ng, converted with ffmpeg to
// 48 kHz mono PCM. Repeating each line twice per loop makes a final
// likely within the first loop after opt-in whatever the clip phase is
// when the browser launches. WAVs are generated in the sandbox, never
// committed.
//
// Usage (sandbox):
//   node scripts/v2-baseline/phase3b/validation/make-live-clips.mjs --out ~/workspace/liveval-clips
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const outDir = resolve(arg("--out", join(homedir(), "workspace", "liveval-clips")));
mkdirSync(outDir, { recursive: true });

const SENTENCES = {
  maya: "I suggest we move the Acme go-live to December 5, 2026.",
  arjun: "Confirmed. The Acme go-live moves to December 12, 2026.",
};
const VOICES = { maya: "en-US-AriaNeural", arjun: "en-US-ChristopherNeural" };

function which(bin) {
  const r = spawnSync("which", [bin], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim().split("\n")[0] : null;
}
function edgeTtsBin() {
  return (
    process.env.EDGE_TTS ||
    which("edge-tts") ||
    [join(homedir(), ".local", "bin", "edge-tts")].find((p) => existsSync(p)) ||
    null
  );
}
function findFfmpeg() {
  const onPath = which("ffmpeg");
  if (onPath) return onPath;
  throw new Error("ffmpeg not found on PATH");
}
function synthRaw(sentence, voice, rawPath) {
  const edge = edgeTtsBin();
  if (edge) {
    execFileSync(edge, ["--voice", voice, "--text", sentence, "--write-media", rawPath], { stdio: "pipe" });
    return;
  }
  const espeak = which("espeak-ng") ?? which("espeak");
  if (espeak) {
    execFileSync(espeak, ["-v", "en-us", "-s", "150", "-w", rawPath, sentence], { stdio: "pipe" });
    return;
  }
  throw new Error("no TTS engine (edge-tts or espeak-ng required)");
}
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
const engine = edgeTtsBin() ? "edge-tts" : "espeak";
const plan = [
  { name: "maya-live", voice: VOICES.maya, sentence: SENTENCES.maya, parts: [{ lead: 3000, tail: 6000 }, { lead: 0, tail: 3000 }] },
  { name: "arjun-live", voice: VOICES.arjun, sentence: SENTENCES.arjun, parts: [{ lead: 5000, tail: 6000 }, { lead: 0, tail: 3000 }] },
];
const results = [];
for (const item of plan) {
  const segments = [];
  item.parts.forEach((part, idx) => {
    const raw = join(outDir, `${item.name}-${idx}.raw`);
    const wav = join(outDir, `${item.name}-${idx}.wav`);
    synthRaw(item.sentence, item.voice, raw);
    toPaddedWav(raw, wav, part.lead, part.tail, ffmpeg);
    segments.push({ file: wav, leadMs: part.lead, tailMs: part.tail });
  });
  const list = join(outDir, `${item.name}.concat.txt`);
  writeFileSync(list, segments.map((s) => `file '${s.file}'`).join("\n"));
  const out = join(outDir, `${item.name}.wav`);
  execFileSync(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c:a", "pcm_s16le", out], { stdio: "pipe" });
  results.push({ name: item.name, voice: item.voice, sentence: item.sentence, file: out, bytes: statSync(out).size, segments });
  console.log(`wrote ${out} (${statSync(out).size} bytes)`);
}
writeFileSync(join(outDir, "clips.json"), JSON.stringify({ engine, generatedAt: new Date().toISOString(), clips: results }, null, 2));
console.log(`engine=${engine} out=${outDir}`);
