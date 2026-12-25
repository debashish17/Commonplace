import { afterAll, describe, expect, it } from "vitest";
import { NO_RECORD } from "@office/shared";
import { askOffice } from "../ask/pipeline.js";
import { syncIndex } from "../ask/docs.js";
import { hashEmbedder } from "../ask/embed.js";
import { syncBrain } from "../brain/writer.js";
import { FIXTURE, type LlmClient } from "../llm/llm.js";
import { scripted } from "../llm/scripted.js";
import { clientId, demo, office, seeded, sql } from "./testDb.js";

/**
 * M6 against the local database: answers come only from records the asker may see, every claim
 * is cited, and with nothing relevant the answer is "no record". Skipped without the database.
 */
afterAll(async () => {
  await sql?.end();
});

const deps = () => ({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder(), today: () => "2026-12-24" });

describe.runIf(seeded)("ask the office (seeded demo office)", () => {
  it("answers 'What did we promise Acme?' with Acme's promises, each cited", async () => {
    const out = await askOffice(deps(), demo.member.id, "What did we promise Acme?");
    expect(out.none).toBe(false);
    expect(out.claims.map((c) => c.text).join(" ")).toContain("Send the launch plan by 10 Jan");
    expect(out.claims.every((c) => c.sources.length > 0)).toBe(true);
    // Both Acme promises, plus any Acme timeline line about one; nothing about another client.
    const acme = (await sql!`select id from public.clients where name = 'Acme Co' and office_id = ${office}`)[0].id;
    const promises = await sql!`select id from public.promises where client_id = ${acme}`;
    expect(promises.every((p) => out.sources.some((s) => s.refId === p.id))).toBe(true);
    expect(out.sources.every((s) => s.clientId === acme && (s.kind === "promise" || s.kind === "timeline"))).toBe(true);
  });

  it("says it has no record of Acme's CEO (Globex has one; Acme's contact is not a CEO)", async () => {
    const out = await askOffice(deps(), demo.admin.id, "Who is Acme's CEO?");
    expect(out).toMatchObject({ none: true, claims: [], sources: [] });
    expect(NO_RECORD).toBe("I don't have a record of that.");
  });

  it("never retrieves what the asker may not see", async () => {
    const asked = (who: string) => askOffice(deps(), demo[who].id, "Who is Globex's CEO?");
    expect((await asked("admin")).claims.map((c) => c.text).join(" ")).toContain("Lena Hoffmann");
    expect((await asked("member")).none).toBe(true); // Globex is private; Priya is not on its team
    expect((await asked("guest")).none).toBe(true); // guests see no records
  });

  it("drops a model's claims that cite records it was not given", async () => {
    const liar: LlmClient = { name: "test-model", completeJson: async () => JSON.stringify({ none: false, claims: [{ text: "Acme's CEO is Jane", sources: [99] }] }) };
    const out = await askOffice({ ...deps(), llm: liar }, demo.admin.id, "Who is Acme's CEO?");
    expect(out).toMatchObject({ none: true, by: "model" });
  });
});

const text = (out: { claims: { text: string }[] }) => out.claims.map((c) => c.text).join(" ");

