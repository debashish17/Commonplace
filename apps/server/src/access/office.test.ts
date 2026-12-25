import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { ROOM_ZONES } from "@office/shared";
import { officeApi } from "../agent/http.js";
import { DRAFTS_KEPT, keepDrafts } from "../agent/keep.js";
import { hashEmbedder } from "../ask/embed.js";
import { FIXTURE, type LlmClient } from "../llm/llm.js";
import { scripted } from "../llm/scripted.js";
import { AiMeter, usageReport } from "../llm/usage.js";
import { nameJoinAllowed, nameOwner, personLookup } from "./supabase.js";
import { clientId, demo, office as home, seeded, sql } from "./testDb.js";

/** Joining, rooms, limits and usage against the local database (docs/rethink/REVIEW.md S2, S9, S12 to S14, AI gap 7). */
afterAll(async () => {
  await sql?.end();
});

describe("development name joins (REVIEW.md S13)", () => {
  it("need `pnpm dev` or NAME_JOIN=on, and never work in production", () => {
    expect(nameJoinAllowed({}, false)).toBe(false);
    expect(nameJoinAllowed({}, true)).toBe(true);
    expect(nameJoinAllowed({ NAME_JOIN: "off" }, true)).toBe(false);
    expect(nameJoinAllowed({ NAME_JOIN: "on" }, false)).toBe(true);
    expect(nameJoinAllowed({ NAME_JOIN: "on", NODE_ENV: "production" }, true)).toBe(false);
  });
});

describe.runIf(seeded)("who may enter which room", () => {
  it("S2: closes a private client's room to members who are not on it, and tells the office when that changes", async () => {
    const zone = ROOM_ZONES.find((z) => !["acme_room", "project_room"].includes(z.id))!; // the seed uses those two
    const globex = await clientId("Globex");
    const person = personLookup(sql!);
    let told = 0;
    const listening = await sql!.listen("office_access", () => { told += 1; });
    await sql!`insert into public.room_records (office_id, zone_id, client_id) values (${home}, ${zone.id}, ${globex}) on conflict (office_id, zone_id) do update set client_id = excluded.client_id, project_id = null`;
    try {
      expect(await person(demo.admin.id)).toMatchObject({ role: "admin", closedRooms: [] });
      expect(await person(demo.member.id)).toMatchObject({ role: "member", closedRooms: [zone.id] });
      expect(await person(demo.guest.id)).toMatchObject({ role: "guest", guestRooms: ["acme_room"], closedRooms: [] });
      // A client's room is called after it, but a private client's name is not told to those off it.
      expect((await person(demo.admin.id))!.roomNames).toEqual({ acme_room: "Acme room", [zone.id]: "Globex room" });
      for (const id of [demo.member.id, demo.guest.id]) expect((await person(id))!.roomNames).toEqual({ acme_room: "Acme room" });
      await sql!`insert into public.client_team (client_id, person_id) values (${globex}, ${demo.member.id})`;
      expect((await person(demo.member.id))!.closedRooms).toEqual([]);
      await sql!`delete from public.client_team where client_id = ${globex} and person_id = ${demo.member.id}`;
      for (let i = 0; i < 40 && told < 3; i += 1) await new Promise((r) => setTimeout(r, 25));
      expect(told).toBe(3); // the room, the team, the team again
    } finally {
      await listening.unlisten();
      await sql!`delete from public.room_records where zone_id = ${zone.id}`;
    }
    expect(await person(randomUUID())).toBeNull();
  });

  it("tells the office when a client gets another name: its room is called after it", async () => {
    let told = 0;
    const listening = await sql!.listen("office_access", () => { told += 1; });
    try {
      await sql!`update public.clients set name = name where office_id = ${home} and name = 'Acme Co'`;
      for (let i = 0; i < 40 && !told; i += 1) await new Promise((r) => setTimeout(r, 25));
      expect(told).toBe(1);
    } finally {
      await listening.unlisten();
    }
  });

  it("brings the look somebody chose along with who they are", async () => {
    const person = personLookup(sql!);
    const [{ look: before }] = await sql!`select look from public.people where id = ${demo.member.id}`;
    const look = { body: "megan", top: "#33475b", bottom: null, shoes: null, hair: null, accessory: "none" };
    try {
      await sql!`update public.people set look = ${sql!.json(look)} where id = ${demo.member.id}`;
      expect(JSON.parse((await person(demo.member.id))!.look!)).toEqual(look);
      await sql!`update public.people set look = null where id = ${demo.member.id}`;
      expect((await person(demo.member.id))!.look).toBe("");
    } finally {
      await sql!`update public.people set look = ${before ? sql!.json(before) : null} where id = ${demo.member.id}`;
    }
  });
});

