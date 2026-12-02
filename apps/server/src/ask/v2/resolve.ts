import type { ClarificationCandidate } from "@office/shared";

/**
 * Deterministic V2 resolution (Phase 2 slice): entity ambiguity, explicit
 * calendar intervals and intent keywords. No model call, no workspace
 * input — candidates only ever come from claims-scoped names, so hidden
 * or foreign-workspace entities can never surface.
 */

export interface NamedEntity {
  id: string;
  name: string;
}

export interface EntityNames {
  projects: NamedEntity[];
  accounts: NamedEntity[];
  people: NamedEntity[];
}

export type V2Intent =
  | "project_status"
  | "account_status"
  | "owner_lookup"
  | "history_change"
  | "why_delayed"
  | "approve_provenance"
  | "pending_vs_approved"
  | "rejected_proposal"
  | "other";

export interface ResolvedEntities {
  projectId: string | null;
  accountId: string | null;
  /** Person names matched in the question (owner filters / approvers). */
  personIds: string[];
  /** Ambiguous candidates (visible only) when the name matched several. */
  clarification: ClarificationCandidate[] | null;
}

const NAME_STOPWORDS = new Set(["corp", "inc", "ltd", "llc", "co", "gmbh", "sas", "plc", "pty"]);

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9-]+/g)
    .filter((token) => token.length >= 2 && !NAME_STOPWORDS.has(token));
}

interface Scored {
  id: string;
  name: string;
  shared: number;
  coverage: number;
}

function scoreNames(questionTokens: Set<string>, names: NamedEntity[]): Scored[] {
  const out: Scored[] = [];
  for (const entry of names) {
    const nameTokens = tokens(entry.name);
    if (nameTokens.length === 0) continue;
    const shared = nameTokens.filter((t) => questionTokens.has(t)).length;
    // A question on just the surname ("Acme") genuinely matches every
    // same-base name; shared==0 names never qualify.
    if (shared === 0) continue;
    out.push({ id: entry.id, name: entry.name, shared, coverage: shared / nameTokens.length });
  }
  out.sort((a, b) => b.shared - a.shared || b.coverage - a.coverage || a.id.localeCompare(b.id));
  return out;
}

/** A tie on shared-token count at the top is material ambiguity. */
function tied(scored: Scored[]): boolean {
  return scored.length > 1 && scored[1]!.shared === scored[0]!.shared;
}

/**
 * Resolve the intended project/account/person from visible names only.
 * A tie between equally strong project/account matches is ambiguous and
 * yields a clarification with only the tied visible candidates.
 */
export function resolveEntities(question: string, names: EntityNames): ResolvedEntities {
  const questionTokens = new Set(tokens(question));
  const projects = scoreNames(questionTokens, names.projects);
  const accounts = scoreNames(questionTokens, names.accounts);
  const people = scoreNames(questionTokens, names.people);

  const personIds = people
    .filter((p) => p.coverage === 1)
    .map((p) => p.id);

  const bestProject = projects[0];
  const bestAccount = accounts[0];

  if (bestProject || bestAccount) {
    // A question on just the shared base name ("Acme") matches several
    // equally strongly: clarify instead of guessing.
    if (tied(projects) && (!bestAccount || projects[0]!.shared >= bestAccount.shared)) {
      return ambiguous(projects.slice(0, 2), "project", personIds);
    }
    if (tied(accounts) && (!bestProject || accounts[0]!.shared >= bestProject.shared)) {
      return ambiguous(accounts.slice(0, 2), "account", personIds);
    }
    const projectWins =
      bestProject != null &&
      (bestAccount == null ||
        bestProject.shared > bestAccount.shared ||
        (bestProject.shared === bestAccount.shared && bestProject.coverage >= bestAccount.coverage));
    if (projectWins) {
      return { projectId: bestProject.id, accountId: null, personIds, clarification: null };
    }
    if (bestAccount) {
      return { projectId: null, accountId: bestAccount.id, personIds, clarification: null };
    }
    return { projectId: null, accountId: null, personIds, clarification: null };
  }
  // No visible match: never guess a hidden/foreign entity.
  return { projectId: null, accountId: null, personIds, clarification: null };
}

