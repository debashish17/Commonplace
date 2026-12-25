import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { FIXTURE } from "../llm/llm.js";
import { scripted } from "../llm/scripted.js";
import { Drafts } from "../meetings/drafts.js";
import { ModelUnavailable, processMeeting } from "../meetings/pipeline.js";
import { MeetingQueue, type QueueEvent } from "../meetings/queue.js";
import { MeetingRecorder, type Recording } from "../meetings/recorder.js";
import { loadContext } from "../meetings/store.js";
import { as, demo, office, seeded, sql } from "./testDb.js";

/**
 * M5 against the local database: a recorded business meeting becomes topics on the clients it
 * touched, timeline lines and waiting changes; transcripts follow the access rules (Q49).
 * The meeting is removed again afterwards. Skipped without the local database.
 */
const made: string[] = [];
afterAll(async () => {
  if (sql && made.length) {
    await sql`delete from public.changes where meeting_id in ${sql(made)}`;
    await sql`delete from public.timeline where meeting_id in ${sql(made)}`;
    await sql`delete from public.meetings where id in ${sql(made)}`;
  }
  await sql?.end();
});

function recording(lines: [string, string][], attendees: string[]): Recording {
  return {
    id: randomUUID(),
    office,
    callId: `test-${Date.now()}`,
    zoneId: "acme_room",
    startedAt: Date.now() - 60_000,
    attendees: new Set(attendees),
    lines: lines.map(([who, text], i) => ({ speakerId: demo[who].id, speaker: who, text, at: i })),
  };
}

describe.runIf(seeded)("business meetings (seeded demo office)", () => {
  it("splits a meeting across Acme and Globex, proposes changes, and leaves the unclear part unplaced", async () => {
    const rec = recording([
      ["lead", "Let's start with Acme."],
      ["member", "The checkout redirect is done now."],
      ["lead", "Then move Go-live to 12 Feb."],
      ["admin", "On Globex, mapping the legacy fields is finished."],
      ["admin", "Separately, new task: renew the office internet contract."],
    ], [demo.lead.id, demo.member.id, demo.admin.id]);
    const result = await processMeeting(rec, { sql: sql!, llm: FIXTURE }, "2026-12-24");
    made.push(result.id);
    expect(result).toMatchObject({ topics: 3, unplaced: 1, proposals: 3, by: "fixture" });

    const changes = await sql!`select summary, kind, status, source from public.changes where meeting_id = ${result.id} order by summary`;
    expect(changes.map((c) => [c.summary, c.kind, c.status, c.source])).toEqual([
      ["Fix the checkout redirect: done", "everyday", "pending", "meeting"],
      ["Map the legacy fields: done", "everyday", "pending", "meeting"],
      ["Move Go-live to 2027-02-12", "important", "pending", "meeting"],
    ]);
    const timeline = await sql!`select c.name from public.timeline t join public.clients c on c.id = t.client_id where t.meeting_id = ${result.id} order by c.name`;
    expect(timeline.map((r) => r.name)).toEqual(["Acme Co", "Globex"]);
  });

  it("shows summaries to who may see a client it touched, transcripts to attendees, Leads and admins", async () => {
    // Theo alone in the Acme room, about Acme only: Priya (on Acme's team) did not attend.
    const rec = recording([["lead", "Acme asked for a status email every Friday; we promised them a weekly status email."]], [demo.lead.id]);
    const result = await processMeeting(rec, { sql: sql!, llm: FIXTURE }, "2026-12-24");
    made.push(result.id);
    const sees = (who: string) => as(demo[who], async (tx) => ({
      meeting: (await tx`select 1 from public.meetings where id = ${result.id}`).length,
      transcript: (await tx`select 1 from public.meeting_transcripts where meeting_id = ${result.id}`).length,
    }));
    expect(await sees("lead")).toEqual({ meeting: 1, transcript: 1 });
    expect(await sees("member")).toEqual({ meeting: 1, transcript: 0 });
    expect(await sees("admin")).toEqual({ meeting: 1, transcript: 1 });
    expect(await sees("guest")).toEqual({ meeting: 0, transcript: 0 });
  });

  it("lets a member place an unplaced topic on a client; its proposals then wait for approval", async () => {
    // Priya was there: only attendees and admins see a topic nobody has placed (REVIEW.md S16).
    const rec = recording([["admin", "Separately, new task: send the training slides."]], [demo.admin.id, demo.member.id]);
    const result = await processMeeting(rec, { sql: sql!, llm: FIXTURE }, "2026-12-24");
    made.push(result.id);
    const out = await as(demo.member, async (tx) => {
      const [topic] = await tx`select id from public.meeting_topics where meeting_id = ${result.id} and client_id is null`;
      const [initech] = await tx`select id from public.clients where name = 'Initech'`;
      await tx`select public.assign_topic(${topic.id}, ${initech.id})`;
      return tx`select summary, status from public.changes where meeting_id = ${result.id}`;
    });
    expect(out.map((c) => [c.summary, c.status])).toEqual([["New task: send the training slides", "pending"]]);
    const guest = await as(demo.guest, (tx) => tx`select public.assign_topic(gen_random_uuid(), gen_random_uuid())`.then(() => "allowed", (e: Error) => e.message));
    expect(guest).toMatch(/forbidden/);
  });
});

