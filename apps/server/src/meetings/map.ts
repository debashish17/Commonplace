import { randomUUID } from "node:crypto";
import {
  ROOM_RECORDS,
  contentTokens,
  tokenJaccard,
  type Account,
  type Commitment,
  type EvidenceSpan,
  type ExtractionResult,
  type Milestone,
  type PersonRef,
  type Project,
  type ProposedChange,
  type Task,
  type UnresolvedField,
} from "@office/shared";

/** The records the mapping matches extracted names against (P3-B reads them from the `Repo`). */
export interface RecordsSnapshot {
  accounts: Account[];
  projects: Project[];
  milestones: Milestone[];
  tasks: Task[];
  commitments: Commitment[];
  people: PersonRef[];
}

export interface MapOptions {
  /** The meeting's room: narrows matching through `ROOM_RECORDS`. */
  zoneId: string;
  meetingId: string;
  nextId?: () => string;
  /**
   * Phase 3: still-pending proposals from earlier meetings. A new proposal
   * that would set the same field of the same record to a different value
   * is flagged as conflicting with the pending one (never silently
   * overwriting it; approval of either then makes the other stale).
   */
  existingPending?: ProposedChange[];
}

/** True for a real calendar date in strict `YYYY-MM-DD` form. */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

interface Phase3ItemFields {
  kind?: ExtractionResult["tasks"][number]["kind"];
  evidence?: EvidenceSpan[];
  unresolvedFields?: UnresolvedField[];
}

/**
 * Attaches the Phase 3 fields an extraction item carries (evidence, kind)
 * plus the unresolved fields mapping discovered, omitting empty ones so
 * legacy fixture changes stay byte-identical. Suggestions always need
 * review: they were not decided in the meeting.
 */
function attachPhase3(
  change: ProposedChange,
  item: Phase3ItemFields,
  unresolved: UnresolvedField[],
): ProposedChange {
  const merged = [...new Set([...unresolved, ...(item.unresolvedFields ?? [])])];
  return {
    ...change,
    ...(item.evidence !== undefined && item.evidence.length > 0 ? { evidence: item.evidence } : {}),
    ...(item.kind !== undefined ? { kind: item.kind } : {}),
    ...(merged.length > 0 ? { unresolvedFields: merged } : {}),
    needsReview: change.needsReview || merged.length > 0 || item.kind === "suggestion",
  };
}