function ambiguous(
  tied: Scored[],
  kind: "project" | "account",
  personIds: string[],
): ResolvedEntities {
  const candidates: ClarificationCandidate[] = tied.slice(0, 10).map((t) => ({
    id: t.id,
    name: t.name,
    kind,
  }));
  return { projectId: null, accountId: null, personIds, clarification: candidates };
}

export interface ResolvedInterval {
  start: string;
  end: string;
  /** How the interval was chosen (shown to the user). */
  source: "explicit" | "calendar-week" | "calendar-month" | "rolling-week";
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Resolve relative dates to explicit calendar intervals against the
 * reference date (`asOf` or `now`). "Last week"/"last month" mean the
 * previous CALENDAR week/month — never a rolling window — and the choice
 * is surfaced in the answer. A rolling seven days only applies when the
 * question says so.
 */
export function resolveInterval(
  question: string,
  reference: string,
): ResolvedInterval | null {
  const text = question.toLowerCase();
  const ref = new Date(`${reference}T00:00:00Z`);
  if (Number.isNaN(ref.getTime())) return null;

  const explicit = /\bsince\s+(\d{4}-\d{2}-\d{2})\b/.exec(text) ?? /\bfrom\s+(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (explicit?.[1]) {
    return { start: explicit[1], end: reference, source: "explicit" };
  }
  if (/\blast\s+7\s+days\b|\brolling\b/.test(text)) {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 7);
    return { start: iso(start), end: reference, source: "rolling-week" };
  }
  if (/\blast\s+calendar\s+week\b|\blast\s+week\b/.test(text)) {
    const dayOfWeek = (ref.getUTCDay() + 6) % 7; // Monday = 0
    const thisMonday = new Date(ref);
    thisMonday.setUTCDate(ref.getUTCDate() - dayOfWeek);
    const lastMonday = new Date(thisMonday);
    lastMonday.setUTCDate(thisMonday.getUTCDate() - 7);
    const lastSunday = new Date(thisMonday);
    lastSunday.setUTCDate(thisMonday.getUTCDate() - 1);
    return { start: iso(lastMonday), end: iso(lastSunday), source: "calendar-week" };
  }
  if (/\blast\s+month\b|\bsince\s+last\s+month\b/.test(text)) {
    const firstOfMonth = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1));
    const lastMonthStart = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 1, 1));
    void firstOfMonth;
    return { start: iso(lastMonthStart), end: reference, source: "calendar-month" };
  }
  return null;
}

/** Deterministic intent from keywords; entity resolution stays separate. */
export function intentFor(question: string): V2Intent {
  const text = question.toLowerCase();
  if (/\bwho\s+approved\b|\bwho\s+signed\s+off\b|\bwho\s+was\s+the\s+approver\b|\bwho\s+decided\b/.test(text)) {
    return "approve_provenance";
  }
  if (/\brejected\b|\brejection\b/.test(text)) {
    return "rejected_proposal";
  }
  // Pending-vs-approved only when the question asks about the approved
  // value AND a pending proposal exists; the pipeline checks existence.
  if (/\bapproved\b|\bapprove\b/.test(text)) {
    return "pending_vs_approved";
  }
  if (/\bwhy\b.*\b(delay|late|blocked)\b|\bwhy\s+is\b.*\b(delayed|late|blocked)\b|\bblocked\b|\bblocker\b/.test(text)) {
    return "why_delayed";
  }
  if (/\bwho\s+owns?\b|\bowner\b|\bowned\s+by\b|\bwho\s+is\s+responsible\b/.test(text)) {
    return "owner_lookup";
  }
  if (/\bwhat\s+changed\b|\bchange\s+history\b|\bhow\s+has\b.*\bchanged\b|\bhistory\b|\bsince\s+(last|past)\b/.test(text)) {
    return "history_change";
  }
  if (/\bstatus\b|\bwhen\b|\bdeadline\b|\bdue\b/.test(text)) {
    return "project_status";
  }
  return "other";
}

export function isAnaphoricFollowUp(question: string): boolean {
  const text = question.toLowerCase();
  return /\bthat\s+(change|date|decision|approval)\b|\bwho\s+approved\s+that\b|\bthat\s+change\b|\bit\b/.test(text);
}
