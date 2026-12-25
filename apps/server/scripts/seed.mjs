/* global process, console */
// The demo office (M3): four ready-made people, one per role, and three clients that show the
// access rules. Local development only: `pnpm db:reset` runs it after the migrations.
//
//   node apps/server/scripts/seed.mjs
//
// Reads SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL and DEMO_PASSWORD from the repo's
// .env.local. Values are never printed. Safe to run again: it upserts.

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'

const envFile = fileURLToPath(new URL('../../../.env.local', import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)
for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL', 'DEMO_PASSWORD']) {
  if (!process.env[key]) throw new Error(`seed: ${key} is not set (see .env.example)`)
}
const host = new URL(process.env.SUPABASE_URL).hostname
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('seed: refusing to seed a database that is not local')

// Keep in step with DEMO_PEOPLE in packages/shared/src/access.
const PEOPLE = [
  { key: 'admin', name: 'Maya Patel', role: 'admin', body: 'elizabeth' },
  { key: 'lead', name: 'Theo Grant', role: 'member', body: 'lewis' },
  { key: 'member', name: 'Priya Shah', role: 'member', body: 'jody' },
  { key: 'guest', name: 'Sam Rivera', role: 'guest', body: 'josh' },
]
const emailOf = (key) => `${key}@demo.commonplace.test`

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} })

