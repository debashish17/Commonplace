import { afterAll, describe, expect, it } from "vitest";
import { runAgent } from "../agent/agent.js";
import { buildBrief, dueReminder } from "../agent/brief.js";
import { hashEmbedder } from "../ask/embed.js";
import { askOffice } from "../ask/pipeline.js";
import { ingestDocument } from "../documents/ingest.js";
import { AskError } from "../ask/http.js";
import { FIXTURE } from "../llm/llm.js";
import { as, demo, seeded, sql } from "./testDb.js";

/**
 * M8 against the local database, with the offline agent: the brief, a follow-up draft, record
 * changes that always wait for approval, reminders, and uploaded documents feeding the brain.
 */
afterAll(async () => {
  if (sql) {
    await sql`delete from public.changes where source = 'ai'`;
    await sql`delete from public.documents where path like '%/test-%'`;
  }
  await sql?.end();
});

const deps = () => ({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder(), today: () => "2026-12-24" });
const say = (who: string, name: string, text: string) => runAgent(deps(), demo[who].id, name, [{ role: "user", text }]);

describe.runIf(seeded)("Ada, the AI coworker (seeded demo office)", () => {
  it("briefs Theo on his tasks and what waits for him", async () => {
    const brief = await buildBrief(sql!, demo.lead.id, "2026-12-24");
    expect(brief.tasks.map((t) => t.title)).toContain("Fix the checkout redirect");
    expect(brief.promisesDue.map((p) => p.text)).toContain("Send the launch plan by 10 Jan");
    expect(brief.needsMe).toBeGreaterThanOrEqual(1);
    const out = await say("lead", "Theo Grant", "Give me my morning brief");
    expect(out.reply).toMatch(/^Good morning, Theo\. You have \d+ open task/);
  });

  it("drafts a follow-up email to Acme's contact from Acme's records, citing them, and never sends", async () => {
    const out = await say("lead", "Theo Grant", "Draft a follow-up email to Acme");
    expect(out.drafts).toHaveLength(1);
    expect(out.drafts[0].title).toBe("Follow-up to Alex Morgan (Acme Co)");
    expect(out.drafts[0].body).toMatch(/^Hi Alex,/);
    expect(out.drafts[0].body).toContain("Send the launch plan by 10 Jan");
    expect(out.drafts[0].body).toMatch(/Best,\nTheo Grant$/);
    expect(out.sources.length).toBeGreaterThan(0);
    expect(out.sources.every((s) => s.clientId === out.sources[0].clientId)).toBe(true);
    expect(out.reply).toMatch(/send it yourself/);
  });

  it("proposes record changes that always wait, even when the asker could approve them", async () => {
    const out = await say("lead", "Theo Grant", "Mark the checkout redirect done for Acme");
    expect(out.proposed).toEqual([{ summary: "Fix the checkout redirect: done", status: "pending", kind: "everyday" }]);
    const [row] = await sql!`select source, status from public.changes where source = 'ai' order by created_at desc limit 1`;
    expect(row).toEqual({ source: "ai", status: "pending" });
    const [task] = await sql!`select status from public.tasks where title = 'Fix the checkout redirect'`;
    expect(task.status).toBe("blocked");
    const guest = await as(demo.guest, (tx) => tx`select public.propose_ai_change('task', 'update', gen_random_uuid(), '{}'::jsonb, 'x')`.then(() => "allowed", (e: Error) => e.message));
    expect(guest).toMatch(/forbidden/);
  });

  it("says when it has no record, and reminds about promises coming due", async () => {
    expect((await say("admin", "Maya Patel", "Who is Acme's CEO?")).reply).toBe("I don't have a record of that.");
    expect(await dueReminder(sql!, demo.lead.id, "2026-12-24")).toBeNull();
    expect(await dueReminder(sql!, demo.lead.id, "2027-01-05")).toMatch(/^Reminder: due .*Send the launch plan by 10 Jan \(Acme Co\)/);
    expect(await dueReminder(sql!, demo.guest.id, "2027-01-05")).toBeNull();
  });

  it("reads an uploaded document with the uploader's sign-in and adds it to the brain and search", async () => {
    const path = `${demo.member.id}/test-brief.txt`;
    let asked = "";
    const fetchImpl = (async (url: string, init: RequestInit) => {
      asked = `${url} ${(init.headers as Record<string, string>).authorization}`;
      return new Response("Acme kickoff notes\n\nAlex asked for a dark-mode checkout before go-live.");
    }) as unknown as typeof fetch;
    const acme = (await sql!`select id from public.clients where name = 'Acme Co'`)[0].id as string;
    const out = await ingestDocument(sql!, { url: "http://storage.test", anonKey: "anon" }, "user-token", demo.member.id, { path, name: "Kickoff brief.txt", clientId: acme }, fetchImpl);
    expect(out.chars).toBeGreaterThan(20);
    expect(asked).toBe(`http://storage.test/storage/v1/object/authenticated/documents/${demo.member.id}/test-brief.txt Bearer user-token`);
    const lines = await sql!`select l.text from public.brain_lines l join public.brain_pages p on p.id = l.page_id where p.title = 'Kickoff brief.txt'`;
    expect(lines.map((l) => l.text).join(" ")).toContain("dark-mode checkout");
    // The same name again (a second upload): its own page, numbered, and the client page links both.
    await ingestDocument(sql!, { url: "http://storage.test", anonKey: "anon" }, "user-token", demo.member.id, { path: `${demo.member.id}/test-brief-2.txt`, name: "Kickoff brief.txt", clientId: acme }, fetchImpl);
    const titles = await sql!`select title from public.brain_pages where kind = 'document' order by title`;
    expect(titles.map((t) => t.title)).toEqual(["Kickoff brief.txt", "Kickoff brief.txt (2)"]);
    const found = await askOffice(deps(), demo.lead.id, "dark-mode checkout");
    expect(found.sources.some((s) => s.kind === "brain" && s.text.includes("dark-mode"))).toBe(true);
    // Not your folder, or a client you may not see: refused.
    await expect(ingestDocument(sql!, { url: "x", anonKey: "x" }, "t", demo.member.id, { path: `${demo.lead.id}/test-x.txt`, name: "x.txt", clientId: null }, fetchImpl)).rejects.toBeInstanceOf(AskError);
    const globex = (await sql!`select id from public.clients where name = 'Globex'`)[0].id as string;
    await expect(ingestDocument(sql!, { url: "x", anonKey: "x" }, "t", demo.member.id, { path: `${demo.member.id}/test-g.txt`, name: "g.txt", clientId: globex }, fetchImpl)).rejects.toThrow(/may not/);
  });
});

describe.skipIf(seeded)("Ada, the AI coworker", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
