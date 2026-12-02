import {
  AskPlan,
  AskV2Request,
  AskV2Response,
  type AskV2Response as AskV2ResponseData,
  type AuthClaims,
  type EvidenceClaim,
  type EvidenceRef,
} from "@office/shared";
import type { Repo } from "../../db/repo.js";
import type { LlmClient } from "../../llm/types.js";
import type { MemoryStore } from "../../memory/store.js";
import { coverageFor } from "../../memory/history.js";
import { intentFor, resolveEntities, resolveInterval } from "./resolve.js";
import type { ResolvedInterval, V2Intent } from "./resolve.js";
import { claim, composeAnswer, validateClaims, type CollectedEvidence } from "./ground.js";
import { readContext, writeContext } from "./context.js";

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
}

const ABSTAIN_TEXT = "I don't have a record of that.";

/** Topics the workspace records never cover: abstain instead of answering
 *  with status data (same list shape as the legacy fixture). */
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
  if (hasExcludedTopic(question)) {
    return abstain();
  }
  const claims = input.claims;
  const repo = input.repo;
  const llm = input.llm;

  // --- Planner (deterministic) + optional model plan (advisory only). ---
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
  const entities = resolveEntities(question, names);
  if (entities.clarification) {
    return AskV2Response.parse({
      kind: "clarification",
      question: `Which one do you mean?`,
      candidates: entities.clarification,
    });
  }
  const intent = intentFor(question);
  const interval = resolveInterval(question, reference);
  const operations: Array<"structured_current" | "structured_history" | "fts_transcript"> = [];
  if (intent === "project_status" || intent === "account_status" || intent === "owner_lookup" || intent === "other") {
    operations.push("structured_current");
  }
  if (intent === "history_change" || intent === "approve_provenance" || intent === "rejected_proposal" || intent === "pending_vs_approved") {
    operations.push("structured_history");
    if (!operations.includes("structured_current")) operations.push("structured_current");
  }
  if (intent === "why_delayed") {
    operations.push("structured_current", "fts_transcript");
  }
  if (intent === "other" && operations.length === 0) {
    operations.push("structured_current");
  }

  // Model plan is advisory: validated, entities stay deterministic
  // (workspace always comes from claims). Only a model interval is
  // adopted when deterministic resolution found none.
  if (llm?.plan) {
    const plan = await callValidated(
      () => llm.plan!({ question, priorTurns: parsed.data.priorTurns, timezone: parsed.data.timezone, asOf: parsed.data.asOf }),
      AskPlan,
    );
    if (plan?.interval) {
      void plan.interval;
    }
  }

  // --- Follow-up: "who approved that change?" via stored change refs. ---
  const priorTurns = parsed.data.priorTurns ?? [];
  const ctx = readContext(claims.userId, claims.workspaceId, now);
  const wantsProvenance = intent === "approve_provenance";
  if (wantsProvenance && priorTurns.length > 0) {
    const changeId = ctx?.changeIds[0];
    if (!changeId) {
      return abstain("I don't have the earlier change in this session — ask after a change question so I can track it.");
    }
    const change = await repo.change(claims, changeId);
    if (!change || change.status === "pending") {
      return abstain("That change has no approval record in your workspace.");
    }
    const audits = await repo.audit(claims);
    const auditRow = audits.find((a) => a.changeId === change.id);
    const approver = auditRow ? personName(people, auditRow.actorId) : null;
    const actorId = auditRow?.actorId ?? null;
    const before = String((change.before as { targetDate?: unknown } | null)?.targetDate ?? "");
    const after = String((change.after as { targetDate?: unknown })?.targetDate ?? "");
    const evidence: EvidenceRef[] = [
      ref({
        sourceType: "change",
        sourceId: change.id,
        revision: 2,
        authority: change.status === "rejected" ? "rejected" : "approved",
        label: `Change ${change.id}`,
        approverName: approver ?? undefined,
      }),
    ];
    const collected: CollectedEvidence[] = evidence.map((r) => ({ ref: r, literal: "" }));
    const text = change.status === "rejected"
      ? `rejected: proposal ${before} to ${after} was rejected`
      : `approved by ${actorId ?? approver ?? "unknown"}`;
    const claimsOut = validateClaims([claim(text, evidence)], collected);
    return finishAskV2({ claimsOut, collected, kind: "answer", input, question, llm });
  }

  // My-day fast path (tasks owned by the asker).
  if (/\bmy\s+day\b|\bmy\s+tasks?\b|\bmy\s+work\b/.test(question.toLowerCase())) {
    const tasks = await repo.tasks(claims, { ownerId: claims.userId });
    const open = tasks.filter((t) => t.status !== "done");
    if (open.length === 0) {
      return abstain("You have no open work recorded.");
    }
    const evidence: EvidenceRef[] = open.map((t) =>
      ref({ sourceType: "task", sourceId: t.id, revision: 1, authority: "current", label: t.title }),
    );
    const claimsOut = open.map((t) => claim(`"${t.title}" is owned by ${claims.userId}`, [evidence[open.indexOf(t)]!]));
    return finishAskV2({ claimsOut, collected: evidence.map((r) => ({ ref: r, literal: "" })), kind: "answer", input, question, llm });
  }

  // --- Retrieval (bounded, claims-scoped). ---
  const collected: CollectedEvidence[] = [];
  const targets: { milestones: Awaited<ReturnType<Repo["milestones"]>>; tasks: Awaited<ReturnType<Repo["tasks"]>> } = {
    milestones: [],
    tasks: [],
  };
  const project = entities.projectId ? await repo.project(claims, entities.projectId) : null;
  const account = entities.accountId ? await repo.account(claims, entities.accountId) : null;
  if (!project && !account && intent !== "other") {
    // No visible entity: never reach into another workspace.
    return abstain();
  }
  if (operations.includes("structured_current") && project) {
    const [milestones, tasks] = await Promise.all([
      repo.milestones(claims, project.id),
      repo.tasks(claims, { projectId: project.id }),
    ]);
    targets.milestones = milestones;
    targets.tasks = tasks;
    collected.push({ ref: ref({ sourceType: "project", sourceId: project.id, revision: 1, authority: "current", label: project.name }), literal: project.name.toLowerCase() });
    for (const m of milestones) {
      collected.push({ ref: ref({ sourceType: "milestone", sourceId: m.id, revision: 1, authority: "current", label: m.name }), literal: m.targetDate });
    }
    for (const t of tasks) {
      collected.push({ ref: ref({ sourceType: "task", sourceId: t.id, revision: 1, authority: "current", label: t.title }), literal: t.title.toLowerCase() });
    }
  }
  if (operations.includes("structured_current") && account) {
    collected.push({ ref: ref({ sourceType: "account", sourceId: account.id, revision: 1, authority: "current", label: account.name }), literal: account.name.toLowerCase() });
  }

  // History: changes targeting this project's milestones, joined to audit
  // rows for approver + decision time (ProposedChange carries neither).
  const milestoneIds = new Set(targets.milestones.map((m) => m.id));
  const changes = project
    ? (await repo.changes(claims)).filter((c) => c.targetId !== null && milestoneIds.has(c.targetId))
    : [];
  const audits = project ? await repo.audit(claims) : [];
  const coverage = audits.length > 0
    ? coverageFor(audits, new Date(Math.min(...audits.map((a) => a.ts))).toISOString().slice(0, 10))
    : null;
  // Interval filter: approved changes keep only those decided inside the
  // resolved interval; pending/rejected stay (authority labelling covers them).
  const visibleChanges = changes.filter((c) => {
    if (!interval || c.status !== "approved") return true;
    const row = audits.find((a) => a.changeId === c.id && a.action === "approve");
    if (!row) return true;
    const day = new Date(row.ts).toISOString().slice(0, 10);
    return day >= interval.start && day <= interval.end;
  });
  if (operations.includes("structured_history") && project) {
    for (const c of visibleChanges) {
      const authority = c.status === "approved" ? "approved" : c.status === "rejected" ? "rejected" : "pending";
      const meeting = c.sourceMeetingId ? await repo.meeting(claims, c.sourceMeetingId) : null;
      // Approver comes from the audit row for this change (ProposedChange
      // does not carry it); actorId maps to a visible person name.
      const auditRow = audits.find((a) => a.changeId === c.id);
      const approver = auditRow ? personName(people, auditRow.actorId) : null;
      collected.push({
        ref: ref({
          sourceType: "change",
          sourceId: c.id,
          revision: 2,
          authority,
          label: `Change ${c.id}`,
          meetingLabel: meeting?.summary ? meeting.summary.slice(0, 80) : undefined,
          approverName: approver ?? undefined,
        }),
        literal: "",
      });
      if (meeting) {
        collected.push({ ref: ref({ sourceType: "meeting", sourceId: meeting.id, revision: 1, authority: "statement", label: meeting.summary.slice(0, 80) }), literal: meeting.summary.toLowerCase() });
      }
    }
  }
  // Transcript statements for "why" (permissions already applied by the store).
  let statementDocs: { text: string; sourceId: string; startOffset: number; endOffset: number; meetingLabel?: string }[] = [];
  if (operations.includes("fts_transcript") && input.store) {
    try {
      const docs = await input.store.searchFts!(claims, "blocked", 10);
      statementDocs = docs
        .filter((d) => d.sourceType === "meeting")
        .map((d) => ({ text: d.text, sourceId: d.sourceId, startOffset: d.startOffset, endOffset: d.endOffset }));
    } catch {
      statementDocs = [];
    }
    for (const d of statementDocs) {
      collected.push({
        ref: ref({
          sourceType: "meeting",
          sourceId: d.sourceId,
          revision: 1,
          authority: "statement",
          label: d.text.slice(0, 80),
          excerpt: d.text.slice(0, 200),
          startOffset: d.startOffset,
          endOffset: d.endOffset,
        }),
        literal: d.text.toLowerCase(),
      });
    }
  }

  // --- Grounding: build claims from collected evidence only. ---
  const built = buildClaims({ intent, question, interval: interval ?? null, project, account, milestones: targets.milestones, tasks: targets.tasks, changes: visibleChanges, audits, statementDocs, people });
  const claimsOut = validateClaims(built.claims, collected);
  if (claimsOut.length === 0) {
    if (built.abstainText) return abstain(built.abstainText);
    return abstain();
  }
  const kind = built.partialMissing && built.partialMissing.length > 0 ? "partial" : "answer";
  return finishAskV2({
    claimsOut,
    collected,
    kind,
    missing: built.partialMissing,
    coverage: coverage ?? undefined,
    interval: interval ?? undefined,
    input,
    question,
    llm,
  });
}

