import { z } from "zod";

/**
 * The HTTP contract (ARCHITECTURE.md section 5): record, change, extraction, status and ask
 * shapes. Every object schema is `.strict()`: unknown fields are rejected, so HTTP bodies and
 * LLM output fail loudly instead of smuggling state (ARCHITECTURE.md section 9).
 *
 * Record ids are stable UUIDs. User references (`ownerId`, `PersonRef.id`) are opaque strings:
 * a demo person key (`maya`, `arjun`) in fixture data, a database UUID in production (12.4).
 * The workspace always comes from the token, never from these payloads.
 *
 * `RecordKind` (which queries to refetch on `records_changed`) is defined in `src/net` and
 * re-exported here so HTTP code imports the whole contract from one place.
 */

export { RecordKind } from "../net/index.js";

/** V2 HTTP contracts (Phase 1, task 1A.2): gated, off by default; legacy surface above. */
export * from "./v2/index.js";

/** Accounts: the caller, their organisation, its team and invitations. */
export * from "./accounts.js";

/** Stable record ids, shared by the in-memory repo, the mock API and the seed. */
export const RecordId = z.string().uuid();
export type RecordId = z.infer<typeof RecordId>;

/** Phase 6 bounds (ARCHITECTURE.md 12.10): booking titles, agendas and invitee lists. */
export const BOOKING_TITLE_MAX = 120;
export const BOOKING_AGENDA_MAX = 2000;
export const BOOKING_INVITEES_MAX = 20;

// Records (ARCHITECTURE.md section 6).

export const Account = z.object({
  id: RecordId,
  name: z.string().trim().min(1),
  dealStage: z.string().trim().min(1),
  ownerId: z.string().min(1),
}).strict();
export type Account = z.infer<typeof Account>;

export const Contact = z.object({
  id: RecordId,
  accountId: RecordId,
  name: z.string().trim().min(1),
  role: z.string().trim().min(1),
}).strict();
export type Contact = z.infer<typeof Contact>;

export const Project = z.object({
  id: RecordId,
  accountId: RecordId,
  name: z.string().trim().min(1),
  ownerId: z.string().min(1),
}).strict();
export type Project = z.infer<typeof Project>;

export const MilestoneStatus = z.enum(["upcoming", "done"]);
export type MilestoneStatus = z.infer<typeof MilestoneStatus>;

export const Milestone = z.object({
  id: RecordId,
  projectId: RecordId,
  name: z.string().trim().min(1),
  targetDate: z.string().min(1),
  status: MilestoneStatus,
  sourceMeetingId: RecordId.nullable(),
}).strict();
export type Milestone = z.infer<typeof Milestone>;

