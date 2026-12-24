import type postgres from "postgres";
import type { Retrieved, SourceKind } from "@office/shared";
import { vectorLiteral } from "./embed.js";

/**
 * Hybrid retrieval (M6, Q36): keyword search (Postgres full text) and meaning search (pgvector)
 * merged by reciprocal rank. Runs inside the asker's transaction, so row-level security limits
 * it to what they may see. `exact` marks lines that contain every keyword of the question.
 */
export type Hit = Retrieved & { exact: boolean; score: number };

type Row = { id: string; kind: SourceKind; ref_id: string; client_id: string | null; title: string; body: string };

export async function retrieve(tx: postgres.TransactionSql, question: string, query: { vector: number[]; model: string } | null, k = 12): Promise<Hit[]> {
  const exact = await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body
    from public.search_docs d, plainto_tsquery('english', ${question}) q
    where numnode(q) > 0 and d.tsv @@ q
    order by ts_rank(d.tsv, q) desc limit 20`;
  const loose = await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body
    from public.search_docs d, (select replace(plainto_tsquery('english', ${question})::text, '&', '|') as t) s
    where s.t <> '' and d.tsv @@ to_tsquery('english', s.t)
    order by ts_rank(d.tsv, to_tsquery('english', s.t)) desc limit 20`;
  const near = query ? await tx<Row[]>`
    select d.id, d.kind, d.ref_id, d.client_id, d.title, d.body
    from public.search_docs d
    where d.embed_model = ${query.model} and d.embedding is not null
    order by d.embedding <=> ${vectorLiteral(query.vector)}::extensions.vector limit 20` : [];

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
    .map(({ row, score, exact: isExact }) => ({ kind: row.kind, refId: row.ref_id, clientId: row.client_id, title: row.title, text: row.body, exact: isExact, score }));
}
