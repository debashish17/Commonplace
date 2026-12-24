import { afterAll, describe, expect, it } from "vitest";
import { FIXTURE } from "../llm/llm.js";
import { processMeeting } from "../meetings/pipeline.js";
import type { Recording } from "../meetings/recorder.js";
import { as, demo, seeded, sql } from "./testDb.js";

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
    const rec = recording([["admin", "Separately, new task: send the training slides."]], [demo.admin.id]);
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

describe.skipIf(seeded)("business meetings", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
