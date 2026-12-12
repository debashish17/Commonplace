import type { ClarificationCandidate } from "@office/shared";

/**
 * Deterministic V2 resolution (Phase 2 slice): entity ambiguity and
 * explicit multi-entity mentions, explicit calendar intervals,
 * multi-intent detection. No model call, no workspace input —
 * candidates only ever come from claims-scoped names, so hidden or
 * foreign-workspace entities can never surface.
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

import type { V2Intent as SharedV2Intent } from "@office/shared";
export type V2Intent = SharedV2Intent;

export interface ResolvedEntities {
  /** All explicitly matched projects (1 = single, 2+ = comparison). */
  projectIds: string[];
  accountId: string | null;
  personIds: string[];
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
 * Resolve from visible names only.
 * - Explicit full-name mentions (the whole name appears in the
 *   question) resolve singly, or as a comparison when two or more
 *   appear. This distinguishes "Compare A and B" from "status of Acme".
 * - Otherwise the best shared-token match wins; ties clarify with the
 *   tied visible candidates (never hidden/foreign entities).
 */
export function resolveEntities(question: string, names: EntityNames): ResolvedEntities {
  const lower = question.toLowerCase();
  const questionTokens = new Set(tokens(question));
  const projects = scoreNames(questionTokens, names.projects);
  const accounts = scoreNames(questionTokens, names.accounts);
  const people = scoreNames(questionTokens, names.people);

  const personIds = people.filter((p) => p.coverage === 1).map((p) => p.id);

  // Explicit full-name mentions (substring of the raw question).
  // A single full name still clarifies when rivals tie it on the shared
  // base token ("Initech" names an account AND four projects; "Acme"
  // ties two accounts). Explicit full-name pairs mean a comparison.
  const explicitProjects = names.projects.filter((n) => lower.includes(n.name.toLowerCase()));
  const explicitAccounts = names.accounts.filter((n) => lower.includes(n.name.toLowerCase()));
  if (explicitProjects.length >= 2) {
    return {
      projectIds: explicitProjects.map((p) => p.id),
      accountId: null,
      personIds,
      clarification: null,
    };
  }
  const explicitSingle =
    explicitProjects.length === 1 || explicitAccounts.length === 1;
  if (explicitSingle) {
    const mine =
      explicitProjects.length === 1
        ? projects.find((p) => p.id === explicitProjects[0]!.id)
        : accounts.find((a) => a.id === explicitAccounts[0]!.id);
    const topShared = mine?.shared ?? Math.max(projects[0]?.shared ?? 0, accounts[0]?.shared ?? 0);
    const rivals = [
      ...projects.filter((p) => p.shared === topShared),
      ...accounts.filter((a) => a.shared === topShared),
    ].filter((r) => r.id !== mine?.id);
    const rivalTies = rivals.length > 0;
    if (mine && rivalTies) {
      const tiedAll = [...projects, ...accounts]
        .filter((r) => r.shared === topShared)
        .sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id));
      const kindOf = (id: string): "project" | "account" =>
        names.projects.some((p) => p.id === id) ? "project" : "account";
      const candidates: ClarificationCandidate[] = tiedAll.slice(0, 10).map((t) => ({
        id: t.id,
        name: t.name,
        kind: kindOf(t.id),
      }));
      return { projectIds: [], accountId: null, personIds, clarification: candidates };
    }
    if (explicitProjects.length === 1) {
      return {
        projectIds: [explicitProjects[0]!.id],
        accountId: explicitAccounts[0]?.id ?? null,
        personIds,
        clarification: null,
      };
    }
    return {
      projectIds: [],
      accountId: explicitAccounts[0]!.id,
      personIds,
      clarification: null,
    };
  }

  const bestProject = projects[0];
  const bestAccount = accounts[0];
  if (bestProject || bestAccount) {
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
      return { projectIds: [bestProject.id], accountId: null, personIds, clarification: null };
    }
    if (bestAccount) {
      return { projectIds: [], accountId: bestAccount.id, personIds, clarification: null };
    }
    return { projectIds: [], accountId: null, personIds, clarification: null };
  }
  return { projectIds: [], accountId: null, personIds, clarification: null };
}

function ambiguous(tied: Scored[], kind: "project" | "account", personIds: string[]): ResolvedEntities {
  const candidates: ClarificationCandidate[] = tied.slice(0, 10).map((t) => ({
    id: t.id,
    name: t.name,
    kind,
  }));
  return { projectIds: [], accountId: null, personIds, clarification: candidates };
}

