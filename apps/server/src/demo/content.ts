import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { addDays, type DemoKey } from "@office/shared";

/**
 * The demo office, once (M3, M4, M11): four people, one per role, and three clients that show the
 * access rules. It is written into the local database by scripts/seed.mjs, on days that never
 * move (the tests and the evaluation know them), and into each visitor's own copy (copies.ts),
 * where the same story is about now.
 */
export type DemoIds = Record<DemoKey, string>;
type Sql = postgres.Sql | postgres.TransactionSql;

/** Bodies that can be told apart. Names and roles are DEMO_PEOPLE in the shared package. */
const BODIES: Record<DemoKey, string> = { admin: "elizabeth", lead: "lewis", member: "jody", guest: "josh" };
export const demoLook = (key: DemoKey) => ({ body: BODIES[key], top: null, bottom: null, shoes: null, hair: null, accessory: "none" });

/** Every day the story mentions. */
export type DemoDays = {
  signOffFirst: string; signOff: string; signOffAsked: string;
  goLive: string; goLiveAsked: string;
  pages: string; redirect: string; checklist: string; launchPlan: string;
  cutOverFirst: string; cutOver: string; legacy: string;
  kickOff: string; accounts: string; training: string;
};

export const SEED_DAYS: DemoDays = {
  signOffFirst: "2027-01-05", signOff: "2027-01-08", signOffAsked: "2027-01-15",
  goLive: "2027-01-29", goLiveAsked: "2027-02-05",
  pages: "2027-01-12", redirect: "2027-01-09", checklist: "2027-01-20", launchPlan: "2027-01-10",
  cutOverFirst: "2027-01-30", cutOver: "2027-02-06", legacy: "2027-01-15",
  kickOff: "2027-01-05", accounts: "2027-01-04", training: "2027-01-15",
};

const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The first such weekday (0 is Sunday) on or after a day. */
const nextOn = (day: string, wanted: number): string => addDays(day, (wanted - weekday(day) + 7) % 7);
/** That day, or the Friday before when it falls on a weekend. */
export const workdayBefore = (day: string): string => addDays(day, -[2, 0, 0, 0, 0, 0, 1][weekday(day)]);

/**
 * The same story, starting today: two weeks to a design sign-off on a Thursday, five to go-live,
 * nothing due on a weekend but the migration that needs one.
 */
export function daysFrom(today: string): DemoDays {
  const signOff = nextOn(addDays(today, 14), 4);
  const goLive = addDays(signOff, 21);
  const cutOver = addDays(goLive, 9);
  const kickOff = workdayBefore(addDays(today, -6));
  return {
    signOffFirst: addDays(signOff, -3), signOff, signOffAsked: addDays(signOff, 7),
    goLive, goLiveAsked: addDays(goLive, 7),
    pages: addDays(signOff, 5), redirect: addDays(signOff, 1), checklist: addDays(signOff, 13), launchPlan: addDays(signOff, 4),
    cutOverFirst: addDays(cutOver, -7), cutOver, legacy: addDays(signOff, 7),
    kickOff, accounts: workdayBefore(addDays(kickOff, -1)), training: addDays(signOff, 6),
  };
}

const written = (day: string, month: "short" | "long") => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month, timeZone: "UTC" });
/** "8 Jan", as people write it in a note. */
export const shortly = (day: string): string => written(day, "short");
/** "8 January", as they say it. */
export const aloud = (day: string): string => written(day, "long");
/** "the 10th". */
const nth = (day: string): string => {
  const n = Number(day.slice(8));
  return `the ${n}${(n > 10 && n < 14 ? null : ["th", "st", "nd", "rd"][n % 10]) ?? "th"}`;
};

export type DemoOptions = {
  office: string;
  ids: DemoIds;
  days: DemoDays;
  /** A past meeting, a document and some chat, for an office that people look around in. */
  lived?: boolean;
  /** Priya's request to move Go-live, waiting for the Lead. The visitor's meeting is about that date, so a copy has none. */
  goLiveWaiting?: boolean;
};

