import { randomUUID } from "node:crypto";
import {
  ACME_SYNC_TRANSCRIPT,
  ExtractionResult,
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
 * supported only by the quote's speaker or name in the quote, and a date
 * only by a date stated in the quote. Unsupported owners/dates are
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

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9,
  sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Full ISO dates and month-day pairs stated in the evidence quotes. */
function statedDates(spans: EvidenceSpan[]): { full: Set<string>; monthDay: Set<string> } {
  const full = new Set<string>();
  const monthDay = new Set<string>();
  for (const span of spans) {
    const text = span.quote;
    for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
      full.add(`${m[1]}-${m[2]}-${m[3]}`);
      monthDay.add(`${m[2]}-${m[3]}`);
    }
    for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s*,?\s+(\d{4})\b/g)) {
      const month = MONTHS[m[2].toLowerCase()];
      if (!month) continue;
      const iso = `${m[3]}-${pad2(month)}-${pad2(Number(m[1]))}`;
      if (isIsoDate(iso)) {
        full.add(iso);
        monthDay.add(iso.slice(5));
      }
    }
    for (const m of text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s+(\d{4})\b/g)) {
      const month = MONTHS[m[1].toLowerCase()];
      if (!month) continue;
      const iso = `${m[3]}-${pad2(month)}-${pad2(Number(m[2]))}`;
      if (isIsoDate(iso)) {
        full.add(iso);
        monthDay.add(iso.slice(5));
      }
    }
    // "22 November" without a year states month/day only.
    for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\b(?!\s*,?\s*\d{4})/g)) {
      const month = MONTHS[m[2].toLowerCase()];
      if (!month) continue;
      monthDay.add(`${pad2(month)}-${pad2(Number(m[1]))}`);
    }
    for (const m of text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*,?\s*\d{4})/g)) {
      const month = MONTHS[m[1].toLowerCase()];
      if (!month) continue;
      monthDay.add(`${pad2(month)}-${pad2(Number(m[2]))}`);
    }
  }
  return { full, monthDay };
}

function dateIsStated(spans: EvidenceSpan[], isoDate: string): boolean {
  const { full, monthDay } = statedDates(spans);
  return full.has(isoDate) || monthDay.has(isoDate.slice(5));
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

  const groundItem = <T extends { evidence?: ExtractionResult["tasks"][number]["evidence"] }>(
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
    return { ...item, evidence: grounded };
  };

  const tasks: ExtractionResult["tasks"] = [];
  extraction.tasks.forEach((item, index) => {
    const grounded = groundItem(item, `tasks[${index}] "${item.title}"`);
    if (grounded === null) return;
    let next = grounded;
    if (next.ownerName !== undefined && !ownerIsStated(next.evidence ?? [], next.ownerName)) {
      const { ownerName: _stripped, ...rest } = next;
      void _stripped;
      next = withUnresolved(rest, "owner");
      failures.push(
        `tasks[${index}] "${item.title}": owner "${item.ownerName}" is not stated in its evidence (stripped, marked unresolved)`,
      );
    }
    if (next.dueDate !== undefined && !dateIsStated(next.evidence ?? [], next.dueDate)) {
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
    let next = grounded;
    if (next.dueDate !== undefined && !dateIsStated(next.evidence ?? [], next.dueDate)) {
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
    if (!dateIsStated(grounded.evidence ?? [], grounded.newTargetDate)) {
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
    if (grounded !== null) decisions.push(grounded);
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
