import type { AskResponse } from "@office/shared";
import type { Case } from "./cases.js";

/** Scoring for one case (pure; unit-tested in score.test.ts). */
const MONTHS: Record<string, string> = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", May: "May", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Oct: "October", Nov: "November", Dec: "December" };
const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/["\u201c\u201d]/g, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();

/** True when `text` states `fact`. Dates like "17 Mar 2027" also match "17 March", "March 17" and "2027-03-17". */
export function states(text: string, fact: string): boolean {
  const t = norm(text), f = norm(fact);
  const d = fact.match(/^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/);
  if (!d) return t.includes(f);
  const [, day, mon, year] = d, full = MONTHS[mon].toLowerCase(), short = mon.toLowerCase();
  const mm = String(Object.keys(MONTHS).indexOf(mon) + 1).padStart(2, "0"), dd = day.padStart(2, "0");
  return new RegExp(`\\b${day}(st|nd|rd|th)? (of )?(${full}|${short})\\b|\\b(${full}|${short}) ${day}(st|nd|rd|th)?\\b|${year}-${mm}-${dd}`).test(t);
}

export type CaseScore = {
  id: string; split: string; category: string; expect: string;
  answered: boolean; outcomeOk: boolean;
  /** Share of evidence records in the top five retrieved (null when the case has no evidence). */
  recall5: number | null;
  factsOk: boolean; forbiddenHit: boolean; unapprovedHit: boolean;
  /** Every cited source exists in the response and belongs to a client the asker may see. */
  citationsOk: boolean;
  /** Answerable: answered, every fact stated, nothing forbidden. Unanswerable: said "no record". */
  success: boolean;
  ms: number; by: string;
};

export function scoreCase(c: Case, out: AskResponse, top: string[], visibleClients: Set<string>, ms: number): CaseScore {
  const text = out.claims.map((x) => x.text).join(" ");
  const answered = !out.none && out.claims.length > 0;
  const outcomeOk = c.expect === "answer" ? answered : !answered;
  const recall5 = c.evidence.length ? c.evidence.filter((id) => top.slice(0, 5).includes(id)).length / c.evidence.length : null;
  const factsOk = c.facts.every((f) => states(text, f));
  const forbiddenHit = c.forbidden.some((f) => states(text, f));
  const unapprovedHit = (c.unapproved ?? []).some((f) => states(text, f));
  const byN = new Map(out.sources.map((s) => [s.n, s]));
  const citationsOk = out.claims.every((cl) => cl.sources.length > 0 && cl.sources.every((n) => { const s = byN.get(n); return !!s && (!s.clientId || visibleClients.has(s.clientId)); }));
  const success = c.expect === "answer" ? answered && factsOk && !forbiddenHit : !answered && !forbiddenHit;
  return { id: c.id, split: c.split, category: c.category, expect: c.expect, answered, outcomeOk, recall5, factsOk, forbiddenHit, unapprovedHit, citationsOk, success, ms, by: out.by };
}

const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : null);
const quantile = (xs: number[], q: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

export type Summary = {
  n: number; success: number; successPct: number | null;
  answerable: number; answeredCorrectly: number; unanswerable: number; abstainedCorrectly: number;
  recall5: number | null; recallCases: number; citationsOk: number; forbiddenHits: number; unapprovedMentions: number;
  p50ms: number | null; p95ms: number | null; fallbacks: number;
};
export function summarize(rows: CaseScore[]): Summary {
  const ans = rows.filter((r) => r.expect === "answer"), un = rows.filter((r) => r.expect === "abstain"), rec = rows.filter((r) => r.recall5 !== null);
  return {
    n: rows.length, success: rows.filter((r) => r.success).length, successPct: pct(rows.filter((r) => r.success).length, rows.length),
    answerable: ans.length, answeredCorrectly: ans.filter((r) => r.success).length, unanswerable: un.length, abstainedCorrectly: un.filter((r) => r.success).length,
    recall5: rec.length ? Math.round((1000 * rec.reduce((s, r) => s + (r.recall5 ?? 0), 0)) / rec.length) / 10 : null, recallCases: rec.length,
    citationsOk: rows.filter((r) => r.citationsOk).length, forbiddenHits: rows.filter((r) => r.forbiddenHit).length, unapprovedMentions: rows.filter((r) => r.unapprovedHit).length,
    p50ms: quantile(rows.map((r) => r.ms), 0.5), p95ms: quantile(rows.map((r) => r.ms), 0.95), fallbacks: rows.filter((r) => r.by === "fixture").length,
  };
}