function mergeEvidence(
  a: EvidenceSpan[] | undefined,
  b: EvidenceSpan[] | undefined,
): EvidenceSpan[] | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  const seen = new Set(a.map((s) => `${s.start}:${s.end}:${s.quote}`));
  const merged = [...a];
  for (const span of b) {
    const key = `${span.start}:${span.end}:${span.quote}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(span);
    }
  }
  return merged;
}

/**
 * Collapses duplicate mentions of the same action inside one meeting
 * (the same commitment restated by two speakers) into a single item,
 * keeping every supporting quote. Distinct actions are untouched.
 */
function dedupeExtraction(extraction: ExtractionResult): ExtractionResult {
  const dedupe = <T extends Phase3ItemFields>(items: T[], signature: (item: T) => string): T[] => {
    const bySignature = new Map<string, T>();
    const order: T[] = [];
    for (const item of items) {
      const key = signature(item);
      const existing = bySignature.get(key);
      if (existing === undefined) {
        bySignature.set(key, item);
        order.push(item);
      } else {
        const mergedEvidence = mergeEvidence(existing.evidence, item.evidence);
        if (mergedEvidence !== undefined) existing.evidence = mergedEvidence;
      }
    }
    return order;
  };
  const tasks = dedupe(extraction.tasks, (t) =>
    ["task", t.action, norm(t.title), norm(t.ownerName ?? ""), t.dueDate ?? ""].join("|"));
  const commitments = dedupe(extraction.commitments, (c) =>
    ["commitment", norm(c.text), norm(c.accountName), c.dueDate ?? ""].join("|"));
  const milestoneChanges = dedupe(extraction.milestoneChanges, (m) =>
    ["milestone", norm(m.projectName), norm(m.milestoneName), m.newTargetDate].join("|"));

  // Cross-type duplicates (Phase 3 follow-up): the same action emitted as
  // both a task and a commitment (seen in live results) becomes one
  // proposal. The commitment survives only when its own evidence states a
  // commitment to the account — commitment language, or the account named
  // in the quote; otherwise the action was an internal task and the task
  // survives. The loser's evidence merges into the survivor either way.
  const keptTasks = [...tasks];
  const keptCommitments: typeof commitments = [];
  for (const commitment of commitments) {
    const quoteText = (commitment.evidence ?? []).map((s) => s.quote).join(" ");
    const accountTokens = contentTokens(commitment.accountName);
    const quoteTokens = new Set(contentTokens(quoteText));
    const statesCommitment =
      /\b(commit|promise|assure|guarantee)\b/i.test(quoteText) ||
      (accountTokens.length > 0 && accountTokens.every((t) => quoteTokens.has(t)));
    let matchedTask: (typeof keptTasks)[number] | undefined;
    for (const task of keptTasks) {
      if (tokenJaccard(task.title, commitment.text) >= 0.6) {
        matchedTask = task;
        break;
      }
    }
    if (matchedTask === undefined) {
      keptCommitments.push(commitment);
      continue;
    }
    if (statesCommitment) {
      // Commitment survives; the duplicate task is dropped.
      const mergedEvidence = mergeEvidence(commitment.evidence, matchedTask.evidence);
      if (mergedEvidence !== undefined) commitment.evidence = mergedEvidence;
      keptCommitments.push(commitment);
      keptTasks.splice(keptTasks.indexOf(matchedTask), 1);
    } else {
      // Task survives; the duplicate commitment is dropped.
      const mergedEvidence = mergeEvidence(matchedTask.evidence, commitment.evidence);
      if (mergedEvidence !== undefined) matchedTask.evidence = mergedEvidence;
    }
  }

  return {
    ...extraction,
    tasks: keptTasks,
    commitments: keptCommitments,
    milestoneChanges,
  };
}

function sameScope(a: ProposedChange, b: ProposedChange): boolean {
  if (a.targetId !== null && b.targetId !== null) {
    return a.targetId === b.targetId;
  }
  if (a.targetId !== null || b.targetId !== null) {
    return false;
  }
  if (a.type !== b.type) {
    return false;
  }
  const identityFields =
    a.type === "milestone_date"
      ? ["projectName", "milestoneName"]
      : a.type.startsWith("commitment")
        ? ["accountName", "accountId"]
        : ["title"];
  return identityFields.every(
    (field) => JSON.stringify(a.after[field] ?? null) === JSON.stringify(b.after[field] ?? null),
  );
}

function conflictingFields(a: ProposedChange, b: ProposedChange): string[] {
  const fields: string[] = [];
  for (const field of Object.keys(a.after)) {
    if (field === "status") continue;
    if (field in b.after && JSON.stringify(a.after[field]) !== JSON.stringify(b.after[field])) {
      fields.push(field);
    }
  }
  return fields;
}

function markConflict(a: ProposedChange, otherId: string): void {
  const conflicts = new Set(a.conflictsWith ?? []);
  conflicts.add(otherId);
  a.conflictsWith = [...conflicts];
  const unresolved = new Set(a.unresolvedFields ?? []);
  unresolved.add("conflict");
  a.unresolvedFields = [...unresolved];
  a.needsReview = true;
}

/**
 * Flags proposals that set the same field of the same record to different
 * values — within this meeting (conflicting speakers) and against pending
 * proposals from earlier meetings. Identical mapped outcomes of different
 * extraction items are dropped as duplicates after the first.
 */
function settleConflicts(changes: ProposedChange[], existingPending: ProposedChange[]): ProposedChange[] {
  const seen = new Set<string>();
  const unique = changes.filter((change) => {
    const key = [
      change.type,
      change.targetId ?? "",
      JSON.stringify(change.before ?? null),
      JSON.stringify(change.after),
    ].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      const a = unique[i];
      const b = unique[j];
      if (sameScope(a, b) && conflictingFields(a, b).length > 0) {
        markConflict(a, b.id);
        markConflict(b, a.id);
      }
    }
    for (const existing of existingPending) {
      if (existing.id === unique[i].id) continue;
      if (sameScope(unique[i], existing) && conflictingFields(unique[i], existing).length > 0) {
        markConflict(unique[i], existing.id);
      }
    }
  }
  return unique;
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Spoken names lose hyphens and may include a project prefix such as "Acme go live". */
function matchMilestone(candidates: Milestone[], wanted: string): Milestone | null {
  const spoken = (name: string) => norm(name.replace(/[-‐‑]/g, " "));
  const target = spoken(wanted);
  if (!target) return null;
  const exact = candidates.filter(m => spoken(m.name) === target);
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  const matches = candidates.filter(m => {
    const name = spoken(m.name);
    return name && (` ${target} `.includes(` ${name} `) || ` ${name} `.includes(` ${target} `));
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** Exact normalised match, else the single candidate containing (or contained in) the name. */
function matchByName<T>(candidates: T[], names: (item: T) => string[], wanted: string): T | null {
  const target = norm(wanted);
  const exact = candidates.find((item) => names(item).some((name) => norm(name) === target));
  if (exact !== undefined) {
    return exact;
  }
  const loose = candidates.filter((item) =>
    names(item).some((name) => {
      const candidate = norm(name);
      return candidate.includes(target) || target.includes(candidate);
    }),
  );
  return loose.length === 1 ? loose[0] : null;
}

function tokens(value: string): Set<string> {
  return new Set(
    norm(value)
      .split(/[^a-z0-9-]+/g)
      .filter((token) => token.length > 0),
  );
}

function sharedTokens(a: string, b: string): number {
  const left = tokens(a);
  let shared = 0;
  for (const token of tokens(b)) {
    if (left.has(token)) {
      shared += 1;
    }
  }
  return shared;
}

interface RoomScope {
  accountId: string | null;
  projectId: string | null;
}

/**
 * A room narrows matching only to a record this workspace has. The rooms name the demo
 * records, which an organisation created by its team does not hold; there the room is
 * ignored rather than narrowing every match to nothing.
 */
function roomScope(zoneId: string, snapshot: RecordsSnapshot): RoomScope {
  const none = { accountId: null, projectId: null };
  const room = ROOM_RECORDS[zoneId];
  if (!room) {
    return none;
  }
  if (room.kind === "project") {
    const project = snapshot.projects.find((p) => p.id === room.recordId);
    return project ? { accountId: project.accountId, projectId: project.id } : none;
  }
  return snapshot.accounts.some((a) => a.id === room.recordId) ? { accountId: room.recordId, projectId: null } : none;
}

function projectsInScope(snapshot: RecordsSnapshot, scope: RoomScope): Project[] {
  if (scope.projectId) {
    return snapshot.projects.filter((p) => p.id === scope.projectId);
  }
  if (scope.accountId) {
    return snapshot.projects.filter((p) => p.accountId === scope.accountId);
  }
  return snapshot.projects;
}

function tasksInScope(snapshot: RecordsSnapshot, scope: RoomScope): Task[] {
  if (scope.projectId) {
    return snapshot.tasks.filter((t) => t.projectId === scope.projectId);
  }
  if (scope.accountId) {
    const projectIds = new Set(
      snapshot.projects.filter((p) => p.accountId === scope.accountId).map((p) => p.id),
    );
    return snapshot.tasks.filter(
      (t) =>
        t.accountId === scope.accountId || (t.projectId !== null && projectIds.has(t.projectId)),
    );
  }
  return snapshot.tasks;
}

function commitmentsInScope(snapshot: RecordsSnapshot, scope: RoomScope): Commitment[] {
  if (!scope.accountId) {
    return snapshot.commitments;
  }
  return snapshot.commitments.filter((c) => c.accountId === scope.accountId);
}

function findPerson(people: PersonRef[], ownerName: string): PersonRef | null {
  return matchByName(people, (p) => [p.name, p.id], ownerName);
}

/**
 * Maps an extraction to proposed changes against a records snapshot (pure). The meeting's
 * room narrows the matching; anything that does not match confidently becomes a change
 * with `targetId` null and `needsReview` true, carrying the extracted names for the reviewer.
 */
export function mapExtractionToChanges(
  extraction: ExtractionResult,
  snapshot: RecordsSnapshot,
  options: MapOptions,
): ProposedChange[] {
  const nextId = options.nextId ?? randomUUID;
  const scope = roomScope(options.zoneId, snapshot);
  const changes: ProposedChange[] = [];
  const deduped = dedupeExtraction(extraction);

  for (const item of deduped.milestoneChanges) {
    changes.push(mapMilestoneChange(item, snapshot, scope, options.meetingId, nextId()));
  }
  for (const item of deduped.commitments) {
    changes.push(mapCommitment(item, snapshot, scope, options.meetingId, nextId()));
  }
  for (const item of deduped.tasks) {
    changes.push(...mapTask(item, snapshot, scope, options.meetingId, nextId));
  }
  return settleConflicts(changes, options.existingPending ?? []);
}

function mapMilestoneChange(
  item: ExtractionResult["milestoneChanges"][number],
  snapshot: RecordsSnapshot,
  scope: RoomScope,
  meetingId: string,
  id: string,
): ProposedChange {
  const base = { id, type: "milestone_date", status: "pending", sourceMeetingId: meetingId } as const;
  const project = matchByName(
    projectsInScope(snapshot, scope),
    (p) => [p.name],
    item.projectName,
  );
  const milestone =
    project === null
      ? null
      : matchMilestone(
          snapshot.milestones.filter((m) => m.projectId === project.id),
          item.milestoneName,
        );
  const unresolved: UnresolvedField[] = [];
  if (!isIsoDate(item.newTargetDate)) {
    unresolved.push("date");
  }
  if (project === null || milestone === null) {
    unresolved.push(project === null ? "project" : "milestone");
    return attachPhase3({
      ...base,
      targetId: null,
      before: null,
      after: {
        projectName: item.projectName,
        milestoneName: item.milestoneName,
        newTargetDate: item.newTargetDate,
      },
      needsReview: true,
    }, item, unresolved);
  }
  return attachPhase3({
    ...base,
    targetId: milestone.id,
    before: { targetDate: milestone.targetDate },
    after: { targetDate: item.newTargetDate },
    needsReview: false,
  }, item, unresolved);
}

function mapCommitment(
  item: ExtractionResult["commitments"][number],
  snapshot: RecordsSnapshot,
  scope: RoomScope,
  meetingId: string,
  id: string,
): ProposedChange {
  const scoped = commitmentsInScope(snapshot, scope);
  const account = matchByName(
    scope.accountId ? snapshot.accounts.filter((a) => a.id === scope.accountId) : snapshot.accounts,
    (a) => [a.name],
    item.accountName,
  );
  const dateInvalid = item.dueDate !== undefined && !isIsoDate(item.dueDate);
  const validDueDate = dateInvalid ? undefined : item.dueDate;
  const baseUnresolved: UnresolvedField[] = dateInvalid ? ["date"] : [];
  if (account === null) {
    return attachPhase3({
      id,
      type: "commitment_create",
      status: "pending",
      targetId: null,
      before: null,
      after: { accountName: item.accountName, text: item.text, dueDate: validDueDate ?? null },
      needsReview: true,
      sourceMeetingId: meetingId,
    }, item, [...baseUnresolved, "account"]);
  }
  const candidates = scoped.filter((c) => c.accountId === account.id);
  const same = candidates.find((c) => norm(c.text) === norm(item.text)) ?? null;
  const restated =
    same ??
    (candidates.length === 1 && sharedTokens(candidates[0].text, item.text) >= 2
      ? candidates[0]
      : null);
  if (restated === null) {
    return attachPhase3({
      id,
      type: "commitment_create",
      status: "pending",
      targetId: null,
      before: null,
      after: { accountId: account.id, text: item.text, dueDate: validDueDate ?? null },
      needsReview: false,
      sourceMeetingId: meetingId,
    }, item, baseUnresolved);
  }
  const after: Record<string, unknown> = { text: item.text };
  if (validDueDate !== undefined) {
    after["dueDate"] = validDueDate;
  }
  return attachPhase3({
    id,
    type: "commitment_update",
    status: "pending",
    targetId: restated.id,
    before: { text: restated.text, dueDate: restated.dueDate },
    after,
    needsReview: false,
    sourceMeetingId: meetingId,
  }, item, baseUnresolved);
}

function mapTask(
  item: ExtractionResult["tasks"][number],
  snapshot: RecordsSnapshot,
  scope: RoomScope,
  meetingId: string,
  nextId: () => string,
): ProposedChange[] {
  if (item.action === "create") {
    return [mapTaskCreate(item, snapshot, scope, meetingId, nextId())];
  }
  return mapTaskUpdate(item, snapshot, scope, meetingId, nextId);
}

function taskHome(
  snapshot: RecordsSnapshot,
  scope: RoomScope,
): { projectId: string | null; accountId: string | null; review: boolean } {
  if (scope.projectId) {
    return { projectId: scope.projectId, accountId: null, review: false };
  }
  if (scope.accountId) {
    const projects = projectsInScope(snapshot, scope);
    if (projects.length === 1) {
      return { projectId: projects[0].id, accountId: null, review: false };
    }
    return { projectId: null, accountId: scope.accountId, review: projects.length !== 0 };
  }
  const projects = snapshot.projects;
  if (projects.length === 1) {
    return { projectId: projects[0].id, accountId: null, review: true };
  }
  return { projectId: null, accountId: null, review: true };
}

function mapTaskCreate(
  item: ExtractionResult["tasks"][number],
  snapshot: RecordsSnapshot,
  scope: RoomScope,
  meetingId: string,
  id: string,
): ProposedChange {
  const owner = item.ownerName ? findPerson(snapshot.people, item.ownerName) : null;
  const home = taskHome(snapshot, scope);
  const after: Record<string, unknown> = {
    title: item.title,
    ownerId: owner?.id ?? null,
    projectId: home.projectId,
    status: "todo",
  };
  if (home.accountId) {
    after["accountId"] = home.accountId;
  }
  const unresolved: UnresolvedField[] = [];
  if (owner === null) {
    // No owner named, or a name that matches nobody: stays unassigned and
    // is flagged for clarification instead of guesses.
    unresolved.push("owner");
  }
  if (home.projectId === null && !home.accountId) {
    unresolved.push("project");
  }
  if (item.dueDate !== undefined) {
    if (isIsoDate(item.dueDate)) {
      after["dueDate"] = item.dueDate;
    } else {
      unresolved.push("date");
    }
  }
  return attachPhase3({
    id,
    type: "task_create",
    status: "pending",
    targetId: null,
    before: null,
    after,
    needsReview: (item.ownerName !== undefined && owner === null) || home.review,
    sourceMeetingId: meetingId,
  }, item, unresolved);
}

function mapTaskUpdate(
  item: ExtractionResult["tasks"][number],
  snapshot: RecordsSnapshot,
  scope: RoomScope,
  meetingId: string,
  nextId: () => string,
): ProposedChange[] {
  const task = matchByName(
    tasksInScope(snapshot, scope),
    (t) => [t.title],
    item.matchHint ?? item.title,
  );
  const dateInvalid = item.dueDate !== undefined && !isIsoDate(item.dueDate);
  if (task === null) {
    const unresolved: UnresolvedField[] = ["target"];
    if (item.ownerName !== undefined && findPerson(snapshot.people, item.ownerName) === null) {
      unresolved.push("owner");
    }
    if (dateInvalid) {
      unresolved.push("date");
    }
    return [
      attachPhase3({
        id: nextId(),
        type: "task_update",
        status: "pending",
        targetId: null,
        before: null,
        after: {
          title: item.title,
          ownerName: item.ownerName ?? null,
          dueDate: dateInvalid ? null : (item.dueDate ?? null),
          matchHint: item.matchHint ?? null,
        },
        needsReview: true,
        sourceMeetingId: meetingId,
      }, item, unresolved),
    ];
  }
  const changes: ProposedChange[] = [];
  const owner = item.ownerName ? findPerson(snapshot.people, item.ownerName) : undefined;
  if (item.ownerName !== undefined) {
    if (owner && owner.id !== task.ownerId) {
      changes.push(attachPhase3({
        id: nextId(),
        type: "task_reassign",
        status: "pending",
        targetId: task.id,
        before: { ownerId: task.ownerId },
        after: { ownerId: owner.id },
        needsReview: false,
        sourceMeetingId: meetingId,
      }, item, dateInvalid ? ["date"] : []));
    } else if (!owner) {
      changes.push(attachPhase3({
        id: nextId(),
        type: "task_reassign",
        status: "pending",
        targetId: task.id,
        before: { ownerId: task.ownerId },
        after: { ownerName: item.ownerName },
        needsReview: true,
        sourceMeetingId: meetingId,
      }, item, ["owner"]));
    }
  }
  const updateAfter: Record<string, unknown> = {};
  if (!dateInvalid && item.dueDate !== undefined && item.dueDate !== task.dueDate) {
    updateAfter["dueDate"] = item.dueDate;
  }
  if (norm(item.title) !== norm(task.title)) {
    updateAfter["title"] = item.title;
  }
  if (Object.keys(updateAfter).length > 0) {
    const before: Record<string, unknown> = {};
    if ("dueDate" in updateAfter) {
      before["dueDate"] = task.dueDate;
    }
    if ("title" in updateAfter) {
      before["title"] = task.title;
    }
    changes.push(attachPhase3({
      id: nextId(),
      type: "task_update",
      status: "pending",
      targetId: task.id,
      before,
      after: updateAfter,
      needsReview: false,
      sourceMeetingId: meetingId,
    }, item, dateInvalid ? ["date"] : []));
  }
  return changes;
}