export const TaskStatus = z.enum(["todo", "in_progress", "blocked", "done"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** A task belongs to a project or to an account, never both and never neither. */
export const Task = z.object({
  id: RecordId,
  projectId: RecordId.nullable(),
  accountId: RecordId.nullable(),
  title: z.string().trim().min(1),
  ownerId: z.string().min(1).nullable(),
  dueDate: z.string().min(1).nullable(),
  status: TaskStatus,
  blockedReason: z.string().trim().min(1).nullable(),
  sourceMeetingId: RecordId.nullable(),
}).strict().refine((t) => (t.projectId === null) !== (t.accountId === null), {
  message: "a task belongs to exactly one of a project or an account",
});
export type Task = z.infer<typeof Task>;

export const Commitment = z.object({
  id: RecordId,
  accountId: RecordId,
  text: z.string().trim().min(1),
  dueDate: z.string().min(1).nullable(),
  linkedTaskId: RecordId.nullable(),
  linkedMilestoneId: RecordId.nullable(),
  sourceMeetingId: RecordId.nullable(),
}).strict();
export type Commitment = z.infer<typeof Commitment>;

/**
 * Phase 3 (V2-3A): a verbatim supporting quote from the meeting transcript.
 * `quote` is copied character-for-character; `start`/`end` are JS string
 * offsets into the original transcript (`transcript.slice(start, end) ===
 * quote`). LLM output may omit the offsets (the server grounds the quote
 * and fills exact offsets before saving); persisted proposals always carry
 * grounded offsets. No timestamps: spans never invent when something was
 * said. `speaker` is the `Name:` line prefix when the transcript has one.
 */
export const EvidenceSpan = z.object({
  quote: z.string().trim().min(1).max(500),
  start: z.number().int().nonnegative().optional(),
  end: z.number().int().positive().optional(),
  speaker: z.string().trim().min(1).max(120).optional(),
}).strict().refine(
  (span) => (span.start === undefined) === (span.end === undefined),
  { message: "start and end must be given together" },
).refine(
  (span) => span.start === undefined || span.end === undefined || span.end > span.start,
  { message: "end must be greater than start" },
);
export type EvidenceSpan = z.infer<typeof EvidenceSpan>;

/** What the transcript left unresolved on an extracted item or proposal. */
export const UnresolvedField = z.enum([
  "owner",
  "date",
  "target",
  "account",
  "project",
  "milestone",
  "evidence",
  "conflict",
]);
export type UnresolvedField = z.infer<typeof UnresolvedField>;

/**
 * How an extracted item was presented in the meeting: a `suggestion` was
 * proposed or considered (not agreed), a `decision` was agreed, and a
 * `commitment` is a promise made to an account. Suggestions must never be
 * silently presented as decisions.
 */
export const ProposalKind = z.enum(["suggestion", "decision", "commitment"]);
export type ProposalKind = z.infer<typeof ProposalKind>;

export const Decision = z.object({
  text: z.string().trim().min(1),
  /** Phase 3: the exact transcript words the decision came from, when extracted new-style. */
  evidence: z.array(EvidenceSpan).optional(),
}).strict();
export type Decision = z.infer<typeof Decision>;

/** `startedAt` is ms since the epoch, like `ChatMessage.ts`. */
export const Meeting = z.object({
  id: RecordId,
  zoneId: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  transcript: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  decisions: z.array(Decision),
  /** Phase 6 (P6-B): the booking's agenda, stored with the meeting when booked. */
  agenda: z.string().max(BOOKING_AGENDA_MAX).optional(),
  /**
   * Phase 3: the client's idempotency key for this submission, when one was
   * sent. Replaying the same key returns this meeting instead of creating a
   * second one; independent meetings carry different keys (or none).
   */
  clientRequestId: z.string().trim().min(1).max(120).optional(),
}).strict();
export type Meeting = z.infer<typeof Meeting>;

/** A meeting without its transcript, for status lists. */
export const MeetingSummary = z.object({
  id: RecordId,
  zoneId: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  summary: z.string().trim().min(1),
}).strict();
export type MeetingSummary = z.infer<typeof MeetingSummary>;

// Proposed changes: the AI proposes, a person approves. `before` and `after` hold the changed
// fields only (`before` is null for creates); `targetId` is null when no record matched.

export const ChangeType = z.enum([
  "milestone_date",
  "commitment_update",
  "commitment_create",
  "task_create",
  "task_update",
  "task_reassign",
]);
export type ChangeType = z.infer<typeof ChangeType>;

export const ChangeStatus = z.enum(["pending", "approved", "rejected"]);
export type ChangeStatus = z.infer<typeof ChangeStatus>;

const ChangeFields = z.record(z.string(), z.unknown());

export const ProposedChange = z.object({
  id: RecordId,
  type: ChangeType,
  status: ChangeStatus,
  targetId: RecordId.nullable(),
  before: ChangeFields.nullable(),
  after: ChangeFields,
  needsReview: z.boolean(),
  sourceMeetingId: RecordId,
  /**
   * Phase 3 (V2-3A), additive and optional for backwards compatibility:
   * legacy fixture changes carry none of these. New-style proposals carry
   * the grounded transcript evidence they came from, how the item was
   * presented (`kind`), what is still unresolved, and any proposals this
   * one conflicts with (same target and field, different value).
   */
  evidence: z.array(EvidenceSpan).optional(),
  kind: ProposalKind.optional(),
  unresolvedFields: z.array(UnresolvedField).optional(),
  conflictsWith: z.array(RecordId).optional(),
}).strict();
export type ProposedChange = z.infer<typeof ProposedChange>;

// ---------------------------------------------------------------------------
// Action support (Phase 3 follow-up to the 3e120e2 review): an exact quote
// proves the words were said, not that the proposed action came from them.
// The checks below are deliberately general — stemmed content-token
// coverage of the proposed action text against the evidence quotes — with
// no keyword lists for particular actions. Model paraphrases that reuse
// the transcript's content words pass; unrelated actions do not, however
// exact their quote is.
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  "a", "an", "the", "to", "of", "for", "by", "on", "in", "at", "with", "and", "or",
  "i", "we", "you", "he", "she", "they", "it", "me", "my", "our", "your", "his", "her",
  "will", "would", "shall", "should", "could", "can", "may", "might", "must",
  "be", "been", "being", "is", "are", "was", "were", "do", "does", "did",
  "have", "has", "had", "this", "that", "these", "those", "there", "here",
  "as", "into", "from", "about", "after", "before", "when", "then", "than",
  "so", "very", "just", "also", "ll", "re", "ve",
]);