/** Write the demo into an office that has its people and none of these clients. */
export async function writeDemo(sql: Sql, { office, ids, days, lived = false, goLiveWaiting = true }: DemoOptions): Promise<void> {
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000);
  // The records themselves are a month old: a question about last week must not find them unborn.
  const created_at = ago(30);
  const [acme, globex, initech, relaunch, migration, onboarding] = Array.from({ length: 6 }, () => randomUUID());

  // Acme: Theo leads, Priya is on the team. Globex: private, only Maya. Initech: Maya leads, Priya helps.
  await sql`insert into public.clients ${sql([
    { id: acme, office_id: office, name: "Acme Co", status: "active", is_private: false, contact_name: "Alex Morgan", contact_role: "Operations manager", contact_email: "alex@acme.example", created_at },
    { id: globex, office_id: office, name: "Globex", status: "at_risk", is_private: true, contact_name: "Lena Hoffmann", contact_role: "CEO", contact_email: "lena@globex.example", created_at },
    { id: initech, office_id: office, name: "Initech", status: "active", is_private: false, contact_name: "Ravi Menon", contact_role: "Head of support", contact_email: "ravi@initech.example", created_at },
  ])}`;
  await sql`insert into public.client_team ${sql([
    { client_id: acme, person_id: ids.lead, is_lead: true },
    { client_id: acme, person_id: ids.member, is_lead: false },
    { client_id: globex, person_id: ids.admin, is_lead: true },
    { client_id: initech, person_id: ids.admin, is_lead: true },
    { client_id: initech, person_id: ids.member, is_lead: false },
  ])}`;
  await sql`insert into public.projects ${sql([
    { id: relaunch, client_id: acme, name: "Website relaunch", created_at },
    { id: migration, client_id: globex, name: "Data migration", created_at },
    { id: onboarding, client_id: initech, name: "Onboarding", created_at },
  ])}`;

  const [signOff, goLive, cutOver, redirect, training] = Array.from({ length: 5 }, () => randomUUID());
  await sql`insert into public.milestones ${sql([
    { id: signOff, project_id: relaunch, name: "Design sign-off", due_date: days.signOff, status: "upcoming", created_at },
    { id: goLive, project_id: relaunch, name: "Go-live", due_date: days.goLive, status: "upcoming", created_at },
    { id: cutOver, project_id: migration, name: "Cut-over weekend", due_date: days.cutOver, status: "upcoming", created_at },
    { id: randomUUID(), project_id: onboarding, name: "Kick-off", due_date: days.kickOff, status: "done", created_at },
  ])}`;
  await sql`insert into public.tasks ${sql([
    { id: randomUUID(), project_id: relaunch, title: "Migrate the product pages", owner_id: ids.member, due_date: days.pages, status: "in_progress", note: null, created_at },
    { id: redirect, project_id: relaunch, title: "Fix the checkout redirect", owner_id: ids.lead, due_date: days.redirect, status: "blocked", note: "Waiting on Acme's payment provider", created_at },
    { id: randomUUID(), project_id: relaunch, title: "Write the launch checklist", owner_id: ids.member, due_date: days.checklist, status: "todo", note: null, created_at },
    { id: randomUUID(), project_id: migration, title: "Map the legacy fields", owner_id: ids.admin, due_date: days.legacy, status: "in_progress", note: null, created_at },
    { id: randomUUID(), project_id: onboarding, title: "Set up their accounts", owner_id: ids.member, due_date: days.accounts, status: "done", note: null, created_at },
    { id: training, project_id: onboarding, title: "Train the support team", owner_id: ids.member, due_date: days.training, status: "todo", note: null, created_at },
  ])}`;
  await sql`insert into public.promises ${sql([
    { client_id: acme, text: `Send the launch plan by ${shortly(days.launchPlan)}`, owner_id: ids.lead, due_date: days.launchPlan, status: "open", created_at },
    { client_id: acme, text: "A status email every Friday until go-live", owner_id: ids.member, due_date: null, status: "open", created_at },
    { client_id: globex, text: "Daily backups during the migration", owner_id: ids.admin, due_date: null, status: "open", created_at },
    { client_id: initech, text: "Training material before kick-off", owner_id: ids.admin, due_date: days.accounts, status: "kept", created_at },
  ])}`;

  // Two changes waiting: an everyday one any Initech team member may approve (Theo is not on that
  // team), and an important one only Acme's Lead or an admin may approve (Priya proposed it).
  const waiting = (clientId: string, target: string, targetId: string, fields: Record<string, string>, summary: string, by: DemoKey) =>
    sql`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by)
      values (${clientId}, ${target}, 'update', ${targetId}, ${sql.json(fields)}, public.row_of(${target}, ${targetId}),
              public.change_kind(${target}, 'update', ${sql.json(fields)}), ${summary}, ${ids[by]})`;
  await waiting(initech, "task", training, { status: "in_progress" }, "Train the support team: in progress", "lead");
  if (goLiveWaiting) await waiting(acme, "milestone", goLive, { due_date: days.goLiveAsked }, `Move Go-live to ${shortly(days.goLiveAsked)}`, "member");

  // Decided ones too, so "what was the date before?" and "what did we turn down?" have answers.
  const decided = async (clientId: string, target: string, targetId: string, fields: Record<string, string>, before: Record<string, string>, summary: string, by: DemoKey, decidedBy: DemoKey, daysAgo: number, status = "approved"): Promise<string> =>
    (await sql`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by, status, decided_by, decided_at, created_at)
      values (${clientId}, ${target}, 'update', ${targetId}, ${sql.json(fields)}, public.row_of(${target}, ${targetId}) || ${sql.json(before)},
              public.change_kind(${target}, 'update', ${sql.json(fields)}), ${summary}, ${ids[by]}, ${status}, ${ids[decidedBy]}, ${ago(daysAgo)}, ${ago(daysAgo + 1)}) returning id`)[0].id as string;
  // The timelines: a line per change that was approved, and two from before changes were kept.
  const past = (clientId: string, projectId: string | null, text: string, actor: DemoKey, daysAgo: number, changeId: string | null = null) =>
    sql`insert into public.timeline (client_id, project_id, kind, text, actor_id, at, change_id) values (${clientId}, ${projectId}, 'change', ${text}, ${ids[actor]}, ${ago(daysAgo)}, ${changeId})`;
  const signedOff = `Design sign-off moved to ${shortly(days.signOff)}`;
  await past(acme, relaunch, signedOff, "lead", 6, await decided(acme, "milestone", signOff, { due_date: days.signOff }, { due_date: days.signOffFirst }, signedOff, "member", "lead", 6));
  await past(acme, relaunch, "Fix the checkout redirect: blocked (waiting on their payment provider)", "lead", 3,
    await decided(acme, "task", redirect, { status: "blocked" }, { status: "in_progress" }, "Fix the checkout redirect: blocked", "lead", "lead", 3));
  const weekend = `Cut-over weekend set for ${shortly(days.cutOver)}`;
  await past(globex, migration, weekend, "admin", 5, await decided(globex, "milestone", cutOver, { due_date: days.cutOver }, { due_date: days.cutOverFirst }, weekend, "admin", "admin", 5));
  await past(acme, null, `Promise: send the launch plan by ${shortly(days.launchPlan)}`, "lead", 2);
  await past(initech, onboarding, "Kick-off done", "admin", 1);
  await decided(acme, "milestone", signOff, { due_date: days.signOffAsked }, {}, `Move Design sign-off to ${shortly(days.signOffAsked)}`, "member", "lead", 4, "rejected");

  // Rooms: the Acme room is Acme's, the project room is Initech's onboarding. Sam, a freelancer,
  // is invited to the Acme room only.
  await sql`insert into public.room_records ${sql([
    { office_id: office, zone_id: "acme_room", client_id: acme, project_id: null, since: ago(30) },
    { office_id: office, zone_id: "project_room", client_id: null, project_id: onboarding, since: ago(30) },
  ])}`;
  await sql`insert into public.guest_rooms (person_id, zone_id) values (${ids.guest}, 'acme_room')`;

  if (lived) await writePast(sql, { office, ids, days, acme, globex, relaunch, migration });
}

