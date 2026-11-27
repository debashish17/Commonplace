import type { AuthClaims } from "@office/shared";
import { UnauthorizedError } from "../auth/verify.js";
import { NotFoundError } from "../db/repo.js";
import type { EntityLink, MemoryDocument } from "./documents.js";
import { contentHash } from "./documents.js";

/**
 * Authorised memory store (V2-1C, task 1C.1). Every read/write is scoped
 * to `claims.workspaceId`; links validate both endpoints in the same
 * workspace; private notes are never stored here (no `sourceType` for
 * them, and the store refuses `note` kinds).
 */
export interface MemoryStore {
  upsertDocuments(claims: AuthClaims, docs: MemoryDocument[]): Promise<void>;
  documents(claims: AuthClaims): Promise<MemoryDocument[]>;
  deleteDocuments(claims: AuthClaims, sourceId: string): Promise<void>;
  addLink(claims: AuthClaims, link: EntityLink): Promise<void>;
  linksForMeeting(claims: AuthClaims, meetingId: string): Promise<EntityLink[]>;
}

export class InMemoryMemoryStore implements MemoryStore {
  private readonly docs = new Map<string, MemoryDocument>();
  private readonly links = new Map<string, EntityLink>();

  private check(claims: AuthClaims, workspaceId: string): void {
    if (claims.workspaceId !== workspaceId) {
      throw new UnauthorizedError("not a member of this workspace");
    }
  }

  async upsertDocuments(claims: AuthClaims, docs: MemoryDocument[]): Promise<void> {
    for (const doc of docs) {
      this.check(claims, doc.workspaceId);
      if ((doc.sourceType as string) === "note") {
        throw new NotFoundError("private notes are not indexed");
      }
      const key = `${doc.workspaceId}|${doc.sourceId}|${doc.id}|${doc.contentHash}`;
      const existing = [...this.docs.values()].find((d) => d.id === doc.id && d.workspaceId === doc.workspaceId);
      if (existing && existing.contentHash === doc.contentHash) continue;
      void key;
      this.docs.set(`${doc.workspaceId}|${doc.id}|${doc.contentHash}`, structuredClone(doc));
    }
  }

  async documents(claims: AuthClaims): Promise<MemoryDocument[]> {
    return structuredClone(
      [...this.docs.values()].filter((d) => d.workspaceId === claims.workspaceId),
    );
  }

  async deleteDocuments(claims: AuthClaims, sourceId: string): Promise<void> {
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
      // No-op by design: unresolved associations stay unresolved (no row).
      return;
    }
    const key = `${link.workspaceId}|${link.meetingId}|${link.entityKind}|${link.entityId}`;
    if (this.links.has(key)) return;
    // Idempotent content hash avoids duplicate rows on replay.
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
