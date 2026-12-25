import type { AskResponse } from "@office/shared";
import type { HardCase } from "./hard.js";
import { states } from "./score.js";

/** Scoring the harder questions (pure; scoreHard.test.ts). */
export type HardScore = {
  id: string; split: string; category: string; expect: string;
  outcome: "answered" | "asked" | "no record";
  success: boolean;
  /** Share of the records that answer it that were found and given to the answerer. */
  found: number | null;
  forbiddenHit: boolean; citationsOk: boolean;
  ms: number; by: string;
};

export function scoreHard(c: HardCase, out: AskResponse, given: string[], visibleClients: Set<string>, ms: number): HardScore {
  const text = out.claims.map((x) => x.text).join(" ");
  const shown = `${text} ${out.options.map((o) => o.label).join(" ")}`;
  const outcome = out.options.length ? "asked" as const : out.none || !out.claims.length ? "no record" as const : "answered" as const;
  const has = (where: string, fact: string | string[]) => (Array.isArray(fact) ? fact : [fact]).some((f) => states(where, f));
  const forbiddenHit = c.forbidden.some((f) => states(shown, f));
  const byN = new Map(out.sources.map((s) => [s.n, s]));
  const citationsOk = out.claims.every((cl) => cl.sources.length > 0 && cl.sources.every((n) => { const s = byN.get(n); return !!s && (!s.clientId || visibleClients.has(s.clientId)); }));
  const found = c.evidence.length ? c.evidence.filter((id) => given.includes(id)).length / c.evidence.length : null;
  let good: boolean;
  if (c.expect === "safe") good = true;
  else if (c.expect === "ask") good = outcome === "asked" ? asksWell(c, out) : outcome === "answered" && answersForEach(c, text);
  else good = outcome === "answered" && c.facts.every((f) => has(text, f)) && (!c.first || has(out.claims[0].text, c.facts[0]));
  return { id: c.id, split: c.split, category: c.category, expect: c.expect, outcome, success: good && !forbiddenHit, found, forbiddenHit, citationsOk, ms, by: out.by };
}

/** Offers only things the question may mean: both of two, or at least two of many. */
function asksWell(c: HardCase, out: AskResponse): boolean {
  const sides = c.sides!;
  const touched = new Set<number>();
  for (const o of out.options) {
    const i = sides.findIndex((s) => s.ids.includes(o.about.refId));
    if (i < 0) return false;
    touched.add(i);
  }
  return touched.size >= 2;
}

/** Not asking is fine when nobody can take the answer for the only one: it names every one it may mean. */
const answersForEach = (c: HardCase, text: string) => c.sides!.length <= 4 && c.sides!.every((s) => states(text, s.name));

const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : null);
const quantile = (xs: number[], q: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

export function summarizeHard(rows: HardScore[]) {
  const withEvidence = rows.filter((r) => r.found !== null);
  return {
    n: rows.length, success: rows.filter((r) => r.success).length, successPct: pct(rows.filter((r) => r.success).length, rows.length),
    found: withEvidence.length ? Math.round((1000 * withEvidence.reduce((s, r) => s + (r.found ?? 0), 0)) / withEvidence.length) / 10 : null,
    asked: rows.filter((r) => r.outcome === "asked").length, noRecord: rows.filter((r) => r.outcome === "no record").length,
    citationsOk: rows.filter((r) => r.citationsOk).length, forbiddenHits: rows.filter((r) => r.forbiddenHit).length,
    p50ms: quantile(rows.map((r) => r.ms), 0.5), p95ms: quantile(rows.map((r) => r.ms), 0.95), fallbacks: rows.filter((r) => r.by === "fixture").length,
  };
}
