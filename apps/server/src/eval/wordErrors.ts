/**
 * How many words a transcript got wrong or lost: the fewest changes that turn what was heard into
 * what was said. Two ways to write the same thing ("26th" and "twenty-sixth", "I'll" and "I will")
 * are no mistake.
 */
const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const ORDINALS = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"];
const TENS: Record<string, number> = { twenty: 20, twentieth: 20, thirty: 30, thirtieth: 30, forty: 40 };
const SAME: Record<string, string> = { okay: "ok", feb: "february", mar: "march", apr: "april", jan: "january" };

const numberOf = (w: string): number | null => {
  if (/^\d+(?:st|nd|rd|th)?$/.test(w)) return parseInt(w, 10);
  if (w in TENS) return TENS[w];
  const i = UNITS.includes(w) ? UNITS.indexOf(w) : ORDINALS.indexOf(w);
  return i < 0 ? null : i;
};

const LONG: [short: RegExp, long: string][] = [
  [/\bwon't\b/g, "will not"], [/\bcan(?:'t|not)\b/g, "can not"], [/n't\b/g, " not"],
  [/'ll\b/g, " will"], [/'ve\b/g, " have"], [/'re\b/g, " are"], [/\bi'm\b/g, "i am"], [/\bi'd\b/g, "i would"], [/'/g, ""],
];

export function plainWords(text: string): string[] {
  const out: string[] = [];
  const plain = LONG.reduce((t, [short, long]) => t.replace(short, long), text.toLowerCase().replace(/’/g, "'"));
  for (const w of plain.split(/[^a-z0-9]+/).filter(Boolean)) {
    const n = numberOf(w);
    const last = Number(out.at(-1));
    // "twenty sixth" is one number; "the second" of a date is one as well
    if (n !== null && n < 10 && (last === 20 || last === 30) && !/^\d/.test(w)) out[out.length - 1] = String(last + n);
    else out.push(n === null ? SAME[w] ?? w : String(n));
  }
  return out;
}

export function wordErrors(said: string, heard: string): { wrong: number; words: number } {
  const [a, b] = [plainWords(said), plainWords(heard)];
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  a.forEach((w, i) => {
    const next = [i + 1];
    b.forEach((v, j) => next.push(Math.min(row[j] + (w === v ? 0 : 1), row[j + 1] + 1, next[j] + 1)));
    row = next;
  });
  return { wrong: row[b.length], words: a.length };
}