describe.runIf(seeded)("who owns a new office (REVIEW.md S12)", () => {
  it("invites OWNER_EMAIL as the owner, moves the invite when it changes, and otherwise says nobody", async () => {
    await sql!.begin(async (tx) => {
      const as = tx as unknown as typeof sql;
      // nameOwner opens a transaction of its own; inside this one that is a savepoint.
      (tx as unknown as { begin: unknown }).begin = (run: (s: unknown) => Promise<unknown>) => tx.savepoint((s) => run(s) as never);
      expect(await nameOwner(as!, undefined)).toBe("nobody");
      expect(await nameOwner(as!, "not an address")).toBe("nobody");
      expect(await nameOwner(as!, " Owner@Example.test ")).toBe("invited");
      expect(await nameOwner(as!, "second@example.test")).toBe("invited");
      expect((await tx`select email, role from public.invites where is_owner`).map((r) => [r.email, r.role])).toEqual([["second@example.test", "admin"]]);
      expect(await nameOwner(as!, undefined)).toBe("invited"); // still named
      await tx`update public.people set is_owner = true where id = ${demo.admin.id}`;
      expect(await nameOwner(as!, "third@example.test")).toBe("owned");
      throw new Error("roll back");
    }).catch((e: Error) => { if (e.message !== "roll back") throw e; });
  });
});

