import { randomUUID } from "node:crypto";
import {
  approvalBlockers,
  DEMO_ACCOUNT,
  DEMO_COMMITMENT,
  DEMO_CONTACT,
  DEMO_MILESTONE,
  DEMO_PEOPLE,
  DEMO_PROJECT,
  DEMO_TASKS,
  WORKSPACE_ID,
  type Account,
  type AuthClaims,
  type ChatMessage,
  type Commitment,
  type Contact,
  type Decision,
  type Meeting,
  type Milestone,
  type PersonRef,
  type Project,
  type ProposedChange,
  type ProposedChangeQuery,
  type Task,
} from "@office/shared";
import { UnauthorizedError } from "../auth/verify.js";
import { InMemoryJobBackend, type JobBackend } from "../indexing/jobs.js";
import { contentHash as memoryContentHash, type EntityLink } from "../memory/documents.js";

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

/**
 * A customer or project name already used in this workspace (user-flow step 3). Names are
 * how people and Ask refer to records, so two with the same name would be ambiguous.
 * HTTP 409 `duplicate_name`.
 */
export class DuplicateNameError extends Error {
  constructor(kind: "customer" | "project", name: string) {
    super(`a ${kind} named "${name}" already exists`);
    this.name = "DuplicateNameError";
  }
}

/** True when `name` matches an existing name, ignoring case and outer spaces. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Approving or rejecting a change that is no longer pending (P3-B turns this into 409). */
export class NotPendingError extends Error {
  readonly changeId: string;

  constructor(changeId: string) {
    super(`change ${changeId} is no longer pending`);
    this.name = "NotPendingError";
    this.changeId = changeId;
  }
}

/**
 * V2 stale conflict (Phase 1, task 1B.2; 1A.1 D11): the proposal's
 * expected state no longer matches the target's stored state. HTTP 409
 * `stale_conflict`; the caller must review afresh. Distinct from
 * `NotPendingError` (change no longer pending).
 */
/**
 * Phase 3: approving a proposal that still needs clarification (a
 * conflicting proposal exists, or its target record was never resolved).
 * HTTP 409 `approval_blocked`; reject it or resolve the conflict first.
 */
export class ApprovalBlockedError extends Error {
  readonly changeId: string;
  readonly blockers: string[];

  constructor(changeId: string, blockers: string[]) {
    super(`change ${changeId} needs clarification before approval (${blockers.join("; ")})`);
    this.name = "ApprovalBlockedError";
    this.changeId = changeId;
    this.blockers = blockers;
  }
}

/** Apply the same approval error semantics before either repository mutates a record. */
export function assertApprovable(change: ProposedChange, pendingIds?: ReadonlySet<string>): void {
  const blockers = approvalBlockers(change, pendingIds);
  if (blockers.length === 0) return;
  // A legacy update with no target and no review context is a missing
  // record (404). New creates may also lack a target but pass the guard above.
  if (change.targetId === null && !change.needsReview &&
      !change.unresolvedFields?.length && !change.conflictsWith?.length && !change.evidence?.length) {
    throw new NotFoundError(`change ${change.id} matches no target`);
  }
  throw new ApprovalBlockedError(change.id, blockers);
}

export class StaleConflictError extends Error {
  readonly changeId: string;
  readonly currentRevision: number;
  readonly expectedRevision: number;

  constructor(changeId: string, currentRevision: number, expectedRevision: number) {
    super(`change ${changeId} is stale (current ${currentRevision}, expected ${expectedRevision})`);
    this.name = "StaleConflictError";
    this.changeId = changeId;
    this.currentRevision = currentRevision;
    this.expectedRevision = expectedRevision;
  }
}

export interface Membership {
  userId: string;
  workspaceId: string;
  role: string;
}

export interface AuditRow {
  id: string;
  workspaceId: string;
  actorId: string;
  action: "approve" | "reject";
  table: string;
  rowId: string;
  /** Actual stored before/after (V2-1B), never a copy of the proposal. */
  before: unknown;
  after: unknown;
  /** Owning change id; null for pre-V2 legacy rows (unknown provenance). */
  changeId: string | null;
  /** Target revision after the event; null for legacy rows. */
  revision?: number | null;
  ts: number;
}

export interface TaskFilter {
  projectId?: string;
  accountId?: string;
  ownerId?: string;
}