try {
  const existing = new Map()
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    for (const u of data.users) existing.set(u.email, u.id)
    if (data.users.length < 200) break
  }
  const ids = {}
  for (const p of PEOPLE) {
    const email = emailOf(p.key)
    let id = existing.get(email)
    if (id) {
      const { error } = await admin.auth.admin.updateUserById(id, { password: process.env.DEMO_PASSWORD })
      if (error) throw error
    } else {
      const { data, error } = await admin.auth.admin.createUser({ email, password: process.env.DEMO_PASSWORD, email_confirm: true })
      if (error) throw error
      id = data.user.id
    }
    ids[p.key] = id
    await sql`
      insert into public.people (id, name, email, role, is_demo) values (${id}, ${p.name}, ${email}, ${p.role}, true)
      on conflict (id) do update set name = excluded.name, email = excluded.email, role = excluded.role, is_demo = true`
  }

  const client = async (name, status, isPrivate) => {
    const [row] = await sql`select id from public.clients where name = ${name}`
    if (row) {
      await sql`update public.clients set status = ${status}, is_private = ${isPrivate} where id = ${row.id}`
      return row.id
    }
    const [made] = await sql`insert into public.clients (name, status, is_private) values (${name}, ${status}, ${isPrivate}) returning id`
    return made.id
  }
  const project = async (clientId, name, isPrivate = false) => {
    const [row] = await sql`select id from public.projects where client_id = ${clientId} and name = ${name}`
    if (row) return row.id
    const [made] = await sql`insert into public.projects (client_id, name, is_private) values (${clientId}, ${name}, ${isPrivate}) returning id`
    return made.id
  }
  const team = async (clientId, entries) => {
    await sql`delete from public.client_team where client_id = ${clientId}`
    for (const [key, isLead] of entries) {
      await sql`insert into public.client_team (client_id, person_id, is_lead) values (${clientId}, ${ids[key]}, ${isLead})`
    }
  }

  // Acme: Theo leads, Priya is on the team. Globex: private, only Maya. Initech: Maya leads, Priya helps.
  const acme = await client('Acme Co', 'active', false)
  const globex = await client('Globex', 'at_risk', true)
  const initech = await client('Initech', 'active', false)
  await team(acme, [['lead', true], ['member', false]])
  await team(globex, [['admin', true]])
  await team(initech, [['admin', true], ['member', false]])
  const relaunch = await project(acme, 'Website relaunch')
  const migration = await project(globex, 'Data migration')
  const onboarding = await project(initech, 'Onboarding')

  // M4 records. Re-running replaces the demo clients' records, changes and timeline.
  const clients = [acme, globex, initech]
  // Meetings too (M5): the demo starts with none.
  await sql`delete from public.meetings`
  // The brain too (M7): the writer rebuilds it from the records; people's edits and room notes go.
  await sql`delete from public.brain_pages`
  await sql`delete from public.documents`
  // Four looks that can be told apart; anybody else starts over with the one from their id.
  await sql`update public.people set look = null`
  for (const p of PEOPLE) {
    const look = { body: p.body, top: null, bottom: null, shoes: null, hair: null, accessory: 'none' }
    await sql`update public.people set look = ${sql.json(look)} where id = ${ids[p.key]}`
  }
  await sql`update public.office_settings set layout = ${"clusters"}, theme = ${"daylight"}, updated_by = null`
  await sql`delete from public.room_notes`
  await sql`delete from public.chat_messages`
  await sql`delete from public.chat_reads`
  await sql`delete from public.ada_drafts`
  await sql`delete from public.changes where client_id in ${sql(clients)}`
  await sql`delete from public.timeline where client_id in ${sql(clients)}`
  await sql`delete from public.promises where client_id in ${sql(clients)}`
  await sql`delete from public.tasks where project_id in ${sql([relaunch, migration, onboarding])}`
  await sql`delete from public.milestones where project_id in ${sql([relaunch, migration, onboarding])}`
  const contact = (id, name, role, email) =>
    sql`update public.clients set contact_name = ${name}, contact_role = ${role}, contact_email = ${email} where id = ${id}`
  await contact(acme, 'Alex Morgan', 'Operations manager', 'alex@acme.example')
  await contact(globex, 'Lena Hoffmann', 'CEO', 'lena@globex.example')
  await contact(initech, 'Ravi Menon', 'Head of support', 'ravi@initech.example')

  const milestone = async (projectId, name, due, status = 'upcoming') =>
    (await sql`insert into public.milestones (project_id, name, due_date, status) values (${projectId}, ${name}, ${due}, ${status}) returning id`)[0].id
  const task = async (projectId, title, owner, due, status, note = null) =>
    (await sql`insert into public.tasks (project_id, title, owner_id, due_date, status, note)
      values (${projectId}, ${title}, ${owner ? ids[owner] : null}, ${due}, ${status}, ${note}) returning id`)[0].id
  const promise = (clientId, text, owner, due, status = 'open') =>
    sql`insert into public.promises (client_id, text, owner_id, due_date, status) values (${clientId}, ${text}, ${ids[owner]}, ${due}, ${status})`

  const signOff = await milestone(relaunch, 'Design sign-off', '2027-01-08')
  const goLive = await milestone(relaunch, 'Go-live', '2027-01-29')
  await task(relaunch, 'Migrate the product pages', 'member', '2027-01-12', 'in_progress')
  const redirect = await task(relaunch, 'Fix the checkout redirect', 'lead', '2027-01-09', 'blocked', "Waiting on Acme's payment provider")
  await task(relaunch, 'Write the launch checklist', 'member', '2027-01-20', 'todo')
  await promise(acme, 'Send the launch plan by 10 Jan', 'lead', '2027-01-10')
  await promise(acme, 'A status email every Friday until go-live', 'member', null)

  const cutOver = await milestone(migration, 'Cut-over weekend', '2027-02-06')
  await task(migration, 'Map the legacy fields', 'admin', '2027-01-15', 'in_progress')
  await promise(globex, 'Daily backups during the migration', 'admin', null)

  await milestone(onboarding, 'Kick-off', '2027-01-05', 'done')
  await task(onboarding, 'Set up their accounts', 'member', '2027-01-04', 'done')
  const training = await task(onboarding, 'Train the support team', 'member', '2027-01-15', 'todo')
  await promise(initech, 'Training material before kick-off', 'admin', '2027-01-04', 'kept')

  // Two changes waiting: an everyday one any Initech team member may approve (Theo is not on that
  // team), and an important one only Acme's Lead or an admin may approve (Priya proposed it).
  const waiting = (clientId, target, targetId, fields, summary, by) =>
    sql`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by)
      values (${clientId}, ${target}, 'update', ${targetId}, ${sql.json(fields)}, public.row_of(${target}, ${targetId}),
              public.change_kind(${target}, 'update', ${sql.json(fields)}), ${summary}, ${ids[by]})`
  await waiting(initech, 'task', training, { status: 'in_progress' }, 'Train the support team: in progress', 'lead')
  await waiting(acme, 'milestone', goLive, { due_date: '2027-02-05' }, 'Move Go-live to 5 Feb', 'member')

  // Decided ones too, so "what was the date before?" and "what did we turn down?" have answers.
  const decided = async (clientId, target, targetId, fields, before, summary, by, decidedBy, daysAgo, status = 'approved') =>
    (await sql`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by, status, decided_by, decided_at, created_at)
      values (${clientId}, ${target}, 'update', ${targetId}, ${sql.json(fields)}, public.row_of(${target}, ${targetId}) || ${sql.json(before)},
              public.change_kind(${target}, 'update', ${sql.json(fields)}), ${summary}, ${ids[by]}, ${status}, ${ids[decidedBy]},
              now() - make_interval(days => ${daysAgo}), now() - make_interval(days => ${daysAgo + 1})) returning id`)[0].id
  // The timelines: a line per change that was approved, and two from before changes were kept.
  const past = (clientId, projectId, text, actor, daysAgo, changeId = null) =>
    sql`insert into public.timeline (client_id, project_id, kind, text, actor_id, at, change_id)
      values (${clientId}, ${projectId}, 'change', ${text}, ${ids[actor]}, now() - make_interval(days => ${daysAgo}), ${changeId})`
  await past(acme, relaunch, 'Design sign-off moved to 8 Jan', 'lead', 6,
    await decided(acme, 'milestone', signOff, { due_date: '2027-01-08' }, { due_date: '2027-01-05' }, 'Design sign-off moved to 8 Jan', 'member', 'lead', 6))
  await past(acme, relaunch, 'Fix the checkout redirect: blocked (waiting on their payment provider)', 'lead', 3,
    await decided(acme, 'task', redirect, { status: 'blocked' }, { status: 'in_progress' }, 'Fix the checkout redirect: blocked', 'lead', 'lead', 3))
  await past(globex, migration, 'Cut-over weekend set for 6 Feb', 'admin', 5,
    await decided(globex, 'milestone', cutOver, { due_date: '2027-02-06' }, { due_date: '2027-01-30' }, 'Cut-over weekend set for 6 Feb', 'admin', 'admin', 5))
  await past(acme, null, 'Promise: send the launch plan by 10 Jan', 'lead', 2)
  await past(initech, onboarding, 'Kick-off done', 'admin', 1)
  await decided(acme, 'milestone', signOff, { due_date: '2027-01-15' }, {}, 'Move Design sign-off to 15 Jan', 'member', 'lead', 4, 'rejected')
  // The records themselves are a month old: a question about last week must not find them unborn.
  for (const [table, column, of] of [['clients', 'id', clients], ['projects', 'client_id', clients], ['promises', 'client_id', clients],
    ['milestones', 'project_id', [relaunch, migration, onboarding]], ['tasks', 'project_id', [relaunch, migration, onboarding]]]) {
    await sql`update ${sql('public.' + table)} set created_at = now() - interval '30 days' where ${sql(column)} in ${sql(of)}`
  }

  // Rooms: the Acme room is Acme's, the project room is Initech's onboarding.
  await sql`delete from public.room_records where zone_id in ('acme_room', 'project_room')`
  await sql`insert into public.room_records (zone_id, client_id) values ('acme_room', ${acme})`
  await sql`insert into public.room_records (zone_id, project_id) values ('project_room', ${onboarding})`

  // Sam, a freelancer, is invited to the Acme room only.
  await sql`delete from public.guest_rooms where person_id = ${ids.guest}`
  await sql`insert into public.guest_rooms (person_id, zone_id) values (${ids.guest}, 'acme_room')`

  // M11: `--history` adds last week's Acme and Globex check-in, for a demo that opens with a meeting
  // already on the timelines, in Meetings and in the brain. Tests seed without it.
  if (process.argv.includes('--history')) await history({ acme, globex, relaunch, migration, ids })

  console.log(`seed: ${PEOPLE.length} demo people, 3 clients with projects, records, 2 waiting changes and 2 rooms${process.argv.includes('--history') ? ', 1 past meeting' : ''}`)
} finally {
  await sql.end()
}

