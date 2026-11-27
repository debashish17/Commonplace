import type { AuthClaims } from "@office/shared";
import type { Repo } from "../db/repo.js";
import { coverageFor } from "../memory/history.js";
import type { MemoryDocument } from "../memory/documents.js";
import type { MemoryStore } from "../memory/store.js";

/**
 * Scoped retrieval tools (V2-1C, task 1C.2). Permissions apply BEFORE
 * ranking: candidate reads go through claims-scoped `Repo`/`MemoryStore`
 * only; cross-workspace/private content can never enter the candidate
 * set. Limits are enforced; FTS is a deterministic lexical stand-in
 * for `tsvector` (real PG FTS needs local Postgres — blocked).
 */
export interface RetrievalQuery {
  query: string;
  limit: number;
  asOf?: string;
  requireAuthority?: "current" | "approved" | "statement";
}

export interface RetrievalHit {
  document: MemoryDocument;
  score: number;
}

const STOP = new Set(["the", "a", "an", "is", "what", "who", "why", "and", "of", "for"]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/g)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

function ftsScore(doc: MemoryDocument, terms: string[]): number {
  const lower = `${doc.text} ${doc.speaker ?? ""} ${doc.sourceId}`.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (lower.includes(term)) hits += 1;
  }
  return terms.length === 0 ? 0 : hits / terms.length;
}

/** Structured tools over the operational records (counts/owners/dates/history). */
export async function structuredCurrent(
  repo: Repo,
  claims: AuthClaims,
  projectId: string,
): Promise<{ milestones: number; tasks: number; owners: string[] }> {
  const [milestones, tasks] = await Promise.all([
    repo.milestones(claims, projectId),
    repo.tasks(claims, { projectId }),
  ]);
  const owners = [...new Set(tasks.map((t) => t.ownerId).filter((o): o is string => o !== null))].sort();
  return { milestones: milestones.length, tasks: tasks.length, owners };
}

/** FTS over eligible evidence with limits (permissions already applied). */
export function ftsSearch(docs: MemoryDocument[], query: RetrievalQuery): RetrievalHit[] {
  const terms = tokenize(query.query);
  const eligible = docs.filter((d) => {
    if (query.requireAuthority && d.authority !== query.requireAuthority) return false;
    if (query.asOf && d.occurredAt !== null) {
      const day = new Date(d.occurredAt).toISOString().slice(0, 10);
      if (day > query.asOf) return false;
    }
    return true;
  });
  return eligible
    .map((document) => ({ document, score: ftsScore(document, terms) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || (a.document.id < b.document.id ? -1 : 1))
    .slice(0, Math.max(1, Math.min(50, query.limit)));
}

/** Authorised search across stores (structure + FTS), permissions first. */
export async function searchEvidence(
  claims: AuthClaims,
  store: MemoryStore,
  query: RetrievalQuery,
): Promise<RetrievalHit[]> {
  const docs = await store.documents(claims);
  // Private notes have no store representation; nothing to exclude here.
  void coverageFor;
  return ftsSearch(docs, query);
}
