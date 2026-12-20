import { randomUUID } from "node:crypto";
import { jobIdempotencyKey } from "../indexing/jobs.js";
import { contentHash as memoryContentHash } from "../memory/documents.js";
import {
  Account,
  ChatMessage,
  Commitment,
  Contact,
  Meeting,
  Milestone,
  Project,
  ProposedChange,
  Task,
  type AuthClaims,
  type Meeting as MeetingType,
  type PersonRef,
  type ProposedChangeQuery,
} from "@office/shared";
import postgres, { type Row, type Sql, type TransactionSql } from "postgres";
import { UnauthorizedError } from "../auth/verify.js";
import { insertValidatedEntityLinks } from "../memory/postgres.js";
import type { EntityLink } from "../memory/documents.js";
import type { Snapshot } from "../memory/history.js";
import {
  assertApprovable,
  DuplicateNameError,
  NotFoundError,
  NotPendingError,
  StaleConflictError,
  type AuditRow,
  type MeetingInput,
  type Membership,
  type Repo,
  type TaskFilter,
} from "./repo.js";

/** The transaction client `postgres.js` hands to `sql.begin` callbacks. */
type Tx = TransactionSql;

/**
 * Serializes customer and project creation within one workspace for the rest of the
 * transaction, so two people adding the same name at once cannot both pass the name check.
 */
