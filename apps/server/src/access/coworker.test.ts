import { afterAll, describe, expect, it } from "vitest";
import { runAgent } from "../agent/agent.js";
import { buildBrief, dueReminder } from "../agent/brief.js";
import { hashEmbedder } from "../ask/embed.js";
import { askOffice } from "../ask/pipeline.js";
import { ingestDocument } from "../documents/ingest.js";
import { AskError } from "../ask/http.js";
import { FIXTURE } from "../llm/llm.js";
import { scripted } from "../llm/scripted.js";
import { as, clientId, demo, office, seeded, sql } from "./testDb.js";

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
    // R15: what the brief names can be opened.
    expect(out.reply).toMatch(/\(Fix the checkout redirect \[1\]/);
    expect(out.sources[0]).toMatchObject({ kind: "task", title: "Task: Fix the checkout redirect" });
    expect((await say("admin", "Maya Patel", "Give me my morning brief")).reply).toMatch(/^Good morning, Maya\./); // nothing of hers is due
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
    // It goes to the client: dates and promises, but no task, status, note or meeting.
    expect(out.drafts[0].body).toContain("Go-live: 29 Jan 2027");
    expect(out.drafts[0].body).not.toMatch(/redirect|blocked|checklist|payment provider/i);
    // Named by their contact.
    expect((await say("lead", "Theo Grant", "Email Alex that we are on track")).drafts[0].title).toBe("Follow-up to Alex Morgan (Acme Co)");
  });

  it("writes to a guest who was in the meeting, with the same care", async () => {
    const out = await say("lead", "Theo Grant", "Draft a follow-up email to Sam Rivera, a guest at our meeting about Acme Co on 24 Dec 2026");
    expect(out.drafts[0].title).toBe("Follow-up to Sam Rivera (Acme Co)");
    expect(out.drafts[0].body).toMatch(/^Hi Sam,/);
    expect(out.drafts[0].body).toContain("Go-live: 29 Jan 2027");
    expect(out.drafts[0].body).not.toMatch(/redirect|blocked|checklist|payment provider/i);
    // Somebody only spoken of is not who it goes to.
    expect((await say("lead", "Theo Grant", "Draft an email to Acme: Priya Shah is on it")).drafts[0].title).toBe("Follow-up to Alex Morgan (Acme Co)");
  });

  it("says what its rules cannot do, instead of claiming there is no record", async () => {
    for (const ask of ["Delete the launch checklist task", "Please hand the launch checklist to Theo", "Approve the go-live change"]) {
      expect(await say("lead", "Theo Grant", ask), ask).toMatchObject({ proposed: [], reply: expect.stringMatching(/^I can only mark tasks/) });
    }
  });

  it("proposes record changes that always wait, even when the asker could approve them", async () => {
    const out = await say("lead", "Theo Grant", "Mark the checkout redirect done for Acme");
    expect(out.proposed).toEqual([{ summary: "Fix the checkout redirect: done", status: "pending", kind: "everyday" }]);
    const [row] = await sql!`select source, status from public.changes where source = 'ai' order by created_at desc limit 1`;
    expect(row).toEqual({ source: "ai", status: "pending" });
    const [task] = await sql!`select t.status from public.tasks t join public.projects p on p.id = t.project_id join public.clients c on c.id = p.client_id
      where t.title = 'Fix the checkout redirect' and c.office_id = ${office}`;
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
    const acme = (await sql!`select id from public.clients where name = 'Acme Co' and office_id = ${office}`)[0].id as string;
    const out = await ingestDocument(sql!, { url: "http://storage.test", anonKey: "anon" }, "user-token", demo.member.id, { path, name: "Kickoff brief.txt", clientId: acme }, fetchImpl);
    expect(out.chars).toBeGreaterThan(20);
    expect(asked).toBe(`http://storage.test/storage/v1/object/authenticated/documents/${demo.member.id}/test-brief.txt Bearer user-token`);
    const lines = await sql!`select l.text from public.brain_lines l join public.brain_pages p on p.id = l.page_id where p.title = 'Kickoff brief.txt'`;
    expect(lines.map((l) => l.text).join(" ")).toContain("dark-mode checkout");
    // The same name again (a second upload): its own page, numbered, and the client page links both.
    await ingestDocument(sql!, { url: "http://storage.test", anonKey: "anon" }, "user-token", demo.member.id, { path: `${demo.member.id}/test-brief-2.txt`, name: "Kickoff brief.txt", clientId: acme }, fetchImpl);
    const titles = await sql!`select title from public.brain_pages where kind = 'document' and office_id = ${office} order by title`;
    expect(titles.map((t) => t.title)).toEqual(["Kickoff brief.txt", "Kickoff brief.txt (2)"]);
    const found = await askOffice(deps(), demo.lead.id, "dark-mode checkout");
    expect(found.sources.some((s) => s.kind === "document" && s.text.includes("dark-mode"))).toBe(true);
    // Not your folder, or a client you may not see: refused.
    await expect(ingestDocument(sql!, { url: "x", anonKey: "x" }, "t", demo.member.id, { path: `${demo.lead.id}/test-x.txt`, name: "x.txt", clientId: null }, fetchImpl)).rejects.toBeInstanceOf(AskError);
    const globex = (await sql!`select id from public.clients where name = 'Globex' and office_id = ${office}`)[0].id as string;
    await expect(ingestDocument(sql!, { url: "x", anonKey: "x" }, "t", demo.member.id, { path: `${demo.member.id}/test-g.txt`, name: "g.txt", clientId: globex }, fetchImpl)).rejects.toThrow(/may not/);
  });
});

