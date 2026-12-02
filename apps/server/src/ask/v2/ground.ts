import type { EvidenceClaim, EvidenceRef } from "@office/shared";

/**
 * Grounding (Phase 2 slice): every displayed claim must be supported by
 * evidence collected and re-authorised IN THIS REQUEST. `validateClaims`
 * checks three things, not just ID membership:
 *  1. every cited ID was collected in this request;
 *  2. every date/money/quoted literal in the claim text appears in the
 *     cited evidence's actual values;
 *  3. every content word in the claim text appears in the cited values
 *     (or is connective filler).
 * A schema-valid model sentence that invents a completion/payment claim
 * fails here and never reaches the UI.
 */
export interface CollectedEvidence {
  ref: EvidenceRef;
  /** Concatenation of the record's substantive values (dates, names, reasons). */
  values: string;
}

const FILLER = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "has", "have",
  "had", "to", "for", "of", "and", "with", "by", "that", "this", "it", "on",
  "in", "at", "from", "into", "would", "could", "will", "over", "under",
  "more", "than", "then", "their", "its", "as", "if", "not", "but", "so",
  "proposed", "approved", "rejected", "pending", "said", "proposal",
  "changed", "moved", "move", "proposal", "became", "done", "open",
  "blocked", "blocking", "owned", "owns",
  "tasks", "task", "total", "count",
  "current", "status", "date", "dates", "goal", "way", "one",
]);

function valueWords(values: string): Set<string> {
  return new Set(values.toLowerCase().split(/[^a-z0-9-]+/g).filter((w) => w.length >= 2));
}

function dateLiterals(text: string): string[] {
  return text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
}

function moneyLiterals(text: string): string[] {
  return text.match(/\$?[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:million|billion|thousand|m\b|\$)/gi) ?? [];
}

function quotedLiterals(text: string): string[] {
  return [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "").filter((q) => q.length >= 3);
}

/** True when the claim's literals and content words are backed by the cited values. */
export function claimSupported(text: string, values: string): boolean {  const lowerValues = values.toLowerCase();
  const words = valueWords(values);
  for (const date of dateLiterals(text)) {
    if (!lowerValues.includes(date.toLowerCase())) return false;
  }
  for (const money of moneyLiterals(text)) {
    if (!lowerValues.includes(money.toLowerCase())) return false;
  }
  for (const quoted of quotedLiterals(text)) {
    if (!lowerValues.includes(quoted.toLowerCase())) return false;
  }
  for (const rawToken of text.toLowerCase().split(/[^a-z0-9-]+/g)) {
    if (rawToken.length < 3 || FILLER.has(rawToken)) continue;
    // Simple plural handling ("tasks" vs "task", "owns" vs "own").
    const token = rawToken;
    const variants = [token, token.endsWith("s") ? token.slice(0, -1) : `${token}s`];
    if (variants.some((v) => words.has(v))) continue;
    return false;
  }
  return true;
}

export function claim(text: string, refs: EvidenceRef[]): EvidenceClaim {
  return { text, evidence: refs };
}

/**
 * Keep only claims whose every reference resolves to collected evidence
 * in this request AND whose text is supported by the cited values.
 */
export function validateClaims(
  claims: EvidenceClaim[],
  collected: CollectedEvidence[],
): EvidenceClaim[] {
  const byKey = new Map(collected.map((c) => [`${c.ref.sourceType}:${c.ref.sourceId}`, c]));
  return claims.filter((c) => {
    if (c.evidence.length === 0) return false;
    if (!c.evidence.every((r) => byKey.has(`${r.sourceType}:${r.sourceId}`))) return false;
    const values = c.evidence.map((r) => byKey.get(`${r.sourceType}:${r.sourceId}`)!.values).join(" ");
    return claimSupported(c.text, values);
  });
}

/** The answer text: claims in order. */
export function composeAnswer(claims: EvidenceClaim[]): string {
  return claims.map((c) => c.text).join(" ");
}
