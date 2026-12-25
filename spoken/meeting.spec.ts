import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { VOICES, sound, speak, writeSound } from "../apps/server/src/eval/voices.js";
import { wordErrors } from "../apps/server/src/eval/wordErrors.js";

/**
 * A real meeting from the first word to the changed record: three people, each in a Chrome of
 * their own with a spoken microphone, in a LiveKit call. Chrome turns what they say into captions,
 * the model writes the notes, the Lead approves, the record changes, and the office can tell.
 * Nothing is typed in or skipped through a hook. Needs Windows (for its voices), Chrome, a network,
 * the local database, and the LiveKit and model keys in .env.local.
 */
const PEOPLE = { theo: /Theo Grant/, priya: /Priya Shah/, sam: /Sam Rivera/ };
type Who = keyof typeof PEOPLE;
const SAID: [Who, string][] = [
  ["theo", "Morning everyone. Let's start with the relaunch. Priya, how are the product pages?"],
  ["priya", "The product pages are all migrated. I finished the last one yesterday."],
  ["theo", "Great. And the checkout redirect?"],
  ["priya", "That one is still blocked. We are waiting for the payment provider."],
  ["sam", "I can bring the new photos next week."],
  ["theo", "Thanks Sam. One more thing. Acme would like to move the go-live date. They want 12 February instead of 29 January."],
  ["priya", "That works for me. It gives us two more weeks to test."],
  ["theo", "Okay, then let's move go-live to 12 February. I will send Acme the test report by 15 January."],
  ["priya", "Anything else?"],
  ["theo", "No, that's all. Thanks everyone, talk to you tomorrow."],
];
/** The pause between two people's turns, and the quiet while everybody gets their microphone going. */
const TURN_S = 0.8;
const START_S = 9;

const dir = mkdtempSync(join(tmpdir(), "spoken-"));
const mic = (who: Who) => join(dir, `${who}.wav`);
const browsers: Browser[] = [];
test.afterAll(async () => {
  await Promise.all(browsers.map((b) => b.close()));
  rmSync(dir, { recursive: true, force: true });
});

/** Every person's microphone for the whole meeting; returns how long it lasts, in seconds. */
function microphones(): number {
  const people = Object.keys(PEOPLE) as Who[];
  const line = (i: number) => join(dir, `line-${i}.wav`);
  speak(SAID.map(([who, text], i) => ({ file: line(i), voice: VOICES[people.indexOf(who)], text })));
  const lines = SAID.map(([who], i) => ({ who, ...sound(line(i)) }));
  const { rate } = lines[0];
  let end = START_S * rate;
  const placed = lines.map((l) => { const at = end; end += l.samples.length + TURN_S * rate; return { ...l, at }; });
  for (const who of people) {
    const track = new Int16Array(Math.ceil(end + 20 * rate)).map(() => (Math.random() - 0.5) * 30); // no room is quite silent
    for (const l of placed) if (l.who === who) track.set(l.samples, Math.round(l.at));
    writeSound(mic(who), rate, track);
  }
  return end / rate;
}

/** In the page: who was heard and how loudly, and every caption shown. */
function watch(): void {
  const seen = window as unknown as { heard: Record<string, number>; captions: string[] };
  seen.heard = {};
  seen.captions = [];
  const listening = new Set<string>();
  setInterval(() => {
    for (const el of document.querySelectorAll<HTMLAudioElement>("audio[data-identity]")) {
      const who = el.dataset.identity!;
      if (listening.has(who) || !el.srcObject) continue;
      listening.add(who);
      const ctx = new AudioContext(), meter = ctx.createAnalyser(), wave = new Float32Array(meter.fftSize);
      ctx.createMediaStreamSource(el.srcObject as MediaStream).connect(meter);
      setInterval(() => { meter.getFloatTimeDomainData(wave); seen.heard[who] = Math.max(seen.heard[who] ?? 0, ...wave); }, 100);
    }
    for (const el of document.querySelectorAll(".captions > div:not(.mut)")) if (!seen.captions.includes(el.textContent!)) seen.captions.push(el.textContent!);
  }, 100);
}