/** One past business meeting in the Acme room (4 days ago) with its transcript and two topics. */
async function history({ acme, globex, relaunch, migration, ids }) {
  const at = Date.now() - 4 * 86400_000
  const said = [
    ['lead', 'Theo Grant', 'Quick check-in on Acme first. The relaunch design is signed off for 8 January.'],
    ['member', 'Priya Shah', 'Product pages are half migrated. The checkout redirect is still blocked on their payment provider.'],
    ['lead', 'Theo Grant', 'I will chase their provider on Monday and send Acme the launch plan by the 10th.'],
    ['admin', 'Maya Patel', 'On Globex: the cut-over weekend stays on 6 February, backups run daily until then.'],
    ['admin', 'Maya Patel', 'They are nervous about the legacy fields, so I will walk them through the mapping next week.'],
  ].map(([who, speaker, text], i) => ({ speakerId: ids[who], speaker, text, at: at + i * 45_000 }))
  const [m] = await sql`
    insert into public.meetings (call_id, zone_id, started_at, ended_at, attendees, extractor)
    values ('demo-history', 'acme_room', to_timestamp(${at / 1000}), to_timestamp(${(at + 15 * 60_000) / 1000}),
            ${[ids.admin, ids.lead, ids.member]}::uuid[], 'fixture')
    returning id`
  await sql`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'Weekly check-in on Acme and Globex.')`
  await sql`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, ${sql.json(said)})`
  const topic = async (clientId, projectId, title, summary, lines) => {
    await sql`insert into public.meeting_topics (meeting_id, client_id, project_id, title, summary, lines)
      values (${m.id}, ${clientId}, ${projectId}, ${title}, ${summary}, ${lines}::int[])`
    await sql`insert into public.timeline (client_id, project_id, kind, text, meeting_id, at)
      values (${clientId}, ${projectId}, 'meeting', ${`Meeting: ${summary}`}, ${m.id}, to_timestamp(${(at + 15 * 60_000) / 1000}))`
  }
  await topic(acme, relaunch, 'Acme relaunch', 'Design signed off for 8 Jan; product pages half migrated; checkout redirect blocked on the payment provider. Theo chases the provider and sends the launch plan by 10 Jan.', [0, 1, 2])
  await topic(globex, migration, 'Globex migration', 'Cut-over weekend stays on 6 Feb with daily backups; Maya walks Globex through the legacy field mapping next week.', [3, 4])
}
