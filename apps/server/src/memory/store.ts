import type { AuthClaims } from "@office/shared";
import { UnauthorizedError } from "../auth/verify.js";
import { NotFoundError } from "../db/repo.js";
import type { EntityLink, MemoryDocument } from "./documents.js";
import { contentHash } from "./documents.js";

/**
 * Authorised memory store (V2-1C + Phase-1 completion). Evidence is
 * revision-aware: only the newest revision survives (keyed by document
 * id, latest entry wins), late older writes are ignored, and deleted /
 * revoked sources tombstone so stale chunks cannot be resurrected.
 * Links are end-point validated: the meeting and the entity must be
 * registered sources in the caller's workspace.
 */
export interface MemoryStore {
  upsertDocuments(claims: AuthClaims, docs: MemoryDocument[]): Promise<void>;
  documents(claims: AuthClaims): Promise<MemoryDocument[]>;
  deleteDocuments(claims: AuthClaims, sourceId: string): Promise<void>;
  addLink(claims: AuthClaims, link: EntityLink): Promise<void>;
  linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]>;
  /** Workspace-scoped full-text candidates (permissions before ranking). */
  searchFts?(claims: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]>;
  /** Register an authorised source so links can resolve to it. */
  registerSource?(claims: AuthClaims, kind: "meeting" | "project" | "account" | "task" | "milestone" | "commitment", id: string): Promise<void>;
}

export class InMemoryMemoryStore implements MemoryStore {
  /** Key: workspace|document-id -> latest-revision document. */
  private readonly docs = new Map<string, MemoryDocument>();
  private readonly tombstones = new Map<string, number>();
  private readonly deletedSources = new Set<string>();
  private readonly links = new Map<string, EntityLink>();
  private readonly sources = new Map<string, Set<string>>();

  private key(workspaceId: string, id: string): string {
    return `${workspaceId}|${id}`;
  }

  private check(claims: AuthClaims, workspaceId: string): void {
    if (claims.workspaceId !== workspaceId) {
      throw new UnauthorizedError("not a member of this workspace");
    }
  }

  private hasSource(claims: AuthClaims, kind: string, id: string): boolean {
    return this.sources.get(claims.workspaceId)?.has(`${kind}|${id}`) ?? false;
  }

  async registerSource(claims: AuthClaims, kind: "meeting" | "project" | "account" | "task" | "milestone" | "commitment", id: string): Promise<void> {
    const set = this.sources.get(claims.workspaceId) ?? new Set<string>();
    set.add(`${kind}|${id}`);
    this.sources.set(claims.workspaceId, set);
  }

  async upsertDocuments(claims: AuthClaims, docs: MemoryDocument[]): Promise<void> {
    for (const doc of docs) {
      this.check(claims, doc.workspaceId);
      if ((doc.sourceType as string) === "note") {
        throw new NotFoundError("private notes are not indexed");
      }
      // Durable deletion fence: once a source is deleted, no revision
      // and no chunk id ever publishes again (mirrors the SQL store's
      // indexing_sources.deleted flag).
      if (this.deletedSources.has(`${doc.workspaceId}|${doc.sourceId}`)) continue;
      // Tombstone fence: a deleted/revoked source cannot be resurrected
      // by a late worker carrying an older (or any) revision afterwards.
      const tombstone = this.tombstones.get(`${doc.workspaceId}|${doc.sourceId}`);
      if (tombstone !== undefined && doc.revision <= tombstone) continue;
      // Source-level fence: a late write for an older revision of the
      // same source is ignored even if its document ids differ.
      const sourceMax = Math.max(
        0,
        ...[...this.docs.values()]
          .filter((d) => d.workspaceId === doc.workspaceId && d.sourceId === doc.sourceId)
          .map((d) => d.revision),
      );
      if (sourceMax > doc.revision) continue;
      if (sourceMax === doc.revision) {
        const existing = this.docs.get(this.key(doc.workspaceId, doc.id));
        if (existing && existing.revision >= doc.revision) continue;
      }
      if (sourceMax > 0) {
        // Newer revision replaces older chunks of the same source.
        for (const [k, d] of [...this.docs.entries()]) {
          if (d.workspaceId === doc.workspaceId && d.sourceId === doc.sourceId && d.revision < doc.revision) {
            this.docs.delete(k);
          }
        }
      }
      this.docs.set(this.key(doc.workspaceId, doc.id), structuredClone(doc));
    }
  }

