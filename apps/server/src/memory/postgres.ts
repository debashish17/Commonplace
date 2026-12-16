import type { AuthClaims } from "@office/shared";
import type { Row, TransactionSql } from "postgres";
import { UnauthorizedError } from "../auth/verify.js";
import type { PostgresRepo } from "../db/postgres.js";
import type { EntityLink, MemoryDocument } from "./documents.js";
import type { MemoryStore } from "./store.js";

/**
 * Postgres memory store (V2-1C, task 1C.1; migration
 * `20261127000001_v2_documents.sql`). Reads through
 * `PostgresRepo.withUser` so RLS applies; writes through `withService`
 * after a membership check — same shape as the notes store.
 * Blocked for live validation until local Postgres runs.
 */
function mapDoc(row: Row): MemoryDocument {
  return {
    id: String(row["id"]),
    workspaceId: String(row["workspace_id"]),
    sourceType: row["source_type"] as MemoryDocument["sourceType"],
    sourceId: String(row["source_id"]),
    revision: Number(row["revision"] ?? 1),
    authority: row["authority"] as MemoryDocument["authority"],
    text: String(row["text"]),
    speaker: (row["speaker"] as string | null) ?? null,
    startOffset: Number(row["start_offset"] ?? 0),
    endOffset: Number(row["end_offset"] ?? 0),
    occurredAt: row["occurred_at"] === null || row["occurred_at"] === undefined ? null : Number(row["occurred_at"]),
    contentHash: String(row["content_hash"]),
  };
}

function mapLink(row: Row): EntityLink {
  return {
    workspaceId: String(row["workspace_id"]),
    meetingId: String(row["meeting_id"]),
    entityKind: row["entity_kind"] as EntityLink["entityKind"],
    entityId: String(row["entity_id"]),
    confidence: row["confidence"] as EntityLink["confidence"],
    source: row["source"] as EntityLink["source"],
  };
}

/**
 * Evidence write core, shared by the store and the indexing backend's
 * atomic publish. Runs inside the caller's transaction: per-source
 * advisory lock (serializes replacement and deletion of the same
 * source), persistent deletion fence (`indexing_sources.deleted`
 * blocks every later revision, any chunk id), retained tombstone rows,
 * and the stale-batch horizon.
 */
export async function pgWriteEvidence(
  tx: TransactionSql,
  claims: AuthClaims,
  docs: MemoryDocument[],
): Promise<void> {
  // Atomic publication calls this core directly, bypassing the store wrapper.
  // Recheck membership here and retain it for the publication transaction.
  const members = await tx`
    SELECT 1 FROM memberships
    WHERE workspace_id = ${claims.workspaceId} AND user_id = ${claims.userId}
    FOR SHARE
  `;
  if (members.length === 0) throw new UnauthorizedError("not a member of this workspace");
  const bySource = new Map<string, { maxRevision: number; docs: MemoryDocument[] }>();
  for (const doc of docs) {
    if (doc.workspaceId !== claims.workspaceId) {
      throw new UnauthorizedError("not a member of this workspace");
    }
    const group = bySource.get(doc.sourceId) ?? { maxRevision: 0, docs: [] };
    group.maxRevision = Math.max(group.maxRevision, doc.revision);
    group.docs.push(doc);
    bySource.set(doc.sourceId, group);
  }
  for (const [sourceId, group] of bySource) {
    // Serialize upsert vs delete/replacement for this source.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${sourceId}))`;
    // Durable deletion fence: a deleted source never publishes again,
    // whatever revision or chunk ids a late worker carries.
    const sourceRows = await tx`
      SELECT deleted FROM indexing_sources
      WHERE workspace_id = ${claims.workspaceId} AND source_id = ${sourceId}
    `;
    if (sourceRows[0]?.["deleted"] === true) {
      continue;
    }
    const tomb = await tx`
      SELECT MAX(revision) AS max_rev FROM evidence_documents
      WHERE workspace_id = ${claims.workspaceId} AND source_id = ${sourceId} AND deleted = TRUE
    `;
    const tombstone = tomb[0]?.["max_rev"];
    if (tombstone !== null && tombstone !== undefined && group.maxRevision <= Number(tombstone)) {
      continue;
    }
    // Stale-batch fence: late work for an older revision must not
    // add chunks beside (or over) the newer published revision.
    const live = await tx`
      SELECT MAX(revision) AS max_rev FROM evidence_documents
      WHERE workspace_id = ${claims.workspaceId} AND source_id = ${sourceId} AND deleted = FALSE
    `;
    const liveMax = live[0]?.["max_rev"];
    if (liveMax !== null && liveMax !== undefined && Number(liveMax) > group.maxRevision) {
      continue;
    }
    // Drop older-revision chunks this revision replaces.
    await tx`
      DELETE FROM evidence_documents
      WHERE workspace_id = ${claims.workspaceId} AND source_id = ${sourceId}
        AND revision < ${group.maxRevision} AND deleted = FALSE
    `;
    for (const doc of group.docs) {
      await tx`
        INSERT INTO evidence_documents
          (id, workspace_id, source_type, source_id, revision, authority,
           text, speaker, start_offset, end_offset, occurred_at, content_hash, deleted)
        VALUES (${doc.id}, ${doc.workspaceId}, ${doc.sourceType}, ${doc.sourceId},
          ${doc.revision}, ${doc.authority}, ${doc.text}, ${doc.speaker},
          ${doc.startOffset}, ${doc.endOffset}, ${doc.occurredAt}, ${doc.contentHash}, FALSE)
        ON CONFLICT (id, workspace_id) DO UPDATE SET
          revision = EXCLUDED.revision,
          authority = EXCLUDED.authority,
          text = EXCLUDED.text,
          speaker = EXCLUDED.speaker,
          start_offset = EXCLUDED.start_offset,
          end_offset = EXCLUDED.end_offset,
          occurred_at = EXCLUDED.occurred_at,
          content_hash = EXCLUDED.content_hash,
          deleted = FALSE
        WHERE evidence_documents.revision <= EXCLUDED.revision
          AND evidence_documents.deleted = FALSE
      `;
    }
  }
}