const MONTH_TOKENS = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

/** Light suffix stemming, applied identically to actions and quotes. */
function stemToken(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith("ies")) {
    t = `${t.slice(0, -3)}y`;
  } else if (t.length > 5 && t.endsWith("ing")) {
    t = t.slice(0, -3);
  } else if (t.length > 4 && t.endsWith("ed")) {
    t = t.slice(0, -2);
  } else if (t.length > 4 && t.endsWith("es")) {
    t = t.slice(0, -2);
  } else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) {
    t = t.slice(0, -1);
  }
  if (t.length > 3 && t.endsWith("e")) {
    t = t.slice(0, -1);
  }
  return t;
}

/**
 * The stemmed content tokens of a piece of text: lowercased word fragments
 * with function words, numbers and month names removed (dates are grounded
 * separately). Used to compare a proposed action with its evidence quotes
 * and to detect duplicate actions across item types.
 */
export function contentTokens(value: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const raw of value.toLowerCase().split(/[^a-z0-9]+/g)) {
    if (raw.length < 2 || /^\d+$/.test(raw) || STOPWORDS.has(raw) || MONTH_TOKENS.has(raw)) {
      continue;
    }
    const stemmed = stemToken(raw);
    if (!seen.has(stemmed)) {
      seen.add(stemmed);
      tokens.push(stemmed);
    }
  }
  return tokens;
}

/** Jaccard similarity of the content tokens of two texts (0 when either is empty). */
export function tokenJaccard(a: string, b: string): number {
  const left = new Set(contentTokens(a));
  const right = new Set(contentTokens(b));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  return shared / (left.size + right.size - shared);
}

/** Minimum share of an action's content tokens that its evidence must state. */
export const ACTION_SUPPORT_THRESHOLD = 0.5;

/**
 * Share of the proposed action's content tokens that occur (stemmed) in the
 * evidence quotes. 0 when the action has no content tokens.
 */
export function actionSupportCoverage(actionText: string, quotes: readonly string[]): number {
  const actionTokens = contentTokens(actionText);
  if (actionTokens.length === 0) return 0;
  const quoteTokens = new Set<string>();
  for (const quote of quotes) {
    for (const token of contentTokens(quote)) {
      quoteTokens.add(token);
    }
  }
  const matched = actionTokens.filter((token) => quoteTokens.has(token)).length;
  return matched / actionTokens.length;
}

/** True when the evidence quotes state at least the threshold share of the action. */
export function actionIsSupported(actionText: string, quotes: readonly string[]): boolean {
  return actionSupportCoverage(actionText, quotes) >= ACTION_SUPPORT_THRESHOLD;
}

/** Token overlap alone cannot distinguish an instruction from a prohibition or proposal. */
export function evidenceContradictsKind(text: string, kind?: ProposalKind): boolean {
  if (/\b(?:do not|don['’]t|must not|mustn['’]t|should not|shouldn['’]t|never|decided against|agreed not to)\b/i.test(text)) {
    return true;
  }
  if (kind === "suggestion") return false;
  return /\b(?:(?:should|could|shall|can|would) (?:we|i|you)|what if|how about|we could|maybe we)\b/i.test(text)
    || (/\?\s*$/.test(text) && !/\bagreed\?\s*$/i.test(text));
}

const MONTH_NUMBERS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9,
  sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

function isRealIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Full ISO dates and month-day pairs stated in the given texts. */
export function statedDatesInQuotes(quotes: readonly string[]): { full: Set<string>; monthDay: Set<string> } {
  const full = new Set<string>();
  const monthDay = new Set<string>();
  const pad2 = (value: number) => String(value).padStart(2, "0");
  for (const text of quotes) {
    for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
      full.add(`${m[1]}-${m[2]}-${m[3]}`);
      monthDay.add(`${m[2]}-${m[3]}`);
    }
    for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s*,?\s+(\d{4})\b/g)) {
      const month = MONTH_NUMBERS[m[2].toLowerCase()];
      if (!month) continue;
      const iso = `${m[3]}-${pad2(month)}-${pad2(Number(m[1]))}`;
      if (isRealIsoDate(iso)) {
        full.add(iso);
        monthDay.add(iso.slice(5));
      }
    }
    for (const m of text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s+(\d{4})\b/g)) {
      const month = MONTH_NUMBERS[m[1].toLowerCase()];
      if (!month) continue;
      const iso = `${m[3]}-${pad2(month)}-${pad2(Number(m[2]))}`;
      if (isRealIsoDate(iso)) {
        full.add(iso);
        monthDay.add(iso.slice(5));
      }
    }
    // "22 November" without a year states month/day only.
    for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\b(?!\s*,?\s*\d{4})/g)) {
      const month = MONTH_NUMBERS[m[2].toLowerCase()];
      if (!month) continue;
      monthDay.add(`${pad2(month)}-${pad2(Number(m[1]))}`);
    }
    for (const m of text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*,?\s*\d{4})/g)) {
      const month = MONTH_NUMBERS[m[1].toLowerCase()];
      if (!month) continue;
      monthDay.add(`${pad2(month)}-${pad2(Number(m[2]))}`);
    }
  }
  return { full, monthDay };
}

