import { randomUUID } from "node:crypto";
import {
  ACME_SYNC_TRANSCRIPT,
  ExtractionResult,
  actionIsSupported,
  dateIsStatedInQuotes,
  evidenceContradictsKind,
  groundEvidenceSpans,
  type EvidenceSpan,
  type ProposedChange,
  type UnresolvedField,
} from "@office/shared";
import type { LlmClient, MeetingContext } from "../llm/types.js";
import { supportsFeedback } from "../llm/meta.js";
import { isIsoDate, mapExtractionToChanges, type RecordsSnapshot } from "./map.js";

/** Why the result carries no proposed changes (ARCHITECTURE.md section 10). */
export const FALLBACK_NOTICE = "Could not extract structured changes from this transcript.";

export interface ProcessMeetingInput {
  llm: LlmClient;
  transcript: string;
  context: MeetingContext;
  /** Records the mapping matches against (P3-B reads them from the `Repo`). */
  snapshot: RecordsSnapshot;
  /** Assigned to the changes as `sourceMeetingId`; random when omitted. */
  meetingId?: string;
  nextId?: () => string;
  /**
   * Phase 6 (P6-B): the booking's agenda, from `POST /meetings` with a
   * `bookingId`. It rides on the extraction context (the typed `MeetingContext`
   * gains the field when the lead wires the route); `FixtureLlm` ignores the
   * context, so the fixture output is unchanged.
   */
  agenda?: string;
  /**
   * Phase 3: still-pending proposals; new proposals setting the same field
   * of the same record differently are flagged as conflicts (see map.ts).
   */
  existingPending?: ProposedChange[];
  /**
   * Phase 3: true only for the explicit scripted Acme fixture submission
   * (`POST /meetings` with `fixture: "acme-sync"`). That deterministic
   * extraction carries no evidence by design and must stay byte-identical;
   * every arbitrary transcript must carry grounded evidence (below).
   */
  legacyFixture?: boolean;
}

export interface ProcessMeetingResult {
  extraction: ExtractionResult;
  changes: ProposedChange[];
  /** True when validation failed twice (or the LLM threw twice) and the summary-only fallback ran. */
  fallback: boolean;
}

type ParseFailure = Extract<ReturnType<typeof ExtractionResult.safeParse>, { success: false }>;

function issuesText(failure: ParseFailure): string {
  return failure.error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ")
    .slice(0, 1000);
}

function thrownText(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 1000);
  }
  return "the extraction call failed".slice(0, 1000);
}

function fallbackExtraction(transcript: string): ExtractionResult {
  const firstLine = transcript
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const excerpt = (firstLine ?? transcript.trim()).slice(0, 200);
  return {
    summary: excerpt ? `${excerpt} (${FALLBACK_NOTICE})` : `(${FALLBACK_NOTICE})`,
    decisions: [],
    tasks: [],
    commitments: [],
    milestoneChanges: [],
  };
}

/**
 * Phase 3 evidence grounding. Evidence is required for every arbitrary
 * transcript: each task, commitment, milestone change and decision must
 * carry quotes that occur verbatim in the original transcript (re-anchored
 * to exact offsets here), even when the model omits every optional field.
 * Field values must also be grounded in that evidence: an owner is
 * supported only by the quote's speaker or name in the quote, a date
 * only by a date stated in the quote, and the proposed action itself
 * (task title, commitment text, milestone name, decision text) must be
 * stated by the quotes (stemmed content-token coverage, shared
 * `actionIsSupported`) — an exact quote attached to an unrelated action
 * is withheld, however well-formed. Unsupported owners/dates are
 * stripped and marked unresolved (milestone dates, being the proposal
 * itself, drop the item). The single exemption is the explicit original
 * Acme fixture (flagged by the route, or the exact fixture transcript),
 * whose deterministic extraction stays byte-identical. Failures are
 * reported for the one retry; items still failing are dropped, so no
 * unsupported proposal is ever saved.
 */
interface GroundingOutcome {
  extraction: ExtractionResult;
  failures: string[];
}

function nameTokens(value: string): string[] {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(Boolean);
}

/** An owner is supported when the evidence names them or they spoke the line. */
function ownerIsStated(spans: EvidenceSpan[], ownerName: string): boolean {
  const wanted = nameTokens(ownerName);
  if (wanted.length === 0) return false;
  for (const span of spans) {
    if (span.speaker !== undefined) {
      const speakerTokens = nameTokens(span.speaker);
      const subset = (a: string[], b: string[]) => a.every((t) => b.includes(t));
      if (subset(wanted, speakerTokens) || subset(speakerTokens, wanted)) {
        return true;
      }
    }
    const quoteTokens = new Set(nameTokens(span.quote));
    if (wanted.every((t) => quoteTokens.has(t))) {
      return true;
    }
  }
  return false;
}