describe.runIf(seeded)("Ada with a model (scripted), REVIEW.md R5 to R8", () => {
  const pending = async () => (await sql!`select summary, quote from public.changes where source = 'ai' and status = 'pending' order by created_at`).map((r) => ({ summary: r.summary as string, quote: r.quote as string }));
  const ada = (llm: ReturnType<typeof scripted>, who: string, name: string, messages: { role: "user" | "ada"; text: string }[]) => runAgent({ ...deps(), llm }, demo[who].id, name, messages);
  const tool = (name: string, args: object) => ({ type: "tool", tool: name, args });
  /** The number her last tool result gave the record with this title. */
  const numberOf = (user: string, title: string): number => {
    const results = JSON.parse(user).toolResults as { result: { records?: { n: number; title: string }[] } }[];
    return results.flatMap((r) => r.result.records ?? []).find((r) => r.title === title)!.n;
  };

  it("R5: when her steps run out, reports what she filed instead of filing it again", async () => {
    await sql!`delete from public.changes where source = 'ai'`;
    const redirect = (user: string) => tool("propose_change", { target: "task", action: "update", record: numberOf(user, "Task: Fix the checkout redirect"), fields: { status: "done" }, summary: "Fix the checkout redirect: done" });
    const llm = scripted(
      tool("client_context", { client: "Acme" }),
      redirect,
      redirect, // the same again: not filed twice
      (user: string) => tool("propose_change", { target: "milestone", action: "update", record: numberOf(user, "Milestone: Go-live"), fields: { due_date: "2027-02-12" }, summary: "Move Go-live to 12 Feb" }),
      tool("my_day", {}), tool("my_day", {}), tool("my_day", {}),
    );
    const words = "The redirect is fixed, and go-live moves to 12 Feb";
    const out = await ada(llm, "lead", "Theo Grant", [{ role: "user", text: words }]);
    expect(out.reply).toMatch(/^I proposed 2 changes: Fix the checkout redirect: done; Move Go-live to 12 Feb\. They wait for approval/);
    expect(out.proposed).toHaveLength(2);
    expect(await pending()).toEqual([
      { summary: "Fix the checkout redirect: done", quote: `Theo Grant, to Ada: ${words}` },
      { summary: "Move Go-live to 12 Feb", quote: `Theo Grant, to Ada: ${words}` },
    ]);
    // R8: Theo leads Acme, so his brief counts both, though he asked for them himself.
    const badge = await as(demo.lead, async (tx) => (await tx`select count(*)::int as n from public.changes where status = 'pending' and public.can_approve(client_id, kind)`)[0].n as number);
    expect(badge).toBeGreaterThanOrEqual(3);
    expect((await buildBrief(sql!, demo.lead.id, "2026-12-24")).needsMe).toBe(badge);
    await sql!`delete from public.changes where source = 'ai'`;
  });

  it("R7: does not guess between two clients: she is told there are two, and can offer them", async () => {
    await sql!`insert into public.clients (office_id, name) values (${office}, 'Acme Labs')`;
    try {
      const llm = scripted(tool("client_context", { client: "Acme" }), { type: "reply", reply: "Which Acme do you mean?", options: ["Acme Co", "Acme Labs"] });
      const out = await ada(llm, "admin", "Maya Patel", [{ role: "user", text: "How is Acme doing?" }]);
      expect(llm.asked[1]).toMatch(/several clients have that name: ask which one is meant/);
      expect(out.options).toEqual(["Acme Co", "Acme Labs"]);
      // The offline rules ask too, instead of writing to the first one.
      const draft = await say("admin", "Maya Patel", "Draft a follow-up email to Acme");
      expect(draft).toMatchObject({ reply: "Which client should I write to?", drafts: [], options: ["Acme Co", "Acme Labs"] });
      // The name said back, as the option chips do, is enough.
      const then = await ada(scripted(), "lead", "Theo Grant", [{ role: "user", text: "Draft a follow-up email to Acme" }, { role: "ada", text: draft.reply }, { role: "user", text: "Acme Co" }]);
      expect(then.drafts.map((d) => d.title)).toEqual(["Follow-up to Alex Morgan (Acme Co)"]);
    } finally {
      await sql!`delete from public.clients where name = 'Acme Labs' and office_id = ${office}`;
    }
  });

  it("checks what she proposes: the kind of record, the person, and what the asker may see", async () => {
    const seen: string[] = [];
    const note = (next: object) => (user: string) => { seen.push(user); return next; };
    const llm = scripted(
      tool("client_context", { client: "Acme" }),
      (user: string) => tool("propose_change", { target: "promise", action: "update", record: numberOf(user, "Milestone: Go-live"), fields: { status: "kept" }, summary: "Kept" }),
      note(tool("propose_change", { target: "task", action: "create", client: "Acme", fields: { title: "Call them", owner: "Nobody" }, summary: "New task" })),
      note(tool("propose_change", { target: "task", action: "create", client: "Globex", fields: { title: "Call them" }, summary: "New task" })),
      note(tool("propose_change", { target: "task", action: "create", client: "Acme", fields: { title: "Call them", owner: "me", due_date: "30 Feb" }, summary: "New task" })),
      note({ type: "reply", reply: "I could not." }),
    );
    const out = await ada(llm, "member", "Priya Shah", [{ role: "user", text: "Do things" }]);
    expect(seen[0]).toMatch(/is a milestone, not a promise/);
    expect(seen[1]).toMatch(/nobody on the team has that name/);
    expect(seen[2]).toMatch(/several clients|the client it is for/); // Priya may not see Globex
    expect(seen[2]).not.toMatch(/"Globex"[^}]*id/);
    expect(seen[3]).toMatch(/does not fit that record/);
    expect(out).toMatchObject({ proposed: [], by: "model" });
  });

  it("R15: marks an answer that states facts without a source, and no other", async () => {
    const said = (reply: object) => ada(scripted(tool("client_context", { client: "Acme" }), { type: "reply", ...reply }), "lead", "Theo Grant", [{ role: "user", text: "How is Acme?" }]);
    expect((await said({ reply: "Go-live is on 29 January." })).uncited).toBe(true);
    expect((await said({ reply: "Acme Co is doing fine." })).uncited).toBe(true);
    expect((await said({ reply: "Acme Co is doing fine [1]." })).uncited).toBeUndefined();
    expect((await said({ reply: "Do you mean Acme Co?", options: ["Acme Co"] })).uncited).toBeUndefined();
    expect((await said({ reply: "I cannot approve that: use Approvals." })).uncited).toBeUndefined();
  });

  it("searches as the asker, and can look at a past day", async () => {
    const llm = scripted(tool("search_records", { query: "design sign-off", as_of: "2026-01-01" }), tool("search_records", { query: "Globex cut-over" }), { type: "reply", reply: "Nothing about Globex." });
    await ada(llm, "member", "Priya Shah", [{ role: "user", text: "Look things up" }]);
    expect(llm.asked[1]).toMatch(/as of 1 Jan 2026/);
    const results = JSON.parse(llm.asked[2]).toolResults[1].result as { title: string; text: string }[];
    expect(results.every((r) => !/Globex/.test(`${r.title} ${r.text}`))).toBe(true);
  });

  it("R23: without the model, files both halves of a request and says the AI did not answer", async () => {
    await sql!`delete from public.changes where source = 'ai'`;
    const messages = [{ role: "user" as const, text: "Mark the checkout redirect done for Acme, and move Go-live to 12 February" }];
    const both = ["Fix the checkout redirect: done", "Move Go-live to 2027-02-12"];
    // Twice an answer that is no step: the rules take over, and say so.
    const failed = await ada(scripted("Let me see.", "I'll look that up."), "lead", "Theo Grant", messages);
    expect(failed).toMatchObject({ by: "fixture", proposed: both.map((summary) => ({ summary })) });
    expect(failed.reply).toMatch(/They wait for approval[^]*The AI is not answering right now/);
    expect((await pending()).map((p) => p.summary)).toEqual(both);
    await sql!`delete from public.changes where source = 'ai'`;
    // An office that runs without a model has nothing to apologise for.
    expect((await runAgent(deps(), demo.lead.id, "Theo Grant", messages)).reply).not.toMatch(/The AI is not/);
    await sql!`delete from public.changes where source = 'ai'`;
  });

  it("offline, asks which record is meant and understands the answer", async () => {
    const [project] = await sql!`select id from public.projects where client_id = ${await clientId("Initech")}`;
    await sql!`insert into public.milestones (project_id, name, due_date) values (${project.id}, 'Go-live', '2027-03-01')`;
    try {
      const first = await say("lead", "Theo Grant", "When is Go-live?");
      expect(first.reply).toBe("Which one do you mean?");
      const initech = first.options.find((o) => o.includes("Initech"))!;
      const then = await runAgent(deps(), demo.lead.id, "Theo Grant", [{ role: "user", text: "When is Go-live?" }, { role: "ada", text: first.reply }, { role: "user", text: initech }]);
      expect(then.reply).toMatch(/Go-live.*Initech.*due 1 Mar 2027.*\[1\]/);
    } finally {
      await sql!`delete from public.milestones where project_id = ${project.id} and name = 'Go-live'`;
    }
  });
});

describe.runIf(seeded)("long documents (REVIEW.md R11)", () => {
  it("finds what is said at the very end", async () => {
    const long = `${"The migration plan has many ordinary steps. ".repeat(1500)}\n\nThe rollback password lives in the green binder.`;
    const fetchImpl = (async () => new Response(long)) as unknown as typeof fetch;
    const out = await ingestDocument(sql!, { url: "http://storage.test", anonKey: "anon" }, "t", demo.member.id, { path: `${demo.member.id}/test-long.txt`, name: "Plan.txt", clientId: await clientId("Acme Co") }, fetchImpl);
    expect(out.chars).toBeGreaterThan(60_000);
    const found = await askOffice(deps(), demo.lead.id, "Where is the green binder?");
    expect(found.claims[0].text).toContain("green binder");
    expect(found.sources[0]).toMatchObject({ kind: "document", title: "Document: Plan.txt" });
  });
});

describe.skipIf(seeded)("Ada, the AI coworker", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
