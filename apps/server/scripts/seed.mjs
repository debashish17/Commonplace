/* global process, console */
// The demo office (M3): four ready-made people, one per role, and three clients that show the
// access rules (src/demo/content.ts). Local development only: `pnpm db:reset` runs it after the
// migrations.
//
//   node apps/server/scripts/seed.mjs [--history]
//
// Reads SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL and DEMO_PASSWORD from the repo's
// .env.local. Values are never printed. Safe to run again: it puts the demo back and leaves
// clients of your own alone.

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { tsImport } from 'tsx/esm/api'

const envFile = fileURLToPath(new URL('../../../.env.local', import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)
for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL', 'DEMO_PASSWORD']) {
  if (!process.env[key]) throw new Error(`seed: ${key} is not set (see .env.example)`)
}
const here = (url) => ['127.0.0.1', 'localhost'].includes(new URL(url).hostname)
if (!here(process.env.SUPABASE_URL) || !here(process.env.DATABASE_URL)) throw new Error('seed: refusing to seed a database that is not local')

const { DEMO_PEOPLE, demoEmail } = await tsImport('@office/shared', import.meta.url)
const { SEED_DAYS, demoLook, writeDemo } = await tsImport('../src/demo/content.ts', import.meta.url)

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} })
// M11: `--history` adds last week's check-in, a document and some chat, for a demo that opens
// lived in. Tests seed without it.
const lived = process.argv.includes('--history')

try {
  // The team's own office. Copies that visitors of the demo have open are left alone.
  const [{ id: office }] = await sql`select id from public.offices where kind = 'team' order by created_at, id limit 1`
  const ids = {}
  for (const p of DEMO_PEOPLE) {
    const email = demoEmail(p.key)
    const [known] = await sql`select id from auth.users where email = ${email}`
    const { data, error } = known
      ? await admin.auth.admin.updateUserById(known.id, { password: process.env.DEMO_PASSWORD })
      : await admin.auth.admin.createUser({ email, password: process.env.DEMO_PASSWORD, email_confirm: true })
    if (error) throw error
    ids[p.key] = data.user.id
  }

  await sql.begin(async (tx) => {
    // As it was on the first day: the demo's clients with all their records, and what the office
    // wrote and said since. The brain is rebuilt from the records; people's edits to it go.
    const names = ['Acme Co', 'Globex', 'Initech']
    await tx`delete from public.clients where office_id = ${office} and name in ${tx(names)}`
    for (const table of ['meetings', 'brain_pages', 'documents', 'chat_messages']) await tx`delete from ${tx(`public.${table}`)} where office_id = ${office}`
    await tx`delete from public.room_records where office_id = ${office} and zone_id in ('acme_room', 'project_room')`
    const people = tx`select id from public.people where office_id = ${office}`
    await tx`delete from public.chat_reads where person_id in (${people})`
    await tx`delete from public.ada_drafts where person_id in (${people})`
    await tx`delete from public.guest_rooms where person_id = ${ids.guest}`
    // Four looks that can be told apart; anybody else starts over with the one from their id.
    await tx`update public.people set look = null where office_id = ${office}`
    await tx`update public.office_settings set layout = ${'clusters'}, theme = ${'daylight'}, updated_by = null where office_id = ${office}`
    for (const p of DEMO_PEOPLE) {
      await tx`insert into public.people (id, office_id, name, email, role, is_demo, look)
        values (${ids[p.key]}, ${office}, ${p.name}, ${demoEmail(p.key)}, ${p.role}, true, ${tx.json(demoLook(p.key))})
        on conflict (id) do update set office_id = excluded.office_id, name = excluded.name, email = excluded.email, role = excluded.role, is_demo = true, look = excluded.look`
    }
    await writeDemo(tx, { office, ids, days: SEED_DAYS, lived })
  })
  // The files of documents that went above: a path starts with who uploaded it.
  const left = await sql`select o.name from storage.objects o where o.bucket_id = 'documents'
    and split_part(o.name, '/', 1) in (select id::text from public.people where office_id = ${office})
    and not exists (select 1 from public.documents d where d.path = o.name)`
  if (left.length) {
    const { error } = await admin.storage.from('documents').remove(left.map((f) => f.name))
    if (error) throw error
  }
  console.log(`seed: ${DEMO_PEOPLE.length} demo people, 3 clients with projects, records, 2 waiting changes and 2 rooms${lived ? ', 1 past meeting, 1 document and some chat' : ''}`)
} finally {
  await sql.end()
}