function withUnresolved<T extends { unresolvedFields?: UnresolvedField[] }>(
  item: T,
  field: UnresolvedField,
): T {
  return {
    ...item,
    unresolvedFields: [...new Set([...(item.unresolvedFields ?? []), field])],
  };
}

function groundExtraction(
  extraction: ExtractionResult,
  transcript: string,
  legacyFixture: boolean,
): GroundingOutcome {
  if (legacyFixture) {
    return { extraction, failures: [] };
  }

  const failures: string[] = [];

  const groundItem = <T extends Pick<ExtractionResult["tasks"][number], "evidence" | "kind">>(
    item: T,
    label: string,
  ): T | null => {
    if (item.evidence === undefined || item.evidence.length === 0) {
      failures.push(`${label}: missing evidence quote from the transcript`);
      return null;
    }
    const { grounded, failures: quoteFailures } = groundEvidenceSpans(transcript, item.evidence);
    for (const failure of quoteFailures) {
      failures.push(`${label}: ${failure}`);
    }
    if (grounded.length === 0) {
      return null;
    }
    // A verbatim excerpt can still omit "don't" or a trailing question mark.
    for (const span of grounded) {
      const prefix = transcript.slice(Math.max(0, (span.start ?? 0) - 100), span.start)
        .split(/[.!?;\n]/).pop() ?? "";
      const suffix = transcript.slice(span.end).match(/^[ \t]*\?/)?.[0] ?? "";
      if (evidenceContradictsKind(prefix + span.quote + suffix, item.kind)) {
        failures.push(label + ": a prohibition or tentative proposal cannot confirm the action");
        return null;
      }
    }
    return { ...item, evidence: grounded };
  };

  const quotesOf = (spans: EvidenceSpan[] | undefined): string[] =>
    (spans ?? []).map((span) => span.quote);

  const tasks: ExtractionResult["tasks"] = [];
  extraction.tasks.forEach((item, index) => {
    const grounded = groundItem(item, `tasks[${index}] "${item.title}"`);
    if (grounded === null) return;
    if (!actionIsSupported(grounded.title, quotesOf(grounded.evidence))) {
      failures.push(
        `tasks[${index}] "${item.title}": proposed action is not supported by its evidence`,
      );
      return;
    }
    let next = grounded;
    if (next.ownerName !== undefined && !ownerIsStated(next.evidence ?? [], next.ownerName)) {
      const { ownerName: _stripped, ...rest } = next;
      void _stripped;
      next = withUnresolved(rest, "owner");
      failures.push(
        `tasks[${index}] "${item.title}": owner "${item.ownerName}" is not stated in its evidence (stripped, marked unresolved)`,
      );
    }
    if (
      next.dueDate !== undefined &&
      !dateIsStatedInQuotes(quotesOf(next.evidence), next.dueDate)
    ) {
      const { dueDate: _stripped, ...rest } = next;
      void _stripped;
      next = withUnresolved(rest, "date");
      failures.push(
        `tasks[${index}] "${item.title}": dueDate "${item.dueDate}" is not stated in its evidence (stripped, marked unresolved)`,
      );
    }
    tasks.push(next);
  });

  const commitments: ExtractionResult["commitments"] = [];
  extraction.commitments.forEach((item, index) => {
    const grounded = groundItem(item, `commitments[${index}] "${item.text}"`);
    if (grounded === null) return;
    if (!actionIsSupported(grounded.text, quotesOf(grounded.evidence))) {
      failures.push(
        `commitments[${index}] "${item.text}": proposed action is not supported by its evidence`,
      );
      return;
    }
    let next = grounded;
    if (
      next.dueDate !== undefined &&
      !dateIsStatedInQuotes(quotesOf(next.evidence), next.dueDate)
    ) {
      const { dueDate: _stripped, ...rest } = next;
      void _stripped;
      next = withUnresolved(rest, "date");
      failures.push(
        `commitments[${index}] "${item.text}": dueDate "${item.dueDate}" is not stated in its evidence (stripped, marked unresolved)`,
      );
    }
    commitments.push(next);
  });

  const milestoneChanges: ExtractionResult["milestoneChanges"] = [];
  extraction.milestoneChanges.forEach((item, index) => {
    const label = `milestoneChanges[${index}] "${item.projectName} ${item.milestoneName}"`;
    if (!isIsoDate(item.newTargetDate)) {
      failures.push(`${label}: newTargetDate "${item.newTargetDate}" is not an ISO date (YYYY-MM-DD)`);
      return;
    }
    const grounded = groundItem(item, label);
    if (grounded === null) return;
    if (!actionIsSupported(grounded.milestoneName, quotesOf(grounded.evidence))) {
      failures.push(`${label}: proposed milestone is not supported by its evidence`);
      return;
    }
    if (!dateIsStatedInQuotes(quotesOf(grounded.evidence), grounded.newTargetDate)) {
      failures.push(
        `${label}: newTargetDate "${grounded.newTargetDate}" is not stated in its evidence`,
      );
      return;
    }
    milestoneChanges.push(grounded);
  });

  const decisions: ExtractionResult["decisions"] = [];
  extraction.decisions.forEach((decision, index) => {
    const grounded = groundItem(decision, `decisions[${index}] "${decision.text}"`);
    if (grounded === null) return;
    if (!actionIsSupported(grounded.text, quotesOf(grounded.evidence))) {
      failures.push(
        `decisions[${index}] "${decision.text}": proposed decision is not supported by its evidence`,
      );
      return;
    }
    decisions.push(grounded);
  });

  return { extraction: { ...extraction, tasks, commitments, milestoneChanges, decisions }, failures };
}