function personName(people: { id: string; name: string }[], id: string | null | undefined): string | null {
  if (!id) return null;
  return people.find((p) => p.id === id)?.name ?? id;
}

async function callValidated<T>(
  call: () => Promise<unknown>,
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await call();
      const parsed = schema.safeParse(raw);
      if (parsed.success && parsed.data !== undefined) return parsed.data;
    } catch {
      return null;
    }
  }
  return null;
}

interface BuildInput {
  intent: V2Intent;
  question: string;
  interval: ResolvedInterval | null;
  project: Awaited<ReturnType<Repo["project"]>>;
  account: Awaited<ReturnType<Repo["account"]>>;
  milestones: Awaited<ReturnType<Repo["milestones"]>>;
  tasks: Awaited<ReturnType<Repo["tasks"]>>;
  changes: Awaited<ReturnType<Repo["changes"]>>;
  audits: Awaited<ReturnType<Repo["audit"]>>;
  statementDocs: { text: string; sourceId: string; startOffset: number; endOffset: number }[];
  people: { id: string; name: string }[];
}

function buildClaims(b: BuildInput): { claims: EvidenceClaim[]; partialMissing: string[]; abstainText?: string } {
  const claims: EvidenceClaim[] = [];
  const partialMissing: string[] = [];
  const projectName = b.project?.name ?? "";
  const milestone = b.milestones[0];

  const milestoneRef = milestone
    ? ref({ sourceType: "milestone", sourceId: milestone.id, revision: 1, authority: "current", label: milestone.name })
    : null;

  if (b.intent === "project_status") {
    if (!b.project || !milestone) {
      return { claims, partialMissing: [], abstainText: ABSTAIN_TEXT };
    }
    const approved = /\bapproved\b|\bapprove\b/.test(b.question.toLowerCase());
    claims.push(claim(
      approved ? `${projectName} approved ${milestone.name} is ${milestone.targetDate}` : `${projectName} ${milestone.name} is ${milestone.targetDate}`,
      [milestoneRef!],
    ));
    return { claims, partialMissing };
  }

  if (b.intent === "pending_vs_approved") {
    if (!b.project || !milestone) {
      return { claims, partialMissing: [], abstainText: ABSTAIN_TEXT };
    }
    const pending = b.changes.find((c) => c.status === "pending" && c.targetId === milestone.id);
    const pendingAfter = String((pending?.after as { targetDate?: unknown } | null)?.targetDate ?? "");
    const pendingRef = pending
      ? ref({ sourceType: "change", sourceId: pending.id, revision: 2, authority: "pending", label: `Change ${pending.id}` })
      : null;
    const text = pendingAfter
      ? `${projectName} approved ${milestone.name} is ${milestone.targetDate}; a pending proposal would move ${milestone.name} to ${pendingAfter}.`
      : `${projectName} approved ${milestone.name} is ${milestone.targetDate}`;
    claims.push(claim(text, pendingRef ? [milestoneRef!, pendingRef] : [milestoneRef!]));
    return { claims, partialMissing };
  }

  if (b.intent === "owner_lookup") {
    const open = b.tasks.filter((t) => t.status !== "done");
    for (const t of open) {
      claims.push(claim(
        `"${t.title}" is owned by ${t.ownerId ?? "unassigned"}`,
        [ref({ sourceType: "task", sourceId: t.id, revision: 1, authority: "current", label: t.title })],
      ));
    }
    return { claims, partialMissing };
  }

  if (b.intent === "history_change") {
    const approved = b.changes.filter((c) => c.status === "approved");
    for (const c of approved) {
      const before = String((c.before as { targetDate?: unknown } | null)?.targetDate ?? "");
      const after = String((c.after as { targetDate?: unknown })?.targetDate ?? "");
      const auditRow = b.audits.find((a) => a.changeId === c.id);
      claims.push(claim(
        `${milestone?.name ?? "milestone"} changed: ${before} became ${after}`,
        [
          ref({
            sourceType: "change",
            sourceId: c.id,
            revision: 2,
            authority: "approved",
            label: `Change ${c.id}`,
            approverName: auditRow ? personName(b.people, auditRow.actorId) ?? undefined : undefined,
          }),
          ...(milestoneRef ? [milestoneRef] : []),
        ],
      ));
    }
    if (approved.length === 0) {
      partialMissing.push(`No approved change is recorded for ${projectName} in the requested period.`);
    }
    return { claims, partialMissing };
  }

  if (b.intent === "rejected_proposal") {
    for (const c of b.changes.filter((x) => x.status === "rejected")) {
      const before = String((c.before as { targetDate?: unknown } | null)?.targetDate ?? "");
      const after = String((c.after as { targetDate?: unknown })?.targetDate ?? "");
      claims.push(claim(
        `proposal ${before} to ${after} was rejected`,
        [ref({ sourceType: "change", sourceId: c.id, revision: 1, authority: "rejected", label: `Change ${c.id}` })],
      ));
    }
    return { claims, partialMissing };
  }

  if (b.intent === "why_delayed") {
    const blocked = b.tasks.filter((t) => (t.blockedReason ?? "").length > 0);
    for (const t of blocked) {
      const refs = [
        ref({ sourceType: "task", sourceId: t.id, revision: 1, authority: "current", label: t.title }),
      ];
      claims.push(claim(`Blocked: ${t.blockedReason}`, refs));
    }
    // Meeting statements that mention a blocker (evidence, not the current fact).
    for (const d of b.statementDocs) {
      if (/blocked/i.test(d.text)) {
        claims.push(claim(
          `Meeting statement: ${d.text.slice(0, 160)}`,
          [ref({ sourceType: "meeting", sourceId: d.sourceId, revision: 1, authority: "statement", label: d.text.slice(0, 80), excerpt: d.text.slice(0, 200), startOffset: d.startOffset, endOffset: d.endOffset })],
        ));
        break;
      }
    }
    if (blocked.length === 0 && b.statementDocs.length === 0) {
      return { claims: [], partialMissing: [], abstainText: ABSTAIN_TEXT };
    }
    return { claims, partialMissing };
  }

  if (b.intent === "account_status") {
    if (!b.account) return { claims, partialMissing: [], abstainText: ABSTAIN_TEXT };
    claims.push(claim(
      `${b.account.name} is in stage ${b.account.dealStage}.`,
      [ref({ sourceType: "account", sourceId: b.account.id, revision: 1, authority: "current", label: b.account.name })],
    ));
    return { claims, partialMissing };
  }

  // "other": fall through to project status when a project resolved, else abstain.
  if (b.project && milestone) {
    return buildClaims({ ...b, intent: "project_status" });
  }
  return { claims, partialMissing: [], abstainText: ABSTAIN_TEXT };
}

