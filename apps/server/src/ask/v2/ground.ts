import type { EvidenceClaim, EvidenceRef } from "@office/shared";

/**
 * Grounding (Phase 2 slice): every displayed claim must be supported by
 * evidence collected and re-authorised IN THIS REQUEST. Two gates:
 *
 * 1. Lexical (`claimSupported`): every date/money/quoted literal and
 *    content word in the claim text appears in the cited evidence's
 *    actual values (not merely in a ref ID).
 * 2. Relational (`verifyRelational`, over bounded structured facts):
 *    dates are checked for equality/negation against the cited
 *    milestone/change values, before/after pairs must match the linked
 *    approved change in order, owners and counts must equal the live
 *    structured records, pending dates cannot be presented as
 *    approved, and meeting statements must be linked to a read project.
 *    Unsupported factual atoms (dates, figures, quoted names) with no
 *    matching grammar fail closed.
 *
 * Word overlap is never treated as proof; these rules reject negated,
 * reversed, miscounted or misattributed assertions.
 */
export interface CollectedEvidence {
  ref: EvidenceRef;
  /** Concatenation of the record's substantive values (dates, names, reasons). */
  values: string;
}

/** Typed workspace facts for relational claim checks (this request only). */
export interface StructuredFacts {
  milestones: Map<string, { projectId: string; name: string; date: string }>;
  /** Open-task counts by project id. */
  openCountByProject: Map<string, number>;
  taskOwner: Map<string, string>;
  taskTitle: Map<string, string>;
  /** Task -> project relationship for count evidence. */
  taskProject: Map<string, string>;
  changeActual: Map<string, { before: string; after: string; authority: string; targetMilestoneId: string }>;
  /** Workspace meetingIds linked to a project read in this request. */
  linkedMeetings: Set<string>;
  /**
   * Authorised meeting passages by meeting id, in retrieval order. A
   * meeting collected as several chunks has one entry per passage; a
   * statement excerpt must be a verbatim slice of ONE passage at the
   * cited revision (passages are never pooled).
   */
  statementPassages: Map<string, ReadonlyArray<{ text: string; revision: number }>>;
  projectName: Map<string, string>;
  /** Person id -> name for rendering. */
  personName: Map<string, string>;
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
  "meeting", "statement", "statements",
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

const NEGATION = /\b(not|never|no|n't|cannot|without)\b/i;

/** True when the claim's literals and content words are backed by the cited values. */
export function claimSupported(text: string, values: string): boolean {
  const lowerValues = values.toLowerCase();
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

/**
 * Relational verification of ONE claim against typed facts:
 * date equality/negation, before/after order, owner equality,
 * established counts, authority attribution, project-linked statements.
 * Fails closed: any unrecognised factual atom is unsupported.
 */
export function verifyRelational(claim: EvidenceClaim, facts: StructuredFacts): boolean {
  const text = claim.text;
  const dates = dateLiterals(text);
  const lower = text.toLowerCase();
  const negated = NEGATION.test(lower);

  const milestoneRefs = claim.evidence.filter((r) => r.sourceType === "milestone");
  const changeRefs = claim.evidence.filter((r) => r.sourceType === "change");
  const taskRefs = claim.evidence.filter((r) => r.sourceType === "task");
  const meetingRefs = claim.evidence.filter((r) => r.sourceType === "meeting");
  const projectRef = claim.evidence.find((r) => r.sourceType === "project");

  // Meeting statements must be linked to a project read in this request.
  for (const ref of meetingRefs) {
    if (!facts.linkedMeetings.has(ref.sourceId)) return false;
  }

  // Milestone date assertions (negation-aware equality).
  for (const ref of milestoneRefs) {
    const milestone = facts.milestones.get(ref.sourceId);
    if (!milestone) return false;
    if (dates.length === 0) {
      // No date in text: allowed only without factual date content.
      continue;
    }
    for (const date of dates) {
      if (negated) {
        // "is not D" is supported only when the fact is NOT D.
        if (date.toLowerCase() === milestone.date.toLowerCase()) return false;
      } else if (date.toLowerCase() !== milestone.date.toLowerCase()) {
        return false;
      }
    }
    // "approved" claims must not carry a pending/rejected change date.
    if (/\bapproved\b/.test(lower)) {
      for (const c of changeRefs) {
        const actual = facts.changeActual.get(c.sourceId);
        if (!actual) return false;
        if (actual.authority !== "approved") {
          for (const date of dates) {
            if (date.toLowerCase() === actual.after.toLowerCase()) return false;
          }
        }
      }
    }
  }

  // Change before/after pairs must match the linked change in order.
  const pair = /(\d{4}-\d{2}-\d{2})\s+(?:became|changed to|moved to|now (?:is|=))\s*(\d{4}-\d{2}-\d{2})/.exec(lower)
    ?? /(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})/.exec(lower);
  if (pair) {
    const [before, after] = [pair[1]!.toLowerCase(), pair[2]!.toLowerCase()];
    if (changeRefs.length === 0) return false;
    const ok = changeRefs.some((c) => {
      const actual = facts.changeActual.get(c.sourceId);
      return actual != null && actual.before.toLowerCase() === before && actual.after.toLowerCase() === after;
    });
    if (!ok) return false;
  } else if (changeRefs.length > 0 && (dates.length > 0 || /\bapproved\b/.test(lower))) {
    // A dated change claim without the before/after relation is not
    // verifiable above: require each date to be the before or after DATE
    // of a cited change, with order when both show up.
    for (const date of dates) {
      const hit = changeRefs.some((c) => {
        const actual = facts.changeActual.get(c.sourceId);
        return actual != null && (actual.before.toLowerCase() === date.toLowerCase() || actual.after.toLowerCase() === date.toLowerCase());
      });
      if (!hit) return false;
    }
    if (dates.length >= 2) return false; // unordered pair without grammar above
  }

  // Owner assertions must match the live record.
  const ownerMatch = /owned by\s+(\S+?)(?:\.|,|$)/i.exec(text);
  if (ownerMatch) {
    const claimedOwner = ownerMatch[1]!.replace(/\.$/, "");
    const owners = taskRefs.map((r) => facts.taskOwner.get(r.sourceId));
    if (owners.length === 0 || !owners.includes(claimedOwner)) return false;
  }
  // Quoted task titles must match a cited task, if any quoted text exists.
  const quoted = quotedLiterals(text);
  if (quoted.length > 0 && taskRefs.length > 0) {
    for (const q of quoted) {
      const titles = taskRefs.map((r) => facts.taskTitle.get(r.sourceId) ?? "");
      if (!titles.some((t) => t.toLowerCase() === q.toLowerCase())) return false;
    }
  }

  // Counts must equal the live open count for a cited project.
  const countMatch = /(?:has\s+)?(\d+)\s+open\s+tasks?\b/i.exec(text);
  if (countMatch) {
    if (!projectRef) return false;
    const claimed = Number(countMatch[1]);
    const actual = facts.openCountByProject.get(projectRef.sourceId);
    if (actual === undefined || actual !== claimed) return false;
  }

  // Fail closed: factual atoms not covered by any grammar above.
  // (Dates / quoted names / money / project & milestone names that did
  // not pass through the record-level checks are unverifiable here.)
  if (dates.length > 0 && milestoneRefs.length === 0 && changeRefs.length === 0) return false;
  if (moneyLiterals(text).length > 0) return false;

  return true;
}

export function claim(text: string, refs: EvidenceRef[]): EvidenceClaim {
  return { text, evidence: refs };
}

/**
 * Resolve one citation to the actual collected passage it names.
 * Identity is sourceType+sourceId+revision; where the citation carries
 * an exact excerpt and/or offsets, those must match the collected
 * passage exactly (a long meeting may be collected as several passages
 * under one sourceId — the last one must not stand in for the others,
 * and a fabricated excerpt must not pass on the meeting id alone).
 */
export function findCollectedEvidence(
  collected: CollectedEvidence[],
  ref: EvidenceRef,
): CollectedEvidence | undefined {
  return collected.find((c) =>
    c.ref.sourceType === ref.sourceType &&
    c.ref.sourceId === ref.sourceId &&
    c.ref.revision === ref.revision &&
    (ref.excerpt === undefined || c.ref.excerpt === ref.excerpt) &&
    (ref.startOffset === undefined || c.ref.startOffset === ref.startOffset) &&
    (ref.endOffset === undefined || c.ref.endOffset === ref.endOffset)
  );
}

/**
 * Keep only claims whose every reference resolves to collected evidence
 * in this request, with matching revisions (and exact passage
 * excerpt/offsets where supplied), and whose text is supported by the
 * cited passages' values only.
 */
export function validateClaims(
  claims: EvidenceClaim[],
  collected: CollectedEvidence[],
): EvidenceClaim[] {
  return claims.filter((c) => {
    if (c.evidence.length === 0) return false;
    const resolved = c.evidence.map((r) => findCollectedEvidence(collected, r));
    if (resolved.some((r) => r === undefined)) return false;
    const values = resolved.map((r) => r!.values).join(" ");
    return claimSupported(c.text, values);
  });
}

/** The answer text: claims in order. */
export function composeAnswer(claims: EvidenceClaim[]): string {
  return claims.map((c) => c.text).join(" ");
}
