import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The voices that come with Windows, for meetings nobody has to hold: hear.ts, and spoken/meeting.spec.ts. */
export const VOICES = ["Microsoft David", "Microsoft Zira", "Microsoft Mark"];

const nth = (n: number) => `${n}${n > 10 && n < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/** Dates as people say them: "9 April" would be read out as "nine April". */
export const aloud = (text: string) => text.replace(/(?<!the )\b(\d{1,2}) (January|February|March|April)\b/g, (_, d, m) => `the ${nth(Number(d))} of ${m}`);

/** Speaks each line into a WAV file of its own. */
export function speak(lines: { file: string; voice: string; text: string }[]): void {
  const list = `${lines[0].file}.json`;
  writeFileSync(list, JSON.stringify(lines.map((l) => ({ ...l, text: aloud(l.text) }))));
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("./speak.ps1", import.meta.url)), "-List", list], { stdio: "inherit" });
  rmSync(list);
}

/** What is in such a file: one channel of 16-bit samples. */
export function sound(file: string): { rate: number; samples: Int16Array } {
  const b = readFileSync(file);
  const at = b.indexOf("data", 12, "latin1") + 8;
  const samples = new Int16Array(Math.floor((b.length - at) / 2)).map((_, i) => b.readInt16LE(at + 2 * i));
  return { rate: b.readUInt32LE(24), samples };
}

export function writeSound(file: string, rate: number, samples: Int16Array): void {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + samples.byteLength, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(2 * rate, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(samples.byteLength, 40);
  writeFileSync(file, Buffer.concat([head, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]));
}
