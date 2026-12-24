import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { as, clientId, demo, seeded, sql, type Tx } from "./testDb.js";

/**
 * What people outside the team can read, table by table (docs/rethink/REVIEW.md S18, S19). The list
 * of tables is the database's own, so a new table is covered from the day it is added.
 */
afterAll(async () => {
  await sql?.end();
});

const tables = async (tx: Tx): Promise<string[]> =>
  (await tx`select c.oid::regclass::text as name from pg_class c
    where c.relkind in ('r', 'p', 'v', 'm') and (c.relnamespace = 'public'::regnamespace or c.oid = 'storage.objects'::regclass) order by 1`).map((r) => r.name as string);

/** The tables somebody reads anything of. */
async function reads(tx: Tx): Promise<string[]> {
  const out: string[] = [];
  for (const table of await tables(tx)) {
    const found = await tx.savepoint((s) => s`select 1 from ${s(table)} limit 1`).catch((e: { code?: string }) => {
      if (e.code !== "42501") throw e; // no right to the table at all
      return [];
    });
    if (found.length) out.push(table);
  }
  return out;
}

const signIn = async (tx: Tx, id: string, role = "authenticated") => {
  await tx`reset role`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role })}, true)`;
  if (role === "anon") await tx`set local role anon`;
  else await tx`set local role authenticated`;
};

/** The demo office with something in every table. Sam (a guest) and Priya (a member) were in the meeting. */
async function fill(tx: Tx): Promise<void> {
  const acme = await clientId("Acme Co");
  const priya = demo.member.id;
  const [project] = await tx`select id from public.projects where client_id = ${acme} limit 1`;
  const [m] = await tx`insert into public.meetings (call_id, started_at, attendees) values ('outsiders', now(), ${[demo.guest.id, priya]}::uuid[]) returning id`;
  await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'Go-live may slip.')`;
  await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, '[]')`;
  await tx`insert into public.meeting_topics (meeting_id, client_id, title, summary) values (${m.id}, ${acme}, 'Go-live', 'It may slip.')`;
  const draft = randomUUID();
  await tx`insert into public.meeting_drafts (id, call_id, started_at) values (${draft}, 'outsiders', now())`;
  await tx`insert into public.meeting_draft_lines (draft_id, n, speaker_id, speaker, text, at) values (${draft}, 0, ${priya}, 'Priya', 'Hello', now())`;
  await tx`insert into public.ada_drafts (person_id, title, body) values (${priya}, 'Follow-up', 'Hi Alex')`;
  await tx`insert into public.ai_usage (person_id, feature, model, outcome) values (${priya}, 'ask', 'test', 'model')`;
  await tx`insert into public.chat_messages (channel, from_id, from_name, text) values ('office', ${priya}, 'Priya', 'Hello')`;
  await tx`insert into public.chat_reads (person_id, channel) values (${priya}, 'outsiders')`;
  await tx`insert into public.documents (client_id, name, path, uploaded_by) values (${acme}, 'notes.txt', ${`${priya}/outsiders.txt`}, ${priya})`;
  await tx`insert into storage.objects (bucket_id, name, owner) values ('documents', ${`${priya}/outsiders.txt`}, ${priya})`;
  await tx`insert into public.invites (email, role) values ('outsiders@demo.commonplace.test', 'member')`;
  await tx`insert into public.project_team (project_id, person_id) values (${project.id}, ${priya}) on conflict do nothing`;
  await tx`insert into public.room_notes (zone_id, client_id, author_id, text) values ('acme_room', ${acme}, ${priya}, 'Decided: Friday')`;
  const pages = await tx`insert into public.brain_pages (key, kind, title) values ('outsiders:1', 'topic', 'Outsiders one'), ('outsiders:2', 'topic', 'Outsiders two') returning id`;
  await tx`insert into public.brain_links (from_page, to_page) values (${pages[0].id}, ${pages[1].id})`;
  await tx`insert into public.brain_lines (page_id, text, source_kind) values (${pages[0].id}, 'For the team', 'person')`;
  await tx`insert into public.brain_summaries (page_id, claims, model, inputs) values (${pages[0].id}, '[]', 'test', 'x')`;
  await tx`insert into public.search_docs (kind, ref_id, title, body, hash) values ('brain', ${pages[0].id}, 'Outsiders', 'For the team', 'x')`;
  await tx`insert into public.data_versions (name) values ('outsiders')`;
  await tx`insert into public.sync_marks (name, mark) values ('outsiders', 'x')`;
}

describe.runIf(seeded)("what outsiders read, table by table", () => {
  it("starts with something in every table (add a row to `fill` for a new one)", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      expect(await reads(tx)).toEqual(await tables(tx));
    });
  });

  it("is nothing for a visitor, a stranger who signed in, and somebody an admin removed", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      await signIn(tx, demo.member.id);
      const before = await reads(tx);
      expect(before).toEqual(expect.arrayContaining(["clients", "meeting_transcripts", "ada_drafts", "storage.objects"]));
      await signIn(tx, demo.admin.id);
      await tx`select public.remove_person(${demo.member.id})`;
      await signIn(tx, demo.member.id);
      expect(await reads(tx)).toEqual([]);
      await signIn(tx, randomUUID());
      expect(await reads(tx)).toEqual([]);
      await signIn(tx, randomUUID(), "anon");
      expect(await reads(tx)).toEqual([]);
    });
  });

  it("is, for a guest, the office itself and the notes of meetings they were in (Q48, Q49)", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      await signIn(tx, demo.guest.id);
      expect(await reads(tx)).toEqual(["guest_rooms", "meeting_summaries", "meeting_topics", "meetings", "office_settings", "people", "room_records"]);
    });
  });
});

describe.skipIf(seeded)("what outsiders read", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
