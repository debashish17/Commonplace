import type postgres from "postgres";
import type { AskAbout, Retrieved, SourceKind } from "@office/shared";
import { vectorLiteral } from "./embed.js";

/**
 * Hybrid retrieval (M6, Q36): keyword search (Postgres full text) and meaning search (pgvector)
 * merged by reciprocal rank. Runs inside the asker's transaction, so row-level security limits
 * it to what they may see. `exact` marks texts that contain every keyword of the question.
 */
export type Hit = Retrieved & {
  exact: boolean;
  score: number;
  /** One of the records a question asking for a list means (ask/lists.ts). */
  listed?: boolean;
};

type Row = { id: string; kind: SourceKind; ref_id: string; client_id: string | null; title: string; body: string; owner: string | null };

const toHit = (row: Row, exact: boolean, score: number): Hit =>
  ({ kind: row.kind, refId: row.ref_id, clientId: row.client_id, title: row.title, text: row.body, owner: row.owner, exact, score });

export async function retrieve(tx: postgres.TransactionSql, question: string, query: { vector: number[]; model: string } | null, k = 12): Promise<Hit[]> {
  const exact = await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner
    from public.search_docs d left join public.clients c on c.id = d.client_id, plainto_tsquery('english', ${question}) q
    where numnode(q) > 0 and d.tsv @@ q
    order by ts_rank(d.tsv, q) desc, d.id limit 20`;
  const loose = await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner
    from public.search_docs d left join public.clients c on c.id = d.client_id, (select replace(plainto_tsquery('english', ${question})::text, '&', '|') as t) s
    where s.t <> '' and d.tsv @@ to_tsquery('english', s.t)
    order by ts_rank(d.tsv, to_tsquery('english', s.t)) desc, d.id limit 20`;
  const near = query ? await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner
    from public.search_docs d left join public.clients c on c.id = d.client_id
    where d.embed_model = ${query.model} and d.embedding is not null
    order by d.embedding <=> ${vectorLiteral(query.vector)}::extensions.vector, d.id limit 20` : [];

  const byId = new Map<string, { row: Row; score: number; exact: boolean }>();
  const add = (rows: Row[], weight: number, isExact = false) => rows.forEach((row, rank) => {
    const hit = byId.get(row.id) ?? { row, score: 0, exact: false };
    hit.score += weight / (60 + rank);
    hit.exact ||= isExact;
    byId.set(row.id, hit);
  });
  add(exact, 2, true);
  add(loose, 1);
  add(near, 1);
  return [...byId.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(({ row, score, exact: isExact }) => toHit(row, isExact, score));
}

/** The record the asker picked, first; then what else was found about the same client. */
export async function withPicked(tx: postgres.TransactionSql, hits: Hit[], about: AskAbout): Promise<Hit[]> {
  const [row] = await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner
    from public.search_docs d left join public.clients c on c.id = d.client_id
    where d.kind = ${about.kind} and d.ref_id = ${about.refId} order by d.part limit 1`;
  if (!row) return hits; // gone, or not theirs to see
  // Records of the same kind are the ones they did not mean.
  const rest = hits.filter((h) => h.kind !== row.kind && (!row.client_id || h.clientId === row.client_id));
  return [toHit(row, true, 1), ...rest];
}

/**
 * Changes waiting for approval belong beside the records they would change: whoever asks for a
 * date should hear that a new one is proposed. Each comes right after its record.
 */
export async function withPending(tx: postgres.TransactionSql, hits: Hit[]): Promise<Hit[]> {
  const ids = hits.filter((h) => ["client", "project", "milestone", "task", "promise"].includes(h.kind)).map((h) => h.refId);
  if (!ids.length) return hits;
  const rows = await tx<(Row & { target_id: string })[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner, ch.target_id
    from public.changes ch join public.search_docs d on d.kind = 'change' and d.ref_id = ch.id left join public.clients c on c.id = d.client_id
    where ch.status = 'pending' and ch.target_id in ${tx(ids)} order by ch.created_at desc limit 8`;
  if (!rows.length) return hits;
  // One that was found by itself keeps how well it matched.
  const found = new Map(hits.filter((h) => h.kind === "change").map((h) => [h.refId, h]));
  const moved = new Set(rows.map((r) => r.ref_id));
  return hits
    .filter((h) => !moved.has(h.refId))
    .flatMap((h) => [h, ...rows.filter((r) => r.target_id === h.refId).map((r) => {
      const own = found.get(r.ref_id);
      return { ...toHit(r, h.exact || (own?.exact ?? false), h.score), ...(own?.listed ? { listed: true } : {}) };
    })]);
}