/** True when the ISO date is stated (exactly, or as a yearless month/day) in the quotes. */
export function dateIsStatedInQuotes(quotes: readonly string[], isoDate: string): boolean {
  if (!isRealIsoDate(isoDate)) return false;
  const { full, monthDay } = statedDatesInQuotes(quotes);
  return full.has(isoDate) || monthDay.has(isoDate.slice(5));
}

/**
 * Phase 3: why a proposal must not be approved yet. Empty means approval is
 * safe to offer. Conflicting proposals and proposals whose target entity
 * could not be resolved block approval (the reviewer rejects one, or asks
 * for clarification in a later meeting); a missing owner or date is shown
 * for clarification but does not block creating an unassigned task.
 * Legacy rows without `unresolvedFields` are judged by shape: an update
 * with no target can never apply.
 */
export function approvalBlockers(change: ProposedChange, pendingIds?: ReadonlySet<string>): string[] {
  const blockers: string[] = [];
  if (
    change.conflictsWith !== undefined &&
    change.conflictsWith.length > 0 &&
    // With a pending set supplied, only conflicts against still-pending
    // proposals block: rejecting one side resolves the conflict.
    (pendingIds === undefined || change.conflictsWith.some((id) => pendingIds.has(id)))
  ) {
    blockers.push("conflicts with another proposal");
  }
  const unresolved = change.unresolvedFields ?? [];
  for (const field of ["target", "account", "project", "milestone"] as const) {
    if (unresolved.includes(field)) {
      blockers.push(`unresolved ${field} needs clarification`);
    }
  }
  const updateTypes: ChangeType[] = ["milestone_date", "commitment_update", "task_update", "task_reassign"];
  if (change.targetId === null && updateTypes.includes(change.type)) {
    blockers.push("no matching record to apply to");
  }
  // Defence in depth at approval time (Phase 3 follow-up): a proposal that
  // carries evidence must actually be supported by it — the proposed
  // action's content words and any date it applies must be stated in the
  // quotes. Legacy proposals without evidence keep their old behaviour.
  const evidence = change.evidence ?? [];
  if (evidence.length > 0) {
    const quotes = evidence.map((span) => span.quote);
    if (quotes.some((quote) => evidenceContradictsKind(quote, change.kind))) {
      blockers.push("the evidence does not confirm this action");
    }
    const after = change.after as Record<string, unknown>;
    const actionText = [after["title"], after["text"], after["milestoneName"]].find(
      (value): value is string => typeof value === "string",
    );
    if (actionText !== undefined && !actionIsSupported(actionText, quotes)) {
      blockers.push("proposed action is not supported by its evidence");
    }
    const dateValue = [after["targetDate"], after["newTargetDate"], after["dueDate"]].find(
      (value): value is string => typeof value === "string",
    );
    if (dateValue !== undefined && !dateIsStatedInQuotes(quotes, dateValue)) {
      blockers.push("date is not stated in its evidence");
    }
  }
  return [...new Set(blockers)];
}

/** True exactly when the span's offsets slice the quote out of the transcript. */
export function spanMatchesTranscript(transcript: string, span: EvidenceSpan): boolean {
  return (
    span.start !== undefined &&
    span.end !== undefined &&
    span.end > span.start &&
    span.end <= transcript.length &&
    transcript.slice(span.start, span.end) === span.quote
  );
}