/** What makes an office look lived in: last week's check-in, a document somebody uploaded, and chat. */
async function writePast(sql: Sql, { office, ids, days, acme, globex, relaunch, migration }: Pick<DemoOptions, "office" | "ids" | "days"> & Record<"acme" | "globex" | "relaunch" | "migration", string>): Promise<void> {
  const at = Date.now() - 4 * 86_400_000;
  const ended = new Date(at + 15 * 60_000);
  const said = ([
    ["lead", "Theo Grant", `Quick check-in on Acme first. The relaunch design is signed off for ${aloud(days.signOff)}.`],
    ["member", "Priya Shah", "Product pages are half migrated. The checkout redirect is still blocked on their payment provider."],
    ["lead", "Theo Grant", `I will chase their provider on Monday and send Acme the launch plan by ${nth(days.launchPlan)}.`],
    ["admin", "Maya Patel", `On Globex: the cut-over weekend stays on ${aloud(days.cutOver)}, backups run daily until then.`],
    ["admin", "Maya Patel", "They are nervous about the legacy fields, so I will walk them through the mapping next week."],
  ] as const).map(([who, speaker, text], i) => ({ speakerId: ids[who], speaker, text, at: at + i * 45_000 }));
  const meeting = randomUUID();
  await sql`insert into public.meetings (id, office_id, call_id, zone_id, started_at, ended_at, attendees, extractor)
    values (${meeting}, ${office}, 'demo-history', 'acme_room', ${new Date(at)}, ${ended}, ${[ids.admin, ids.lead, ids.member]}::uuid[], 'fixture')`;
  await sql`insert into public.meeting_summaries (meeting_id, text) values (${meeting}, 'Weekly check-in on Acme and Globex.')`;
  await sql`insert into public.meeting_transcripts (meeting_id, lines) values (${meeting}, ${sql.json(said)})`;
  const topic = async (clientId: string, projectId: string, title: string, summary: string, lines: number[]) => {
    await sql`insert into public.meeting_topics (meeting_id, client_id, project_id, title, summary, lines) values (${meeting}, ${clientId}, ${projectId}, ${title}, ${summary}, ${lines}::int[])`;
    await sql`insert into public.timeline (client_id, project_id, kind, text, meeting_id, at) values (${clientId}, ${projectId}, 'meeting', ${`Meeting: ${summary}`}, ${meeting}, ${ended})`;
  };
  await topic(acme, relaunch, "Acme relaunch", `Design signed off for ${shortly(days.signOff)}; product pages half migrated; checkout redirect blocked on the payment provider. Theo chases the provider and sends the launch plan by ${shortly(days.launchPlan)}.`, [0, 1, 2]);
  await topic(globex, migration, "Globex migration", `Cut-over weekend stays on ${shortly(days.cutOver)} with daily backups; Maya walks Globex through the legacy field mapping next week.`, [3, 4]);

  const brief = [
    "Acme Co: website relaunch, project brief.",
    "Goal: a faster shop with a simpler checkout. Acme wants the share of abandoned baskets down from 71% to below 60% within three months of go-live.",
    `In scope: new product pages, a new checkout, redirects from every old address. Design sign-off is planned for ${aloud(days.signOff)} and go-live for ${aloud(days.goLive)}.`,
    "Out of scope: the warehouse system and the customer app.",
    "The old shop stays online for two weeks after go-live, as a way back.",
    "Alex Morgan signs off for Acme. Questions about payments go to their provider through Alex.",
  ].join("\n\n");
  await sql`insert into public.documents (office_id, client_id, name, path, uploaded_by, chars, text, created_at)
    values (${office}, ${acme}, 'Acme relaunch brief.txt', ${`${ids.lead}/${randomUUID()}.txt`}, ${ids.lead}, ${brief.length}, ${brief}, ${new Date(Date.now() - 12 * 86_400_000)})`;

  const minutes = (n: number) => new Date(Date.now() - n * 60_000);
  await sql`insert into public.chat_messages ${sql([
    { office_id: office, channel: "office", from_id: ids.member, from_name: "Priya Shah", text: "Half of Acme's product pages are over, the rest this week.", at: minutes(95) },
    { office_id: office, channel: "office", from_id: ids.lead, from_name: "Theo Grant", text: "Nice. Their payment provider finally answered, I'll look at the redirect with you.", at: minutes(88) },
    { office_id: office, channel: "office", from_id: ids.guest, from_name: "Sam Rivera", text: "I'm around for the icons if somebody lets me into the Acme room.", at: minutes(41) },
  ])}`;
}
