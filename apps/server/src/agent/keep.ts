import type postgres from "postgres";
import type { AgentReply } from "@office/shared";
import { visibleClients, type Ctx } from "./tools.js";

/** Drafts kept per person; the oldest go first. */
export const DRAFTS_KEPT = 20;

/**
 * The clients each draft is about, so that a kept draft is hidden and removed with them: those
 * cited with it or named in it. If that names none ("make it shorter"), every client she read
 * about or the conversation names.
 */
export async function withClients(ctx: Ctx, messages: { text: string }[], out: AgentReply): Promise<AgentReply> {
  if (!out.drafts.length) return out;
  const clients = await visibleClients(ctx);
  const named = (text: string) => clients.filter((c) => [c.name, c.contact_name].some((n) => n && text.toLowerCase().includes(n.toLowerCase()))).map((c) => c.id);
  const of = (records: { clientId: string | null }[]) => records.flatMap((r) => (r.clientId ? [r.clientId] : []));
  const drafts = out.drafts.map((d) => {
    const about = [...of(out.sources), ...named(`${d.title}\n${d.body}`)];
    return { ...d, clientIds: [...new Set(about.length ? about : [...of(ctx.retrieved), ...named(messages.map((m) => m.text).join("\n"))])] };
  });
  return { ...out, drafts };
}

/** Keep what Ada drafted, for the person who asked (My day). */
export async function keepDrafts(sql: postgres.Sql, personId: string, out: AgentReply): Promise<void> {
  if (!out.drafts.length) return;
  await sql.begin(async (tx) => {
    for (const d of out.drafts) await tx`insert into public.ada_drafts (person_id, title, body, client_ids) values (${personId}, ${d.title}, ${d.body}, ${d.clientIds ?? []}::uuid[])`;
    await tx`delete from public.ada_drafts where person_id = ${personId}
      and id not in (select id from public.ada_drafts where person_id = ${personId} order by created_at desc, id limit ${DRAFTS_KEPT})`;
  });
}