export interface MeetingInput {
  /** Caller-chosen meeting id (Phase 3 keyed submissions); random when omitted. */
  id?: string;
  zoneId: string;
  transcript: string;
  summary: string;
  decisions: Decision[];
  /** Phase 6 (P6-B): the booking's agenda, stored with the meeting when booked. */
  agenda?: string;
  /** Phase 6 (P6-B): the booking this meeting was processed from, if any. */
  bookingId?: string;
  /** Phase 3: client idempotency key; a replay returns the original meeting. */
  clientRequestId?: string;
  /**
   * Phase 4 meeting-links repair: validated meeting→entity links resolved
   * by the HTTP route from authorised, unambiguous context (room record
   * or an existing proposal target's project). Persisted atomically with
   * the meeting — never as a post-commit repair. Unresolved contexts
   * pass no links and stay unlinked.
   */
  entityLinks?: EntityLink[];
  /**
   * V2-3B.2: the durable live session this meeting was saved from.
   * Live-origin meetings are participant-readable only; fixture/paste/
   * legacy meetings (no session) keep workspace-member reads.
   */
  liveSessionId?: string;
  /** In-memory parity for the Postgres participant bindings. */
  liveParticipantUserIds?: string[];
}

/** Mirror for meeting links when the in-memory memory store is wired (deps). */
export interface MeetingLinkSink {
  registerSource?(
    claims: AuthClaims,
    kind: "meeting" | "project" | "account" | "task" | "milestone" | "commitment",
    id: string,
  ): Promise<void>;
  addLink(claims: AuthClaims, link: EntityLink): Promise<void>;
}

/**
 * The server's data access (ARCHITECTURE.md 12.4). Every call takes the caller's `AuthClaims`;
 * reads are scoped to the claims' workspace and writes check membership first. `approveChange`
 * and `rejectChange` each apply in one transaction (in memory here; Postgres in P2-C).
 */
export interface Repo {
  member(claims: AuthClaims): Promise<Membership | null>;
  people(claims: AuthClaims): Promise<PersonRef[]>;
  account(claims: AuthClaims, id: string): Promise<Account | null>;
  accounts(claims: AuthClaims): Promise<Account[]>;
  contacts(claims: AuthClaims, accountId: string): Promise<Contact[]>;
  project(claims: AuthClaims, id: string): Promise<Project | null>;
  projects(claims: AuthClaims): Promise<Project[]>;
  /** A new customer owned by the caller; `DuplicateNameError` when the name is taken. */
  createAccount(claims: AuthClaims, input: { name: string; dealStage: string }): Promise<Account>;
  /** A new project under one of the workspace's customers (`NotFoundError` otherwise). */
  createProject(claims: AuthClaims, input: { name: string; accountId: string }): Promise<Project>;
  milestone(claims: AuthClaims, id: string): Promise<Milestone | null>;
  milestones(claims: AuthClaims, projectId: string): Promise<Milestone[]>;
  task(claims: AuthClaims, id: string): Promise<Task | null>;
  tasks(claims: AuthClaims, filter?: TaskFilter): Promise<Task[]>;
  commitment(claims: AuthClaims, id: string): Promise<Commitment | null>;
  commitments(claims: AuthClaims, accountId: string): Promise<Commitment[]>;
  createMeeting(claims: AuthClaims, input: MeetingInput): Promise<Meeting>;
  /**
   * Phase 3: persist a meeting and its proposals atomically, single-winner
   * per clientRequestId. Concurrent or replayed submissions with the same
   * key return the original meeting with `created: false` and save nothing
   * new, even if the winner's caller died after choosing fresh proposal
   * ids — the meeting only exists together with its original proposals.
   */
  saveMeetingWithChanges?(
    claims: AuthClaims,
    input: MeetingInput,
    changes: ProposedChange[],
  ): Promise<{ meeting: Meeting; created: boolean }>;
  meeting(claims: AuthClaims, id: string): Promise<Meeting | null>;
  meetings(claims: AuthClaims): Promise<Meeting[]>;
  /** Links persisted atomically with a meeting (Phase 4 meeting-links repair). */
  linksForMeeting?(claims: AuthClaims, meetingId: string): Promise<EntityLink[]>;
  saveChanges(claims: AuthClaims, changes: ProposedChange[]): Promise<void>;
  change(claims: AuthClaims, id: string): Promise<ProposedChange | null>;
  changes(claims: AuthClaims, query?: ProposedChangeQuery): Promise<ProposedChange[]>;
  approveChange(claims: AuthClaims, id: string): Promise<void>;
  rejectChange(claims: AuthClaims, id: string): Promise<void>;
  audit(claims: AuthClaims): Promise<AuditRow[]>;
  snapshots?(claims: AuthClaims): Promise<import("../memory/history.js").Snapshot[]>;
  /** Idempotent initial capture of current milestone state for history (V2-1B). */
  captureInitialMilestones?(claims: AuthClaims): Promise<number>;
  saveChat(claims: AuthClaims, input: { name: string; text: string }): Promise<ChatMessage>;
  chat(claims: AuthClaims, limit?: number): Promise<ChatMessage[]>;
}