async function attempt(
  llm: LlmClient,
  transcript: string,
  context: MeetingContext,
  feedback: string | null,
): Promise<{ value: unknown } | { failure: string }> {
  try {
    if (feedback !== null && supportsFeedback(llm)) {
      return { value: await llm.extractMeetingWithFeedback(transcript, context, feedback) };
    }
    return { value: await llm.extractMeeting(transcript, context) };
  } catch (error) {
    return { failure: thrownText(error) };
  }
}

function mapped(
  extraction: ExtractionResult,
  input: ProcessMeetingInput,
  meetingId: string,
  fallback: boolean,
): ProcessMeetingResult {
  return {
    extraction,
    changes: mapExtractionToChanges(extraction, input.snapshot, {
      zoneId: input.context.zoneId,
      meetingId,
      nextId: input.nextId,
      existingPending: input.existingPending,
    }),
    fallback,
  };
}

/**
 * The meeting pipeline (ARCHITECTURE.md section 7): extract, validate with Zod, retry
 * once with the validation error, then fall back to a summary-only result; map the
 * extraction to proposed changes. P3-B persists the meeting and the changes.
 *
 * Phase 3 adds evidence grounding between validation and mapping: invented
 * or altered quotes and non-ISO milestone dates fail validation (retry
 * once with the specifics, then the offending items are dropped rather
 * than saved unsupported), and duplicate actions or conflicting proposals
 * are settled in the mapping step.
 */
export async function processMeeting(input: ProcessMeetingInput): Promise<ProcessMeetingResult> {
  const meetingId = input.meetingId ?? randomUUID();
  const context =
    input.agenda === undefined ? input.context : { ...input.context, agenda: input.agenda };

  // The explicit Acme fixture (route-flagged, or the exact fixture text)
  // is the one legacy exemption; arbitrary transcripts always ground.
  const legacyFixture =
    input.legacyFixture === true || input.transcript.trim() === ACME_SYNC_TRANSCRIPT.trim();

  const first = await attempt(input.llm, input.transcript, context, null);
  let feedback: string | null = null;
  let firstGrounded: GroundingOutcome | null = null;
  if ("value" in first) {
    const parsed = ExtractionResult.safeParse(first.value);
    if (parsed.success) {
      firstGrounded = groundExtraction(parsed.data, input.transcript, legacyFixture);
      if (firstGrounded.failures.length === 0) {
        return mapped(firstGrounded.extraction, input, meetingId, false);
      }
      feedback = firstGrounded.failures.join("; ").slice(0, 1000);
    } else {
      feedback = issuesText(parsed);
    }
  } else {
    feedback = first.failure;
  }

  const second = await attempt(input.llm, input.transcript, context, feedback);
  if ("value" in second) {
    const parsed = ExtractionResult.safeParse(second.value);
    if (parsed.success) {
      const grounded = groundExtraction(parsed.data, input.transcript, legacyFixture);
      // Second reply: keep what grounded, drop what still fails instead of
      // losing the whole meeting to one bad quote.
      return mapped(grounded.extraction, input, meetingId, false);
    }
  } else if (firstGrounded !== null && firstGrounded.failures.length > 0) {
    // The retry itself failed to produce output: keep the grounded items
    // from the first reply rather than falling back to summary-only.
    return mapped(firstGrounded.extraction, input, meetingId, false);
  }
  return mapped(fallbackExtraction(input.transcript), input, meetingId, true);
}
