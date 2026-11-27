import type { AuthClaims } from "@office/shared";
import { segmentMeeting, type MemoryDocument } from "../memory/documents.js";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { ftsSearch, searchEvidence, structuredCurrent } from "./search.js";
import type { Repo } from "../db/repo.js";
import { FakeEmbeddingClient } from "../embeddings/provider.js";
import { hybridSearch, applyContextBudget } from "./hybrid.js";

/**
 * Executable source→index→query harness (Phase 1 completion).
 * Ingests meeting transcripts into the authorised memory store
 * (segmented, workspace-scoped), then runs structured, FTS and
 * hybrid variants over the same frozen sources. Fake embeddings
 * prove plumbing only — no semantic-quality claim.
 */
export interface IngestInput {
  workspaceId: string;
  meeting: Parameters<typeof segmentMeeting>[0];
}

export async function ingestMeeting(
  claims: AuthClaims,
  store: ReturnType<typeof createInMemoryMemoryStore>,
  input: IngestInput,
): Promise<MemoryDocument[]> {
  const docs = segmentMeeting(input.meeting).map((d) => ({ ...d, workspaceId: input.workspaceId }));
  await store.registerSource!(claims, "meeting", input.meeting.id);
  await store.upsertDocuments(claims, docs);
  return docs;
}

export interface VariantHit {
  variant: "structured" | "fts" | "hybrid";
  /** Source ids in rank order (frozen-case comparison). */
  sourceIds: string[];
  ms: number;
}

export async function compareVariants(
  claims: AuthClaims,
  repo: Repo,
  store: ReturnType<typeof createInMemoryMemoryStore>,
  query: string,
  projectId: string,
): Promise<VariantHit[]> {
  const out: VariantHit[] = [];
  let t0 = Date.now();
  const structured = await structuredCurrent(repo, claims, projectId);
  out.push({
    variant: "structured",
    sourceIds: structured.owners.length ? [projectId] : [],
    ms: Date.now() - t0,
  });
  t0 = Date.now();
  const fts = ftsSearch(await store.documents(claims), { query, limit: 50 });
  out.push({ variant: "fts", sourceIds: fts.map((h) => h.document.sourceId), ms: Date.now() - t0 });
  const hits = await searchEvidence(claims, store, { query, limit: 5 });
  t0 = Date.now();
  const embedder = new FakeEmbeddingClient({ providerKey: "fake-1", dimension: 32, model: "fake" });
  const [queryVector] = await embedder.embed([query]);
  const docs = await store.documents(claims);
  const hybrid = await hybridSearch({
    docs,
    structuredIds: [projectId],
    query,
    vectorFor: () => queryVector!,
    queryVector: queryVector!,
    limit: 5,
  });
  out.push({ variant: "hybrid", sourceIds: hybrid.map((h) => h.document.sourceId), ms: Date.now() - t0 });
  const bounded = applyContextBudget(hybrid);
  void bounded;
  void hits;
  return out;
}
