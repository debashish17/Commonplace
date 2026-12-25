import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import ts from "typescript";
import { NOTES_CASES, NOTES_VERSION, type NotesCase } from "./meetings.js";
import { VOICES, aloud, sound, speak } from "./voices.js";
import { wordErrors } from "./wordErrors.js";

/**
 * The meetings of the notes evaluation, spoken and heard:
 *   npx tsx src/eval/hear.ts [--only d-1,h-2] [--out src/eval/heard.json] [--speech ../web/src/calls/speech.ts]
 * Windows' voices say every line in turn. Each person has a Chrome of their own that hears only
 * their microphone, through the app's own speech code, as in a call. What came out is kept in
 * heard.json, and `run.ts --set heard` makes notes from it. Needs Windows, Chrome and a network.
 */
const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const only = arg("only", "").split(",").filter(Boolean);
const out = arg("out", here("./heard.json"));
const calls = here("../../../web/src/calls/");
const speech = arg("speech", `${calls}speech.ts`);
/** The app's own modules, as the browser wants them. */
const script = (name: string) => ts.transpileModule(readFileSync(name === "speech" ? speech : `${calls}${name}.ts`, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText;

const AT_ONCE = 2; // meetings
/** The pause between two people's turns. */
const TURN_S = 0.7;
/** A line, in the order they came out: when it was said, by the meeting's clock, and for how long. */
type Heard = { speaker: string; text: string; at: number; began: number; lastedMs: number };

const dir = mkdtempSync(join(tmpdir(), "heard-"));
const clip = (c: NotesCase, i: number) => join(dir, `${c.id}-${i}.wav`);

/** The page: a microphone made of the clips, each at its time in a room with a faint hiss, and the app listening to it. */
const PAGE = `<script type="module">
  import { chromeSpeech } from '/calls/speech'
  window.__hear = async (clips, from, seconds) => {
    const ctx = new AudioContext(), mic = ctx.createMediaStreamDestination()
    const sounds = await Promise.all(clips.map(async (c) => ctx.decodeAudioData(await (await fetch(c.url)).arrayBuffer())))
    const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), h = hiss.getChannelData(0)
    for (let i = 0; i < h.length; i += 1) h[i] = (Math.random() - 0.5) * 0.001
    const room = new AudioBufferSourceNode(ctx, { buffer: hiss, loop: true }); room.connect(mic); room.start()
    await new Promise((d) => setTimeout(d, from - Date.now()))
    const zero = ctx.currentTime, lines = []
    sounds.forEach((buffer, i) => { const s = new AudioBufferSourceNode(ctx, { buffer }); s.connect(mic); s.start(zero + clips[i].at) })
    const source = chromeSpeech('en-US')
    source.start(mic.stream.getAudioTracks()[0], (text, final) => { if (final) lines.push({ text, at: Date.now() - from, began: (final.began ?? Date.now()) - from, lastedMs: final.lastedMs ?? 0 }) }, (code) => console.log('speech error', code))
    await new Promise((d) => setTimeout(d, seconds * 1000)); source.stop(); await new Promise((d) => setTimeout(d, 5000))
    return lines
  }
  document.title = 'ready'
</script>`;

const served = createServer((req, res) => {
  const { pathname: path, search } = new URL(req.url!, "http://localhost");
  const send = (type: string, body: string | Buffer) => res.writeHead(200, { "content-type": type }).end(body);
  if (search) send("text/javascript", `export default ${JSON.stringify(path.replace(/\.ts$/, ""))}`); // a worklet, by its address
  else if (path.startsWith("/calls/")) send("text/javascript", script(path.slice("/calls/".length)));
  else if (path.endsWith(".wav")) send("audio/wav", readFileSync(join(dir, path.slice(1))));
  else send("text/html", PAGE);
});

function speakAll(cases: NotesCase[]): void {
  speak(cases.flatMap((c) => {
    const people = [...new Set(c.lines.map((l) => l.speaker))];
    return c.lines.map((l, i) => ({ file: clip(c, i), voice: VOICES[people.indexOf(l.speaker) % VOICES.length], text: l.text }));
  }));
}
const seconds = (file: string) => { const { rate, samples } = sound(file); return samples.length / rate; };

async function hear(c: NotesCase): Promise<Heard[]> {
  let t = 1;
  const plan = c.lines.map((l, i) => { const at = t; t += seconds(clip(c, i)) + TURN_S; return { speaker: l.speaker, at, i }; });
  const people = [...new Set(c.lines.map((l) => l.speaker))];
  const browsers = await Promise.all(people.map(() => chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] })));
  try {
    const pages = await Promise.all(browsers.map(async (b) => {
      const page = await b.newPage({ locale: "en-US" });
      page.on("console", (m) => console.log(`\n${c.id}: ${m.text()}`));
      await page.goto(`http://localhost:${(served.address() as AddressInfo).port}/`);
      await page.waitForFunction("document.title === 'ready'");
      return page;
    }));
    const from = Date.now() + 1500;
    const lines = await Promise.all(people.map(async (speaker, k) => {
      const clips = plan.filter((p) => p.speaker === speaker).map((p) => ({ url: `/${c.id}-${p.i}.wav`, at: p.at }));
      const said: Omit<Heard, "speaker">[] = await pages[k].evaluate(`__hear(${JSON.stringify(clips)}, ${from}, ${t + 3})`);
      return said.map((l) => ({ speaker, ...l }));
    }));
    return lines.flat().sort((a, b) => a.at - b.at);
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
  }
}

await new Promise<void>((ready) => served.listen(0, ready));
try {
  const cases = NOTES_CASES.filter((c) => !only.length || only.includes(c.id));
  speakAll(cases);
  const meetings: Record<string, [speaker: string, text: string, began: number, lastedMs: number][]> = {};
  let [wrong, total] = [0, 0];
  const queue = [...cases];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const lines = await hear(c);
      meetings[c.id] = lines.map((l) => [l.speaker, l.text, l.began, l.lastedMs]);
      const of = (all: { speaker: string; text: string }[], who: string) => all.filter((l) => l.speaker === who).map((l) => aloud(l.text)).join(" ");
      let [bad, all] = [0, 0];
      for (const who of new Set(c.lines.map((l) => l.speaker))) { const e = wordErrors(of(c.lines, who), of(lines, who)); bad += e.wrong; all += e.words; }
      wrong += bad; total += all;
      console.log(`${c.id}: ${lines.length} lines heard of ${c.lines.length} said, ${bad} of ${all} words wrong or lost`);
    }
  }));
  const sorted = Object.fromEntries(cases.map((c) => [c.id, meetings[c.id]]));
  writeFileSync(out, `${JSON.stringify({ version: NOTES_VERSION, heardOn: new Date().toISOString().slice(0, 10), wordsWrongPct: Math.round((1000 * wrong) / total) / 10, meetings: sorted }, null, 1)}\n`);
  console.log(`${wrong} of ${total} words wrong or lost (${((100 * wrong) / total).toFixed(1)}%)`);
} finally {
  served.close();
  rmSync(dir, { recursive: true, force: true });
}