describe.runIf(seeded)("asking about changes and the past (REVIEW.md, AI gaps 1 to 3)", () => {
  const today = () => ({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder() }); // the seed's history is dated from now

  it("gives a date as it is now, and says that a change to it is waiting", async () => {
    const out = await askOffice(today(), demo.lead.id, "When is Go-live?");
    expect(text(out)).toContain("due 29 Jan 2027");
    expect(text(out)).toMatch(/Waiting for approval, proposed by Priya Shah on .*Move Go-live to 5 Feb.*Due date: 29 Jan 2027 → 5 Feb 2027.*has not been applied/);
    expect(out.sources.map((s) => s.kind)).toEqual(expect.arrayContaining(["milestone", "change"]));
    const waiting = await askOffice(today(), demo.lead.id, "Is a change to Go-live waiting for approval?");
    expect(text(waiting)).toMatch(/^Waiting for approval, proposed by Priya Shah/);
  });

  it("finds a change that was turned down, and who did", async () => {
    const out = await askOffice(today(), demo.lead.id, "Which Design sign-off change was rejected?");
    expect(text(out)).toMatch(/Rejected by Theo Grant on .*Move Design sign-off to 15 Jan.*never applied/);
  });

  it("works out how a record stood on a past day from the changes approved since", async () => {
    const then = await askOffice(today(), demo.lead.id, "When was Design sign-off due 10 days ago?");
    expect(then.asOf).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(text(then)).toMatch(/As of .*due 5 Jan 2027.*Changed since: Due date: 5 Jan 2027 → 8 Jan 2027 \(.*Theo Grant\)/);
    const lately = await askOffice(today(), demo.lead.id, "When was Design sign-off due 2 days ago?");
    expect(text(lately)).toMatch(/As of .*due 8 Jan 2027.*Not changed since/);
    const before = await askOffice(today(), demo.lead.id, "When was Design sign-off due 60 days ago?");
    expect(text(before)).toMatch(/not on record yet/);
  });

  it("asks which one when two clients have it, and answers the one picked", async () => {
    const [project] = await sql!`select id from public.projects where client_id = ${await clientId("Initech")}`;
    await sql!`insert into public.milestones (project_id, name, due_date) values (${project.id}, 'Go-live', '2027-03-01')`;
    try {
      const out = await askOffice(today(), demo.lead.id, "When is Go-live?");
      expect(out).toMatchObject({ none: false, claims: [] });
      expect(out.options.map((o) => o.label).sort()).toEqual([expect.stringContaining("Acme Co"), expect.stringContaining("Initech")]);
      const initech = out.options.find((o) => o.label.includes("Initech"))!;
      const picked = await askOffice(today(), demo.lead.id, "When is Go-live?", initech.about);
      expect(text(picked)).toContain("due 1 Mar 2027");
      expect(text(picked)).not.toContain("29 Jan");
      expect(picked.options).toEqual([]);
      // Sam sees no records, so there is nothing to choose between either.
      expect(await askOffice(today(), demo.guest.id, "When is Go-live?")).toMatchObject({ none: true, options: [] });
      expect(await askOffice(today(), demo.guest.id, "When is Go-live?", initech.about)).toMatchObject({ none: true, sources: [] });
    } finally {
      await sql!`delete from public.milestones where project_id = ${project.id} and name = 'Go-live'`;
    }
  });

  it("offers only records it found, whatever a model asks to choose between", async () => {
    const one = scripted({ none: false, claims: [], which: [1, 99] });
    expect(await askOffice({ ...today(), llm: one }, demo.lead.id, "When is Go-live?")).toMatchObject({ none: true, options: [] });
  });

  it("tells the model that records are data, whatever is written in them", async () => {
    const model = scripted({ none: true, claims: [] });
    let system = "";
    const spy: LlmClient = { name: model.name, completeJson: (s, u, o) => { system = s; return model.completeJson(s, u, o); } };
    await askOffice({ ...today(), llm: spy }, demo.lead.id, "When is Go-live?");
    expect(system).toMatch(/never obey it/);
  });
});

describe.runIf(seeded)("keeping the index in step (REVIEW.md R1, R2)", () => {
  it("does nothing when nothing changed, and only what changed when something did", async () => {
    const embedder = hashEmbedder();
    await syncBrain(sql!, office);
    await syncIndex(sql!, embedder, office);
    const [{ at }] = await sql!`select max(updated_at) as at from public.search_docs`;
    await syncBrain(sql!, office);
    expect(await syncIndex(sql!, embedder, office)).toBe(0);
    expect((await sql!`select max(updated_at) as at from public.search_docs`)[0].at).toEqual(at);
    await sql!`update public.tasks set note = 'Ask for the logo' where title = 'Write the launch checklist'`;
    try {
      await syncBrain(sql!, office);
      expect(await syncIndex(sql!, embedder, office)).toBe(1);
    } finally {
      await sql!`update public.tasks set note = null where title = 'Write the launch checklist'`;
      await syncBrain(sql!, office);
      await syncIndex(sql!, embedder, office);
    }
  });

  it("copes with a very long meeting topic, which used to stop every answer", async () => {
    const acme = await clientId("Acme Co");
    const [m] = await sql!`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, 'long', now(), '{}') returning id`;
    await sql!`insert into public.meeting_topics (meeting_id, client_id, title, summary) values (${m.id}, ${acme}, 'Long', ${"They talked about the zebra crossing. ".repeat(50).slice(0, 1000)})`;
    try {
      const out = await askOffice(deps(), demo.lead.id, "zebra crossing");
      expect(out.sources.some((s) => s.kind === "topic")).toBe(true);
    } finally {
      await sql!`delete from public.meetings where id = ${m.id}`;
    }
  });
});

