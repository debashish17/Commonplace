import {
  AskPlan,
  AskV2Request,
  AskV2Response,
  type AskV2Response as AskV2ResponseData,
  type AuthClaims,
  type EvidenceClaim,
  type EvidenceRef,
  type Project,
  type ProposedChange,
  type V2Assertion,
} from "@office/shared";
import type { AuditRow, Repo } from "../../db/repo.js";
import type { LlmClient } from "../../llm/types.js";
import type { MemoryDocument } from "../../memory/documents.js";
import { coverageFor, valueAsOf } from "../../memory/history.js";
import type { MemoryStore } from "../../memory/store.js";
import { intentsFor, isAnaphoricFollowUp, resolveEntities, resolveInterval } from "./resolve.js";
import type { ResolvedInterval, V2Intent } from "./resolve.js";
import { claim, composeAnswer, validateClaims, type CollectedEvidence, type StructuredFacts } from "./ground.js";
import { readContext, writeContext } from "./context.js";
import { resolvePlan } from "./plan.js";
import { parseAssertions, verifyAssertion } from "./assertions.js";
import { createAskDeadline, type AskDeadline } from "./deadline.js";

/** Deterministic rendering for an accepted assertion. */
function assertionText(a: V2Assertion, facts: StructuredFacts): string {
  switch (a.kind) {
    case "date": {
      const milestone = facts.milestones.get(a.subjectId);
      const project = milestone ? facts.projectName.get(milestone.projectId) : undefined;
      const base = `${project ?? "Project"} ${milestone?.name ?? "milestone"}`;
      return a.negated ? `${base} is not ${a.value}` : `${base} is ${a.value}`;
    }
    case "count": {
      const project = facts.projectName.get(a.subjectId) ?? "Project";
      const noun = a.value === 1 ? "task" : "tasks";
      return a.negated
        ? `${project} does not have ${a.value} open ${noun}.`
        : `${project} has ${a.value} open ${noun}.`;
    }
    case "owner": {
      const title = facts.taskTitle.get(a.subjectId) ?? "a task";
      const ownerName = facts.personName.get(a.ownerId) ?? a.ownerId;
      return a.negated
        ? `"${title}" is not owned by ${ownerName}`
        : `"${title}" is owned by ${ownerName}`;
    }
    case "approvedChange": {
      const milestone = facts.milestones.get(a.subjectId);
      const name = milestone?.name ?? "milestone";
      return `${name} changed: ${a.before} became ${a.after}`;
    }
    case "statement": {
      const title = [...facts.linkedMeetings].includes(a.subjectId) ? a.excerpt : "";
      return `Meeting statement: ${title}`;
    }
    default:
      return "";
  }
}

/**
 * One authorised evidence item as retrieved, before any claim building
 * or answer rendering. Content-free by construction: identifiers and
 * provenance only, never labels, record values or excerpts, so an
 * observer can log/measure it without leaking workspace content.
 */
export interface RetrievedEvidenceItem {
  /** 1-based position in retrieval (collection) order. */
  rank: number;
  sourceType: EvidenceRef["sourceType"];
  sourceId: string;
  revision: number;
  authority: EvidenceRef["authority"];
}

export interface RetrievedEvidenceEvent {
  /** Deduped by sourceType+sourceId, first occurrence wins, rank order. */
  evidence: RetrievedEvidenceItem[];
}

export interface AskV2Input {
  repo: Repo;
  /** Evidence store for transcript statements; optional (structured-only mode). */
  store?: MemoryStore;
  claims: AuthClaims;
  question: string;
  asOf?: string;
  timezone?: string;
  priorTurns?: string[];
  /** Injected for tests (freeze clock); defaults to now. */
  now?: number;
  llm?: LlmClient;
  /**
   * Total deadline (ms) shared across the planning and answer model
   * stages. Defaults to V2_REQUEST_TIMEOUT_MS (30s); tests inject small
   * values. Production callers leave this unset — no env plumbing.
   */
  requestTimeoutMs?: number;
  /**
   * Optional retrieval observer (evaluation/measurement only). Called
   * once with the authorised evidence retrieved for this request,
   * before claim building and answer rendering — never with final
   * citations, which a later stage may drop or add. Not called when
   * the request abstains/clarifies before retrieval runs. Observer
   * errors are swallowed: instrumentation must never change an answer.
   */
  onRetrievedEvidence?: (event: RetrievedEvidenceEvent) => void;
}

/**
 * Intent-aware ranking of retrieved evidence (stable within a tier).
 *
 * Identity evidence (project, then milestone; account only for
 * account-status questions) always leads — it is few and grounds
 * every claim. Next comes the content the
 * requested intents actually ask about: authority-matched changes
 * (approved for history/provenance, rejected for rejected proposals,
 * pending for pending-vs-approved), statement meetings for
 * history/why questions, and blocked tasks for why questions. Open
 * tasks for owner/count questions follow, so in multi-intent
 * questions the scarce change/statement evidence is not crowded out
 * of the top ranks by enumerable tasks. Everything else keeps its
 * retrieval order. Ranking reorders only the evidence list handed to
 * grounding/rendering — claim building reads the loaded targets, so
 * no fact becomes citable or uncitable because of its rank.
 */
