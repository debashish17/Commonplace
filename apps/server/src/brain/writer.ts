import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { officeZone } from "../clock.js";
import { batches, markOf, oneAtATime, setMark, versions } from "../sync.js";
import { desiredPages } from "./pages.js";

/**
 * The brain writer (M7): the AI's side of the company brain. It compares the pages the records
 * call for (pages.ts) with those stored and writes only the difference. It touches only its own
 * lines: one a person edited (author 'person') or removed (hidden) is never changed again, and
 * lines people added are never touched. Links are [[Page title]]; the database keeps them.
 */

/** Raise it when pages.ts words things differently, so every page is written again once. */
const FORMAT = 2;

/** Bring an office's brain in step with its records; does nothing when they have not changed. Says whether it wrote. */
export const syncBrain = oneAtATime(async (sql: postgres.Sql, office: string): Promise<boolean> => {
  const mark = `records ${(await versions(sql, office)).records}, ${officeZone()}, format ${FORMAT}`;
  if ((await markOf(sql, office, "brain")) === mark) return false;
  const pages = await desiredPages(sql, office);
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(720260, hashtext(${office}))`; // one writer for each office, whichever process it is in

    const have = new Map((await tx`select id, key, kind, title, client_id, project_id from public.brain_pages where office_id = ${office}`).map((p) => [p.key as string, p]));
    const wanted = new Set(pages.map((p) => p.key));
    const gone = [...have.values()].filter((p) => !wanted.has(p.key)).map((p) => p.id as string);
    if (gone.length) await tx`delete from public.brain_pages where id in ${tx(gone)}`;
    // Titles are unique: free the ones changing hands first, so two pages can swap.
    const renamed = pages.filter((p) => have.has(p.key) && have.get(p.key)!.title !== p.title).map((p) => have.get(p.key)!.id as string);
    if (renamed.length) await tx`update public.brain_pages set title = '~' || id::text where id in ${tx(renamed)}`;

    const idOf = new Map(pages.map((p) => [p.key, (have.get(p.key)?.id as string | undefined) ?? randomUUID()]));
    const moved = pages.filter((p) => {
      const h = have.get(p.key);
      return !h || h.title !== p.title || h.client_id !== p.clientId || h.project_id !== p.projectId;
    });
    for (const rows of batches(moved.map((p) => ({ id: idOf.get(p.key)!, key: p.key, kind: p.kind, title: p.title, client_id: p.clientId, project_id: p.projectId })), 500)) {
      await tx`
        insert into public.brain_pages (id, office_id, key, kind, title, client_id, project_id)
        select id, ${office}, key, kind, title, client_id, project_id
        from jsonb_to_recordset(${tx.json(rows)}) as r(id uuid, key text, kind text, title text, client_id uuid, project_id uuid)
        on conflict (office_id, key) do update set title = excluded.title, client_id = excluded.client_id, project_id = excluded.project_id`;
    }

    const lines = new Map<string, postgres.Row>();
    for (const l of await tx`select id, page_id, ai_key, author, text, position, source_kind, source_id, client_id, project_id from public.brain_lines
        where ai_key is not null and page_id in (select id from public.brain_pages where office_id = ${office})`) {
      lines.set(`${l.page_id} ${l.ai_key}`, l);
    }
    const changedPages = new Set<string>();
    const write: Record<string, unknown>[] = [];
    for (const page of pages) {
      const pageId = idOf.get(page.key)!;
      page.lines.forEach((line, position) => {
        const key = `${pageId} ${line.aiKey}`;
        const h = lines.get(key);
        lines.delete(key);
        if (h && h.author !== "ai") return; // a person's now
        if (h && h.text === line.text && h.position === position && h.client_id === line.clientId && h.project_id === line.projectId && h.source_id === line.sourceId) return;
        if (!h || h.text !== line.text) changedPages.add(pageId);
        write.push({ page_id: pageId, position, text: line.text, source_kind: line.sourceKind, source_id: line.sourceId, client_id: line.clientId, project_id: line.projectId, ai_key: line.aiKey });
      });
    }
    // What is left in `lines` is no longer true: the AI's own go, a person's stay.
    const stale = [...lines.values()].filter((l) => l.author === "ai");
    for (const l of stale) changedPages.add(l.page_id as string);
    for (const ids of batches(stale.map((l) => l.id as string), 5000)) await tx`delete from public.brain_lines where id in ${tx(ids)}`;
    for (const rows of batches(write, 500)) {
      await tx`
        insert into public.brain_lines (page_id, position, text, source_kind, source_id, client_id, project_id, ai_key)
        select page_id, position, text, source_kind, source_id, client_id, project_id, ai_key
        from jsonb_to_recordset(${tx.json(rows as never)}) as r(page_id uuid, position int, text text, source_kind text, source_id uuid, client_id uuid, project_id uuid, ai_key text)
        on conflict (page_id, ai_key) do update set position = excluded.position, text = excluded.text, source_kind = excluded.source_kind,
          source_id = excluded.source_id, client_id = excluded.client_id, project_id = excluded.project_id`;
    }
    for (const ids of batches([...changedPages], 5000)) await tx`update public.brain_pages set updated_at = now() where id in ${tx(ids)}`;
    const wrote = Boolean(gone.length || moved.length || write.length || stale.length);
    if (wrote) await tx`select public.refresh_all_links(${office})`;
    await setMark(tx, office, "brain", mark);
    return wrote;
  });
}, (_sql, office) => office);