  async documents(claims: AuthClaims): Promise<MemoryDocument[]> {
    return structuredClone(
      [...this.docs.values()].filter((d) => d.workspaceId === claims.workspaceId),
    );
  }

  async searchFts(claims: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]> {
    const terms = query.toLowerCase().split(/[^a-z0-9-]+/g).filter((t) => t.length >= 3);
    const hits = (await this.documents(claims))
      .map((document) => {
        const lower = `${document.text} ${document.speaker ?? ""} ${document.sourceId}`.toLowerCase();
        const score = terms.length ? terms.filter((t) => lower.includes(t)).length / terms.length : 0;
        return { document, score };
      })
      .filter((h) => h.score > 0)
      // Stronger lexical score first; equal scores newest first (the
      // Postgres store applies the same occurred_at tie-break), then id
      // for a deterministic order.
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const ao = a.document.occurredAt;
        const bo = b.document.occurredAt;
        if (ao !== bo) {
          if (ao === null) return 1;
          if (bo === null) return -1;
          return bo - ao;
        }
        return a.document.id < b.document.id ? -1 : 1;
      })
      .slice(0, Math.max(1, Math.min(50, limit)));
    return hits.map((h) => h.document);
  }

  async deleteDocuments(claims: AuthClaims, sourceId: string): Promise<void> {
    // Tombstone the source revision horizon so late writes stay dead.
    // Recorded even when no chunks exist (deletion-before-first-index).
    const current = [...this.docs.values()]
      .filter((d) => d.workspaceId === claims.workspaceId && d.sourceId === sourceId)
      .map((d) => d.revision);
    const horizon = Math.max(0, ...current, 1);
    this.tombstones.set(`${claims.workspaceId}|${sourceId}`, horizon);
    this.deletedSources.add(`${claims.workspaceId}|${sourceId}`);
    for (const [key, doc] of [...this.docs.entries()]) {
      if (doc.workspaceId === claims.workspaceId && doc.sourceId === sourceId) {
        this.docs.delete(key);
      }
    }
    for (const [key, link] of [...this.links.entries()]) {
      if (link.workspaceId === claims.workspaceId && link.meetingId === sourceId) {
        this.links.delete(key);
      }
    }
  }

  async addLink(claims: AuthClaims, link: EntityLink): Promise<void> {
    this.check(claims, link.workspaceId);
    if (link.confidence === "unresolved") {
      return;
    }
    // Authorised endpoints: both ends must be registered sources in the
    // claims workspace. Missing/foreign endpoints are rejected.
    if (!this.hasSource(claims, "meeting", link.meetingId)) {
      throw new NotFoundError(`unknown meeting ${link.meetingId}`);
    }
    const entityKind = link.entityKind === "task" ? "task" : link.entityKind;
    if (!this.hasSource(claims, entityKind, link.entityId)) {
      throw new NotFoundError(`unknown ${link.entityKind} ${link.entityId}`);
    }
    const key = `${link.workspaceId}|${link.meetingId}|${link.entityKind}|${link.entityId}`;
    if (this.links.has(key)) return;
    void contentHash(key);
    this.links.set(key, structuredClone(link));
  }

  async linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]> {
    return structuredClone(
      [...this.links.values()].filter(
        (l) => l.workspaceId === claims.workspaceId && l.meetingId === meetingId,
      ),
    );
  }
}

export function createInMemoryMemoryStore(): MemoryStore {
  return new InMemoryMemoryStore();
}