/**
 * Transactional link insert for the meeting-save path: validated,
 * de-duplicated links land in the caller's transaction (same commit as
 * the meeting, its proposals and its indexing job), scoped to the
 * workspace. Entities that do not exist in-workspace are skipped —
 * an unresolved context stays unlinked rather than failing the save.
 */
export async function insertValidatedEntityLinks(
  tx: TransactionSql,
  workspaceId: string,
  meetingId: string,
  links: EntityLink[],
): Promise<void> {
  const seen = new Set<string>();
  for (const link of links) {
    if (link.confidence === "unresolved") continue;
    const key = `${link.entityKind}|${link.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const table = link.entityKind === "project" ? "projects" : link.entityKind === "account" ? "accounts" : "tasks";
    const entity = await tx`SELECT id FROM ${tx(table)} WHERE workspace_id = ${workspaceId} AND id = ${link.entityId}`;
    if (entity.length === 0) continue;
    await tx`
      INSERT INTO entity_links
        (workspace_id, meeting_id, entity_kind, entity_id, confidence, source)
      VALUES (${workspaceId}, ${meetingId}, ${link.entityKind}, ${link.entityId}, ${link.confidence}, ${link.source})
      ON CONFLICT DO NOTHING
    `;
  }
}

export function createPostgresMemoryStore(repo: PostgresRepo): MemoryStore {
  async function requireMember(tx: TransactionSql, claims: AuthClaims): Promise<void> {
    const rows = await tx`
      SELECT 1 FROM memberships
      WHERE workspace_id = ${claims.workspaceId} AND user_id = ${claims.userId}
    `;
    if (rows.length === 0) throw new UnauthorizedError("not a member of this workspace");
  }

  return {
    async upsertDocuments(claims: AuthClaims, docs: MemoryDocument[]): Promise<void> {
      await repo.withService(async (tx) => {
        await requireMember(tx, claims);
        await pgWriteEvidence(tx, claims, docs);
      });
    },

    async documents(claims: AuthClaims): Promise<MemoryDocument[]> {
      return repo.withUser(claims, async (tx) => {
        const rows = await tx`
          SELECT * FROM evidence_documents
          WHERE workspace_id = ${claims.workspaceId} AND deleted = FALSE
          ORDER BY id
        `;
        return rows.map((r) => mapDoc(r));
      });
    },

    async searchFts(claims: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]> {
      // Real PostgreSQL full-text retrieval: tsv index rank, workspace +
      // tombstone filtered before ranking. Equal ranks order newest first
      // (occurred_at descending) so recent equally-relevant evidence is
      // not crowded out of the limit by arbitrary chunk ids; rank itself
      // stays the primary order and id the final deterministic tie-break.
      // Requires the migration tables (verified only with live Postgres —
      // see test skip note).
      return repo.withUser(claims, async (tx) => {
        const rows = await tx`
          SELECT ed.*, ts_rank(ed.tsv, plainto_tsquery('english', ${query})) AS rank
          FROM evidence_documents ed
          WHERE ed.workspace_id = ${claims.workspaceId}
            AND ed.deleted = FALSE
            AND ed.tsv @@ plainto_tsquery('english', ${query})
          ORDER BY ts_rank(ed.tsv, plainto_tsquery('english', ${query})) DESC, ed.occurred_at DESC NULLS LAST, ed.id
          LIMIT ${Math.max(1, Math.min(50, limit))}
        `;
        return rows.map((r) => mapDoc(r));
      });
    },

    async deleteDocuments(claims: AuthClaims, sourceId: string): Promise<void> {
      await repo.withService(async (tx) => {
        await requireMember(tx, claims);
        // Same per-source lock as publication: deletion and replacement
        // of one source serialize, so no race can interleave them.
        await tx`SELECT pg_advisory_xact_lock(hashtext(${claims.workspaceId} || ':' || ${sourceId}))`;
        await tx`UPDATE evidence_documents SET deleted = TRUE WHERE workspace_id = ${claims.workspaceId} AND source_id = ${sourceId}`;
        await tx`DELETE FROM entity_links WHERE workspace_id = ${claims.workspaceId} AND meeting_id = ${sourceId}`;
        // Durable source-level fence: blocks every later publication,
        // even with new chunk ids and even when no chunks exist yet.
        await tx`
          INSERT INTO indexing_sources (workspace_id, source_id, processed_revision, processed_at, deleted)
          VALUES (${claims.workspaceId}, ${sourceId}, 0, ${Date.now()}, TRUE)
          ON CONFLICT (workspace_id, source_id) DO UPDATE SET deleted = TRUE
        `;
      });
    },

    async addLink(claims: AuthClaims, link: EntityLink): Promise<void> {
      if (link.confidence === "unresolved") return;
      await repo.withService(async (tx) => {
        await requireMember(tx, claims);
        if (link.workspaceId !== claims.workspaceId) {
          throw new UnauthorizedError("not a member of this workspace");
        }
        // Authorised endpoints: meeting and entity must exist in-workspace.
        const meeting = await tx`
          SELECT id FROM meetings WHERE workspace_id = ${link.workspaceId} AND id = ${link.meetingId}
        `;
        if (meeting.length === 0) {
          throw new UnauthorizedError(`unknown meeting ${link.meetingId}`);
        }
        const table = link.entityKind === "project" ? "projects" : link.entityKind === "account" ? "accounts" : "tasks";
        const entity = await tx`SELECT id FROM ${tx(table)} WHERE workspace_id = ${link.workspaceId} AND id = ${link.entityId}`;
        if (entity.length === 0) {
          throw new UnauthorizedError(`unknown ${link.entityKind} ${link.entityId}`);
        }
        await tx`
          INSERT INTO entity_links
            (workspace_id, meeting_id, entity_kind, entity_id, confidence, source)
          VALUES (${link.workspaceId}, ${link.meetingId}, ${link.entityKind},
            ${link.entityId}, ${link.confidence}, ${link.source})
          ON CONFLICT DO NOTHING
        `;
      });
    },

    async linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]> {
      return repo.withUser(claims, async (tx) => {
        const rows = await tx`
          SELECT * FROM entity_links
          WHERE workspace_id = ${claims.workspaceId} AND meeting_id = ${meetingId}
        `;
        return rows.map((r) => mapLink(r));
      });
    },

    async registerSource(claims: AuthClaims, _kind: string, _id: string): Promise<void> {
      void claims;
      void _kind;
      void _id;
    },
  };
}