export function rankCollectedEvidence(
  collected: CollectedEvidence[],
  intents: readonly V2Intent[],
  taskFlags: ReadonlyMap<string, { open: boolean; blocked: boolean }>,
): CollectedEvidence[] {
  const has = (...wanted: V2Intent[]): boolean => intents.some((i) => wanted.includes(i));
  const tier = (item: CollectedEvidence): number => {
    const { sourceType, sourceId, authority } = item.ref;
    if (sourceType === "project") return 0;
    // An account leads only when the question is about the account;
    // an incidental account match must not crowd out project evidence.
    if (sourceType === "account") return has("account_status") ? 0 : 4;
    if (sourceType === "milestone") return 1;
    if (sourceType === "change") {
      if (has("rejected_proposal") && authority === "rejected") return 2;
      if (has("history_change", "approve_provenance") && authority === "approved") return 2;
      if (has("pending_vs_approved") && authority === "pending") return 2;
      return 5;
    }
    if (sourceType === "meeting") {
      return has("why_delayed", "history_change", "approve_provenance") ? 2 : 7;
    }
    if (sourceType === "task") {
      const flags = taskFlags.get(sourceId);
      if (has("why_delayed") && flags?.blocked) return 2;
      if (has("owner_lookup", "count") && flags?.open) return 3;
      return 6;
    }
    return 7;
  };
  return collected
    .map((item, index) => ({ item, index, tier: tier(item) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((d) => d.item);
}

/**
 * Freshness ordering for linked meeting statements on current blocker
 * questions. Within each relevance tier (content-query hits before
 * project-name fallback hits), meetings are ordered newest first by
 * their latest chunk occurrence, and chunks round-robin across meetings
 * so the first statement of every distinct recent meeting surfaces
 * before any meeting's second chunk. Tier order and within-meeting
 * chunk order are preserved; only the cross-meeting order changes.
 * The caller skips this for explicit historical questions, which keep
 * admission order.
 */
export function orderRecentStatementDocs(
  docs: readonly MemoryDocument[],
  tierOf: (doc: MemoryDocument) => number,
): MemoryDocument[] {
  const tiers = [...new Set(docs.map(tierOf))].sort((a, b) => a - b);
  const out: MemoryDocument[] = [];
  for (const tier of tiers) {
    const groups = new Map<string, { docs: MemoryDocument[]; freshest: number; firstIndex: number }>();
    docs.forEach((doc, index) => {
      if (tierOf(doc) !== tier) return;
      const group = groups.get(doc.sourceId) ?? { docs: [], freshest: -Infinity, firstIndex: index };
      group.docs.push(doc);
      if (doc.occurredAt !== null && doc.occurredAt > group.freshest) group.freshest = doc.occurredAt;
      groups.set(doc.sourceId, group);
    });
    const ordered = [...groups.values()].sort((a, b) =>
      a.freshest !== b.freshest ? (b.freshest > a.freshest ? 1 : -1) : a.firstIndex - b.firstIndex);
    let progressed = true;
    let round = 0;
    while (progressed) {
      progressed = false;
      for (const group of ordered) {
        const doc = group.docs[round];
        if (doc) {
          out.push(doc);
          progressed = true;
        }
      }
      round += 1;
    }
  }
  return out;
}

/** Emit the content-free ranked retrieval snapshot to the optional observer. */
function emitRetrievedEvidence(
  input: AskV2Input,
  collected: CollectedEvidence[],
): void {
  const observer = input.onRetrievedEvidence;
  if (!observer) return;
  const seen = new Set<string>();
  const evidence: RetrievedEvidenceItem[] = [];
  for (const c of collected) {
    const key = `${c.ref.sourceType}:${c.ref.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    evidence.push({
      rank: evidence.length + 1,
      sourceType: c.ref.sourceType,
      sourceId: c.ref.sourceId,
      revision: c.ref.revision,
      authority: c.ref.authority,
    });
  }
  try {
    observer({ evidence });
  } catch {
    // Measurement must never alter product behaviour.
  }
}

const ABSTAIN_TEXT = "I don't have a record of that.";

/** Topics the workspace records never cover: abstain instead of answering. */
const EXCLUDED_TOPICS = [
  "ceo", "cto", "cfo", "cio", "coo", "founder", "headquarters",
  "revenue", "profit", "stock", "shares", "salary", "salaries",
  "lawsuit", "private note",
];
function hasExcludedTopic(question: string): boolean {
  const words = new Set(question.toLowerCase().split(/[^a-z0-9-]+/g));
  return EXCLUDED_TOPICS.some((topic) => words.has(topic) || question.toLowerCase().includes(topic));
}

function abstain(answer = ABSTAIN_TEXT): AskV2ResponseData {
  return AskV2Response.parse({ kind: "abstained", answer });
}

function ref(
  partial: Pick<EvidenceRef, "sourceType" | "sourceId" | "revision" | "authority" | "label"> &
    Partial<EvidenceRef>,
): EvidenceRef {
  return { ...partial };
}

function personName(people: { id: string; name: string }[], id: string | null | undefined): string | null {
  if (!id) return null;
  return people.find((p) => p.id === id)?.name ?? id;
}

function extractAsOfDate(question: string): string | null {
  const m = /(?:as of|on)\s+(\d{4}-\d{2}-\d{2})/i.exec(question);
  return m ? m[1]! : null;
}

function collect(
  list: CollectedEvidence[],
  r: EvidenceRef,
  values: string,
): void {
  list.push({ ref: r, values });
}

/** Shared per-request model state: a stage that times out marks the model unavailable for the rest of the request. */
interface ModelCallState {
  timedOut: boolean;
}

/**
 * Race a model call against its stage signal so a client that ignores
 * the AbortSignal still cannot stall the request past the deadline.
 * The stage timer is the single clock: when it fires, signal-aware
 * clients abort AND this race rejects at the same moment.
 */
async function raceStageDeadline(
  call: Promise<unknown>,
  signal: AbortSignal,
): Promise<unknown> {
  const aborted = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("ask model stage deadline exceeded"));
      return;
    }
    signal.addEventListener(
      "abort",
      () => reject(new Error("ask model stage deadline exceeded")),
      { once: true },
    );
  });
  return Promise.race([call, aborted]);
}

async function callValidated<T>(
  call: (signal: AbortSignal) => Promise<unknown>,
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  deadline: AskDeadline,
  state: ModelCallState,
): Promise<T | null> {
  const stage = deadline.beginStage();
  if (!stage) {
    state.timedOut = true;
    return null;
  }
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (stage.signal.aborted || stage.remainingMs() <= 0) {
        state.timedOut = true;
        return null;
      }
      let raw: unknown;
      try {
        raw = await raceStageDeadline(call(stage.signal), stage.signal);
      } catch {
        if (stage.signal.aborted) state.timedOut = true;
        return null;
      }
      const parsed = schema.safeParse(raw);
      if (parsed.success && parsed.data !== undefined) return parsed.data;
      // Invalid output: retry once, but only within this same stage
      // deadline — the loop head re-checks before any second dispatch.
    }
    return null;
  } finally {
    stage.dispose();
  }
}

export async function askV2Question(input: AskV2Input): Promise<AskV2ResponseData> {
  const parsed = AskV2Request.safeParse({
    question: input.question,
    asOf: input.asOf,
    timezone: input.timezone,
    priorTurns: input.priorTurns,
  });
  const now = input.now ?? Date.now();
  const reference = input.asOf ?? new Date(now).toISOString().slice(0, 10);
  if (!parsed.success) {
    return abstain(ABSTAIN_TEXT);
  }
  const question = parsed.data.question;
  // One deadline across planning + answer stages (default 30s). A stage
  // that times out marks the model unavailable so no redundant second
  // stage burns another timeout; deterministic claims answer instead.
  const deadline = createAskDeadline(input.requestTimeoutMs);
  const modelState: ModelCallState = { timedOut: false };
  if (hasExcludedTopic(question)) {
    return abstain();
  }
  const claims = input.claims;
  const repo = input.repo;
  const llm = input.llm;
  if (repo.captureInitialMilestones) {
    try {
      await repo.captureInitialMilestones(claims);
    } catch {
      // capture is best-effort; history still serves audit fallback
    }
  }

  // --- Deterministic resolution over visible names only. ---
  const [projects, accounts, people] = await Promise.all([
    repo.projects(claims),
    repo.accounts(claims),
    repo.people(claims),
  ]);
  const names = {
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
    people: people.map((p) => ({ id: p.id, name: p.name })),
  };
  let entities = resolveEntities(question, names);
  if (entities.clarification) {
    return AskV2Response.parse({
      kind: "clarification",
      question: "Which one do you mean?",
      candidates: entities.clarification,
    });
  }
  // Follow-up references: a bare "it"/"that" reuses the stored entity refs
  // (still re-read through the repo below, never the prior prose).
  const priorTurns = parsed.data.priorTurns ?? [];
  const ctx = readContext(claims.userId, claims.workspaceId, now);
  const anaphoric = isAnaphoricFollowUp(question);
  let usedFollowUpContext = false;
  if (
    entities.projectIds.length === 0 && entities.accountId === null &&
    priorTurns.length > 0 && ctx && (anaphoric || /\bwho\b.*\bowns\b/i.test(question))
  ) {
    usedFollowUpContext = true;
    entities = {
      projectIds: ctx.projectId ? [ctx.projectId] : [],
      accountId: ctx.accountId,
      personIds: entities.personIds,
      clarification: null,
    };
  }

  // --- Validated, bounded model plan EXECUTION. The plan was parsed
  // through AskPlan and now maps to real work: intents and operations
  // union with the deterministic ones (never replacing them), the model
  // interval is adopted only when deterministic resolution found none,
  // and entity hints are dropped (resolution is always deterministic,
  // claims-scoped — the model never chooses workspace/entities).
  const intents = intentsFor(question);
  const interval = resolveInterval(question, reference, parsed.data.timezone);
  let planInterval: { start: string; end: string } | null = null;
  // Executed operations: the claim sections below run only when their
  // operation is in the union; plan.limit caps rendered claims.
  const INTENT_OPS: Record<string, string> = {
    project_status: "structured_current",
    account_status: "structured_current",
    owner_lookup: "structured_current",
    count: "structured_current",
    comparison: "structured_current",
    history_change: "structured_history",
    approve_provenance: "structured_history",
    pending_vs_approved: "structured_history",
    rejected_proposal: "structured_history",
    why_delayed: "fts_transcript",
    other: "structured_current",
  };
  const activeOps = new Set<string>(intents.map((it) => INTENT_OPS[it] ?? "structured_current"));
  let planLimit = 50;
  let planSearchQueries: string[] = [];
  // Unambiguous structured follow-up: the stored context resolved the
  // referent to exactly one project/account and deterministic intent
  // detection covers the question. Planning and the answer stage would
  // only re-derive what the grounded claims below already render, so
  // skip both model calls (555c009 follow-ups answered in zero calls).
  // Anything else ("other", unresolved referent, explicit entities)
  // keeps the model path.
  const STRUCTURED_FOLLOWUP_INTENTS = new Set<V2Intent>([
    "project_status", "account_status", "owner_lookup", "count", "comparison",
    "history_change", "pending_vs_approved", "rejected_proposal", "why_delayed",
    "approve_provenance",
  ]);
  const skipModelFollowUp =
    usedFollowUpContext &&
    (entities.projectIds.length > 0 || entities.accountId !== null) &&
    intents.length > 0 &&
    intents.every((intent) => STRUCTURED_FOLLOWUP_INTENTS.has(intent));
  if (llm?.plan && !skipModelFollowUp && !modelState.timedOut) {
    const plan = await callValidated(
      (signal) => llm.plan!({ question, priorTurns: parsed.data.priorTurns, timezone: parsed.data.timezone, asOf: parsed.data.asOf, signal }),
      AskPlan,
      deadline,
      modelState,
    );
    if (plan) {
      const resolved = resolvePlan(plan);
      for (const intent of resolved.intents) {
        if (!intents.includes(intent)) intents.push(intent);
      }
      for (const op of resolved.operations) activeOps.add(op);
      planInterval = resolved.interval;
      planLimit = Math.max(1, Math.min(50, resolved.limit));
      planSearchQueries = resolved.searchQueries;
    }
  }
  const effectiveInterval: { start: string; end: string } | null =
    interval ?? planInterval;
  // Explicit past-state intent comes from the question text ("as of 2026-10-12", "on 2026-10-12").
  // input.asOf is the query reference clock for relative intervals ("last month") and is not
  // implicitly a historical request — this keeps "What is the go-live now?" with a reference
  // clock from being misread as "what was it on that clock date".
  // If the caller supplies asOf without a phrase but the question is past-tense ("what was…"),
  // treat that as an explicit historical request as well.
  const explicitAsOf = extractAsOfDate(question);
  const rawAsOf = explicitAsOf ?? (input.asOf && /\bwas\b|\bwere\b|\bhad\b/i.test(question) ? input.asOf : null);
  let asOfDate: string | null = null;
  let asOfTs: number | null = null;
  if (rawAsOf) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawAsOf) || Number.isNaN(Date.parse(rawAsOf + 'T00:00:00Z'))) {
      return abstain();
    }
    asOfDate = rawAsOf;
    asOfTs = Date.parse(asOfDate + 'T00:00:00Z');
  }

  // --- Follow-up: "who approved that change?" via stored change refs.
  // Semantics: the referenced change is the most recent approved/rejected change from the
  // previous answer's claims (ctx.changeIds derived from outputClaims, not raw collected).
  // If multiple changes share the same latest timestamp (true ambiguity), all are reported
  // rather than silently picking the last array item.
  if (intents.includes("approve_provenance") && priorTurns.length > 0) {
    const allIds = ctx?.changeIds ?? [];
    if (allIds.length === 0) {
      return abstain("I don't have the earlier change in this session — ask after a change question so I can track it.");
    }
    const auditsAll = await repo.audit(claims);
    // Resolve each stored id to its change and audit row
    const candidates: Array<{ change: ProposedChange; audit: AuditRow | undefined }> = [];
    for (const id of allIds) {
      const ch = await repo.change(claims, id);
      if (!ch || ch.status === "pending") continue;
      const row = auditsAll.find((a) => a.changeId === ch.id);
      candidates.push({ change: ch, audit: row });
    }
    if (candidates.length === 0) {
      return abstain("That change has no approval record in your workspace.");
    }
    // Most recent by audit timestamp
    candidates.sort((a, b) => (b.audit?.ts ?? 0) - (a.audit?.ts ?? 0) || (b.change.id < a.change.id ? 1 : -1));
    const latestTs = candidates[0]?.audit?.ts ?? 0;
    const tied = candidates.filter((c) => (c.audit?.ts ?? 0) === latestTs);
    // If multiple tied at same ts, report all rather than silently picking one
    const toReport = tied.length > 1 ? tied : [candidates[0]!];
    const collected: CollectedEvidence[] = [];
    const claimsForFollowUp: EvidenceClaim[] = [];
    for (const { change, audit } of toReport) {
      const approver = audit ? personName(people, audit.actorId) : null;
      const actorId = audit?.actorId ?? null;
      const before = String((change.before as { targetDate?: unknown } | null)?.targetDate ?? "");
      const after = String((change.after as { targetDate?: unknown })?.targetDate ?? "");
      const evidence: EvidenceRef[] = [
        ref({
          sourceType: "change",
          sourceId: change.id,
          revision: audit?.revision ?? 2,
          authority: change.status === "rejected" ? "rejected" : "approved",
          label: `Change ${change.id}`,
          approverName: approver ?? undefined,
        }),
      ];
      for (const r of evidence) collected.push({ ref: r, values: `change ${change.id} ${approver ?? ""} ${actorId ?? ""} ${before} ${after}` });
      const text = change.status === "rejected"
        ? `rejected: proposal ${before} to ${after} was rejected`
        : `approved by ${approver ?? actorId ?? "unknown"}`;
      claimsForFollowUp.push(claim(text, evidence));
    }
    const claimsOut = validateClaims(claimsForFollowUp, collected);
    emitRetrievedEvidence(input, collected);
    // Deterministic provenance from stored change refs: no answer-stage
    // model call (its assertions could only be ignored without facts).
    return finishAskV2({ claimsOut, collected, kind: "answer", input, question, llm, deadline, modelState, skipModelAnswer: true });
  }

  // --- Retrieval (bounded, claims-scoped). ---
  const collected: CollectedEvidence[] = [];
  interface TargetData {
    project: Project | null;
    milestones: Awaited<ReturnType<Repo["milestones"]>>;
    tasks: Awaited<ReturnType<Repo["tasks"]>>;
    changes: ProposedChange[];
    audits: AuditRow[];
  }
  const targets = new Map<string, TargetData>();
  async function loadTarget(projectId: string): Promise<TargetData> {
    let t = targets.get(projectId);
    if (t) return t;
    const project = await repo.project(claims, projectId);
    const [milestones, tasks] = project
      ? await Promise.all([repo.milestones(claims, projectId), repo.tasks(claims, { projectId })])
      : [[], []];
    const milestoneIds = new Set(milestones.map((m) => m.id));
    const changes = project
      ? (await repo.changes(claims)).filter((c) => c.targetId !== null && milestoneIds.has(c.targetId))
      : [];
    const audits = project ? await repo.audit(claims) : [];
    t = { project, milestones, tasks, changes, audits };
    targets.set(projectId, t);
    if (project) {
      collect(collected,
        ref({ sourceType: "project", sourceId: project.id, revision: 1, authority: "current", label: project.name }),
        project.name);
    }
    for (const m of milestones) {
      collect(collected,
        ref({ sourceType: "milestone", sourceId: m.id, revision: 1, authority: "current", label: m.name }),
        `${m.name} ${m.targetDate} ${m.status}`);
    }
    for (const task of tasks) {
      const ownerName = personName(people, task.ownerId) ?? "";
      collect(collected,
        ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title }),
        `${task.title} ${task.ownerId ?? ""} ${ownerName} ${task.dueDate ?? ""} ${task.status} ${task.blockedReason ?? ""}`);
    }
    // Change evidence with actual before/after values (proposals carry
    // before/after too, but only linked audit rows are "approved" history).
    for (const change of changes) {
      const row = audits.find((a) => a.changeId === change.id);
      const authority = change.status === "approved" ? "approved" : change.status === "rejected" ? "rejected" : "pending";
      const tgt = (v: unknown): string =>
        v !== null && typeof v === "object" && "targetDate" in v
          ? String((v as { targetDate: unknown }).targetDate ?? "")
          : "";
      const before = tgt(row?.before) || tgt(change.before);
      const after = tgt(row?.after) || tgt(change.after);
      const approverName = row ? personName(people, row.actorId) ?? "" : "";
      collect(collected,
        ref({
          sourceType: "change", sourceId: change.id, revision: row?.revision ?? 2, authority,
          label: `Change ${change.id}`,
          approverName: approverName || undefined,
        }),
        `${change.id} ${before} ${after} ${row?.actorId ?? change.id} ${approverName}`);
      if (change.sourceMeetingId) {
        const meeting = await repo.meeting(claims, change.sourceMeetingId);
        if (meeting) {
          collect(collected,
            ref({ sourceType: "meeting", sourceId: meeting.id, revision: 1, authority: "statement", label: meeting.summary.slice(0, 80) }),
            meeting.summary);
        }
      }
    }
    return t;
  }

  // Explicit comparison of two projects (or a single one).
  const projectsToRead = entities.projectIds;
  for (const pid of projectsToRead) {
    await loadTarget(pid);
  }
  const account = entities.accountId ? await repo.account(claims, entities.accountId) : null;
  if (account) {
    collect(collected,
      ref({ sourceType: "account", sourceId: account.id, revision: 1, authority: "current", label: account.name }),
      `${account.name} ${account.dealStage}`);
  }
  // Workspace-wide blocked scan for "which projects are blocked".
  const blockedScan: TargetData[] = [];
  if (intents.includes("why_delayed") && projectsToRead.length === 0 && entities.accountId === null) {
    for (const p of projects) {
      const t = await loadTarget(p.id);
      if (t.tasks.some((task) => (task.blockedReason ?? "").length > 0)) blockedScan.push(t);
    }
  }
  // Transcript statements for "why": fetched per requested project via explicit links,
  // not a workspace-wide dump. Structured blockedReason carries the primary fact;
  // linked meeting statements complement it (including meeting-only paraphrases).
  let statementDocs: MemoryDocument[] = [];
  const meetingToProjects = new Map<string, Set<string>>();
  if (intents.includes("why_delayed") && input.store) {
    try {
      const baseQueries = ["blocked"];
      // Entity identity is enforced by explicit links below. Do not require its
      // name to occur in transcript prose as well: Postgres FTS ANDs these terms.
      const entityTerms = new Set(projectsToRead.flatMap((id) =>
        (targets.get(id)?.project?.name ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [],
      ));
      const expanded = [...new Set(planSearchQueries.map((query) =>
        query.split(/\s+/).filter((term) =>
          !entityTerms.has(term.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")),
        ).join(" ").trim(),
      ).filter(Boolean))].slice(0, 3);
      // Generated phrases are unreliable under all-term FTS (Postgres
      // plainto_tsquery ANDs every term): a phrase bundling synonyms
      // ("held up stuck") matches no single statement even when each word
      // alone would. Decompose phrases into bounded single-term queries so
      // each term can match on its own; explicit links below still scope
      // every hit to a requested project.
      const expandedTerms = [...new Set(expanded.flatMap((q) =>
        q.toLowerCase().split(/[^\p{L}\p{N}-]+/gu),
      ).filter((t) => t.length >= 3))].slice(0, 12);
      // Per-project name terms as single-term queries: a linked statement
      // commonly names its project even when "blocked" and every generated
      // term miss it (including when the plan omits searchQueries). The
      // explicit-link filter below remains the scope gate for these hits;
      // a name term alone never attributes evidence.
      const projectTerms = [...new Set(projectsToRead.flatMap((id) =>
        (targets.get(id)?.project?.name ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [],
      ).filter((t) => t.length >= 3))].slice(0, 12);
      const queries = [...new Set([...baseQueries, ...expanded, ...expandedTerms, ...projectTerms])].slice(0, 24);
      const contentQueries = new Set([...baseQueries, ...expanded, ...expandedTerms]);
      // Collect per requested project (bounded per project) so one
      // project's hits cannot starve another project's evidence.
      const buckets = new Map<string, MemoryDocument[]>(projectsToRead.map((id) => [id, [] as MemoryDocument[]]));
      const bucketSeen = new Map<string, Set<string>>(projectsToRead.map((id) => [id, new Set<string>()]));
      // Admission tier per bucketed doc: 0 = content query, 1 = project-name fallback.
      const bucketTier = new Map<string, number>();
      const matchedByMeeting = new Map<string, string[]>();
      for (const q of queries) {
        if (buckets.size === 0) break;
        try {
          const docs = await input.store.searchFts!(claims, q, 30);
          for (const doc of docs) {
            if (doc.sourceType !== "meeting") continue;
            // A project-name hit establishes identity, not relevance to a
            // blocker question. Keep this fallback lexical and explicit;
            // ordinary linked updates must not erase missing-evidence notes.
            if (!contentQueries.has(q) && !/\b(blocked|blocking|blocker|blockers|delay|delayed|delays|stuck|waiting|awaiting|pending|bottleneck|held up|holding up)\b/i.test(doc.text)) continue;
            let matched = matchedByMeeting.get(doc.sourceId);
            if (!matched) {
              const links = await input.store.linksForMeeting(claims, doc.sourceId);
              matched = [...new Set(links.map((l) => l.entityId).filter((id) => buckets.has(id)))];
              matchedByMeeting.set(doc.sourceId, matched);
            }
            if (matched.length === 0) continue;
            for (const pid of matched) {
              const bucket = buckets.get(pid)!;
              const seen = bucketSeen.get(pid)!;
              // Retain the first ranked source and its exact citation per project.
              // The dedup key also strips a leading speaker prefix: the
              // summary chunk repeats line 1 with its "Name:" prefix while
              // transcript chunks strip it, and that repeated chunk must
              // not crowd out other meetings' statements.
              const statement = doc.text.trim().replace(/\s+/g, " ");
              const dedupKey = statement.replace(/^[A-Za-z][A-Za-z .()-]{0,40}:\s+/, "");
              if (seen.has(dedupKey) || bucket.length >= 10) continue;
              seen.add(dedupKey);
              bucket.push(doc);
              bucketTier.set(`${pid}|${doc.id}`, contentQueries.has(q) ? 0 : 1);
              const owners = meetingToProjects.get(doc.sourceId) ?? new Set<string>();
              owners.add(pid);
              meetingToProjects.set(doc.sourceId, owners);
            }
          }
        } catch {
          // per-query FTS failure falls back to remaining queries
          continue;
        }
      }
      // Current questions (no as-of date, no resolved interval): newest
      // distinct meetings first within each relevance tier, per project,
      // so repeated older chunks cannot crowd recent statements out of
      // the rendered claims. Explicit historical questions keep the
      // admission order above.
      if (!asOfDate && !effectiveInterval) {
        for (const pid of projectsToRead) {
          const bucket = buckets.get(pid);
          if (bucket && bucket.length > 1) {
            buckets.set(pid, orderRecentStatementDocs(bucket, (d) => bucketTier.get(`${pid}|${d.id}`) ?? 0));
          }
        }
      }
      if (projectsToRead.length > 0) {
        // Round-robin across per-project buckets (bounded 30 total).
        const kept: MemoryDocument[] = [];
        const keptIds = new Set<string>();
        let progressed = true;
        while (kept.length < 30 && progressed) {
          progressed = false;
          for (const pid of projectsToRead) {
            const next = (buckets.get(pid) ?? []).find((d) => !keptIds.has(d.id));
            if (!next) continue;
            keptIds.add(next.id);
            kept.push(next);
            progressed = true;
            if (kept.length >= 30) break;
          }
        }
        statementDocs = kept;
      }
    } catch {
      statementDocs = [];
      meetingToProjects.clear();
    }
    for (const d of statementDocs) {
      const excerpt = d.text;
      collect(collected,
        ref({
          sourceType: "meeting", sourceId: d.sourceId, revision: d.revision, authority: "statement",
          label: excerpt.slice(0, 80), excerpt,
          startOffset: d.startOffset, endOffset: d.startOffset + excerpt.length,
        }),
        d.text);
    }
  }

  const primaryTarget = projectsToRead[0] ? targets.get(projectsToRead[0])! : null;
  // Historical projection without mutating repository-owned records.
  // Snapshots provide bounded coverage; when absent we fall back to audit-only
  // field history and explicitly label it as such (no fabricated initial capture).
  type HistoricalState = {
    date: string;
    evidence: EvidenceRef;
    provenance: "audit" | "snapshot";
  } | null;
  const historicalByMilestone = new Map<string, HistoricalState>();
  let snapshotsAvailable = false;
  let snapshotsForHistory: import("../../memory/history.js").Snapshot[] = [];
  if (asOfTs !== null && asOfDate) {
    try {
      snapshotsForHistory = (await repo.snapshots?.(claims)) ?? [];
      snapshotsAvailable = snapshotsForHistory.length > 0;
    } catch {
      snapshotsForHistory = [];
    }
    for (const t of targets.values()) {
      for (const m of t.milestones) {
        const histValue = valueAsOf(t.audits, m.id, asOfTs, snapshotsForHistory, claims);
        if (histValue && typeof histValue === "object" && "targetDate" in (histValue as Record<string, unknown>)) {
          const date = String((histValue as { targetDate: unknown }).targetDate);
          // Supporting approved audit that actually establishes targetDate at the requested time
          // (table/row/workspace checked, and after.targetDate must equal the projected date).
          const supporting = [...t.audits]
            .filter((a) =>
              a.rowId === m.id &&
              a.table === "milestones" &&
              a.workspaceId === claims.workspaceId &&
              a.action === "approve" &&
              a.changeId !== null &&
              a.ts <= asOfTs &&
              (a.after as { targetDate?: unknown } | null)?.targetDate === date,
            )
            .sort((a, b) => b.ts - a.ts || (b.id < a.id ? 1 : -1))[0];
          let evidence: EvidenceRef;
          let provenance: "audit" | "snapshot" = "audit";
          if (supporting) {
            evidence = ref({
              sourceType: "change",
              sourceId: supporting.changeId as string,
              revision: supporting.revision ?? 2,
              authority: "approved",
              label: `Change ${supporting.changeId}`,
              approverName: personName(people, supporting.actorId) ?? undefined,
            });
          } else {
            // Snapshot-only provenance (e.g., initial capture with no prior audit)
            const snap = [...snapshotsForHistory]
              .filter((s) => s.rowId === m.id && s.ts <= asOfTs)
              .sort((a, b) => b.ts - a.ts || (b.id < a.id ? 1 : -1))[0];
            if (snap) {
              evidence = ref({
                sourceType: "milestone",
                sourceId: m.id,
                revision: snap.revision,
                authority: "current",
                label: m.name,
              });
              provenance = "snapshot";
            } else {
              // Audit-only field-history fallback: cite the current milestone but the date
              // comes from replayed patches, not a full snapshot. Keep authority current
              // but note fallback in coverage (see below).
              evidence = ref({
                sourceType: "milestone",
                sourceId: m.id,
                revision: 1,
                authority: "current",
                label: m.name,
              });
            }
          }
          historicalByMilestone.set(m.id, { date, evidence, provenance });
        } else {
          historicalByMilestone.set(m.id, null);
        }
      }
    }
    // Patch collected so historical asOf claims cite actual supporting event/snapshot
    // and pass lexical validation for the explicit asOf date literal.
    if (asOfDate && historicalByMilestone.size > 0) {
      for (const [, state] of historicalByMilestone) {
        if (!state) continue;
        const key = `${state.evidence.sourceType}:${state.evidence.sourceId}:${state.evidence.revision}`;
        const found = collected.find((c) => `${c.ref.sourceType}:${c.ref.sourceId}:${c.ref.revision}` === key);
        if (found) {
          if (!found.values.includes(asOfDate)) found.values = `${found.values} ${asOfDate}`;
          if (!found.values.includes(state.date)) found.values = `${found.values} ${state.date}`;
        } else {
          collected.push({ ref: state.evidence, values: `${state.date} ${asOfDate} ${state.evidence.label ?? ""}` });
        }
      }
    }
  }

  // Rank the actual authorised retrieval for this request's intents
  // before any claim is built or rendered from it; the observer (if
  // any) then sees exactly the ranked evidence grounding received.
  const taskFlags = new Map<string, { open: boolean; blocked: boolean }>();
  for (const t of targets.values()) {
    for (const task of t.tasks) {
      taskFlags.set(task.id, {
        open: task.status !== "done",
        blocked: (task.blockedReason ?? "").length > 0,
      });
    }
  }
  collected.splice(0, collected.length, ...rankCollectedEvidence(collected, intents, taskFlags));
  emitRetrievedEvidence(input, collected);
  const built = buildClaims({
    intents,
    question,
    interval: effectiveInterval ?? null,
    asOf: asOfDate,
    projectsToRead: projectsToRead.map((pid) => targets.get(pid)!).filter(Boolean),
    primaryTarget,
    blockedScan,
    account,
    allowedOps: activeOps,
    relevantChanges: (t) => t.changes.filter((c) => {
      if (!effectiveInterval || c.status !== "approved") return true;
      const row = t.audits.find((a) => a.changeId === c.id && a.action === "approve");
      if (!row) return true;
      const day = new Date(row.ts).toISOString().slice(0, 10);
      return day >= effectiveInterval.start && day <= effectiveInterval.end;
    }),
    people,
    historicalByMilestone,
    snapshotsAvailable,
    statementDocs,
    meetingToProjects,
  });
  // Executed operations gate claim sections; the plan limit caps budget.
  const claimsBudgeted = built.claims.slice(0, planLimit);
  const claimsOut = validateClaims(claimsBudgeted, collected);
  if (claimsOut.length === 0) {
    if (built.abstainText) return abstain(built.abstainText);
    return abstain();
  }
  const kind = built.partialMissing.length > 0 ? "partial" : "answer";
  // Coverage for the final step: deterministic scope the answer must keep.
  // When snapshots are absent, this is a bounded field-history fallback (audit patches only),
  // not full snapshot coverage — never claim initial capture is complete.
  const coverage = (() => {
    const linked = primaryTarget?.audits.filter((a) => a.changeId !== null) ?? [];
    if (!primaryTarget || linked.length === 0) return null;
    const base = coverageFor(
      primaryTarget.audits,
      new Date(Math.min(...linked.map((a) => a.ts))).toISOString().slice(0, 10),
    );
    if (!snapshotsAvailable && asOfDate) {
      const gapMsg = "field-history fallback: no snapshot for initial capture, audit patches only";
      if (!base.gaps.includes(gapMsg)) base.gaps.push(gapMsg);
    }
    return base;
  })();
  // Typed facts for relational claim validation (this request only).
  // Meeting passages stay per-passage (one entry per collected chunk, in
  // retrieval order) so an earlier passage of a long meeting remains
  // citable at its own revision instead of being shadowed by the last.
  const statementPassages = new Map<string, Array<{ text: string; revision: number }>>();
  for (const d of statementDocs) {
    const list = statementPassages.get(d.sourceId) ?? [];
    list.push({ text: d.text, revision: d.revision });
    statementPassages.set(d.sourceId, list);
  }
  const facts: StructuredFacts = {
    milestones: new Map(),
    openCountByProject: new Map(),
    taskOwner: new Map(),
    taskTitle: new Map(),
    taskProject: new Map(),
    changeActual: new Map(),
    linkedMeetings: new Set(statementDocs.map((d) => d.sourceId)),
    statementPassages,
    projectName: new Map(),
    personName: new Map(people.map((p) => [p.id, p.name])),
  };
  for (const t of targets.values()) {
    if (t.project) facts.projectName.set(t.project.id, t.project.name);
    facts.openCountByProject.set(t.project?.id ?? "", t.tasks.filter((x) => x.status !== "done").length);
    for (const m of t.milestones) {
      const hist = asOfDate ? historicalByMilestone.get(m.id) : undefined;
      // Use historical date for facts when asOf is active and known; unknown stays current (no claim)
      const date = hist ? hist.date : m.targetDate;
      if (hist === null) continue; // unknown asOf: no fact to verify against, claim is partial missing
      facts.milestones.set(m.id, { projectId: m.projectId, name: m.name, date });
    }
    for (const task of t.tasks) {
      if (task.ownerId) facts.taskOwner.set(task.id, task.ownerId);
      facts.taskTitle.set(task.id, task.title);
      facts.taskProject.set(task.id, task.projectId ?? t.project?.id ?? "");
    }
    for (const c of t.changes) {
      const row = t.audits.find((a) => a.changeId === c.id);
      const tgt = (v: unknown): string =>
        v !== null && typeof v === "object" && "targetDate" in v
          ? String((v as { targetDate: unknown }).targetDate ?? "")
          : "";
      facts.changeActual.set(c.id, {
        before: tgt(row?.before) || tgt(c.before),
        after: tgt(row?.after) || tgt(c.after),
        authority: c.status,
        targetMilestoneId: c.targetId ?? "",
      });
    }
  }
  return finishAskV2({
    claimsOut,
    collected,
    kind,
    missing: built.partialMissing,
    coverage: coverage ?? undefined,
    interval: effectiveInterval ?? undefined,
    intents: intents as V2Intent[],
    input,
    question,
    llm,
    facts,
    deadline,
    modelState,
    skipModelAnswer: skipModelFollowUp,
  });
}

interface BuildInput {
  intents: V2Intent[];
  question: string;
  interval: ResolvedInterval | null;
  asOf: string | null;
  projectsToRead: Array<{
    project: Project | null;
    milestones: Awaited<ReturnType<Repo["milestones"]>>;
    tasks: Awaited<ReturnType<Repo["tasks"]>>;
    changes: ProposedChange[];
    audits: AuditRow[];
  }>;
  primaryTarget: {
    project: Project | null;
    milestones: Awaited<ReturnType<Repo["milestones"]>>;
    tasks: Awaited<ReturnType<Repo["tasks"]>>;
    changes: ProposedChange[];
    audits: AuditRow[];
  } | null;
  blockedScan: Array<{
    project: Project | null;
    milestones: Awaited<ReturnType<Repo["milestones"]>>;
    tasks: Awaited<ReturnType<Repo["tasks"]>>;
    changes: ProposedChange[];
    audits: AuditRow[];
  }>;
  account: Awaited<ReturnType<Repo["account"]>>;
  relevantChanges: (t: BuildInput["primaryTarget"] & object) => ProposedChange[];
  /** Executed operations union: claim sections need their op present. */
  allowedOps: Set<string>;
  people: { id: string; name: string }[];
  /** Historical projection by milestone id; null = unknown as of that date */
  historicalByMilestone?: Map<string, { date: string; evidence: EvidenceRef; provenance: "audit" | "snapshot" } | null>;
  /** Whether snapshots were available for the asOf projection (for honest coverage labeling) */
  snapshotsAvailable?: boolean;
  /** Authorised linked meeting excerpts for why_delayed (statement authority, revision-bound, exact offsets). */
  statementDocs?: MemoryDocument[];
  /** Meeting -> requested projectIds it is explicitly linked to (for per-project attribution). */
  meetingToProjects?: Map<string, Set<string>>;
}

function buildClaims(b: BuildInput): { claims: EvidenceClaim[]; partialMissing: string[]; abstainText?: string } {
  const claims: EvidenceClaim[] = [];
  const partialMissing: string[] = [];
  const intents = new Set<V2Intent>(b.intents);
  const hasOp = (op: string): boolean => b.allowedOps.has(op);
  const t = b.primaryTarget;
  const projectName = t?.project?.name ?? "";
  const asOf = b.asOf ?? null;

  const statusSection = (target: NonNullable<BuildInput["primaryTarget"]>): void => {
    const milestone = target.milestones[0];
    if (!target.project || !milestone) return;
    if (asOf) {
      const hist = b.historicalByMilestone?.get(milestone.id);
      if (hist === null) {
        const label = b.snapshotsAvailable ? "No record" : "No snapshot-backed record (audit field-history only)";
        partialMissing.push(`${label} of ${target.project.name} ${milestone.name} as of ${asOf}; earlier values stay unknown.`);
        return;
      }
      if (hist) {
        const refs: EvidenceRef[] = [
          hist.evidence,
          ref({ sourceType: "project", sourceId: target.project.id, revision: 1, authority: "current", label: target.project.name }),
        ];
        if (hist.evidence.sourceType !== "milestone") {
          refs.push(ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name }));
        }
        claims.push(claim(
          `${target.project.name} ${milestone.name} is ${hist.date} as of ${asOf}`,
          refs,
        ));
        return;
      }
    }
    const approved = /\bapproved\b|\bapprove\b/.test(b.question.toLowerCase());
    const refs = [
      ref({ sourceType: "project", sourceId: target.project.id, revision: 1, authority: "current", label: target.project.name }),
      ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name }),
    ];
    claims.push(claim(
      approved
        ? `${target.project.name} approved ${milestone.name} is ${milestone.targetDate}`
        : `${target.project.name} ${milestone.name} is ${milestone.targetDate}`,
      refs,
    ));
  };

  if (intents.has("comparison") && b.projectsToRead.length >= 2) {
    for (const target of b.projectsToRead) {
      const milestone = target.milestones[0];
      if (!target.project) continue;
      if (asOf) {
        const hist = milestone ? b.historicalByMilestone?.get(milestone.id) : undefined;
        if (hist === null) {
          const label = b.snapshotsAvailable ? "No record" : "No snapshot-backed record (audit field-history only)";
          partialMissing.push(`${label} of ${target.project.name} ${milestone?.name ?? "milestone"} as of ${asOf}; earlier values stay unknown.`);
          continue;
        }
        if (hist) {
          const refs: EvidenceRef[] = [
            hist.evidence,
            ref({ sourceType: "project", sourceId: target.project.id, revision: 1, authority: "current", label: target.project.name }),
          ];
          if (hist.evidence.sourceType !== "milestone" && milestone) {
            refs.push(ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name }));
          }
          claims.push(claim(
            `${target.project.name} ${milestone?.name ?? "milestone"} is ${hist.date} as of ${asOf}`,
            refs,
          ));
          continue;
        }
      }
      const dateText = asOf ? `${milestone?.targetDate ?? "unscheduled"} as of ${asOf}` : milestone?.targetDate ?? "unscheduled";
      // For current (no asOf), use current milestone date; for asOf fallback without hist map, use current
      claims.push(claim(
        `${target.project.name} ${milestone?.name ?? "milestone"} is ${dateText}`,
        milestone
          ? [
              ref({ sourceType: "project", sourceId: target.project.id, revision: 1, authority: "current", label: target.project.name }),
              ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name }),
            ]
          : [],
      ));
    }
    return { claims: claims.filter((c) => c.evidence.length > 0), partialMissing };
  }
  if (intents.has("comparison") && b.projectsToRead.length === 1 && b.primaryTarget) {
    statusSection(b.primaryTarget);
    return { claims, partialMissing };
  }

  if (intents.has("project_status") || intents.has("pending_vs_approved")) {
    if (isSingle(t)) {
      statusSection(t);
    }
    if (intents.has("pending_vs_approved") && isSingle(t) && t) {
      const milestone = t.milestones[0];
      const pending = b.relevantChanges(t).find((c) => c.status === "pending" && c.targetId === milestone?.id);
      const pendingAfter = String((pending?.after as { targetDate?: unknown } | null)?.targetDate ?? "");
      if (pending && milestone) {
        claims[0] = claim(
          `${projectName} approved ${milestone.name} is ${milestone.targetDate}; a pending proposal would move ${milestone.name} to ${pendingAfter}.`,
          [
            ref({ sourceType: "project", sourceId: b.primaryTarget!.project!.id, revision: 1, authority: "current", label: projectName }),
            ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name }),
            ref({ sourceType: "change", sourceId: pending.id, revision: 2, authority: "pending", label: `Change ${pending.id}` }),
          ],
        );
      }
    }
  }

  if (intents.has("count") && hasOp("structured_current")) {
    if (t?.project) {
      const open = t.tasks.filter((task) => task.status !== "done");
      claims.push(claim(
        `${t.project.name} has ${open.length} open tasks.`,
        [
          ref({ sourceType: "project", sourceId: t.project.id, revision: 1, authority: "current", label: t.project.name }),
          ...open.map((task) => ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title })),
        ],
      ));
    }
  }

  if (intents.has("owner_lookup") && hasOp("structured_current") && isSingle(t) && t) {
    const blockedOnly = /\bblocked\s+(?:tasks?|work|items?)\b/i.test(b.question);
    for (const task of t.tasks.filter((x) => x.status !== "done" && (!blockedOnly || x.blockedReason?.trim()))) {
      const ownerName = personName(b.people, task.ownerId) ?? task.ownerId ?? "unassigned";
      claims.push(claim(
        `"${task.title}" is owned by ${ownerName}`,
        [ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title })],
      ));
    }
  }

  if (intents.has("history_change") && hasOp("structured_history")) {
    if (b.projectsToRead.length > 1) {
      for (const target of b.projectsToRead) {
        const milestone = target.milestones[0];
        const audited = b.relevantChanges(target as unknown as NonNullable<BuildInput["primaryTarget"]>).flatMap((c: ProposedChange) => {
          const row = target.audits.find((a) => a.changeId === c.id && a.action === "approve");
          return row ? [{ change: c, row }] : [];
        });
        const projName = target.project?.name ?? "project";
        for (const { change, row } of audited) {
          const before = String((row.before as { targetDate?: unknown } | null)?.targetDate ?? "");
          const after = String((row.after as { targetDate?: unknown } | null)?.targetDate ?? "");
          claims.push(claim(
            `${projName} ${milestone?.name ?? "milestone"} changed: ${before} became ${after}`,
            [
              ref({
                sourceType: "change",
                sourceId: change.id,
                revision: row.revision ?? 2,
                authority: "approved",
                label: `Change ${change.id}`,
                approverName: personName(b.people, row.actorId) ?? undefined,
              }),
              ...(milestone ? [ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name })] : []),
              ...(target.project ? [ref({ sourceType: "project", sourceId: target.project.id, revision: 1, authority: "current", label: projName })] : []),
            ],
          ));
        }
        if (b.interval && audited.length === 0) {
          partialMissing.push(`No linked approved history is recorded for ${projName} in ${b.interval.start} to ${b.interval.end}; earlier values stay unknown.`);
        } else if (!b.interval && audited.length === 0) {
          if (b.projectsToRead.length > 1) {
            partialMissing.push(`No linked approved history is recorded for ${projName}; earlier values stay unknown.`);
          }
        }
      }
    } else if (isSingle(t) && t) {
      // History claims come from LINKED APPROVED AUDIT ROWS (actual values),
      // never from proposals. Revisions come from the audit row.
      const audited = b.relevantChanges(t).flatMap((c) => {
        const row = t.audits.find((a) => a.changeId === c.id && a.action === "approve");
        return row ? [{ change: c, row }] : [];
      });
      const milestone = t.milestones[0];
      for (const { change, row } of audited) {
        const before = String((row.before as { targetDate?: unknown } | null)?.targetDate ?? "");
        const after = String((row.after as { targetDate?: unknown })?.targetDate ?? "");
        claims.push(claim(
          `${milestone?.name ?? "milestone"} changed: ${before} became ${after}`,
          [
            ref({
              sourceType: "change",
              sourceId: change.id,
              revision: row.revision ?? 2,
              authority: "approved",
              label: `Change ${change.id}`,
              approverName: personName(b.people, row.actorId) ?? undefined,
            }),
            ...(milestone ? [ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name })] : []),
          ],
        ));
      }
      if (b.interval && audited.length === 0) {
        partialMissing.push(`No linked approved history is recorded for ${projectName} in ${b.interval.start} to ${b.interval.end}; earlier values stay unknown.`);
      }
    }
  }

  if (intents.has("rejected_proposal") && hasOp("structured_history") && isSingle(t) && t) {
    for (const c of t.changes.filter((x) => x.status === "rejected")) {
      const row = t.audits.find((a) => a.changeId === c.id);
      const before = String((c.before as { targetDate?: unknown } | null)?.targetDate ?? "");
      const after = String((c.after as { targetDate?: unknown })?.targetDate ?? "");
      claims.push(claim(
        `proposal ${before} to ${after} was rejected`,
        [ref({ sourceType: "change", sourceId: c.id, revision: row?.revision ?? 2, authority: "rejected", label: `Change ${c.id}` })],
      ));
    }
  } else if (intents.has("rejected_proposal") && hasOp("structured_history") && b.projectsToRead.length >= 1) {
    for (const target of b.projectsToRead) {
      for (const c of target.changes.filter((x: ProposedChange) => x.status === "rejected")) {
        const row = target.audits.find((a) => a.changeId === c.id);
        const before = String((c.before as { targetDate?: unknown } | null)?.targetDate ?? "");
        const after = String((c.after as { targetDate?: unknown })?.targetDate ?? "");
        claims.push(claim(
          `proposal ${before} to ${after} was rejected`,
          [ref({ sourceType: "change", sourceId: c.id, revision: row?.revision ?? 2, authority: "rejected", label: `Change ${c.id}` })],
        ));
      }
    }
  }

  if (intents.has("why_delayed")) {
    // Multi-project blocker comparison (2+ explicit projects). Each project's
    // actual blockers come from its own structured tasks and explicitly linked
    // meeting evidence. Missing evidence for one project is reported as partial
    // without equating absence to "not blocked".
    if (b.projectsToRead.length >= 2) {
      let anyClaim = false;
      for (const target of b.projectsToRead) {
        const name = target.project?.name ?? "project";
        const blocked = target.tasks.filter((task) => (task.blockedReason ?? "").length > 0);
        for (const task of blocked) {
          claims.push(claim(
            `${name} — Blocked: ${task.blockedReason}`,
            [
              ref({ sourceType: "project", sourceId: target.project!.id, revision: 1, authority: "current", label: name }),
              ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title }),
            ],
          ));
          anyClaim = true;
        }
        if (hasOp("fts_transcript") && b.statementDocs && b.statementDocs.length > 0) {
          const forThis = b.statementDocs.filter((doc) => {
            const linked = b.meetingToProjects?.get(doc.sourceId);
            return linked ? linked.has(target.project!.id) : false;
          }).slice(0, 2);
          for (const doc of forThis) {
            const excerpt = doc.text;
            claims.push(claim(`${name} — Meeting statement: ${excerpt}`, [
              ref({ sourceType: "project", sourceId: target.project!.id, revision: 1, authority: "current", label: name }),
              ref({
                sourceType: "meeting",
                sourceId: doc.sourceId,
                revision: doc.revision,
                authority: "statement",
                label: excerpt.slice(0, 80),
                excerpt,
                startOffset: doc.startOffset,
                endOffset: doc.startOffset + excerpt.length,
              }),
            ]));
            anyClaim = true;
          }
        }
        const hasBlocked = blocked.length > 0;
        const hasMeeting = hasOp("fts_transcript") && b.statementDocs ? b.statementDocs.some((doc) => b.meetingToProjects?.get(doc.sourceId)?.has(target.project!.id)) : false;
        if (!hasBlocked && !hasMeeting) {
          partialMissing.push(`No blocked reason is recorded for ${name} in current records; absence of evidence is not evidence of being unblocked.`);
        }
      }
      if (!anyClaim && partialMissing.length === b.projectsToRead.length && !intents.has("project_status")) {
        return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
      }
      if (claims.length === 0 && partialMissing.length > 0) {
        return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
      }
      if (claims.length === 0 && partialMissing.length === 0) {
        return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
      }
      // Multi-project blockers have been handled; do not also run single/workspace branches.
      // Fall through to other intent sections (e.g., account) then return.
    } else if (isSingle(t) && t) {
      const blocked = t.tasks.filter((task) => (task.blockedReason ?? "").length > 0);
      for (const task of blocked) {
        claims.push(claim(
          `Blocked: ${task.blockedReason}`,
          [ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title })],
        ));
      }
      // Authorised linked meeting excerpts as statement-authority claims (exact verbatim, revision/offsets bound).
      // Collected separately, never mixed into task facts, only emitted when fts_transcript was executed.
      // Use typed statement rendering ("Meeting statement: <excerpt>") to match assertionText and allow dedup.
      if (hasOp("fts_transcript") && b.statementDocs && b.statementDocs.length > 0) {
        for (const doc of b.statementDocs.slice(0, 3)) {
          const excerpt = doc.text;
          claims.push(claim(`Meeting statement: ${excerpt}`, [
            ref({
              sourceType: "meeting",
              sourceId: doc.sourceId,
              revision: doc.revision,
              authority: "statement",
              label: excerpt.slice(0, 80),
              excerpt,
              startOffset: doc.startOffset,
              endOffset: doc.startOffset + excerpt.length,
            }),
          ]));
        }
      }
      if (blocked.length === 0 && (!b.statementDocs || b.statementDocs.length === 0) && !intents.has("project_status")) {
        return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
      }
    } else if (b.blockedScan.length > 0) {
      for (const target of b.blockedScan) {
        const name = target.project?.name ?? "project";
        for (const task of target.tasks.filter((x) => (x.blockedReason ?? "").length > 0)) {
          claims.push(claim(
            `${name} — Blocked: ${task.blockedReason}`,
            [
              ref({ sourceType: "project", sourceId: target.project!.id, revision: 1, authority: "current", label: name }),
              ref({ sourceType: "task", sourceId: task.id, revision: 1, authority: "current", label: task.title }),
            ],
          ));
        }
      }
    } else {
      return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
    }
  }

  if (intents.has("account_status") && b.account) {
    claims.push(claim(
      `${b.account.name} is in stage ${b.account.dealStage}.`,
      [ref({ sourceType: "account", sourceId: b.account.id, revision: 1, authority: "current", label: b.account.name })],
    ));
  }

  return { claims, partialMissing };
}

function isSingle(
  t: BuildInput["primaryTarget"],
): t is NonNullable<typeof t> {
  return t !== null && t.project !== null;
}

/** Intent coverage provided by each assertion kind. */
const ASSERTION_INTENTS: Record<V2Assertion["kind"], V2Intent[]> = {
  date: ["project_status", "pending_vs_approved"],
  count: ["count"],
  owner: ["owner_lookup"],
  approvedChange: ["history_change", "pending_vs_approved"],
  statement: ["why_delayed", "project_status"],
};

/** Does a deterministic claim evidence set address this intent family? */
function intentCoveredByClaim(intent: V2Intent, claim: EvidenceClaim): boolean {
  const kinds = new Set(claim.evidence.map((e) => e.sourceType));
  switch (intent) {
    case "project_status":
    case "pending_vs_approved":
      return kinds.has("milestone") || kinds.has("project");
    case "owner_lookup":
      return kinds.has("task") && /owned|owner/i.test(claim.text);
    case "count":
      return kinds.has("task") && /open tasks/i.test(claim.text);
    case "history_change":
      return kinds.has("change") && typeof claim.text === "string";
    case "why_delayed":
      return /blocked/i.test(claim.text);
    default:
      return false;
  }
}

/** Conservative consolidation: only merge when semantic identity is proven.
 * Two claims are equivalent only when they have identical text and identical
 * evidence set (sourceType, sourceId, revision, authority, and the exact
 * passage excerpt/offsets where present). Different
 * authorities (statement vs current), different subjects (different taskIds),
 * different dates, negations, or pending/rejected remain distinct. Meeting
 * statements retain their statement authority even when a task shares words.
 * It is acceptable to retain minor repetition rather than lose facts.
 */
function consolidateEquivalentClaims(claims: EvidenceClaim[]): EvidenceClaim[] {
  if (claims.length <= 1) return claims;
  const seen = new Map<string, EvidenceClaim>();
  const result: EvidenceClaim[] = [];
  for (const c of claims) {
    const evidenceKey = [...c.evidence]
      .map((e) => `${e.sourceType}:${e.sourceId}:${e.revision}:${e.authority}:${e.excerpt ?? ""}:${e.startOffset ?? ""}:${e.endOffset ?? ""}`)
      .sort()
      .join('|');
    const key = `${c.text}::${evidenceKey}`;
    if (!seen.has(key)) {
      seen.set(key, c);
      result.push(c);
    }
    // Exact duplicate (same text + same evidence) is dropped; different text
    // or different evidence (different task, different authority, etc.) is kept.
  }
  return result;
}
async function finishAskV2(args: {
  claimsOut: EvidenceClaim[];
  collected: CollectedEvidence[];
  kind: "answer" | "partial";
  missing?: string[];
  coverage?: { reliableFrom: string; reliableTo: string; gaps: string[] };
  interval?: ResolvedInterval | { start: string; end: string };
  intents?: V2Intent[];
  input: AskV2Input;
  question: string;
  llm?: LlmClient;
  facts?: StructuredFacts;
  deadline?: AskDeadline;
  modelState?: ModelCallState;
  /** Deterministic follow-up/provenance answers need no answer-stage model call. */
  skipModelAnswer?: boolean;
}): Promise<AskV2ResponseData> {
  const { input } = args;
  const deadline = args.deadline ?? createAskDeadline(input.requestTimeoutMs);
  const modelState = args.modelState ?? { timedOut: false };
  let outputClaims = args.claimsOut;
  let answer = composeAnswer(outputClaims);
  // Optional model assertions: adopted only when EVERY assertion is
  // lexically+relationally verified against this request's evidence
  // and facts. The displayed text always comes from verified
  // assertions (the model selects/composes, it never writes prose).
  // Skipped when the caller marked the answer deterministic, when an
  // earlier stage already timed out, or when the shared request
  // deadline is spent — the grounded claims above are the fallback.
  if (
    args.llm?.answerV2 &&
    !args.skipModelAnswer &&
    !modelState.timedOut &&
    deadline.remainingMs() > 0
  ) {
    const raw = await callValidated(
      (signal) => args.llm!.answerV2!({
        question: args.question,
        priorTurns: input.priorTurns,
        evidence: args.collected.map((c) => ({ ref: c.ref, values: c.values })),
        signal,
      }),
      { safeParse: (v: unknown) => {
        const parsed = parseAssertions(v);
        return parsed === null
          ? { success: false as const }
          : { success: true as const, data: { assertions: parsed } };
      } },
      deadline,
      modelState,
    );
    const modelOut = raw === null ? null : raw;
    if (modelOut && args.facts && modelOut.assertions.length > 0) {
      // Collected evidence grouped by source; a meeting may contribute
      // several passages under one sourceId, so lookup must stay
      // passage-aware instead of collapsing to a single entry.
      const byKey = new Map<string, CollectedEvidence[]>();
      for (const c of args.collected) {
        const key = `${c.ref.sourceType}:${c.ref.sourceId}`;
        const list = byKey.get(key) ?? [];
        list.push(c);
        byKey.set(key, list);
      }
      // The collected passage a bare model citation names: same source
      // and revision; for a statement assertion, the passage that
      // actually contains the excerpt (never a neighbouring passage).
      const passageFor = (
        a: V2Assertion,
        r: V2Assertion["evidence"][number],
      ): CollectedEvidence | undefined => {
        const candidates = (byKey.get(`${r.sourceType}:${r.sourceId}`) ?? [])
          .filter((c) => c.ref.revision === r.revision);
        if (a.kind === "statement" && r.sourceType === "meeting" && r.sourceId === a.subjectId) {
          const needle = a.excerpt.trim().toLowerCase();
          return candidates.find((c) => (c.ref.excerpt ?? c.values).toLowerCase().includes(needle));
        }
        return candidates[0];
      };
      // Per-assertion filtering: keep only independently verified claims.
      const validAssertions = modelOut.assertions.filter((a) => {
        const idsOk = a.evidence.every((r) => passageFor(a, r) !== undefined);
        if (!idsOk) return false;
        return verifyAssertion(a, args.facts!);
      });
      if (validAssertions.length > 0) {
        // Conservative relevance: drop model assertions whose family is outside the deterministic+planner union
        // only when the remaining set still covers every requested intent that has deterministic support.
        // This removes demonstrably unsolicited extras (e.g., history on a pure count+owner question)
        // while preserving legitimate paraphrases inside the union (count+owner, dates+blocker, history+approver).
        let effectiveValid = validAssertions;
        const requestedForFilter = new Set<V2Intent>(args.intents ?? []);
        if (!requestedForFilter.has("other") && requestedForFilter.size > 0) {
          const narrowed = validAssertions.filter((a) => ASSERTION_INTENTS[a.kind].some((intent) => requestedForFilter.has(intent)));
          if (narrowed.length > 0 && narrowed.length < validAssertions.length) {
            const coversAll = [...requestedForFilter].every((intent) => {
              if (intent === "other") return true;
              const needed = args.claimsOut.some((c) => intentCoveredByClaim(intent, c));
              if (!needed) return true;
              return narrowed.some((a) => ASSERTION_INTENTS[a.kind].includes(intent));
            });
            if (coversAll) effectiveValid = narrowed;
          }
        }
        // Completeness: valid assertions must cover every read project in a comparison.
        const detProjects = new Set(
          args.claimsOut.flatMap((c) => c.evidence
            .filter((e) => e.sourceType === "project" || e.sourceType === "milestone")
            .map((e) => args.facts!.milestones.get(e.sourceId)?.projectId ?? e.sourceId)),
        );
        const modelProjects = new Set(
          effectiveValid.flatMap((a) =>
            a.kind === "date" || a.kind === "approvedChange"
              ? [args.facts!.milestones.get(a.subjectId)?.projectId ?? a.subjectId]
              : a.kind === "count"
                ? [a.subjectId]
                : [],
          ),
        );
        const missingProjects = [...detProjects].filter((pid) => pid && !modelProjects.has(pid));
        const requestedIntents = new Set<V2Intent>(args.intents ?? []);
        const missingIntent = [...requestedIntents].some((intent) => {
          const needed = args.claimsOut.some((c) => intentCoveredByClaim(intent, c));
          if (!needed) return false;
          return !effectiveValid.some((a) => ASSERTION_INTENTS[a.kind].includes(intent));
        });
        if (missingProjects.length === 0 && !missingIntent) {
          const rendered = effectiveValid.map((a) => {
            const baseRefs = a.evidence.map((r) => {
              const found = passageFor(a, r)!;
              return {
                sourceType: r.sourceType,
                sourceId: r.sourceId,
                revision: r.revision,
                authority: found.ref.authority,
                label: found.ref.label,
                // Preserve exact citation fields from the collected evidence
                // (meeting excerpt/offsets, change approver) instead of
                // rendering a bare id/revision reference.
                ...(found.ref.excerpt !== undefined ? { excerpt: found.ref.excerpt } : {}),
                ...(found.ref.startOffset !== undefined ? { startOffset: found.ref.startOffset } : {}),
                ...(found.ref.endOffset !== undefined ? { endOffset: found.ref.endOffset } : {}),
                ...(found.ref.approverName !== undefined ? { approverName: found.ref.approverName } : {}),
              };
            });
            // Augment with authoritative linked evidence so rendered names are covered.
            let evidenceRefs = baseRefs;
            if (a.kind === "date") {
              const milestone = args.facts!.milestones.get(a.subjectId);
              if (milestone) {
                const hasProject = evidenceRefs.some((e) => e.sourceType === "project" && e.sourceId === milestone.projectId);
                if (!hasProject) {
                  const proj = byKey.get(`project:${milestone.projectId}`)?.[0];
                  if (proj) evidenceRefs = [...evidenceRefs, { sourceType: "project" as const, sourceId: milestone.projectId, revision: proj.ref.revision, authority: proj.ref.authority, label: proj.ref.label }];
                }
              }
            } else if (a.kind === "count") {
              const hasProject = evidenceRefs.some((e) => e.sourceType === "project" && e.sourceId === a.subjectId);
              if (!hasProject) {
                const proj = byKey.get(`project:${a.subjectId}`)?.[0];
                if (proj) evidenceRefs = [...evidenceRefs, { sourceType: "project" as const, sourceId: a.subjectId, revision: proj.ref.revision, authority: proj.ref.authority, label: proj.ref.label }];
              }
            } else if (a.kind === "approvedChange") {
              const milestone = args.facts!.milestones.get(a.subjectId);
              if (milestone) {
                const hasMilestone = evidenceRefs.some((e) => e.sourceType === "milestone" && e.sourceId === a.subjectId);
                if (!hasMilestone) {
                  const m = byKey.get(`milestone:${a.subjectId}`)?.[0];
                  if (m) evidenceRefs = [...evidenceRefs, { sourceType: "milestone" as const, sourceId: a.subjectId, revision: m.ref.revision, authority: m.ref.authority, label: m.ref.label }];
                }
              }
            }
            return claim(assertionText(a, args.facts!), evidenceRefs);
          });
          const verified = validateClaims(rendered, args.collected);
          if (verified.length === rendered.length) {
            const renderedTexts = new Set(verified.map((c) => c.text));
            outputClaims = [...verified, ...args.claimsOut.filter((c) => !renderedTexts.has(c.text))];
            answer = composeAnswer(outputClaims);
          }
        }
      }
    }
  }
  // Consolidate genuinely equivalent facts (blocked statement vs blocked task) with combined citations
  const consolidated = consolidateEquivalentClaims(outputClaims);
  if (consolidated.length !== outputClaims.length || consolidated.some((c, i) => c.text !== outputClaims[i]?.text || c.evidence.length !== outputClaims[i]?.evidence.length)) {
    outputClaims = consolidated;
    answer = composeAnswer(outputClaims);
  }
  const base = {
    ...(args.interval ? { interval: { start: args.interval.start, end: args.interval.end } } : {}),
    ...(args.coverage ? { coverage: args.coverage } : {}),
  };
  const response = args.kind === "partial" && args.missing && args.missing.length > 0
    ? { kind: "partial" as const, answer, claims: outputClaims, missing: args.missing, ...base }
    : { kind: "answer" as const, answer, claims: outputClaims, ...base };
  const parsed = AskV2Response.safeParse(response);
  if (!parsed.success) {
    const fallback = args.kind === "partial" && args.missing && args.missing.length > 0
      ? { kind: "partial" as const, answer: composeAnswer(args.claimsOut), claims: args.claimsOut, missing: args.missing, ...base }
      : { kind: "answer" as const, answer: composeAnswer(args.claimsOut), claims: args.claimsOut, ...base };
    return AskV2Response.parse(fallback);
  }
  const here = input.now ?? Date.now();
  const projectId = args.collected.find((c) => c.ref.sourceType === "project")?.ref.sourceId ?? null;
  const accountId = args.collected.find((c) => c.ref.sourceType === "account")?.ref.sourceId ?? null;
  const claimChangeIds = outputClaims.flatMap((c) => c.evidence.filter((e) => e.sourceType === "change").map((e) => e.sourceId));
  const collectedChangeIds = args.collected.filter((c) => c.ref.sourceType === "change").map((c) => c.ref.sourceId);
  const changeIds = claimChangeIds.length > 0 ? [...new Set(claimChangeIds)] : collectedChangeIds;
  writeContext(input.claims.userId, input.claims.workspaceId, { projectId, accountId, changeIds, ts: here }, here);
  return parsed.data;
}