describe.runIf(seeded)("meetings are not lost, and stay with who was there (REVIEW.md R3, S6)", () => {
  it("R3: a meeting a crash cut off is found at the next start, and saved once", async () => {
    const drafts = new Drafts(sql!);
    const recorder = new MeetingRecorder(() => undefined, drafts, Date.now, 0, office);
    const call = { id: "room-acme_room", place: "acme_room", privacy: "business", members: [{ sessionId: "s1", userId: demo.lead.id }] };
    const theo = { sessionId: "s1", userId: demo.lead.id, name: "Theo Grant" };
    recorder.line(call, theo, { text: "Let's start with Acme." });
    recorder.line({ ...call, members: [...call.members, { sessionId: "s2", userId: demo.member.id }] }, theo, { text: "The checkout redirect is done now." });
    // The process dies here: nobody ends the call. Give its writes a moment, as time would.
    await new Promise((r) => setTimeout(r, 200));

    const events: QueueEvent[] = [];
    const queue = new MeetingQueue((rec) => processMeeting(rec, { sql: sql!, llm: FIXTURE }), new Drafts(sql!));
    queue.listeners.add((e) => events.push(e));
    expect(await queue.recover()).toBe(1);
    await queue.close();
    expect(events.map((e) => e.type)).toEqual(["saved"]);
    const id = events[0].rec.id;
    made.push(id);
    const [m] = await sql!`select attendees, zone_id from public.meetings where id = ${id}`;
    expect([...(m.attendees as string[])].sort()).toEqual([demo.lead.id, demo.member.id].sort());
    expect((await sql!`select jsonb_array_length(lines) as n from public.meeting_transcripts where meeting_id = ${id}`)[0].n).toBe(2);
    expect(await sql!`select 1 from public.meeting_drafts`).toHaveLength(0);
    // Tried again (its answer was lost): the same meeting, not a second one.
    const again = await processMeeting(events[0].rec, { sql: sql!, llm: FIXTURE });
    expect(again.id).toBe(id);
    expect(await sql!`select 1 from public.changes where meeting_id = ${id}`).toHaveLength(again.proposals);
  });

  it("waits for the model rather than keep poor notes, until the last try", async () => {
    const rec = recording([["lead", "On Acme, the checkout redirect is done now."]], [demo.lead.id]);
    const away = () => scripted(new Error("away"), new Error("away"));
    await expect(processMeeting(rec, { sql: sql!, llm: away() }, "2026-12-24", false)).rejects.toBeInstanceOf(ModelUnavailable);
    expect(await sql!`select 1 from public.meetings where id = ${rec.id}`).toHaveLength(0);
    const last = await processMeeting(rec, { sql: sql!, llm: away() }, "2026-12-24", true);
    made.push(last.id);
    expect(last).toMatchObject({ by: "fixture", proposals: 1 });
  });

  it("S6: the note-taker is told only of clients somebody in the meeting may see", async () => {
    const names = async (...who: string[]) => (await loadContext(sql!, office, "2026-12-24", who.map((w) => demo[w].id))).clients.map((c) => c.name);
    expect(await names("lead", "member")).toEqual(["Acme Co", "Initech"]);
    expect(await names("lead", "admin")).toEqual(["Acme Co", "Globex", "Initech"]);
    expect(await names("guest")).toEqual([]);
  });

  it("knows whose room it was in, unless nobody there may know that client", async () => {
    const roomOf = async (zone: string | null, ...who: string[]) => {
      const { roomOf: id, clients } = await loadContext(sql!, office, "2026-12-24", who.map((w) => demo[w].id), zone);
      return clients.find((c) => c.id === id)?.name ?? id;
    };
    expect(await roomOf("acme_room", "lead", "member")).toBe("Acme Co");
    expect(await roomOf("project_room", "lead", "member")).toBe("Initech"); // the room of one of its projects
    expect(await roomOf("meeting_a", "lead")).toBeNull();
    expect(await roomOf(null, "lead")).toBeNull();
    expect(await roomOf("acme_room", "guest")).toBeNull();
  });
});

describe.skipIf(seeded)("business meetings", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