async function lockRecordNames(tx: Tx, workspaceId: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${"record-names:" + workspaceId}))`;
}

/**
 * Serializes one jsonb parameter. postgres.js JSON-encodes a pre-stringified
 * value a second time (storing a JSON string), so objects go through `tx.json`.
 * Values come from Zod-parsed contracts, so they are always plain JSON.
 */
function asJson(tx: Tx, value: unknown): ReturnType<Tx["json"]> {
  return tx.json(value as Parameters<Tx["json"]>[0]);
}

/**
 * True when the URL points at a transaction-mode pooler (Supavisor `:6543`, or
 * an explicit pgbouncer/pooler flag), where prepared statements must be off.
 */
export function isPoolerUrl(databaseUrl: string): boolean {
  return /:(6543)\b|[?&](pgbouncer|pooler|pool_mode)=|pooler\./i.test(databaseUrl);
}

export interface PostgresRepoOptions {
  /** Override the automatic `prepare: !isPoolerUrl(url)` detection. */
  prepare?: boolean;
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

function pickKeys<T extends object>(record: T, keys: string[]): Record<string, unknown> {
  const source = record as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = source[key];
  return out;
}

function reqStr(changeId: string, value: unknown): string {
  if (typeof value !== "string" || !value) {
    throw new NotFoundError(`change ${changeId} carries an invalid value`);
  }
  return value;
}

function optStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** BIGINT comes back as bigint, number or string depending on driver settings. */
function ms(value: unknown): number {
  return Number(value);
}

function mapAccount(row: Row): Account {
  return Account.parse({
    id: row["id"],
    name: row["name"],
    dealStage: row["deal_stage"],
    ownerId: row["owner_id"],
  });
}

function mapContact(row: Row): Contact {
  return Contact.parse({
    id: row["id"],
    accountId: row["account_id"],
    name: row["name"],
    role: row["role"],
  });
}

function mapProject(row: Row): Project {
  return Project.parse({
    id: row["id"],
    accountId: row["account_id"],
    name: row["name"],
    ownerId: row["owner_id"],
  });
}

function mapMilestone(row: Row): Milestone {
  return Milestone.parse({
    id: row["id"],
    projectId: row["project_id"],
    name: row["name"],
    targetDate: row["target_date"],
    status: row["status"],
    sourceMeetingId: row["source_meeting_id"],
  });
}

function mapTask(row: Row): Task {
  return Task.parse({
    id: row["id"],
    projectId: row["project_id"],
    accountId: row["account_id"],
    title: row["title"],
    ownerId: row["owner_id"],
    dueDate: row["due_date"],
    status: row["status"],
    blockedReason: row["blocked_reason"],
    sourceMeetingId: row["source_meeting_id"],
  });
}

function mapCommitment(row: Row): Commitment {
  return Commitment.parse({
    id: row["id"],
    accountId: row["account_id"],
    text: row["text"],
    dueDate: row["due_date"],
    linkedTaskId: row["linked_task_id"],
    linkedMilestoneId: row["linked_milestone_id"],
    sourceMeetingId: row["source_meeting_id"],
  });
}

function mapMeeting(row: Row): MeetingType {
  return Meeting.parse({
    id: row["id"],
    zoneId: row["zone_id"],
    startedAt: ms(row["started_at"]),
    transcript: row["transcript"],
    summary: row["summary"],
    decisions: row["decisions"],
    // The shared Meeting has no bookingId (P6-0's contract): the link lives in
    // the database only, for traceability; the client ends bookings directly.
    ...(row["agenda"] === null || row["agenda"] === undefined ? {} : { agenda: row["agenda"] }),
    ...(row["client_request_id"] === null || row["client_request_id"] === undefined
      ? {}
      : { clientRequestId: row["client_request_id"] }),
  });
}

function mapChange(row: Row): ProposedChange {
  return ProposedChange.parse({
    id: row["id"],
    type: row["type"],
    status: row["status"],
    targetId: row["target_id"],
    before: row["before"],
    after: row["after"],
    needsReview: row["needs_review"],
    sourceMeetingId: row["meeting_id"],
    // Phase 3 columns are null for legacy rows: omit them so pre-Phase-3
    // proposals keep their exact legacy shape on the way out.
    ...(row["evidence"] === null || row["evidence"] === undefined ? {} : { evidence: row["evidence"] }),
    ...(row["kind"] === null || row["kind"] === undefined ? {} : { kind: row["kind"] }),
    ...(row["unresolved_fields"] === null || row["unresolved_fields"] === undefined
      ? {}
      : { unresolvedFields: row["unresolved_fields"] }),
    ...(row["conflicts_with"] === null || row["conflicts_with"] === undefined
      ? {}
      : { conflictsWith: row["conflicts_with"] }),
  });
}

function mapAudit(row: Row): AuditRow {
  return {
    id: String(row["id"]),
    workspaceId: String(row["workspace_id"]),
    actorId: String(row["actor_id"]),
    action: row["action"] as AuditRow["action"],
    table: String(row["table_name"]),
    rowId: String(row["row_id"]),
    before: row["before"],
    after: row["after"],
    changeId: row["change_id"] === null || row["change_id"] === undefined ? null : String(row["change_id"]),
    revision: row["revision"] === null || row["revision"] === undefined ? null : Number(row["revision"]),
    ts: ms(row["ts"]),
  };
}

function mapChat(row: Row): ChatMessage {
  return ChatMessage.parse({
    id: String(row["id"]),
    userId: String(row["user_id"]),
    name: String(row["name"]),
    text: String(row["text"]),
    ts: ms(row["ts"]),
  });
}

/**
 * The `Repo` on postgres.js (ARCHITECTURE.md 12.4). Reads run as the caller
 * through `withUser`, so RLS applies to the server's own reads; writes run
 * under the connection's own role through `withService`, only after an
 * explicit membership check, and still name `workspace_id` in every statement.
 */
export class PostgresRepo implements Repo {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  /** Releases the pool. Tests call this in `afterAll`. */
  async close(): Promise<void> {
    await this.sql.end();
  }

  async withUser<T>(claims: AuthClaims, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE authenticated`;
      await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: claims.userId })}, true)`;
      return fn(tx as Tx);
    });
  }

  async withService<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => fn(tx as Tx));
  }

  private async requireMember(tx: Tx, claims: AuthClaims): Promise<void> {
    const rows = await tx`
      SELECT 1 FROM memberships
      WHERE workspace_id = ${claims.workspaceId} AND user_id = ${claims.userId}
    `;
    if (rows.length === 0) {
      throw new UnauthorizedError("not a member of this workspace");
    }
  }

  async member(claims: AuthClaims): Promise<Membership | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT workspace_id, user_id, role FROM memberships
        WHERE workspace_id = ${claims.workspaceId} AND user_id = ${claims.userId}
      `;
      const row = rows[0];
      if (!row) {
        return null;
      }
      return {
        userId: String(row["user_id"]),
        workspaceId: String(row["workspace_id"]),
        role: String(row["role"]),
      };
    });
  }

  async people(claims: AuthClaims): Promise<PersonRef[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT p.id, p.name FROM profiles p
        JOIN memberships m ON m.user_id = p.id::text
        WHERE m.workspace_id = ${claims.workspaceId}
        ORDER BY p.name
      `;
      return rows.map((row) => ({ id: String(row["id"]), name: String(row["name"]) }));
    });
  }

  async account(claims: AuthClaims, id: string): Promise<Account | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM accounts WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapAccount(rows[0]) : null;
    });
  }

  async accounts(claims: AuthClaims): Promise<Account[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM accounts WHERE workspace_id = ${claims.workspaceId} ORDER BY name
      `;
      return rows.map(mapAccount);
    });
  }

  async contacts(claims: AuthClaims, accountId: string): Promise<Contact[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM contacts
        WHERE workspace_id = ${claims.workspaceId} AND account_id = ${accountId}
        ORDER BY name
      `;
      return rows.map(mapContact);
    });
  }

  async project(claims: AuthClaims, id: string): Promise<Project | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM projects WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapProject(rows[0]) : null;
    });
  }

  async projects(claims: AuthClaims): Promise<Project[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM projects WHERE workspace_id = ${claims.workspaceId} ORDER BY name
      `;
      return rows.map(mapProject);
    });
  }

  async createAccount(claims: AuthClaims, input: { name: string; dealStage: string }): Promise<Account> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await lockRecordNames(tx, claims.workspaceId);
      const taken = await tx`
        SELECT 1 FROM accounts WHERE workspace_id = ${claims.workspaceId} AND lower(name) = lower(${input.name})
      `;
      if (taken.length > 0) throw new DuplicateNameError("customer", input.name);
      const rows = await tx`
        INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id)
        VALUES (${randomUUID()}, ${claims.workspaceId}, ${input.name}, ${input.dealStage}, ${claims.userId})
        RETURNING *
      `;
      return mapAccount(rows[0]);
    });
  }

  async createProject(claims: AuthClaims, input: { name: string; accountId: string }): Promise<Project> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      await lockRecordNames(tx, claims.workspaceId);
      const owner = await tx`
        SELECT 1 FROM accounts WHERE workspace_id = ${claims.workspaceId} AND id = ${input.accountId}
      `;
      if (owner.length === 0) throw new NotFoundError(`unknown customer ${input.accountId}`);
      const taken = await tx`
        SELECT 1 FROM projects WHERE workspace_id = ${claims.workspaceId} AND lower(name) = lower(${input.name})
      `;
      if (taken.length > 0) throw new DuplicateNameError("project", input.name);
      const rows = await tx`
        INSERT INTO projects (id, workspace_id, account_id, name, owner_id)
        VALUES (${randomUUID()}, ${claims.workspaceId}, ${input.accountId}, ${input.name}, ${claims.userId})
        RETURNING *
      `;
      return mapProject(rows[0]);
    });
  }

  async milestone(claims: AuthClaims, id: string): Promise<Milestone | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM milestones WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapMilestone(rows[0]) : null;
    });
  }

  async milestones(claims: AuthClaims, projectId: string): Promise<Milestone[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM milestones
        WHERE workspace_id = ${claims.workspaceId} AND project_id = ${projectId}
        ORDER BY name
      `;
      return rows.map(mapMilestone);
    });
  }

  async task(claims: AuthClaims, id: string): Promise<Task | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM tasks WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapTask(rows[0]) : null;
    });
  }

  async tasks(claims: AuthClaims, filter: TaskFilter = {}): Promise<Task[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM tasks
        WHERE workspace_id = ${claims.workspaceId}
          AND (${filter.projectId === undefined} OR project_id = ${filter.projectId ?? null})
          AND (${filter.accountId === undefined} OR account_id = ${filter.accountId ?? null})
          AND (${filter.ownerId === undefined} OR owner_id = ${filter.ownerId ?? null})
        ORDER BY title
      `;
      return rows.map(mapTask);
    });
  }

  async commitment(claims: AuthClaims, id: string): Promise<Commitment | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM commitments WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapCommitment(rows[0]) : null;
    });
  }

  async commitments(claims: AuthClaims, accountId: string): Promise<Commitment[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM commitments
        WHERE workspace_id = ${claims.workspaceId} AND account_id = ${accountId}
        ORDER BY text
      `;
      return rows.map(mapCommitment);
    });
  }

  async createMeeting(claims: AuthClaims, input: MeetingInput): Promise<MeetingType> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions,
          agenda, booking_id, client_request_id, live_session_id)
        VALUES (${input.id ?? randomUUID()}, ${claims.workspaceId}, ${input.zoneId}, ${Date.now()},
          ${input.transcript}, ${input.summary}, ${asJson(tx, input.decisions)},
          ${input.agenda ?? null}, ${input.bookingId ?? null}, ${input.clientRequestId ?? null},
          ${input.liveSessionId ?? null})
        ON CONFLICT (workspace_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
        RETURNING *
      `;
      if (!rows[0] && input.clientRequestId !== undefined) {
        // Phase 3 replay: this (workspace, key) was already submitted; the
        // original meeting wins and no second row (or index job) is created.
        const existing = await tx`
          SELECT * FROM meetings
          WHERE workspace_id = ${claims.workspaceId} AND client_request_id = ${input.clientRequestId}
        `;
        if (existing[0]) {
          return mapMeeting(existing[0]);
        }
      }
      await insertValidatedEntityLinks(tx, claims.workspaceId, String(rows[0]!["id"]), input.entityLinks ?? []);
      await this.enqueueJob(tx, claims.workspaceId, "meetings", String(rows[0]!["id"]), 1, memoryContentHash(input.transcript));
      return mapMeeting(rows[0]);
    });
  }

  /**
   * Service read for the indexing worker (V2-3B.2): the worker claims
   * are a workspace member, not necessarily a live-session participant,
   * so participant RLS would wrongly hide live-origin meetings from
   * indexing. User-facing reads keep the participant policy.
   */
  async meetingByIdInternal(workspaceId: string, id: string): Promise<MeetingType | null> {
    return this.withService(async (tx) => {
      const rows = await tx`
        SELECT * FROM meetings WHERE workspace_id = ${workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapMeeting(rows[0]) : null;
    });
  }

  async meeting(claims: AuthClaims, id: string): Promise<MeetingType | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM meetings WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapMeeting(rows[0]) : null;
    });
  }

  async meetings(claims: AuthClaims): Promise<MeetingType[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM meetings WHERE workspace_id = ${claims.workspaceId} ORDER BY started_at
      `;
      return rows.map(mapMeeting);
    });
  }

  async linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM entity_links
        WHERE workspace_id = ${claims.workspaceId} AND meeting_id = ${meetingId}
        ORDER BY entity_kind, entity_id
      `;
      return rows.map((row) => ({
        workspaceId: String(row["workspace_id"]),
        meetingId: String(row["meeting_id"]),
        entityKind: row["entity_kind"] as EntityLink["entityKind"],
        entityId: String(row["entity_id"]),
        confidence: row["confidence"] as EntityLink["confidence"],
        source: row["source"] as EntityLink["source"],
      }));
    });
  }

  /** Inserts (or upserts) one proposal inside an existing transaction. */
  private async insertChange(tx: Tx, claims: AuthClaims, change: ProposedChange): Promise<void> {
    let expectedRevision: number | null = null;
    if (change.targetId !== null) {
      const table = tableFor(change.type);
      const rows = await tx`SELECT revision FROM ${tx(table)} WHERE workspace_id = ${claims.workspaceId} AND id = ${change.targetId}`;
      expectedRevision = rows[0] ? Number(rows[0]["revision"] ?? 1) : 1;
    }
    await tx`
      INSERT INTO proposed_changes
        (id, workspace_id, meeting_id, type, target_table, target_id,
         before, after, status, needs_review, expected_revision,
         evidence, kind, unresolved_fields, conflicts_with)
      VALUES (${change.id}, ${claims.workspaceId}, ${change.sourceMeetingId}, ${change.type},
        ${tableFor(change.type)}, ${change.targetId},
        ${change.before === null ? null : asJson(tx, change.before)},
        ${asJson(tx, change.after)}, ${change.status}, ${change.needsReview}, ${expectedRevision},
        ${change.evidence === undefined ? null : asJson(tx, change.evidence)},
        ${change.kind ?? null},
        ${change.unresolvedFields === undefined ? null : asJson(tx, change.unresolvedFields)},
        ${change.conflictsWith === undefined ? null : asJson(tx, change.conflictsWith)})
      ON CONFLICT (id) DO UPDATE SET
        workspace_id = EXCLUDED.workspace_id,
        meeting_id = EXCLUDED.meeting_id,
        type = EXCLUDED.type,
        target_table = EXCLUDED.target_table,
        target_id = EXCLUDED.target_id,
        before = EXCLUDED.before,
        after = EXCLUDED.after,
        status = EXCLUDED.status,
        needs_review = EXCLUDED.needs_review,
        expected_revision = EXCLUDED.expected_revision,
        evidence = EXCLUDED.evidence,
        kind = EXCLUDED.kind,
        unresolved_fields = EXCLUDED.unresolved_fields,
        conflicts_with = EXCLUDED.conflicts_with
    `;
    // Transactional outbox (same tx): queued with the proposal.
    if (change.targetId !== null) {
      await this.enqueueJob(tx, claims.workspaceId, tableFor(change.type), change.targetId, 1, memoryContentHash(JSON.stringify(change.after)));
    }
  }

  async saveChanges(claims: AuthClaims, changes: ProposedChange[]): Promise<void> {
    if (changes.length === 0) {
      return;
    }
    await this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      for (const change of changes) {
        await this.insertChange(tx, claims, change);
      }
    });
  }

  /**
   * Phase 3 atomic keyed persistence: the meeting row, its index job and
   * every proposal commit in one transaction, or not at all. A concurrent
   * loser (same clientRequestId) inserts nothing — ON CONFLICT DO NOTHING
   * waits for the winner's commit, then this returns the original meeting
   * with `created: false` and the caller's proposals are discarded, so a
   * retry always reads back the winner's original proposal ids.
   */
  async saveMeetingWithChanges(
    claims: AuthClaims,
    input: MeetingInput,
    changes: ProposedChange[],
  ): Promise<{ meeting: MeetingType; created: boolean }> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions,
          agenda, booking_id, client_request_id, live_session_id)
        VALUES (${input.id ?? randomUUID()}, ${claims.workspaceId}, ${input.zoneId}, ${Date.now()},
          ${input.transcript}, ${input.summary}, ${asJson(tx, input.decisions)},
          ${input.agenda ?? null}, ${input.bookingId ?? null}, ${input.clientRequestId ?? null},
          ${input.liveSessionId ?? null})
        ON CONFLICT (workspace_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
        RETURNING *
      `;
      if (!rows[0]) {
        if (input.clientRequestId === undefined) {
          throw new Error("meeting insert produced no row and no idempotency key was given");
        }
        const existing = await tx`
          SELECT * FROM meetings
          WHERE workspace_id = ${claims.workspaceId} AND client_request_id = ${input.clientRequestId}
        `;
        if (!existing[0]) {
          throw new Error("conflicting meeting insert produced no existing meeting");
        }
        return { meeting: mapMeeting(existing[0]), created: false };
      }
      const meeting = mapMeeting(rows[0]);
      // Phase 4 meeting-links repair: validated links commit in this same
      // transaction — before the indexing job can become visible to a
      // worker, and never as a post-commit repair. A same-key loser
      // returned above, so it inserts no links.
      await insertValidatedEntityLinks(tx, claims.workspaceId, meeting.id, input.entityLinks ?? []);
      await this.enqueueJob(tx, claims.workspaceId, "meetings", meeting.id, 1, memoryContentHash(input.transcript));
      for (const change of changes) {
        await this.insertChange(tx, claims, { ...change, sourceMeetingId: meeting.id });
      }
      return { meeting, created: true };
    });
  }

  async change(claims: AuthClaims, id: string): Promise<ProposedChange | null> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM proposed_changes WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
      `;
      return rows[0] ? mapChange(rows[0]) : null;
    });
  }

  async changes(claims: AuthClaims, query: ProposedChangeQuery = {}): Promise<ProposedChange[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM proposed_changes
        WHERE workspace_id = ${claims.workspaceId}
          AND (${query.status === undefined} OR status = ${query.status ?? null})
          AND (${query.meetingId === undefined} OR meeting_id = ${query.meetingId ?? null})
        ORDER BY id
      `;
      return rows.map(mapChange);
    });
  }

  async approveChange(claims: AuthClaims, id: string): Promise<void> {
    await this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        SELECT * FROM proposed_changes
        WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundError(`unknown change ${id}`);
      }
      const change = mapChange(row);
      if (change.status !== "pending") {
        throw new NotPendingError(id);
      }
      // Phase 3: conflicting or unresolved-target proposals cannot be
      // approved until one side is rejected (transaction rolls back).
      // Only conflicts against still-pending proposals block.
      let pendingIds: Set<string> | undefined;
      if (change.conflictsWith !== undefined && change.conflictsWith.length > 0) {
        const conflictIds = change.conflictsWith;
        const pendingRows = await tx`
          SELECT id FROM proposed_changes
          WHERE workspace_id = ${claims.workspaceId} AND status = 'pending'
            AND id::text = ANY(${conflictIds})
        `;
        pendingIds = new Set(pendingRows.map((r) => String(r["id"])));
      }
      assertApprovable(change, pendingIds);
      // Persisted expected revision: a move away and back still conflicts
      // (revision numbers only move forward).
      const persistedExpected = (row as { expected_revision?: unknown }).expected_revision;
      const expectedRevision = persistedExpected === null || persistedExpected === undefined ? null : Number((persistedExpected as number | bigint) ?? 1);
      if (change.targetId !== null && expectedRevision !== null && expectedRevision >= 1) {
        const table = tableFor(change.type);
        const revRows = await tx`SELECT revision FROM ${tx(table)} WHERE workspace_id = ${claims.workspaceId} AND id = ${change.targetId} FOR UPDATE`;
        const currentRevision = revRows[0] ? Number(revRows[0]["revision"] ?? 1) : 1;
        if (currentRevision !== expectedRevision) {
          throw new StaleConflictError(id, currentRevision, expectedRevision);
        }
      }
      // V2-1B: lock the target, verify expected state, capture actual
      // before-values; any mismatch is a stale conflict (no mutation yet).
      const actualBefore = await this.actualBeforeFor(tx, claims.workspaceId, change);
      if (change.before !== null && change.targetId !== null) {
        await this.assertMatchesTarget(tx, claims.workspaceId, change, actualBefore);
      }
      const rowId = await this.applyChange(tx, claims.workspaceId, change);
      const actualAfter = await this.actualAfterFor(tx, claims.workspaceId, change, rowId);
      const postRows = await tx`SELECT revision FROM ${tx(tableFor(change.type))} WHERE workspace_id = ${claims.workspaceId} AND id = ${rowId}`;
      const appliedRevision = postRows[0] ? Number(postRows[0]["revision"] ?? 1) : 1;
      await this.enqueueJob(tx, claims.workspaceId, tableFor(change.type), rowId, appliedRevision, memoryContentHash(JSON.stringify(change.after)));
      await tx`
        INSERT INTO history_snapshots (workspace_id, table_name, row_id, revision, values, captured_at)
        VALUES (${claims.workspaceId}, ${tableFor(change.type)}, ${rowId}, ${appliedRevision},
          ${asJson(tx, actualAfter ?? {})}, ${Date.now()})
      `;
      await tx`
        INSERT INTO audit_log
          (id, workspace_id, actor_id, action, table_name, row_id, before, after, ts, change_id, revision)
        VALUES (${randomUUID()}, ${claims.workspaceId}, ${claims.userId}, 'approve',
          ${tableFor(change.type)}, ${rowId},
          ${actualBefore === null ? null : asJson(tx, actualBefore)},
          ${asJson(tx, actualAfter)}, ${Date.now()}, ${change.id}, ${appliedRevision})
      `;
      await tx`
        UPDATE proposed_changes SET status = 'approved', decided_by = ${claims.userId},
          decided_at = now()
        WHERE id = ${id} AND workspace_id = ${claims.workspaceId}
      `;
    });
  }

  async rejectChange(claims: AuthClaims, id: string): Promise<void> {
    await this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        SELECT * FROM proposed_changes
        WHERE workspace_id = ${claims.workspaceId} AND id = ${id}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundError(`unknown change ${id}`);
      }
      const change = mapChange(row);
      if (change.status !== "pending") {
        throw new NotPendingError(id);
      }
      const actualBefore = await this.actualBeforeFor(tx, claims.workspaceId, change);
      await tx`
        INSERT INTO audit_log
          (id, workspace_id, actor_id, action, table_name, row_id, before, after, ts, change_id)
        VALUES (${randomUUID()}, ${claims.workspaceId}, ${claims.userId}, 'reject',
          ${tableFor(change.type)}, ${change.targetId ?? ""},
          ${actualBefore === null ? null : asJson(tx, actualBefore)},
          ${asJson(tx, change.after)}, ${Date.now()}, ${change.id})
      `;
      await tx`
        UPDATE proposed_changes SET status = 'rejected', decided_by = ${claims.userId},
          decided_at = now()
        WHERE id = ${id} AND workspace_id = ${claims.workspaceId}
      `;
    });
  }

  /** Actual stored before-values for the target (V2-1B); null for creates. */
  private async actualBeforeFor(tx: Tx, workspaceId: string, change: ProposedChange): Promise<unknown> {
    if (change.targetId === null || change.before === null) {
      return change.before;
    }
    const keys = Object.keys(change.before);
    switch (change.type) {
      case "milestone_date": {
        const rows = await tx`
          SELECT * FROM milestones WHERE workspace_id = ${workspaceId} AND id = ${change.targetId} FOR UPDATE
        `;
        if (!rows[0]) throw new NotFoundError(`change ${change.id} matches no milestone`);
        return pickKeys(mapMilestone(rows[0]), keys);
      }
      case "commitment_update": {
        const rows = await tx`
          SELECT * FROM commitments WHERE workspace_id = ${workspaceId} AND id = ${change.targetId} FOR UPDATE
        `;
        if (!rows[0]) throw new NotFoundError(`change ${change.id} matches no commitment`);
        return pickKeys(mapCommitment(rows[0]), keys);
      }
      default: {
        const rows = await tx`
          SELECT * FROM tasks WHERE workspace_id = ${workspaceId} AND id = ${change.targetId} FOR UPDATE
        `;
        if (!rows[0]) throw new NotFoundError(`change ${change.id} matches no task`);
        return pickKeys(mapTask(rows[0]), keys);
      }
    }
  }

  /** Transactional outbox insert (same tx as the source change). */
  private async enqueueJob(tx: Tx, workspaceId: string, sourceType: string, sourceId: string, revision: number, hash: string): Promise<void> {
    const kind = sourceType === "meetings" ? "meeting"
      : sourceType === "milestones" ? "milestone"
      : sourceType === "tasks" ? "task"
      : "commitment";
    const idempotencyKey = jobIdempotencyKey(sourceId, revision, hash, "fake-1");
    await tx`
      INSERT INTO indexing_jobs
        (id, workspace_id, source_type, source_id, revision, content_hash, model_key, status, attempts, max_attempts, idempotency_key, created_at)
      VALUES (${randomUUID()}, ${workspaceId}, ${kind}, ${sourceId}, ${revision}, ${hash}, 'fake-1', 'queued', 0, 3, ${idempotencyKey}, ${Date.now()})
      ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
    `;
  }

  private async assertMatchesTarget(
    _tx: Tx,
    _workspaceId: string,
    change: ProposedChange,
    actualBefore: unknown,
  ): Promise<void> {
    void _tx;
    void _workspaceId;
    if (actualBefore !== null && typeof actualBefore === "object" && change.before !== null) {
      for (const [key, value] of Object.entries(change.before)) {
        if ((actualBefore as Record<string, unknown>)[key] !== value) {
          throw new StaleConflictError(change.id, 2, 1);
        }
      }
    }
  }

  /** Actual stored after-values for the audit row. */
  private async actualAfterFor(
    tx: Tx,
    workspaceId: string,
    change: ProposedChange,
    rowId: string,
  ): Promise<unknown> {
    const keys = Object.keys(change.after as Record<string, unknown>);
    switch (change.type) {
      case "milestone_date": {
        const rows = await tx`
          SELECT * FROM milestones WHERE workspace_id = ${workspaceId} AND id = ${rowId}
        `;
        return rows[0] ? pickKeys(mapMilestone(rows[0]), keys) : change.after;
      }
      case "commitment_update":
      case "commitment_create": {
        const rows = await tx`
          SELECT * FROM commitments WHERE workspace_id = ${workspaceId} AND id = ${rowId}
        `;
        return rows[0] ? pickKeys(mapCommitment(rows[0]), keys) : change.after;
      }
      default: {
        const rows = await tx`
          SELECT * FROM tasks WHERE workspace_id = ${workspaceId} AND id = ${rowId}
        `;
        return rows[0] ? pickKeys(mapTask(rows[0]), keys) : change.after;
      }
    }
  }

  async audit(claims: AuthClaims): Promise<AuditRow[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM audit_log WHERE workspace_id = ${claims.workspaceId} ORDER BY ts
      `;
      return rows.map(mapAudit);
    });
  }

  async snapshots(claims: AuthClaims): Promise<Snapshot[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT id, workspace_id, table_name, row_id, revision, values, captured_at
        FROM history_snapshots
        WHERE workspace_id = ${claims.workspaceId}
        ORDER BY captured_at, id
      `;
      return rows.map((row) => ({
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        table: String(row.table_name),
        rowId: String(row.row_id),
        revision: Number(row.revision),
        values: row.values as Record<string, unknown>,
        ts: Number(row.captured_at),
      }));
    });
  }

  async captureInitialMilestones(claims: AuthClaims): Promise<number> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      // Share the target-row locks used by approval. A separate statement after
      // acquiring them sees any prior capture/approval commit before NOT EXISTS.
      // Stable ordering also serializes two workspace captures without deadlock.
      await tx`
        SELECT id FROM milestones
        WHERE workspace_id = ${claims.workspaceId}
        ORDER BY id FOR UPDATE
      `;
      // Timestamp the observed values only after waiting for concurrent writers.
      const now = Date.now();
      const inserted = await tx`
        INSERT INTO history_snapshots (workspace_id, table_name, row_id, revision, values, captured_at)
        SELECT m.workspace_id, 'milestones', m.id::text, COALESCE(m.revision, 1), jsonb_build_object('targetDate', m.target_date), ${now}
        FROM milestones m
        WHERE m.workspace_id = ${claims.workspaceId}
          AND NOT EXISTS (
            SELECT 1 FROM history_snapshots h
            WHERE h.workspace_id = m.workspace_id
              AND h.table_name = 'milestones'
              AND h.row_id = m.id::text
          )
        RETURNING id
      `;
      return inserted.length;
    });
  }

  async saveChat(
    claims: AuthClaims,
    input: { name: string; text: string },
  ): Promise<ChatMessage> {
    return this.withService(async (tx) => {
      await this.requireMember(tx, claims);
      const rows = await tx`
        INSERT INTO chat_messages (id, workspace_id, user_id, name, text, ts)
        VALUES (${randomUUID()}, ${claims.workspaceId}, ${claims.userId},
          ${input.name}, ${input.text}, ${Date.now()})
        RETURNING *
      `;
      return mapChat(rows[0]);
    });
  }

  async chat(claims: AuthClaims, limit = 50): Promise<ChatMessage[]> {
    return this.withUser(claims, async (tx) => {
      const rows = await tx`
        SELECT * FROM (
          SELECT * FROM chat_messages
          WHERE workspace_id = ${claims.workspaceId}
          ORDER BY ts DESC LIMIT ${limit}
        ) recent ORDER BY ts
      `;
      return rows.map(mapChat);
    });
  }

  /** Applies one pending change to the records; answers the id of the row it touched. */
  private async applyChange(tx: Tx, workspaceId: string, change: ProposedChange): Promise<string> {
    const after = change.after as Record<string, unknown>;
    switch (change.type) {
      case "milestone_date": {
        if (!change.targetId) {
          throw new NotFoundError(`change ${change.id} matches no milestone`);
        }
        const targetDate = reqStr(change.id, after["targetDate"]);
        const rows = await tx`
          UPDATE milestones SET target_date = ${targetDate},
            source_meeting_id = ${change.sourceMeetingId},
            revision = COALESCE(revision, 1) + 1
          WHERE id = ${change.targetId} AND workspace_id = ${workspaceId}
          RETURNING id
        `;
        if (!rows[0]) {
          throw new NotFoundError(`change ${change.id} matches no milestone`);
        }
        return String(rows[0]["id"]);
      }
      case "commitment_update": {
        if (!change.targetId) {
          throw new NotFoundError(`change ${change.id} matches no commitment`);
        }
        const updates: Record<string, unknown> = {
          source_meeting_id: change.sourceMeetingId,
        };
        if (after["text"] !== undefined) {
          updates["text"] = reqStr(change.id, after["text"]);
        }
        if (after["dueDate"] !== undefined) {
          updates["due_date"] = optStr(after["dueDate"]);
        }
        const rows = await tx`
          UPDATE commitments SET ${tx(updates)}, revision = COALESCE(revision, 1) + 1
          WHERE id = ${change.targetId} AND workspace_id = ${workspaceId}
          RETURNING id
        `;
        if (!rows[0]) {
          throw new NotFoundError(`change ${change.id} matches no commitment`);
        }
        return String(rows[0]["id"]);
      }
      case "commitment_create": {
        const id = randomUUID();
        await tx`
          INSERT INTO commitments
            (id, workspace_id, account_id, text, due_date,
             linked_task_id, linked_milestone_id, source_meeting_id)
          VALUES (${id}, ${workspaceId},
            ${reqStr(change.id, after["accountId"])}, ${reqStr(change.id, after["text"])},
            ${optStr(after["dueDate"])}, ${optStr(after["linkedTaskId"])},
            ${optStr(after["linkedMilestoneId"])}, ${change.sourceMeetingId})
        `;
        return id;
      }
      case "task_create": {
        const id = randomUUID();
        await tx`
          INSERT INTO tasks
            (id, workspace_id, project_id, account_id, title, owner_id, due_date,
             status, blocked_reason, source_meeting_id)
          VALUES (${id}, ${workspaceId},
            ${optStr(after["projectId"])}, ${optStr(after["accountId"])},
            ${reqStr(change.id, after["title"])}, ${optStr(after["ownerId"])},
            ${optStr(after["dueDate"])},
            ${(after["status"] as Task["status"] | undefined) ?? "todo"},
            ${optStr(after["blockedReason"])}, ${change.sourceMeetingId})
        `;
        return id;
      }
      case "task_update": {
        if (!change.targetId) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        const updates: Record<string, unknown> = {
          source_meeting_id: change.sourceMeetingId,
        };
        if (after["title"] !== undefined) {
          updates["title"] = reqStr(change.id, after["title"]);
        }
        if (after["ownerId"] !== undefined) {
          updates["owner_id"] = optStr(after["ownerId"]);
        }
        if (after["dueDate"] !== undefined) {
          updates["due_date"] = optStr(after["dueDate"]);
        }
        if (after["status"] !== undefined) {
          updates["status"] = after["status"];
        }
        if (after["blockedReason"] !== undefined) {
          updates["blocked_reason"] = optStr(after["blockedReason"]);
        }
        const rows = await tx`
          UPDATE tasks SET ${tx(updates)}, revision = COALESCE(revision, 1) + 1
          WHERE id = ${change.targetId} AND workspace_id = ${workspaceId}
          RETURNING id
        `;
        if (!rows[0]) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        return String(rows[0]["id"]);
      }
      case "task_reassign": {
        if (!change.targetId) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        const ownerId = reqStr(change.id, after["ownerId"]);
        const rows = await tx`
          UPDATE tasks SET owner_id = ${ownerId},
            source_meeting_id = ${change.sourceMeetingId},
            revision = COALESCE(revision, 1) + 1
          WHERE id = ${change.targetId} AND workspace_id = ${workspaceId}
          RETURNING id
        `;
        if (!rows[0]) {
          throw new NotFoundError(`change ${change.id} matches no task`);
        }
        return String(rows[0]["id"]);
      }
    }
  }
}

export function createPostgresRepo(
  databaseUrl: string,
  options: PostgresRepoOptions = {},
): PostgresRepo {
  const prepare = options.prepare ?? !isPoolerUrl(databaseUrl);
  return new PostgresRepo(postgres(databaseUrl, { prepare }));
}
