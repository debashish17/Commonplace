import type { AuthClaims } from "@office/shared";
import type { Repo } from "../db/repo.js";
import { coverageFor, valueAsOf } from "../memory/history.js";
import type { MemoryDocument } from "../memory/documents.js";
import type { MemoryStore } from "../memory/store.js";

/**
 * Scoped retrieval service (V2-1C + Phase-1 completion). Permissions
 * are applied BEFORE ranking: candidates come only from claims-scoped
 * `Repo`/`MemoryStore` reads; links constrain retrieval; private notes
 * have no store representation; stale/tombstoned documents never enter
 * the candidate set. Local FTS is a lexical stand-in for PG `tsvector`
 * (`PostgresMemoryStore` implements the same contract against the
 * `tsv` index when Postgres runs).
 */
export interface RetrievalQuery {
  query: string;
  limit: number;
  asOf?: string;
  requireAuthority?: "current" | "approved" | "statement";
  /** Optional entity constraint: only documents linked to this entity. */
  linkedEntityId?: string;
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
): Promise<{ milestones: number; tasks: number; owners: string[]; asOfDates: string[] }> {
  const [milestones, tasks] = await Promise.all([
    repo.milestones(claims, projectId),
    repo.tasks(claims, { projectId }),
  ]);
  const owners = [...new Set(tasks.map((t) => t.ownerId).filter((o): o is string => o !== null))].sort();
  return {
    milestones: milestones.length,
    tasks: tasks.length,
    owners,
    asOfDates: milestones.map((m) => m.targetDate).sort(),
  };
}

/** Structured history: approved dates reachable as-of a cutoff. */
export async function structuredHistory(
  repo: Repo,
  claims: AuthClaims,
  projectId: string,
  asOf?: string,
): Promise<{ titles: string[]; history: Array<{ rowId: string; value: unknown }> }> {
  const [milestones, audits] = await Promise.all([
    repo.milestones(claims, projectId),
    repo.audit(claims),
  ]);
  const titles = milestones.map((m) => m.name);
  const history = milestones.map((m) => {
    const value = asOf
      ? valueAsOf(audits, m.id, Date.parse(`${asOf}T23:59:59Z`), [], claims)
      : (m.targetDate as unknown);
    // Unknown history must remain unknown; today's value is not a past snapshot.
    return { rowId: m.id, value: value ?? (asOf ? null : { targetDate: m.targetDate }) };
  });
  void coverageFor;
  return { titles, history };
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
  currentRevisions?: Map<string, number>,
): Promise<RetrievalHit[]> {
  const docs = store.searchFts
    ? await store.searchFts(claims, query.query, Math.max(1, Math.min(50, query.limit)))
    : ftsSearch(await store.documents(claims), query).map((h) => h.document);
  let filtered = [...docs];
  // Revalidate against authoritative revisions: stale entries never rank.
  if (currentRevisions) {
    filtered = filtered.filter((d) => {
      const current = currentRevisions.get(d.sourceId);
      return current === undefined || d.revision >= current;
    });
  }
  if (query.linkedEntityId) {
    const linkedMeetingIds = new Set<string>();
    for (const doc of filtered) {
      const links = await store.linksForMeeting(claims, doc.sourceId);
      for (const link of links) {
        if (link.entityId === query.linkedEntityId) linkedMeetingIds.add(doc.sourceId);
      }
    }
    filtered = filtered.filter((d) => d.sourceId === query.linkedEntityId || linkedMeetingIds.has(d.sourceId));
  }
  if (query.requireAuthority) {
    filtered = filtered.filter((d) => d.authority === query.requireAuthority);
  }
  if (query.asOf) {
    filtered = filtered.filter((d) => d.occurredAt === null || new Date(d.occurredAt).toISOString().slice(0, 10) <= query.asOf!);
  }
  const terms = tokenize(query.query);
  return filtered
    .map((document) => ({ document, score: ftsScore(document, terms) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || (a.document.id < b.document.id ? -1 : 1))
    .slice(0, Math.max(1, Math.min(50, query.limit)));
}
