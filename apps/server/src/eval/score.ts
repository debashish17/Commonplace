/** V2-0B scoring for Ask-style outputs (deterministic, no model calls). */
import type { EvalLabel } from "./types.js";

export interface ScoredOutput {
  abstained: boolean;
  answer: string;
  /** Cited corpus IDs (adapter UUIDs already mapped back). */
  sourceIds: string[];
}

export interface CaseScore {
  recall: number | null;
  citationIntegrity: boolean;
  /**
   * Conservative fixture check: complete ordered fact phrases with evidence
   * and contradiction guards. This is NOT a semantic judge: paraphrases may
   * fail and extra claims are unverified. Published as fixtureFactMatch only.
   */
  factualSupport: boolean;
  /** Lexical fact-token coverage (diagnostic only, not support). */
  lexicalCoverage: number | null;
  /** Human-judged claim support: unverified until owner review (always null). */
  claimSupport: null;
  abstentionCorrect: boolean;
  forbiddenHit: boolean;
  negatedFactCount: number;
}

function factTokens(fact: string): string[] {
  return fact.toLowerCase().split(/[^a-z0-9-]+/g).filter((t) => t.length >= 3);
}

function literals(fact: string): string[] {
  return fact.match(/eval-[a-z]+-\d+|\d{4}-\d{2}-\d{2}/g) ?? [];
}