const SPEAKER_PREFIX = /^([A-Za-z][A-Za-z0-9 .'_’-]{0,39}):\s/;

/** The `Name:` speaker prefix of the transcript line containing `offset`, if any. */
export function speakerAtOffset(transcript: string, offset: number): string | undefined {
  const lineStart = transcript.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const lineEndIndex = transcript.indexOf("\n", lineStart);
  const line = transcript.slice(lineStart, lineEndIndex === -1 ? transcript.length : lineEndIndex);
  const match = SPEAKER_PREFIX.exec(line);
  return match ? match[1].trim() : undefined;
}

export interface GroundingResult {
  /** Spans re-anchored to their exact transcript offsets (deduped by offset). */
  grounded: EvidenceSpan[];
  /** Why each ungroundable quote was rejected (invented or altered text). */
  failures: string[];
}

/**
 * Grounds model-supplied evidence quotes against the original transcript
 * text: each quote must occur verbatim, and the returned spans carry the
 * exact offsets of the occurrence found (the occurrence on the declared
 * speaker's line when several match). Quotes that do not occur are
 * failures, never saved. The speaker is taken from the transcript line
 * itself when it has a `Name:` prefix; a model-supplied speaker is only
 * kept when the line has none.
 */
export function groundEvidenceSpans(transcript: string, spans: EvidenceSpan[]): GroundingResult {
  const grounded: EvidenceSpan[] = [];
  const failures: string[] = [];
  const seen = new Set<string>();
  for (const span of spans) {
    const quote = span.quote;
    let start = -1;
    if (
      span.start !== undefined &&
      span.end !== undefined &&
      transcript.slice(span.start, span.end) === quote
    ) {
      start = span.start;
    } else {
      const occurrences: number[] = [];
      for (let at = transcript.indexOf(quote); at !== -1; at = transcript.indexOf(quote, at + 1)) {
        occurrences.push(at);
      }
      if (occurrences.length === 0) {
        failures.push(`evidence quote not found in transcript: ${JSON.stringify(quote.slice(0, 120))}`);
        continue;
      }
      start = occurrences[0];
      if (span.speaker !== undefined && occurrences.length > 1) {
        const wanted = occurrences.find((at) => speakerAtOffset(transcript, at) === span.speaker);
        if (wanted !== undefined) {
          start = wanted;
        }
      }
    }
    const key = `${start}:${start + quote.length}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const speaker = speakerAtOffset(transcript, start) ?? span.speaker;
    grounded.push({
      quote,
      start,
      end: start + quote.length,
      ...(speaker !== undefined ? { speaker } : {}),
    });
  }
  return { grounded, failures };
}

// Extraction (ARCHITECTURE.md section 7).

/**
 * Phase 3 fields shared by every extracted item (additive and optional so
 * the deterministic fixture extraction stays byte-identical): how the item
 * was presented, the verbatim transcript evidence for it, and what the
 * transcript left unresolved. New-style extractors (the live prompt) fill
 * all three on every item; the pipeline grounds `evidence` against the
 * original transcript before anything is saved.
 */
const extractionItemFields = {
  kind: ProposalKind.optional(),
  evidence: z.array(EvidenceSpan).optional(),
  unresolvedFields: z.array(UnresolvedField).optional(),
};

export const ExtractionResult = z.object({
  summary: z.string().trim().min(1),
  decisions: z.array(Decision),
  tasks: z.array(z.object({
    title: z.string().trim().min(1),
    ownerName: z.string().trim().min(1).optional(),
    dueDate: z.string().min(1).optional(),
    action: z.enum(["create", "update"]),
    matchHint: z.string().trim().min(1).optional(),
    ...extractionItemFields,
  }).strict()),
  commitments: z.array(z.object({
    text: z.string().trim().min(1),
    accountName: z.string().trim().min(1),
    dueDate: z.string().min(1).optional(),
    ...extractionItemFields,
  }).strict()),
  milestoneChanges: z.array(z.object({
    projectName: z.string().trim().min(1),
    milestoneName: z.string().trim().min(1),
    newTargetDate: z.string().min(1),
    ...extractionItemFields,
  }).strict()),
}).strict();
export type ExtractionResult = z.infer<typeof ExtractionResult>;

// Statuses (ARCHITECTURE.md section 5). `people` resolves the `ownerId`s the records carry.

export const DayItemKind = z.enum(["task", "meeting", "followup"]);
export type DayItemKind = z.infer<typeof DayItemKind>;

/** One row of "my day": `id` is the underlying task, meeting or commitment. */
export const DayItem = z.object({
  id: RecordId,
  kind: DayItemKind,
  title: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  dueDate: z.string().min(1).nullable(),
}).strict();
export type DayItem = z.infer<typeof DayItem>;

export const MyDay = z.object({
  items: z.array(DayItem),
}).strict();
export type MyDay = z.infer<typeof MyDay>;

export const PersonRef = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
}).strict();
export type PersonRef = z.infer<typeof PersonRef>;

export const StatusDecision = z.object({
  text: z.string().trim().min(1),
  meetingId: RecordId,
}).strict();
export type StatusDecision = z.infer<typeof StatusDecision>;

/** Blockers are the tasks whose status is `blocked`; owners resolve through `people`. */
export const ProjectStatus = z.object({
  project: Project,
  milestones: z.array(Milestone),
  tasks: z.array(Task),
  decisions: z.array(StatusDecision),
  people: z.array(PersonRef),
}).strict();
export type ProjectStatus = z.infer<typeof ProjectStatus>;

export const AccountStatus = z.object({
  account: Account,
  contacts: z.array(Contact),
  commitments: z.array(Commitment),
  openTasks: z.array(Task),
  recentMeetings: z.array(MeetingSummary),
  people: z.array(PersonRef),
}).strict();
export type AccountStatus = z.infer<typeof AccountStatus>;

/**
 * Customers and projects a team adds itself (user-flow step 3). A new organisation starts
 * with none; these are the only direct record writes outside approved `proposed_changes`,
 * because they create the things meetings later talk about rather than change what a
 * meeting decided. The server fills the workspace, id and owner; the client never does.
 */

export const RECORD_NAME_MAX = 80;

const RecordName = z.string().trim().min(1).max(RECORD_NAME_MAX);

/** Suggested stages for the form; any short label is accepted. */
export const DEAL_STAGES = ["Prospect", "Proposal", "Implementation", "Live"] as const;

export const CreateAccountRequest = z.object({
  name: RecordName,
  dealStage: z.string().trim().min(1).max(40),
}).strict();
export type CreateAccountRequest = z.infer<typeof CreateAccountRequest>;

export const CreateProjectRequest = z.object({
  name: RecordName,
  accountId: RecordId,
}).strict();
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

/** Every customer and project of the caller's workspace, each list ordered by name. */
export const OfficeRecords = z.object({
  accounts: z.array(Account),
  projects: z.array(Project),
}).strict();
export type OfficeRecords = z.infer<typeof OfficeRecords>;

// Ask (ARCHITECTURE.md sections 5 and 8). An abstention carries no sources; an answer cites
// at least one record, and every cited id must be in the retrieved set (checked by the pipeline).

export const ASK_QUESTION_MAX = 1000;

export const AskRequest = z.object({
  question: z.string().trim().min(1).max(ASK_QUESTION_MAX),
}).strict();
export type AskRequest = z.infer<typeof AskRequest>;

export const AskSourceType = z.enum(["task", "milestone", "commitment", "meeting", "account", "project"]);
export type AskSourceType = z.infer<typeof AskSourceType>;

export const AskSource = z.object({
  type: AskSourceType,
  id: RecordId,
  label: z.string().trim().min(1),
  /** Phase 6 (P6-R): receipt chips render the source meeting and approver. */
  meetingLabel: z.string().trim().min(1).optional(),
  approverName: z.string().trim().min(1).optional(),
}).strict();
export type AskSource = z.infer<typeof AskSource>;

export const AskResult = z.object({
  answer: z.string().trim().min(1),
  abstained: z.boolean(),
  sources: z.array(AskSource),
}).strict().refine((r) => (r.abstained ? r.sources.length === 0 : r.sources.length > 0), {
  message: "an abstention carries no sources; an answer cites at least one",
});
export type AskResult = z.infer<typeof AskResult>;

// Meeting creation and endpoint envelopes (ARCHITECTURE.md section 5).

export const MeetingFixture = z.enum(["acme-sync"]);
export type MeetingFixture = z.infer<typeof MeetingFixture>;

/**
 * Phase 3: a client-generated key that makes one submission replay-safe.
 * The client keeps the same key across retries of the same attempt; the
 * server returns the original meeting for a repeated key instead of
 * extracting and proposing a second time. A new attempt (new key, or no
 * key) is an independent meeting and is never suppressed.
 */
export const MeetingIdempotencyKey = z.string().trim().min(1).max(120);
export type MeetingIdempotencyKey = z.infer<typeof MeetingIdempotencyKey>;

export const MeetingCreateTranscript = z.object({
  zoneId: z.string().min(1),
  transcript: z.string().trim().min(1),
  /** Phase 6 (P6-B): the booking this meeting was processed from, if any. */
  bookingId: RecordId.optional(),
  idempotencyKey: MeetingIdempotencyKey.optional(),
}).strict();
export type MeetingCreateTranscript = z.infer<typeof MeetingCreateTranscript>;

export const MeetingCreateFixture = z.object({
  zoneId: z.string().min(1),
  fixture: MeetingFixture,
  /** Phase 6 (P6-B): the booking this meeting was processed from, if any. */
  bookingId: RecordId.optional(),
  idempotencyKey: MeetingIdempotencyKey.optional(),
}).strict();
export type MeetingCreateFixture = z.infer<typeof MeetingCreateFixture>;

/**
 * Named live end (V2-3B.2 durable transcripts): end the server-issued
 * logical session named by `liveEnd.sessionId` and save the server's
 * own ordered finals for it. Carries no transcript text — a client
 * copy can never be saved as the record instead. The session id is
 * also the submission key (single-winner replay exactly like a legacy
 * `live:` idempotency key). Older clients keep posting the legacy
 * transcript + sentinel/idempotency-key shape, which the server still
 * resolves through the same session checks.
 */
export const MeetingCreateLiveEnd = z.object({
  zoneId: z.string().min(1),
  liveEnd: z.object({
    sessionId: z.string().trim().min(1).max(120),
  }).strict(),
  /** Phase 6 (P6-B): the booking this meeting was processed from, if any. */
  bookingId: RecordId.optional(),
}).strict();
export type MeetingCreateLiveEnd = z.infer<typeof MeetingCreateLiveEnd>;

export const MeetingCreate = z.union([MeetingCreateTranscript, MeetingCreateFixture, MeetingCreateLiveEnd]);
export type MeetingCreate = z.infer<typeof MeetingCreate>;

/** `POST /meetings` answers with the meeting and what extraction proposed. */
export const MeetingProcessResult = z.object({
  meetingId: RecordId,
  proposedChanges: z.array(ProposedChange),
}).strict();
export type MeetingProcessResult = z.infer<typeof MeetingProcessResult>;

/** `GET /proposed-changes?status=&meetingId=` (both optional) answers with this list. */
export const ProposedChangeQuery = z.object({
  status: ChangeStatus.optional(),
  meetingId: RecordId.optional(),
}).strict();
export type ProposedChangeQuery = z.infer<typeof ProposedChangeQuery>;

export const ProposedChangeList = z.object({
  changes: z.array(ProposedChange),
}).strict();
export type ProposedChangeList = z.infer<typeof ProposedChangeList>;

/** `POST /proposed-changes/:id/approve` and `/reject` answer with this. */
export const OkResult = z.object({
  ok: z.literal(true),
}).strict();
export type OkResult = z.infer<typeof OkResult>;

// Live calls (Phase 5, ARCHITECTURE.md 12.9).

/** `POST /calls/token`: the caller's zone is verified server-side, never trusted. */
export const CallTokenRequest = z.object({
  zoneId: z.string().min(1),
}).strict();
export type CallTokenRequest = z.infer<typeof CallTokenRequest>;

/**
 * `POST /calls/token` answers with the LiveKit URL and a scoped token.
 * `sessionId` is the server-issued logical call session for the zone,
 * surfaced explicitly (V2-3B.2) instead of only inside the token's
 * metadata claim; optional so pre-3B.2 stub responses still parse.
 */
export const CallTokenResponse = z.object({
  url: z.string().min(1),
  token: z.string().min(1),
  sessionId: z.string().min(1).max(120).optional(),
}).strict();
export type CallTokenResponse = z.infer<typeof CallTokenResponse>;

// Phase 6: office life (ARCHITECTURE.md 12.10).

export const BookingStatus = z.enum(["open", "ended"]);
export type BookingStatus = z.infer<typeof BookingStatus>;

/**
 * A booked meeting (P6-B). Only meeting, customer and project rooms can be booked, one open
 * booking per zone; `zoneId: null` is a virtual call-only meeting. `title` is 1 to 120
 * characters, `agenda` 0 to 2000, `inviteeIds` 1 to 20 people. `hostId` and `inviteeIds`
 * are opaque user ids, like `ownerId`. `createdAt`/`endedAt` are ms since the epoch.
 */
export const Booking = z.object({
  id: RecordId,
  workspaceId: z.string().min(1),
  zoneId: z.string().min(1).nullable(),
  title: z.string().trim().min(1).max(BOOKING_TITLE_MAX),
  agenda: z.string().max(BOOKING_AGENDA_MAX),
  hostId: z.string().min(1),
  inviteeIds: z.array(z.string().min(1)).min(1).max(BOOKING_INVITEES_MAX),
  status: BookingStatus,
  createdAt: z.number().int().nonnegative(),
  endedAt: z.number().int().nonnegative().nullable(),
}).strict();
export type Booking = z.infer<typeof Booking>;

/** `POST /bookings` takes this; the server stamps the id, host, status and times. */
export const BookingCreate = z.object({
  zoneId: z.string().min(1).nullable(),
  title: z.string().trim().min(1).max(BOOKING_TITLE_MAX),
  agenda: z.string().max(BOOKING_AGENDA_MAX),
  inviteeIds: z.array(z.string().min(1)).min(1).max(BOOKING_INVITEES_MAX),
}).strict();
export type BookingCreate = z.infer<typeof BookingCreate>;

/** `GET /bookings?status=open` answers with this list. */
export const BookingList = z.object({
  bookings: z.array(Booking),
}).strict();
export type BookingList = z.infer<typeof BookingList>;

/** A personal note (P6-C): private to its author, never broadcast. */
export const Note = z.object({
  id: RecordId,
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
  text: z.string().trim().min(1),
  color: z.string().trim().min(1),
  done: z.boolean(),
  createdAt: z.number().int().nonnegative(),
}).strict();
export type Note = z.infer<typeof Note>;

/** `POST /notes` takes this; the server stamps the id, owner and time, `done` starts false. */
export const NoteCreate = z.object({
  text: z.string().trim().min(1),
  color: z.string().trim().min(1),
}).strict();
export type NoteCreate = z.infer<typeof NoteCreate>;

/** `PATCH /notes/:id` takes any subset of these fields. */
export const NoteUpdate = z.object({
  text: z.string().trim().min(1).optional(),
  color: z.string().trim().min(1).optional(),
  done: z.boolean().optional(),
}).strict();
export type NoteUpdate = z.infer<typeof NoteUpdate>;

/** `GET /notes` answers with this list. */
export const NoteList = z.object({
  notes: z.array(Note),
}).strict();
export type NoteList = z.infer<typeof NoteList>;

/** A company-board pin (P6-D): workspace-visible, drawn on the cork board. */
export const BoardPin = z.object({
  id: RecordId,
  workspaceId: z.string().min(1),
  authorId: z.string().min(1),
  authorName: z.string().trim().min(1),
  text: z.string().trim().min(1),
  color: z.string().trim().min(1),
  createdAt: z.number().int().nonnegative(),
}).strict();
export type BoardPin = z.infer<typeof BoardPin>;

/** `POST /board` takes this; the server stamps the id, author and time. */
export const BoardPinCreate = z.object({
  text: z.string().trim().min(1),
  color: z.string().trim().min(1),
}).strict();
export type BoardPinCreate = z.infer<typeof BoardPinCreate>;

/** `GET /board` answers with this list. */
export const BoardPinList = z.object({
  pins: z.array(BoardPin),
}).strict();
export type BoardPinList = z.infer<typeof BoardPinList>;

export const ReceiptDecision = z.enum(["approved", "rejected"]);
export type ReceiptDecision = z.infer<typeof ReceiptDecision>;

/**
 * One decided change (P6-R, USP A Phase 0): the record, its before and after, the source
 * meeting, the decision, who decided and when. `GET /receipts` composes these from the
 * existing reads (audit rows, changes, meetings, people), so they add no table.
 */
export const Receipt = z.object({
  changeId: RecordId,
  kind: ChangeType,
  recordType: AskSourceType,
  recordId: RecordId,
  recordLabel: z.string().trim().min(1),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()),
  meetingId: RecordId,
  meetingLabel: z.string().trim().min(1),
  decision: ReceiptDecision,
  deciderId: z.string().min(1),
  deciderName: z.string().trim().min(1),
  decidedAt: z.number().int().nonnegative(),
}).strict();
export type Receipt = z.infer<typeof Receipt>;

/** `GET /receipts?accountId=&projectId=&limit=` takes these, all optional. */
export const ReceiptQuery = z.object({
  accountId: RecordId.optional(),
  projectId: RecordId.optional(),
  limit: z.number().int().positive().optional(),
}).strict();
export type ReceiptQuery = z.infer<typeof ReceiptQuery>;

/** `GET /receipts` answers with this list, newest first. */
export const ReceiptList = z.object({
  receipts: z.array(Receipt),
}).strict();
export type ReceiptList = z.infer<typeof ReceiptList>;
