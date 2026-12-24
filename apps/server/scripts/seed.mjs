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
  { key: 'admin', name: 'Maya Patel', role: 'admin' },
  { key: 'lead', name: 'Theo Grant', role: 'member' },
  { key: 'member', name: 'Priya Shah', role: 'member' },
  { key: 'guest', name: 'Sam Rivera', role: 'guest' },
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
  await project(acme, 'Website relaunch')
  await project(globex, 'Data migration')
  await project(initech, 'Onboarding')

  // Sam, a freelancer, is invited to the Acme room only.
  await sql`delete from public.guest_rooms where person_id = ${ids.guest}`
  await sql`insert into public.guest_rooms (person_id, zone_id) values (${ids.guest}, 'acme_room')`

  console.log(`seed: ${PEOPLE.length} demo people, 3 clients, 3 projects`)
} finally {
  await sql.end()
}
