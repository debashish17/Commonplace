import { afterAll, describe, expect, it } from "vitest";
import { keepRoomNote } from "../brain/notes.js";
import { summaryPage, writeSummary } from "../brain/summary.js";
import { syncBrain } from "../brain/writer.js";
import { askOffice } from "../ask/pipeline.js";
import { hashEmbedder } from "../ask/embed.js";
import { FIXTURE } from "../llm/llm.js";
import { scripted } from "../llm/scripted.js";
import { as, clientId, demo, office, seeded, sql } from "./testDb.js";

/**
 * M7 against the local database: the writer builds linked pages from the records, never changes
 * a line a person edited, room notes feed it, visibility is per line, and the brain is a search
 * source. Changes are undone at the end. Skipped without the database.
 */
afterAll(async () => {
  if (sql) {
    await sql`delete from public.room_notes where text like 'Decision: test %'`;
    await sql`delete from public.brain_lines where author = 'person' and text like '%test line%'`;
    await sql`update public.brain_lines set author = 'ai', edited_by = null, edited_at = null where author = 'person'`;
    await syncBrain(sql, office);
  }
  await sql?.end();
});

const page = (title: string) => sql!`select id from public.brain_pages where title = ${title} and office_id = ${office}`.then((r) => r[0]?.id as string | undefined);
const lineTexts = async (title: string) => (await sql!`select l.text from public.brain_lines l join public.brain_pages p on p.id = l.page_id where p.title = ${title} and p.office_id = ${office} order by l.position`).map((r) => r.text as string);

describe.runIf(seeded)("company brain (seeded demo office)", () => {
  it("writes linked pages for clients, projects and people from the records", async () => {
    await syncBrain(sql!, office);
    expect(await lineTexts("Acme Co")).toEqual(expect.arrayContaining([
      "Projects: [[Website relaunch]].",
      expect.stringMatching(/^Lead: \[\[Theo Grant\]\]\./),
      expect.stringMatching(/^Promised: Send the launch plan by 10 Jan/),
    ]));
    expect(await lineTexts("Website relaunch")).toContain("A project for [[Acme Co]].");
    const links = await sql!`select t.title from public.brain_links l join public.brain_pages f on f.id = l.from_page join public.brain_pages t on t.id = l.to_page where f.title = 'Acme Co' and f.office_id = ${office}`;
    expect(links.map((r) => r.title)).toEqual(expect.arrayContaining(["Website relaunch", "Theo Grant"]));
  });

  it("says whose a project is when two clients have one of the same name", async () => {
    const [mine] = await sql!`insert into public.projects (client_id, name) values (${await clientId("Initech")}, 'Website Relaunch') returning id`;
    try {
      await syncBrain(sql!, office);
      expect(await lineTexts("Website relaunch (Acme Co)")).toContain("A project for [[Acme Co]].");
      expect(await lineTexts("Website Relaunch (Initech)")).toContain("A project for [[Initech]].");
      expect(await lineTexts("Acme Co")).toContain("Projects: [[Website relaunch (Acme Co)]].");
    } finally {
      await sql!`delete from public.projects where id = ${mine.id}`;
      await syncBrain(sql!, office);
    }
  });

  it("never overwrites a person's edit; people can add lines with links", async () => {
    await syncBrain(sql!, office);
    const acme = (await page("Acme Co"))!;
    const [status] = await sql!`select id from public.brain_lines where page_id = ${acme} and ai_key = 'status'`;
    // Committed, like a real edit (as() rolls back).
    await sql!.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: demo.member.id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
      await tx`select public.edit_brain_line(${status.id}, ${"Status: active, and happy with the test line pace."})`;
      await tx`select public.add_brain_line(${acme}, ${"A test line: ask [[Priya Shah]] about the payment provider."})`;
    });
    await sql!`update public.clients set status = 'paused' where id = ${await clientId("Acme Co")}`;
    try {
      await syncBrain(sql!, office);
      const texts = await lineTexts("Acme Co");
      expect(texts).toContain("Status: active, and happy with the test line pace.");
      expect(texts).toContain("A test line: ask [[Priya Shah]] about the payment provider.");
      const links = await sql!`select 1 from public.brain_links l join public.brain_pages t on t.id = l.to_page where l.from_page = ${acme} and t.title = 'Priya Shah'`;
      expect(links).toHaveLength(1);
    } finally {
      await sql!`update public.clients set status = 'active' where id = ${await clientId("Acme Co")}`;
    }
  });

  it("shows each line only to people who may see its client; guests see no brain", async () => {
    await syncBrain(sql!, office);
    const theoPage = (await page("Theo Grant"))!;
    const seen = (who: string) => as(demo[who], async (tx) => ({
      pages: (await tx`select count(*)::int as n from public.brain_pages`)[0].n as number,
      globex: (await tx`select count(*)::int as n from public.brain_pages where title = 'Globex'`)[0].n as number,
      theo: (await tx`select text from public.brain_lines where page_id = ${theoPage}`).map((r) => r.text as string),
    }));
    const admin = await seen("admin");
    const member = await seen("member");
    expect(admin.globex).toBe(1);
    expect(member.globex).toBe(0);
    expect(admin.theo.length).toBeGreaterThanOrEqual(member.theo.length);
    expect(member.theo.some((t) => t.includes("Globex"))).toBe(false);
    expect((await seen("guest")).pages).toBe(0);
    const refused = await as(demo.guest, (tx) => tx`select public.add_brain_line(${theoPage}, 'x')`.then(() => "allowed", (e: Error) => e.message));
    expect(refused).toMatch(/forbidden/);
  });

  it("keeps decisions said in a client's room, and asking finds them", async () => {
    expect(await keepRoomNote(sql!, "acme_room", demo.member.id, "lunch anyone?")).toBe(false);
    expect(await keepRoomNote(sql!, "focus_1", demo.member.id, "Decision: test nothing")).toBe(false); // not a client's room
    expect(await keepRoomNote(sql!, "acme_room", demo.member.id, "Decision: test the payment provider sandbox before the relaunch")).toBe(true);
    await syncBrain(sql!, office);
    expect((await lineTexts("Acme Co")).some((t) => t.includes("room chat, [[Priya Shah]]: Decision: test the payment provider sandbox"))).toBe(true);
    const out = await askOffice({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder() }, demo.lead.id, "payment provider sandbox");
    expect(out.sources.some((s) => s.kind === "brain")).toBe(true);
  });
});