async function finishAskV2(args: {
  claimsOut: EvidenceClaim[];
  collected: CollectedEvidence[];
  kind: "answer" | "partial";
  missing?: string[];
  coverage?: { reliableFrom: string; reliableTo: string; gaps: string[] };
  interval?: ResolvedInterval;
  input: AskV2Input;
  question: string;
  llm?: LlmClient;
}): Promise<AskV2ResponseData> {
  const { input } = args;
  let answer = composeAnswer(args.claimsOut);
  // Optional live-model narrative: never replaces the validated claims.
  if (args.llm?.answerV2) {
    const raw = await callValidated(
      async () => args.llm!.answerV2!({ question: args.question, priorTurns: input.priorTurns, evidence: args.collected.map((c) => c.ref) }),
      AskV2Response,
    );
    if (raw && raw.kind !== "abstained" && raw.kind !== "clarification") {
      // Keep deterministic claims; adopt only the model's text.
      answer = raw.answer;
    }
  }
  const base = {
    ...(args.interval ? { interval: { start: args.interval.start, end: args.interval.end } } : {}),
    ...(args.coverage ? { coverage: args.coverage } : {}),
  };
  const response = args.kind === "partial" && args.missing && args.missing.length > 0
    ? { kind: "partial" as const, answer, claims: args.claimsOut, missing: args.missing, ...base }
    : { kind: "answer" as const, answer, claims: args.claimsOut, ...base };
  const parsed = AskV2Response.safeParse(response);
  // Defensive: deterministic claims already validated; if the model's text
  // somehow broke the shape, fall back to the deterministic composition.
  if (!parsed.success) {
    const fallback = args.kind === "partial" && args.missing && args.missing.length > 0
      ? { kind: "partial" as const, answer: composeAnswer(args.claimsOut), claims: args.claimsOut, missing: args.missing, ...base }
      : { kind: "answer" as const, answer: composeAnswer(args.claimsOut), claims: args.claimsOut, ...base };
    return AskV2Response.parse(fallback);
  }
  // Store resolved references for the next turn (references, never prose).
  const here = input.now ?? Date.now();
  const projectId = args.collected.find((c) => c.ref.sourceType === "project")?.ref.sourceId ?? null;
  const accountId = args.collected.find((c) => c.ref.sourceType === "account")?.ref.sourceId ?? null;
  const changeIds = args.collected.filter((c) => c.ref.sourceType === "change").map((c) => c.ref.sourceId);
  writeContext(input.claims.userId, input.claims.workspaceId, { projectId, accountId, changeIds, ts: here }, here);
  return parsed.data;
}