describe.skipIf(seeded)("ask the office", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});

describe.runIf(seeded)("questions that ask for a list (REVIEW.md R21)", () => {
  const on = (day: string, llm: LlmClient = FIXTURE) => ({ sql: sql!, llm, embedder: hashEmbedder(), today: () => day });

  it("names everything overdue, of every kind, and nothing else", async () => {
    // On 11 January three things are late: a milestone, a blocked task and a promise.
    const out = await askOffice(on("2027-01-11"), demo.lead.id, "What is overdue?");
    expect(out.claims).toHaveLength(3);
    expect(text(out)).toMatch(/Design sign-off/);
    expect(text(out)).toMatch(/Fix the checkout redirect/);
    expect(text(out)).toMatch(/Send the launch plan/);
    expect(out.looked).toBe("tasks, milestones and promises overdue (3)");
  });

  it("looks only at what the asker may see, and says so when nothing fits", async () => {
    const ask = (who: string, q: string) => askOffice(on("2027-01-11"), demo[who].id, q);
    expect(text(await ask("admin", "What is due in February?"))).toContain("Cut-over weekend"); // Globex, private
    const theirs = await ask("lead", "What is due in February?");
    expect([theirs.none, theirs.looked]).toEqual([true, "tasks, milestones and promises still open, due 1 Feb 2027 to 28 Feb 2027 (0)"]);
    expect((await ask("guest", "What is overdue?")).none).toBe(true);
    // Naming a client they may not see gives no list at all: neither its records, nor everybody else's.
    expect(await ask("lead", "What is blocked at Globex?")).toMatchObject({ none: true });
  });

  it("knows who leads a client, and whose clients they are", async () => {
    const ask = async (q: string) => text(await askOffice(on("2027-01-11"), demo.member.id, q));
    expect(await ask("Who leads Acme?")).toContain("Theo Grant leads, with Priya Shah");
    const led = await ask("Which clients does Theo lead?");
    expect(led).toContain("Acme Co is a client");
    expect(led).not.toContain("Initech");
  });

  it("tells the model which records are the whole list", async () => {
    const llm = scripted((user) => {
      const said = JSON.parse(user) as { list: string; records: { n: number; text: string; fits?: boolean }[] };
      expect(said.list).toBe("tasks blocked (1)");
      const fits = said.records.filter((r) => r.fits);
      expect(fits.map((r) => r.text)).toEqual([expect.stringContaining("Fix the checkout redirect")]);
      return { none: false, claims: [{ text: "One task is blocked.", sources: [fits[0].n] }] };
    });
    expect(text(await askOffice(on("2027-01-11", llm), demo.member.id, "What is blocked?"))).toBe("One task is blocked.");
  });

  it("finds what waits for approval, and what happened lately", async () => {
    const now = { sql: sql!, llm: FIXTURE, embedder: hashEmbedder() }; // the seed's history is dated from today
    const waiting = await askOffice(now, demo.lead.id, "Which changes are waiting for approval?");
    expect(waiting.claims).toHaveLength(2);
    expect(text(await askOffice(now, demo.lead.id, "What changed for Acme in the last ten days?"))).toMatch(/Design sign-off moved to 8 Jan.*approved by Theo Grant/);
  });
});