type ChangeTable = "milestones" | "commitments" | "tasks";

function tableFor(type: ProposedChange["type"]): ChangeTable {
  if (type === "milestone_date") {
    return "milestones";
  }
  if (type === "commitment_update" || type === "commitment_create") {
    return "commitments";
  }
  return "tasks";
}

function kindFor(type: ProposedChange["type"]): "milestone" | "commitment" | "task" {
  if (type === "milestone_date") return "milestone";
  if (type === "commitment_update" || type === "commitment_create") return "commitment";
  return "task";
}

/** In-memory repo over the shared demo data, used until P2-C lands the Postgres repo. */
export class InMemoryRepo implements Repo {
  private readonly accountsById = new Map<string, Account>();
  private readonly contactsList: Contact[] = [];
  private readonly projectsById = new Map<string, Project>();
  private readonly milestonesById = new Map<string, Milestone>();
  private readonly tasksById = new Map<string, Task>();
  private readonly commitmentsById = new Map<string, Commitment>();
  private readonly meetingsById = new Map<string, Meeting>();
  private readonly changesById = new Map<string, ProposedChange>();
  private readonly auditRows: AuditRow[] = [];
  private readonly chatMessages: ChatMessage[] = [];
  /** Per-record revision (V2-1B); seeded records start at 1. */
  private readonly revisions = new Map<string, number>();
  /** Target revision captured when each proposal was saved (1B.2 stale check). */
  private readonly expectedAtProposal = new Map<string, number>();
  /** Initial + per-approval snapshots for as-of history (1B.3). */
  private readonly historySnapshots: Array<{ id: string; workspaceId: string; rowId: string; revision: number; values: Record<string, unknown>; ts: number }> = [];
  /** Indexing outbox (transactional enqueue, task 1D.1 mirror). */
  private readonly jobs: JobBackend;
  private readonly jobModelKey: string;
  /** Meeting→entity links saved with their meeting (Phase 4 repair). */
  private readonly meetingLinks = new Map<string, EntityLink>();
  /** Live-origin meetings (V2-3B.2): participant-only reads, keyed by meeting id. */
  private readonly liveAccess = new Map<string, { sessionId: string; participants: Set<string> }>();
  private readonly linkSink?: MeetingLinkSink;

  /** The one workspace this repo holds: the demo workspace, or a guest demo's own copy. */
  private readonly workspaceId: string;

  constructor(opts?: { jobs?: JobBackend; modelKey?: string; linkSink?: MeetingLinkSink; workspaceId?: string }) {
    this.workspaceId = opts?.workspaceId ?? WORKSPACE_ID;
    this.jobs = opts?.jobs ?? new InMemoryJobBackend();
    this.jobModelKey = opts?.modelKey ?? "fake-1";
    this.linkSink = opts?.linkSink;
    this.accountsById.set(DEMO_ACCOUNT.id, structuredClone(DEMO_ACCOUNT));
    this.contactsList.push(structuredClone(DEMO_CONTACT));
    this.projectsById.set(DEMO_PROJECT.id, structuredClone(DEMO_PROJECT));
    this.milestonesById.set(DEMO_MILESTONE.id, structuredClone(DEMO_MILESTONE));
    for (const task of DEMO_TASKS) {
      this.tasksById.set(task.id, structuredClone(task));
    }
    this.commitmentsById.set(DEMO_COMMITMENT.id, structuredClone(DEMO_COMMITMENT));
    for (const id of [DEMO_MILESTONE.id, ...DEMO_TASKS.map((t) => t.id), DEMO_COMMITMENT.id]) {
      this.revisions.set(id, 1);
    }
  }