async function enter(who: Who): Promise<Page> {
  const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${mic(who)}%noloop`, "--mute-audio"] });
  browsers.push(browser);
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 810 }, permissions: ["microphone", "camera"] })).newPage();
  await page.addInitScript(watch);
  await page.goto(`${test.info().project.use.baseURL}/login`);
  await page.getByRole("region", { name: "Try the demo" }).getByRole("button", { name: PEOPLE[who] }).click();
  await page.waitForFunction(() => (window as unknown as { __officeReady?: boolean }).__officeReady === true, null, { timeout: 90_000 });
  await page.getByRole("tab", { name: "Workspace" }).click();
  return page;
}
const call = (page: Page) => page.getByRole("region", { name: "Call" }).first();
const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });
async function joinRoom(page: Page): Promise<void> {
  const room = page.locator(".room-row", { hasText: "Acme room" });
  await room.hover();
  await room.getByRole("button", { name: "Join" }).click();
  await expect(call(page)).toContainText("Acme room");
}

test("three people talk, and what they agreed is in the records", async () => {
  execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
  const seconds = microphones();
  const [theo, priya, sam] = await Promise.all((Object.keys(PEOPLE) as Who[]).map(enter));

  await joinRoom(theo);
  await call(theo).getByLabel("Door").selectOption("open");
  await Promise.all([priya, sam].map(joinRoom));
  await theo.waitForTimeout(seconds * 1000);
  // They leave as people do: at once, while the last words are still being written down.
  await Promise.all([theo, priya, sam].map((p) => call(p).getByRole("button", { name: "Leave" }).click()));

  for (const page of [theo, priya, sam]) {
    const { heard, captions } = await page.evaluate(() => { const w = window as unknown as { heard: Record<string, number>; captions: string[] }; return { heard: w.heard, captions: w.captions }; });
    expect(Object.values(heard).filter((loudest) => loudest > 0.02), "the two others were heard").toHaveLength(2);
    for (const name of ["Theo", "Priya", "Sam"]) expect(captions.some((c) => c.startsWith(name)), `${name}'s captions`).toBe(true);
  }

  await expect(theo.getByRole("status").filter({ hasText: "Meeting notes saved" })).toBeVisible({ timeout: 90_000 });
  await rail(theo).getByRole("button", { name: "Meetings" }).click();
  const notes = theo.locator(".meeting-page");
  const transcript = notes.getByRole("region", { name: "Transcript" }).locator(".transcript > div");
  await expect(transcript.first()).toBeVisible(); // it is fetched after the page is there
  const lines = await transcript.allInnerTexts();
  console.log(lines.join("\n"));
  let [wrong, words] = [0, 0];
  for (const [who, name] of Object.entries(PEOPLE)) {
    const of = (said: string[]) => said.join(" ");
    const e = wordErrors(of(SAID.filter(([w]) => w === who).map(([, text]) => text)), of(lines.filter((l) => name.test(l)).map((l) => l.replace(/^\d+\s*[^:]*:\s*/, ""))));
    wrong += e.wrong;
    words += e.words;
  }
  console.log(`${wrong} of ${words} words wrong or lost (${Math.round((100 * wrong) / words)}%)`);
  expect(wrong / words, "most words came through").toBeLessThan(0.4);

  // The Lead approves what the notes propose, and the record changes.
  console.log(await notes.innerText());
  await theo.screenshot({ path: test.info().outputPath("notes.png"), fullPage: true });
  const move = notes.locator("article.change", { hasText: /29 Jan 2027\s*→\s*12 Feb 2027/ });
  await move.getByRole("button", { name: "Approve", exact: true }).click();
  await rail(theo).getByRole("button", { name: "Clients" }).click();
  await theo.locator(".sidebar").getByRole("button", { name: /Acme Co/ }).click();
  await expect(theo.getByLabel("Go-live date")).toHaveValue("2027-02-12");

  // Somebody asks later, and gets the answer with where it comes from.
  await priya.keyboard.press("Control+k");
  const ask = priya.getByRole("dialog", { name: "Ask the office" });
  await ask.getByLabel("Question").fill("When does Acme go live, and why did that change?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.getByLabel("Answer")).toContainText(/12 Feb|February 12|2027-02-12/, { timeout: 60_000 });
  await expect(ask.getByRole("list", { name: "Sources" }).getByRole("listitem").first()).toBeVisible();
  const answer = await ask.getByLabel("Answer").innerText();
  console.log(answer);
  // Nobody said that the blocked redirect is why the date moves; it only came up in the same meeting.
  const reasons = answer.split(/(?<=[.!?])\s+|\n/).filter((s) => /go-live|moved?/i.test(s) && /\b(?:because|due to|since|as the|so that|reason (?:is|was))\b/i.test(s));
  expect(reasons.join(" ")).not.toMatch(/redirect|payment|provider/i);
  await priya.screenshot({ path: test.info().outputPath("asked.png") });
});