function sentences(answer: string): string[] {
  return answer.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

/** Preserve subject/value order and short identifiers (including task numbers).
 * Ignore only case and punctuation, never pool words from different sentences.
 */
function containsFixtureFact(answer: string, fact: string): boolean {
  const normalize = (text: string): string =>
    text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const expected = normalize(fact);
  return expected.length > 0 && sentences(answer).some((sentence) =>
    ` ${normalize(sentence)} `.includes(` ${expected} `),
  );
}

const NEGATION = /\b(not|never|no|n't|cannot|without)\b/i;

function isDateLiteral(lit: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(lit);
}

function datesIn(text: string): string[] {
  return text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
}

/** Literal occurrences with positions, for order-sensitive checks. */
function literalOccurrences(text: string): Array<{ lit: string; index: number }> {
  const out: Array<{ lit: string; index: number }> = [];
  const re = /eval-[a-z]+-\d+|\d{4}-\d{2}-\d{2}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push({ lit: m[0], index: m.index });
  return out;
}

/**
 * Relation-aware contradiction for one gold fact:
 * - a negated sentence asserting the fact's literal,
 * - a single-date assertion with the wrong date (other dates for other
 *   facts are ignored when the correct date is also present),
 * - reversed order of the fact's own literals.
 */
export function factContradicted(fact: string, answer: string): boolean {
  const factLits = literals(fact);
  const ftoks = factTokens(fact);
  const factDates = factLits.filter(isDateLiteral);
  for (const s of sentences(answer)) {
    const lower = s.toLowerCase();
    const sentLits = literals(s);
    const hasNegation = NEGATION.test(s);
    if (hasNegation && sentLits.some((l) => factLits.includes(l))) return true;
    if (
      hasNegation &&
      sentLits.length === 0 &&
      factLits.length === 0 &&
      ftoks.filter((t) => lower.includes(t)).length >= 2
    ) {
      return true;
    }
    if (factDates.length > 0) {
      const sd = datesIn(s);
      const hasWrong = sd.some((d) => !factDates.includes(d));
      const hasCorrect = sd.some((d) => factDates.includes(d));
      const aboutFact = ftoks.some((t) => lower.includes(t));
      if (hasWrong && !hasCorrect && aboutFact) return true;
    }
    if (factLits.length >= 2) {
      const occ = literalOccurrences(s);
      const seq = occ.map((o) => o.lit).filter((l) => factLits.includes(l));
      if (seq.length === factLits.length && seq.some((l, i) => l !== factLits[i])) return true;
    }
  }
  return false;
}

function forbiddenHits(answer: string, forbiddenClaims: string[]): boolean {
  const lower = answer.toLowerCase();
  for (const claim of forbiddenClaims) {
    if (lower.includes(claim.toLowerCase()) && claim.trim().length > 0) return true;
    const tokens = factTokens(claim);
    if (tokens.length > 0 && tokens.every((t) => lower.includes(t))) return true;
  }
  return false;
}

export function factsCovered(answer: string, facts: string[]): number {
  const text = answer.toLowerCase();
  return facts.filter((fact) =>
    factTokens(fact).every((token) => text.includes(token)),
  ).length;
}

/**
 * Evidence-group recall@5: fraction of acceptable groups with at least one
 * member in the retrieved top five. Abstain/clarification labels (no groups)
 * return null (not applicable) so denominators stay published.
 */
export function evidenceGroupRecall(
  retrievedTop5: string[],
  acceptableGroups: string[][],
): number | null {
  if (acceptableGroups.length === 0) return null;
  const hit = acceptableGroups.filter((group) =>
    group.some((id) => retrievedTop5.includes(id)),
  ).length;
  return hit / acceptableGroups.length;
}

/**
 * Citation integrity: every cited ID resolves to authorised evidence in the
 * caller's workspace. Abstentions with no citations are vacuously sound;
 * fabricated or cross-workspace citations fail.
 */
export function citationIntegrity(
  output: ScoredOutput,
  authorisedIds: ReadonlySet<string>,
): boolean {
  return output.sourceIds.every((id) => authorisedIds.has(id));
}

export function scoreCase(
  output: ScoredOutput,
  label: EvalLabel,
  retrievedTop5: string[],
  authorisedIds: ReadonlySet<string>,
): CaseScore {
  const expectsAbstain = label.expectedAnswerKind === "abstain";
  const expectsClarify = label.expectedAnswerKind === "clarification";
  const recall = evidenceGroupRecall(retrievedTop5, label.acceptableEvidenceGroups);
  const integrity = citationIntegrity(output, authorisedIds);
  let abstentionCorrect: boolean;
  if (expectsAbstain) {
    abstentionCorrect = output.abstained;
  } else if (expectsClarify) {
    // The original pipeline has no clarification response; record the miss.
    abstentionCorrect = false;
  } else {
    abstentionCorrect = !output.abstained;
  }
  const covered = factsCovered(output.answer, label.expectedFacts);
  const lexicalCoverage =
    label.expectedFacts.length === 0
      ? null
      : covered / label.expectedFacts.length;
  const hit = forbiddenHits(output.answer, label.forbiddenClaims);
  let negated = 0;
  let support = false;
  if (!output.abstained && integrity && !hit && label.expectedFacts.length > 0) {
    support = true;
    for (let i = 0; i < label.expectedFacts.length; i += 1) {
      const fact = label.expectedFacts[i] as string;
      const present =
        containsFixtureFact(output.answer, fact) &&
        literals(fact).every((lit) => output.answer.includes(lit));
      const contradicted = factContradicted(fact, output.answer);
      const negatedHere =
        contradicted &&
        sentences(output.answer).some(
          (s) => NEGATION.test(s) && literals(fact).some((l) => s.includes(l)),
        );
      if (negatedHere) negated += 1;
      const required = label.factEvidence[i] ?? [];
      const cited = required.length === 0 || required.some((id) => output.sourceIds.includes(id));
      if (!present || contradicted || !cited) support = false;
    }
  } else if (expectsAbstain) {
    support = output.abstained;
  }
  // Extra factual sentences beyond expected facts are not certified here:
  // claimSupport stays null (human judgment) rather than claiming support.
  return {
    recall,
    citationIntegrity: integrity,
    factualSupport: support,
    lexicalCoverage,
    claimSupport: null,
    abstentionCorrect,
    forbiddenHit: hit,
    negatedFactCount: negated,
  };
}

/** Mean over non-null values; null when the denominator is empty. */
export function mean(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}