export interface ResolvedInterval {
  start: string;
  end: string;
  /** How the interval was chosen (shown to the user); null for plan intervals. */
  source?: "explicit" | "calendar-week" | "calendar-month" | "rolling-week";
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Date (YYYY-MM-DD) of an instant in a timezone (defaults to UTC). */
function dateInZone(instantIso: string, timezone?: string): string {
  if (!timezone) return instantIso.slice(0, 10);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(instantIso));
    const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return instantIso.slice(0, 10);
  }
}

/**
 * Resolve relative dates to explicit calendar intervals against the
 * reference date. "Last month" = the whole previous calendar month
 * (bounded both ends); "since last month" = from the start of the
 * previous calendar month to the reference. "Last week" = previous
 * Mon–Sun. A rolling seven days only applies when the question says so.
 */
export function resolveInterval(
  question: string,
  reference: string,
  timezone?: string,
): ResolvedInterval | null {
  const text = question.toLowerCase();
  // Interpret the reference in the requested zone when given.
  const refText = dateInZone(reference, timezone);
  const ref = new Date(`${refText}T00:00:00Z`);
  if (Number.isNaN(ref.getTime())) return null;

  const explicit = /\bsince\s+(\d{4}-\d{2}-\d{2})\b/.exec(text) ?? /\bfrom\s+(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (explicit?.[1]) {
    return { start: explicit[1], end: refText, source: "explicit" };
  }
  if (/\blast\s+7\s+days\b|\brolling\b/.test(text)) {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 7);
    return { start: iso(start), end: refText, source: "rolling-week" };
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
  if (/\bsince\s+last\s+month\b|\bpast\s+month\b/.test(text)) {
    const prevStart = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 1, 1));
    return { start: iso(prevStart), end: refText, source: "calendar-month" };
  }
  if (/\blast\s+month\b/.test(text)) {
    const prevStart = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 1, 1));
    const prevEnd = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 0));
    return { start: iso(prevStart), end: iso(prevEnd), source: "calendar-month" };
  }
  return null;
}

/** Which sub-questions a single question asks (multi-intent composition). */
export function intentsFor(question: string): V2Intent[] {
  const text = question.toLowerCase();
  const intents: V2Intent[] = [];
  const add = (intent: V2Intent): void => {
    if (!intents.includes(intent)) intents.push(intent);
  };
  if (/compare|versus|\bvs\.?\b|difference\s+between|\bdiffer\b|\bdifferences\b/.test(text)) add("comparison");
  if (/\bhow\s+many\b|\bcounts?\b|\bnumber\s+of\b/.test(text)) add("count");
  if (/\bwho\s+approved\b|\bwho\s+signed\s+off\b|\bwho\s+was\s+the\s+approver\b|\bwho\s+decided\b/.test(text)) add("approve_provenance");
  if (/\bapproved\b|\bapprove\b/.test(text)) add("pending_vs_approved");
  if (/\brejected\b|\brejection\b/.test(text)) add("rejected_proposal");
  if (/\bwhy\b.*\b(delay|late|blocked)\b|\bwhy\s+is\b.*\b(delayed|late|blocked)\b|\bwhich\s+projects\s+are\s+blocked\b|\bwhat('s|\s+is)\s+blocked\b|\b(holding up|holds up|holding|preventing|prevented|stuck|held up|blocking|blocked)\b/.test(text)) add("why_delayed");
  if (/\bwho\s+owns?\b|\bowners?\b|\bowned\s+by\b|\bwho\s+is\s+responsible\b|\bhandling\b|\bassigned\b|\bresponsible for\b|\bworking on\b|\btaking care\b/.test(text)) add("owner_lookup");
  if (/\bwhat\s+changed\b|\b(?:recent|latest|last)\s+changes?\b|\bchange\s+history\b|\bhow\s+has\b.*\bchanged\b|\bhistory\b|\bsince\s+(last|past)\b/.test(text)) add("history_change");
  if (/\bstatus\b|\bwhen\b|\bdeadline\b|\bdue\b|\bmile[a-z]*stone\b|go-live|go live/.test(text)) add("project_status");
  if (intents.length === 0) add("other");
  return intents;
}

/** Primary intent for routing (first matching, in priority order). */
export function intentFor(question: string): V2Intent {
  return intentsFor(question)[0] ?? "other";
}

export function isAnaphoricFollowUp(question: string): boolean {
  const text = question.toLowerCase();
  return /\bthat\s+(change|date|decision|approval)\b|\bwho\s+approved\s+that\b|\bthat\s+change\b|\bit\b|\bthem\b/.test(text);
}