describe.runIf(seeded)("where things stand (REVIEW.md, AI gap 5)", () => {
  const summary = async (llm: typeof FIXTURE, who: string, title: string, today = "2026-12-24") => {
    const found = await summaryPage(sql!, demo[who].id, (await page(title))!);
    return found && writeSummary({ sql: sql!, llm }, found, today);
  };

  it("writes a page's summary from its lines, each sentence citing them, once until they change", async () => {
    await syncBrain(sql!, office);
    await sql!`delete from public.brain_summaries`;
    const llm = scripted(
      { none: false, claims: [{ text: "Go-live is next, on 29 Jan.", sources: [1, 2] }, { text: "They love us.", sources: [999] }] },
      { none: false, claims: [{ text: "Written again.", sources: [1] }] },
    );
    const first = (await summary(llm, "member", "Acme Co"))!;
    expect(first.claims.map((c) => c.text)).toEqual(["Go-live is next, on 29 Jan."]); // a claim citing no real line is dropped
    expect(first.claims[0].sources).toHaveLength(2);
    expect(first.claims[0].sources[0].text).toMatch(/^Status: /);
    const again = (await summary(llm, "lead", "Acme Co"))!;
    expect(again).toEqual(first);
    expect(llm.asked).toHaveLength(1);
    await summary(llm, "lead", "Acme Co", "2026-12-25"); // another day: "late" may have changed
    expect(llm.asked).toHaveLength(2);
  });

  it("leaves private projects out of the client's summary, which its whole team reads", async () => {
    const [secret] = await sql!`insert into public.projects (client_id, name, is_private) values (${await clientId("Acme Co")}, 'Secret acquisition', true) returning id`;
    await sql!`insert into public.tasks (project_id, title, status) values (${secret.id}, 'Draft the offer letter', 'blocked')`;
    try {
      await syncBrain(sql!, office);
      const nothing = { none: true, claims: [] };
      const client = scripted(nothing, nothing);
      await summary(client, "admin", "Acme Co", "2026-12-26");
      expect(client.asked[0]).not.toMatch(/Secret acquisition|offer letter/);
      expect(client.asked[0]).toMatch(/Fix the checkout redirect: blocked/);
      await summary(client, "admin", "Secret acquisition", "2026-12-26");
      expect(client.asked[1]).toMatch(/offer letter: blocked/);
      expect(await summary(client, "member", "Secret acquisition")).toBeNull(); // Priya is not on it
      expect(await summary(client, "guest", "Acme Co")).toBeNull();
    } finally {
      await sql!`delete from public.projects where id = ${secret.id}`;
      await syncBrain(sql!, office);
    }
  });

  it("asks nothing about a client with nothing on record yet", async () => {
    const [fresh] = await sql!`insert into public.clients (office_id, name) values (${office}, 'Northwind Test') returning id`;
    await sql!`insert into public.projects (client_id, name) values (${fresh.id}, 'First project')`;
    try {
      await syncBrain(sql!, office);
      const llm = scripted();
      expect((await summary(llm, "lead", "Northwind Test"))!.claims).toEqual([]);
      expect(llm.asked).toHaveLength(0);
    } finally {
      await sql!`delete from public.clients where id = ${fresh.id}`;
      await syncBrain(sql!, office);
    }
  });

  it("has an offline version that quotes the lines", async () => {
    await sql!`delete from public.brain_summaries`;
    const out = (await summary(FIXTURE, "lead", "Acme Co"))!;
    expect(out.by).toBe("fixture");
    expect(out.claims.map((c) => c.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Status: /), expect.stringMatching(/^Milestone Design sign-off: 8 Jan 2027, upcoming/), expect.stringMatching(/^Task Fix the checkout redirect: blocked/)]));
  });
});

describe.skipIf(seeded)("company brain", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