  private allowed(claims: AuthClaims): boolean {
    return claims.workspaceId === this.workspaceId;
  }

  /** Live-origin meetings are visible only to their session participants. */
  private visibleLiveMeeting(claims: AuthClaims, meetingId: string): boolean {
    const entry = this.liveAccess.get(meetingId);
    return entry === undefined || entry.participants.has(claims.userId);
  }

  private recordLiveAccess(claims: AuthClaims, meeting: Meeting, input: MeetingInput): void {
    if (input.liveSessionId === undefined) return;
    const participants = new Set(input.liveParticipantUserIds ?? []);
    participants.add(claims.userId);
    this.liveAccess.set(meeting.id, { sessionId: input.liveSessionId, participants });
  }

  private checkMember(claims: AuthClaims): void {
    if (!this.allowed(claims)) {
      throw new UnauthorizedError("not a member of this workspace");
    }
  }

  async member(claims: AuthClaims): Promise<Membership | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return { userId: claims.userId, workspaceId: claims.workspaceId, role: "member" };
  }

  async people(claims: AuthClaims): Promise<PersonRef[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return DEMO_PEOPLE.map((p) => ({ id: p.key, name: p.name }));
  }

  async account(claims: AuthClaims, id: string): Promise<Account | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.accountsById.get(id) ?? null);
  }

  async accounts(claims: AuthClaims): Promise<Account[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone([...this.accountsById.values()]);
  }

  async contacts(claims: AuthClaims, accountId: string): Promise<Contact[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(this.contactsList.filter((c) => c.accountId === accountId));
  }

  async project(claims: AuthClaims, id: string): Promise<Project | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.projectsById.get(id) ?? null);
  }

  async projects(claims: AuthClaims): Promise<Project[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone([...this.projectsById.values()]);
  }

  async createAccount(claims: AuthClaims, input: { name: string; dealStage: string }): Promise<Account> {
    this.checkMember(claims);
    if ([...this.accountsById.values()].some((a) => sameName(a.name, input.name))) {
      throw new DuplicateNameError("customer", input.name);
    }
    const account: Account = { id: randomUUID(), name: input.name, dealStage: input.dealStage, ownerId: claims.userId };
    this.accountsById.set(account.id, account);
    this.revisions.set(account.id, 1);
    return structuredClone(account);
  }

  async createProject(claims: AuthClaims, input: { name: string; accountId: string }): Promise<Project> {
    this.checkMember(claims);
    if (!this.accountsById.has(input.accountId)) {
      throw new NotFoundError(`unknown customer ${input.accountId}`);
    }
    if ([...this.projectsById.values()].some((p) => sameName(p.name, input.name))) {
      throw new DuplicateNameError("project", input.name);
    }
    const project: Project = { id: randomUUID(), accountId: input.accountId, name: input.name, ownerId: claims.userId };
    this.projectsById.set(project.id, project);
    this.revisions.set(project.id, 1);
    return structuredClone(project);
  }

  async milestone(claims: AuthClaims, id: string): Promise<Milestone | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.milestonesById.get(id) ?? null);
  }

  async milestones(claims: AuthClaims, projectId: string): Promise<Milestone[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone([...this.milestonesById.values()].filter((m) => m.projectId === projectId));
  }

  async task(claims: AuthClaims, id: string): Promise<Task | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.tasksById.get(id) ?? null);
  }

  async tasks(claims: AuthClaims, filter: TaskFilter = {}): Promise<Task[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      [...this.tasksById.values()].filter(
        (t) =>
          (filter.projectId === undefined || t.projectId === filter.projectId) &&
          (filter.accountId === undefined || t.accountId === filter.accountId) &&
          (filter.ownerId === undefined || t.ownerId === filter.ownerId),
      ),
    );
  }

  async commitment(claims: AuthClaims, id: string): Promise<Commitment | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.commitmentsById.get(id) ?? null);
  }

  async commitments(claims: AuthClaims, accountId: string): Promise<Commitment[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      [...this.commitmentsById.values()].filter((c) => c.accountId === accountId),
    );
  }

  /**
   * Validates and records a meeting's links before any indexing job for
   * the meeting is enqueued. Workspace/meeting are normalised from the
   * claims and the saved meeting; unknown or unresolved entities are
   * skipped (unresolved contexts stay unlinked), duplicates collapse.
   */
  private async persistMeetingLinks(
    claims: AuthClaims,
    meeting: Meeting,
    links: EntityLink[] | undefined,
  ): Promise<void> {
    if (!links || links.length === 0) {
      return;
    }
    const seen = new Set<string>();
    for (const link of links) {
      if (link.confidence === "unresolved") continue;
      const key = `${link.entityKind}|${link.entityId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const known =
        link.entityKind === "project"
          ? this.projectsById.has(link.entityId)
          : link.entityKind === "account"
            ? this.accountsById.has(link.entityId)
            : this.tasksById.has(link.entityId);
      if (!known) continue;
      const normalized: EntityLink = {
        workspaceId: claims.workspaceId,
        meetingId: meeting.id,
        entityKind: link.entityKind,
        entityId: link.entityId,
        confidence: link.confidence,
        source: link.source,
      };
      this.meetingLinks.set(`${claims.workspaceId}|${meeting.id}|${key}`, structuredClone(normalized));
      if (this.linkSink) {
        await this.linkSink.registerSource?.(claims, "meeting", meeting.id);
        await this.linkSink.registerSource?.(claims, link.entityKind, link.entityId);
        await this.linkSink.addLink(claims, normalized);
      }
    }
  }

  async linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      [...this.meetingLinks.values()].filter(
        (l) => l.workspaceId === claims.workspaceId && l.meetingId === meetingId,
      ),
    );
  }

  async createMeeting(claims: AuthClaims, input: MeetingInput): Promise<Meeting> {
    this.checkMember(claims);
    if (input.clientRequestId !== undefined) {
      const replay = [...this.meetingsById.values()].find(
        (m) => m.clientRequestId === input.clientRequestId,
      );
      if (replay !== undefined) {
        return structuredClone(replay);
      }
    }
    const meeting: Meeting = {
      id: input.id ?? randomUUID(),
      zoneId: input.zoneId,
      startedAt: Date.now(),
      transcript: input.transcript,
      summary: input.summary,
      decisions: structuredClone(input.decisions),
      ...(input.agenda !== undefined ? { agenda: input.agenda } : {}),
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
    };
    this.meetingsById.set(meeting.id, meeting);
    this.recordLiveAccess(claims, meeting, input);
    await this.persistMeetingLinks(claims, meeting, input.entityLinks);
    void this.jobs.enqueue(claims.workspaceId, {
      id: meeting.id,
      sourceType: "meeting",
      sourceId: meeting.id,
      revision: 1,
      contentHash: memoryContentHash(meeting.transcript),
      modelKey: this.jobModelKey,
    });
    return structuredClone(meeting);
  }

  async saveMeetingWithChanges(
    claims: AuthClaims,
    input: MeetingInput,
    changes: ProposedChange[],
  ): Promise<{ meeting: Meeting; created: boolean }> {
    this.checkMember(claims);
    // Single-winner check and insert happen with no await between them, so
    // concurrent callers cannot both win: the loser sees the original
    // meeting and its freshly generated proposals are never saved.
    if (input.clientRequestId !== undefined) {
      const replay = [...this.meetingsById.values()].find(
        (m) => m.clientRequestId === input.clientRequestId,
      );
      if (replay !== undefined) {
        return { meeting: structuredClone(replay), created: false };
      }
    }
    const meeting: Meeting = {
      id: input.id ?? randomUUID(),
      zoneId: input.zoneId,
      startedAt: Date.now(),
      transcript: input.transcript,
      summary: input.summary,
      decisions: structuredClone(input.decisions),
      ...(input.agenda !== undefined ? { agenda: input.agenda } : {}),
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
    };
    this.meetingsById.set(meeting.id, meeting);
    this.recordLiveAccess(claims, meeting, input);
    // Publish the proposals synchronously before yielding to the link sink.
    // A concurrent keyed replay can already see the meeting at that point.
    await this.saveChanges(claims, changes);
    await this.persistMeetingLinks(claims, meeting, input.entityLinks);
    void this.jobs.enqueue(claims.workspaceId, {
      id: meeting.id,
      sourceType: "meeting",
      sourceId: meeting.id,
      revision: 1,
      contentHash: memoryContentHash(meeting.transcript),
      modelKey: this.jobModelKey,
    });
    return { meeting: structuredClone(meeting), created: true };
  }

  async meeting(claims: AuthClaims, id: string): Promise<Meeting | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    if (!this.visibleLiveMeeting(claims, id)) {
      return null;
    }
    return structuredClone(this.meetingsById.get(id) ?? null);
  }

  async meetings(claims: AuthClaims): Promise<Meeting[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      [...this.meetingsById.values()].filter((m) => this.visibleLiveMeeting(claims, m.id)),
    );
  }

  async saveChanges(claims: AuthClaims, changes: ProposedChange[]): Promise<void> {
    this.checkMember(claims);
    for (const change of changes) {
      this.changesById.set(change.id, structuredClone(change));
      if (change.targetId !== null) {
        this.expectedAtProposal.set(change.id, this.revisions.get(change.targetId) ?? 1);
        // Transactional outbox: queued with the proposal, before approval.
        void this.jobs.enqueue(claims.workspaceId, {
          id: change.id,
          sourceType: kindFor(change.type),
          sourceId: change.targetId,
          revision: this.expectedAtProposal.get(change.id) ?? 1,
          contentHash: memoryContentHash(JSON.stringify(change.after)),
          modelKey: this.jobModelKey,
        });
      }
    }
  }

  async change(claims: AuthClaims, id: string): Promise<ProposedChange | null> {
    if (!this.allowed(claims)) {
      return null;
    }
    return structuredClone(this.changesById.get(id) ?? null);
  }

  async changes(claims: AuthClaims, query: ProposedChangeQuery = {}): Promise<ProposedChange[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      [...this.changesById.values()].filter(
        (c) =>
          (query.status === undefined || c.status === query.status) &&
          (query.meetingId === undefined || c.sourceMeetingId === query.meetingId),
      ),
    );
  }

  async approveChange(claims: AuthClaims, id: string): Promise<void> {
    this.checkMember(claims);
    const change = this.changesById.get(id);
    if (!change) {
      throw new NotFoundError(`unknown change ${id}`);
    }
    if (change.status !== "pending") {
      throw new NotPendingError(id);
    }
    // Phase 3: conflicting or unresolved-target proposals cannot be
    // approved until one side is rejected (no mutation, no audit row).
    const pendingIds = new Set(
      [...this.changesById.values()].filter((c) => c.status === "pending").map((c) => c.id),
    );
    assertApprovable(change, pendingIds);
    // V2-1B stale guard: expected revision must match the stored revision
    // before ANY mutation (rollback = no mutation, no audit).
    if (change.targetId !== null) {
      const expected = this.expectedAtProposal.get(change.id) ?? this.revisions.get(change.targetId) ?? 1;
      const current = this.revisions.get(change.targetId) ?? 1;
      if (current !== expected) {
        throw new StaleConflictError(change.id, current, expected);
      }
      const target = this.targetRecord(change);
      if (target === null) {
        throw new NotFoundError(`change ${change.id} matches no target`);
      }
      if (change.before !== null) {
        for (const [key, value] of Object.entries(change.before)) {
          if ((target as Record<string, unknown>)[key] !== value) {
            throw new StaleConflictError(change.id, current, expected);
          }
        }
      }
    }
    const actualBefore = this.snapshotFor(change);
    const rowId = this.applyChange(change);
    this.revisions.set(rowId, (this.revisions.get(rowId) ?? 0) + 1);
    void this.jobs.enqueue(claims.workspaceId, {
      id: `${change.id}:${rowId}`,
      sourceType: kindFor(change.type),
      sourceId: rowId,
      revision: this.revisions.get(rowId) ?? 1,
      contentHash: memoryContentHash(JSON.stringify(change.after)),
      modelKey: this.jobModelKey,
    });
    change.status = "approved";
    // Initial snapshot + per-approval snapshot for scoped as-of reads.
    const snapshotValues = this.snapshotAfter(change, rowId);
    this.historySnapshots.push({
      id: randomUUID(),
      workspaceId: claims.workspaceId,
      rowId,
      revision: this.revisions.get(rowId) ?? 1,
      values: (snapshotValues as Record<string, unknown> | unknown) as Record<string, unknown>,
      ts: Date.now(),
    });
    this.auditRows.push({
      id: randomUUID(),
      workspaceId: claims.workspaceId,
      actorId: claims.userId,
      action: "approve",
      table: tableFor(change.type),
      rowId,
      before: actualBefore,
      after: this.snapshotAfter(change, rowId),
      changeId: change.id,
      revision: this.revisions.get(rowId) ?? 1,
      ts: Date.now(),
    });
  }

  /** Current stored record for a change target (null for creates). */
  private targetRecord(change: ProposedChange): Milestone | Task | Commitment | null {
    if (change.targetId === null) {
      return null;
    }
    switch (change.type) {
      case "milestone_date":
        return this.milestonesById.get(change.targetId) ?? null;
      case "commitment_update":
      case "commitment_create":
        return change.type === "commitment_update"
          ? (this.commitmentsById.get(change.targetId) ?? null)
          : null;
      default:
        return this.tasksById.get(change.targetId) ?? null;
    }
  }

  private pickKeys(record: unknown, keys: string[]): Record<string, unknown> | null {
    if (record === null || typeof record !== "object") {
      return null;
    }
    const source = record as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of keys) out[key] = source[key];
    return out;
  }

  /** Actual stored before-values for the audit row (never a proposal copy). */
  private snapshotFor(change: ProposedChange): unknown {
    const target = this.targetRecord(change);
    if (target === null) {
      return change.before;
    }
    if (change.before === null) {
      return null;
    }
    return this.pickKeys(target, Object.keys(change.before));
  }

  /** Actual stored after-values for the audit row. */
  private snapshotAfter(change: ProposedChange, rowId: string): unknown {
    const afterObj = change.after as Record<string, unknown>;
    const keys = Object.keys(afterObj);
    switch (change.type) {
      case "milestone_date": {
        const record = this.milestonesById.get(rowId);
        return this.pickKeys(record, keys) ?? change.after;
      }
      case "commitment_update":
      case "commitment_create": {
        const record = this.commitmentsById.get(rowId);
        return this.pickKeys(record, keys) ?? change.after;
      }
      default: {
        const record = this.tasksById.get(rowId);
        return this.pickKeys(record, keys) ?? change.after;
      }
    }
  }

  async rejectChange(claims: AuthClaims, id: string): Promise<void> {
    this.checkMember(claims);
    const change = this.changesById.get(id);
    if (!change) {
      throw new NotFoundError(`unknown change ${id}`);
    }
    if (change.status !== "pending") {
      throw new NotPendingError(id);
    }
    change.status = "rejected";
    this.auditRows.push({
      id: randomUUID(),
      workspaceId: claims.workspaceId,
      actorId: claims.userId,
      action: "reject",
      table: tableFor(change.type),
      rowId: change.targetId ?? "",
      before: this.snapshotFor(change) ?? change.before,
      after: change.after,
      changeId: change.id,
      ts: Date.now(),
    });
  }

  async audit(claims: AuthClaims): Promise<AuditRow[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(this.auditRows);
  }

  async snapshots(claims: AuthClaims): Promise<import("../memory/history.js").Snapshot[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(
      this.historySnapshots
        .filter((s) => s.workspaceId === claims.workspaceId)
        .map((s) => ({
          id: s.id,
          workspaceId: s.workspaceId,
          table: "milestones" as const,
          rowId: s.rowId,
          revision: s.revision,
          values: s.values,
          ts: s.ts,
        })),
    );
  }

  async captureInitialMilestones(claims: AuthClaims): Promise<number> {
    this.checkMember(claims);
    let captured = 0;
    const now = Date.now();
    for (const milestone of this.milestonesById.values()) {
      // Workspace isolation: only milestones whose project belongs to this workspace
      // InMemoryRepo uses single WORKSPACE_ID, but we still check via allowed.
      if (!this.allowed(claims)) continue;
      const exists = this.historySnapshots.some((s) => s.workspaceId === claims.workspaceId && s.rowId === milestone.id);
      if (exists) continue;
      const revision = this.revisions.get(milestone.id) ?? 1;
      this.historySnapshots.push({
        id: randomUUID(),
        workspaceId: claims.workspaceId,
        rowId: milestone.id,
        revision,
        values: { targetDate: milestone.targetDate } as Record<string, unknown>,
        ts: now,
      });
      captured += 1;
    }
    return captured;
  }

  async saveChat(claims: AuthClaims, input: { name: string; text: string }): Promise<ChatMessage> {
    this.checkMember(claims);
    const message: ChatMessage = {
      id: randomUUID(),
      userId: claims.userId,
      name: input.name,
      text: input.text,
      ts: Date.now(),
    };
    this.chatMessages.push(message);
    return structuredClone(message);
  }

  async chat(claims: AuthClaims, limit = 50): Promise<ChatMessage[]> {
    if (!this.allowed(claims)) {
      return [];
    }
    return structuredClone(this.chatMessages.slice(-limit));
  }

  /** Applies one pending change to the records; answers the id of the row it touched. */
  private applyChange(change: ProposedChange): string {
    const after = change.after as Record<string, unknown>;
    const str = (value: unknown): string => {
      if (typeof value !== "string" || !value) {
        throw new NotFoundError(`change ${change.id} carries an invalid value`);
      }
      return value;
    };
    switch (change.type) {
      case "milestone_date": {
        const milestone = change.targetId ? this.milestonesById.get(change.targetId) : undefined;
        if (!milestone) {
          throw new NotFoundError(`change ${change.id} matches no milestone`);
        }
        milestone.targetDate = str(after["targetDate"]);
        milestone.sourceMeetingId = change.sourceMeetingId;
        return milestone.id;
      }
      case "commitment_update": {
        const commitment = change.targetId ? this.commitmentsById.get(change.targetId) : undefined;
        if (!commitment) {
          throw new NotFoundError(`change ${change.id} matches no commitment`);
        }
        if (after["text"] !== undefined) {
          commitment.text = str(after["text"]);
        }
        if (after["dueDate"] !== undefined) {
          commitment.dueDate = after["dueDate"] as string | null;
        }
        commitment.sourceMeetingId = change.sourceMeetingId;
        return commitment.id;
      }
      case "commitment_create": {
        const commitment: Commitment = {
          id: randomUUID(),
          accountId: str(after["accountId"]),
          text: str(after["text"]),
          dueDate: (after["dueDate"] as string | null | undefined) ?? null,
          linkedTaskId: (after["linkedTaskId"] as string | null | undefined) ?? null,
          linkedMilestoneId: (after["linkedMilestoneId"] as string | null | undefined) ?? null,
          sourceMeetingId: change.sourceMeetingId,
        };
        this.commitmentsById.set(commitment.id, commitment);
        return commitment.id;
      }
      case "task_create": {
        const task: Task = {
          id: randomUUID(),
          projectId: (after["projectId"] as string | null | undefined) ?? null,
          accountId: (after["accountId"] as string | null | undefined) ?? null,
          title: str(after["title"]),
          ownerId: (after["ownerId"] as string | null | undefined) ?? null,
          dueDate: (after["dueDate"] as string | null | undefined) ?? null,
          status: (after["status"] as Task["status"] | undefined) ?? "todo",
          blockedReason: (after["blockedReason"] as string | null | undefined) ?? null,
          sourceMeetingId: change.sourceMeetingId,
        };
        this.tasksById.set(task.id, task);
        return task.id;
      }
      case "task_update": {
        const task = change.targetId ? this.tasksById.get(change.targetId) : undefined;
        if (!task) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        if (after["title"] !== undefined) {
          task.title = str(after["title"]);
        }
        if (after["ownerId"] !== undefined) {
          task.ownerId = after["ownerId"] as string | null;
        }
        if (after["dueDate"] !== undefined) {
          task.dueDate = after["dueDate"] as string | null;
        }
        if (after["status"] !== undefined) {
          task.status = after["status"] as Task["status"];
        }
        if (after["blockedReason"] !== undefined) {
          task.blockedReason = after["blockedReason"] as string | null;
        }
        task.sourceMeetingId = change.sourceMeetingId;
        return task.id;
      }
      case "task_reassign": {
        const task = change.targetId ? this.tasksById.get(change.targetId) : undefined;
        if (!task) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        task.ownerId = str(after["ownerId"]);
        task.sourceMeetingId = change.sourceMeetingId;
        return task.id;
      }
    }
  }
}

export function createInMemoryRepo(opts?: { jobs?: JobBackend; modelKey?: string; linkSink?: MeetingLinkSink; workspaceId?: string }): Repo {
  return new InMemoryRepo(opts);
}