describe.runIf(seeded)("the HTTP API (REVIEW.md S14, AI gap 7)", () => {
  const api = (llm: LlmClient, limits = { officeTokensPerDay: 1_000_000, personRequestsPerDay: 100 }, changed?: () => void) =>
    officeApi({ sql: sql!, embedder: hashEmbedder() }, new AiMeter(sql!, llm, limits), async (token) => {
      if (!token.startsWith("t:")) throw new Error("bad token");
      return { userId: token.slice(2) };
    }, { url: "http://storage.test", anonKey: "anon" }, changed);
  const as = (who: string) => `t:${demo[who].id}`;

  it("lets each role do its part, and refuses the rest plainly", async () => {
    const office = api(FIXTURE);
    await expect(office.ask("nonsense", "When is Go-live?")).rejects.toMatchObject({ status: 401 });
    await expect(office.ask(`t:${randomUUID()}`, "When is Go-live?")).rejects.toMatchObject({ status: 403 });
    expect((await office.ask(as("guest"), "When is Go-live?")).none).toBe(true);
    await expect(office.agent(as("guest"), { messages: [{ role: "user", text: "hi" }] })).rejects.toMatchObject({ status: 403 });
    await expect(office.usage(as("lead"))).rejects.toMatchObject({ status: 403 });
    const acme = (await sql!`select id from public.brain_pages where title = 'Acme Co' and office_id = ${home}`)[0].id as string;
    expect((await office.summary(as("member"), acme)).claims.length).toBeGreaterThan(0);
    await expect(office.summary(as("guest"), acme)).rejects.toMatchObject({ status: 403 });
    const globex = (await sql!`select id from public.brain_pages where title = 'Globex' and office_id = ${home}`)[0].id as string;
    await expect(office.summary(as("member"), globex)).rejects.toMatchObject({ status: 404 });
  });

  it("says when Ada proposed something, so that everyone's Approvals follow", async () => {
    let told = 0;
    const office = api(FIXTURE, undefined, () => { told += 1; });
    try {
      await office.agent(as("lead"), { messages: [{ role: "user", text: "Give me my morning brief" }] });
      expect(told).toBe(0);
      const out = await office.agent(as("lead"), { messages: [{ role: "user", text: "Mark the checkout redirect done for Acme" }] });
      expect([out.proposed.map((p) => p.summary), told]).toEqual([["Fix the checkout redirect: done"], 1]);
    } finally {
      await sql!`delete from public.changes where source = 'ai'`;
    }
  });

  it("keeps what Ada drafts for the one who asked, while they may see the clients in it", async () => {
    await sql!`delete from public.ada_drafts`;
    const theirs = (who: string, role?: "off the team" | "client gone") => sql!.begin(async (tx) => {
      const acme = await clientId("Acme Co");
      if (role === "off the team") {
        await tx`update public.clients set is_private = true where id = ${acme}`;
        await tx`delete from public.client_team where client_id = ${acme}`;
      }
      if (role === "client gone") await tx`delete from public.clients where id = ${acme}`;
      const left = (await tx`select count(*)::int as n from public.ada_drafts`)[0].n as number;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: demo[who].id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
      const titles = (await tx`select title from public.ada_drafts`).map((d) => d.title as string);
      throw Object.assign(new Error("rollback"), { found: { left, titles } });
    }).catch((e: Error & { found?: { left: number; titles: string[] } }) => {
      if (!e.found) throw e;
      return e.found;
    });
    try {
      await api(FIXTURE).agent(as("lead"), { messages: [{ role: "user", text: "Draft a follow-up email to Acme" }] });
      const title = "Follow-up to Alex Morgan (Acme Co)";
      expect(await theirs("lead")).toEqual({ left: 1, titles: [title] });
      expect(await theirs("admin")).toEqual({ left: 1, titles: [] }); // nobody else's, not even an admin's
      expect(await theirs("lead", "off the team")).toEqual({ left: 1, titles: [] });
      expect(await theirs("lead", "client gone")).toEqual({ left: 0, titles: [] });

      // A model that cites nothing, in a turn that read nothing: the draft still belongs to Acme.
      const short = { type: "reply", reply: "Shorter now.", drafts: [{ title: "Short version", body: "Hi, all on track." }], options: [] };
      await api(scripted(short)).agent(as("lead"), { messages: [{ role: "user", text: "Draft a mail to Acme Co" }, { role: "ada", text: "Here it is." }, { role: "user", text: "Make it shorter" }] });
      expect((await theirs("lead")).titles).toContain("Short version");
      expect((await theirs("lead", "off the team")).titles).toEqual([]);

      // Only the server writes them, and only the latest are kept.
      await expect(sql!.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: demo.lead.id, role: "authenticated" })}, true)`;
        await tx`set local role authenticated`;
        await tx`insert into public.ada_drafts (person_id, title, body) values (${demo.lead.id}, 'x', 'y')`;
      })).rejects.toThrow(/permission denied/);
      for (let i = 0; i < DRAFTS_KEPT + 2; i += 1) await keepDrafts(sql!, demo.lead.id, { reply: "", options: [], proposed: [], sources: [], by: "model", steps: [], drafts: [{ title: `Draft ${i}`, body: "…" }] });
      const kept = (await sql!`select title from public.ada_drafts order by created_at desc`).map((d) => d.title as string);
      expect([kept.length, kept[0]]).toEqual([DRAFTS_KEPT, `Draft ${DRAFTS_KEPT + 1}`]);
    } finally {
      await sql!`delete from public.ada_drafts`;
      await sql!`delete from public.ai_usage`;
    }
  });

  it("writes a page's summary once for two people who open it together", async () => {
    await sql!`delete from public.brain_summaries`;
    const llm = scripted({ none: false, claims: [{ text: "Go-live is next.", sources: [1] }] });
    const office = api(llm);
    const acme = (await sql!`select id from public.brain_pages where title = 'Acme Co' and office_id = ${home}`)[0].id as string;
    try {
      const both = await Promise.all([office.summary(as("lead"), acme), office.summary(as("member"), acme)]);
      expect(both.map((s) => s.claims[0].text)).toEqual(["Go-live is next.", "Go-live is next."]);
      expect(llm.asked).toHaveLength(1);
    } finally {
      await sql!`delete from public.brain_summaries`;
      await sql!`delete from public.ai_usage`;
    }
  });

  it("takes one question at a time from a person, and at most twenty a minute", async () => {
    const office = api(FIXTURE);
    const two = await Promise.allSettled([office.ask(as("lead"), "When is Go-live?"), office.ask(as("lead"), "When is Go-live?")]);
    // Sent at the same moment, either may be the one that gets through.
    expect(two.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    for (let i = 0; i < 18; i += 1) await office.ask(as("lead"), "When is Go-live?");
    await expect(office.ask(as("lead"), "When is Go-live?")).rejects.toMatchObject({ status: 429 });
    expect((await office.ask(as("member"), "When is Go-live?")).none).toBe(false); // others are not held up
  });

  it("counts what the AI is used for, without its text, and goes offline at the daily limit", async () => {
    await sql!`delete from public.ai_usage`;
    try {
      const yes = { none: false, claims: [{ text: "On 29 Jan 2027.", sources: [1] }] };
      const office = api(scripted(yes, yes), { officeTokensPerDay: 1_000_000, personRequestsPerDay: 2 });
      expect(await office.ask(as("lead"), "When is Go-live?")).toMatchObject({ by: "model" });
      await office.ask(as("lead"), "When is Go-live?");
      const third = await office.ask(as("lead"), "When is Go-live?");
      expect(third).toMatchObject({ by: "fixture", limited: true, none: false });
      const report = await office.usage(as("admin"));
      expect(report).toMatchObject({ model: "scripted", total: { requests: 3, calls: 2, inputTokens: 200, outputTokens: 20, limited: 1, cost: null }, byFeature: [{ name: "ask", requests: 3, tokens: 220 }], byPerson: [{ name: "Theo Grant" }] });
      expect((await usageReport(sql!, home, FIXTURE, { officeTokensPerDay: 1, personRequestsPerDay: 1 }, { input: 1, output: 10 })).total.cost).toBeCloseTo(0.0004);
      // After a restart the day's use still counts.
      expect(await api(scripted(yes), { officeTokensPerDay: 100, personRequestsPerDay: 9 }).ask(as("member"), "When is Go-live?")).toMatchObject({ limited: true });
      expect((await sql!`select column_name from information_schema.columns where table_name = 'ai_usage'`).map((c) => c.column_name)).not.toEqual(expect.arrayContaining(["question"]));
    } finally {
      await sql!`delete from public.ai_usage`;
    }
  });
});
