import type { EvidenceClaim, EvidenceRef } from "@office/shared";

/**
 * Grounding (Phase 2 slice): every emitted claim cites evidence that
 * was collected (and re-authorised) in THIS request. The deterministic
 * composer builds claims only from collected evidence; `validateClaims`
 * is the safety net that drops anything else before it reaches the
 * user, so a model or composer bug can never mint a citation.
 */
export interface CollectedEvidence {
  ref: EvidenceRef;
  /** Case-insensitive substring check input (claim values are usually literals). */
  literal: string;
}

export function claim(text: string, refs: EvidenceRef[]): EvidenceClaim {
  return { text, evidence: refs };
}

/**
 * Keep only claims whose every reference resolves to collected evidence
 * in this request. Returns the surviving claims; an empty result means
 * the caller must abstain (nothing supports an answer).
 */
export function validateClaims(
  claims: EvidenceClaim[],
  collected: CollectedEvidence[],
): EvidenceClaim[] {
  const allowed = new Set(collected.map((c) => `${c.ref.sourceType}:${c.ref.sourceId}`));
  return claims.filter((c) =>
    c.evidence.length > 0 &&
    c.evidence.every((r) => allowed.has(`${r.sourceType}:${r.sourceId}`)),
  );
}

/** The answer text: claims in order, question-appropriate canonical forms. */
export function composeAnswer(claims: EvidenceClaim[]): string {
  return claims.map((c) => c.text).join(" ");
}

/** Cited corpus-visible IDs (type qualified), for scoring and tooling. */
export function citedIds(claims: EvidenceClaim[]): string[] {
  const out: string[] = [];
  for (const c of claims) {
    for (const ref of c.evidence) {
      const id = `${ref.sourceType}:${ref.sourceId}`;
      if (!out.includes(id)) out.push(id);
    }
  }
  return out;
}
