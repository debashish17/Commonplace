/* global process, console */
// Would the access tests notice a wrong rule? This breaks one rule of the local database at a time,
// runs the tests that guard them, and puts the rule back. The front page quotes the result.
//
//   pnpm db:reset && pnpm test:rules [name of a rule ...]
//
// Takes about five minutes. If it is killed half-way, `pnpm db:reset` puts everything right.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

const at = (path) => fileURLToPath(new URL(path, import.meta.url))
if (existsSync(at('../../../.env.local'))) process.loadEnvFile(at('../../../.env.local'))
if (!['127.0.0.1', 'localhost'].includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error('break-rules: refusing to touch a database that is not local')

/** A rule (a function or a policy), a part of it, and what stands there instead while it is broken. */
const RULES = [
  ['my_office', ' and (o.ends_at is null or o.ends_at > now())', ''],
  ['claim_membership', "    if public.my_office() is null then raise exception 'this demo has ended' using errcode = '42501'; end if;\n", ''],
  ['people_read', 'office_id = (select public.my_office())', 'true'],
  ['can_see_client', 'c.office_id = public.my_office() and ', ''],
  ['clients_read', 'id in (select public.visible_clients())', 'true'],
  ['visible_clients', 'office_id = (select public.my_office()) and public.can_see_client(id)', 'true'],
  ['visible_projects', ' where public.can_see_project(id)', ''],
  ['visible_meetings', 'office_id = (select public.my_office()) and public.can_see_meeting(id)', 'true'],
  ['meeting_transcripts_read', ' and public.can_read_transcript(meeting_id)', ''],
  ['brain_pages_read', 'office_id = (select public.my_office()) and ', ''],
  ['brain_lines_read', 'page_id in (select id from public.brain_pages) and ', ''],
  ['room_notes_read', 'client_id in (select public.visible_clients()) and ', ''],
  ['search_docs_read', 'office_id = (select public.my_office()) and case', 'case'],
  ['documents_read_own', 'objects.name', 'p.name'],
  ['documents_upload', ' and not public.in_demo()', ''],
  ['fields_ok', 'c.office_id = p.office_id', 'true'],
  ['runs_meeting', ' and office_id = public.my_office()', ''],
  ['add_brain_line', ' and office_id = public.my_office()', ''],
  ['bump_version', 'where office_id = office and name', 'where name'],
  ['set_role', "  if not public.in_my_office(person) then raise exception 'no such person' using errcode = '22023'; end if;\n", ''],
  ['remove_person', 'id = person and office_id = public.my_office()', 'id = person'],
  ['set_client_lead', 'id = person and office_id = public.my_office() and', 'id = person and'],
  ['assign_room', 'delete from public.room_records where office_id = public.my_office() and zone_id = zone;', 'delete from public.room_records where zone_id = zone;'],
  ['set_guest_room', "id = person and office_id = public.my_office() and role = 'guest'", "id = person and role = 'guest'"],
  ['cancel_invite', 'i.office_id = public.my_office() and ', ''],
]
const GUARDS = ['offices', 'outsiders', 'rls', 'review', 'meetings', 'brain'].map((name) => `src/access/${name}.test.ts`)

const folder = at('../../../supabase/migrations/')
const migrations = readdirSync(folder).sort().map((file) => readFileSync(folder + file, 'utf8').replaceAll('\r\n', '\n')).join('\n')

/** The rule as the last migration that has it leaves it, as a statement that can be run again. */
function statement(name) {
  const last = (pattern) => [...migrations.matchAll(new RegExp(pattern, 'gm'))].at(-1)?.[0]
  const found = last(`^create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\n(?:end )?\\$\\$;`) ?? last(`^alter policy ${name} on [\\s\\S]*?;$`)
  if (!found) throw new Error(`break-rules: no migration has ${name}`)
  return found.replace(/^create function/, 'create or replace function')
}

const only = process.argv.slice(2)
const chosen = RULES.filter(([name]) => !only.length || only.includes(name))
const unknown = only.filter((name) => !RULES.some((r) => r[0] === name))
if (unknown.length) throw new Error(`break-rules: not in the list: ${unknown.join(', ')}`)

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} })
const guard = () => spawnSync(process.execPath, [at('../node_modules/vitest/vitest.mjs'), 'run', ...GUARDS], { cwd: at('..'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } })
/** Tests that failed half-way may leave offices open; later runs count them. */
const closeOffices = () => sql`update public.offices set ends_at = now() - interval '1 second' where kind = 'demo'`

const missed = []
try {
  // A run on the right rules first: tests that fail anyway would "notice" everything.
  if (guard().status !== 0) throw new Error('break-rules: the tests fail before anything is broken (pnpm db:reset?)')
  for (const [name, part, instead] of chosen) {
    const right = statement(name)
    if (right.split(part).length !== 2) throw new Error(`break-rules: ${name} no longer reads as expected here`)
    let run
    await sql.unsafe(right.replace(part, () => instead))
    try { run = guard() } finally { await sql.unsafe(right); await closeOffices() }
    const failed = run.stdout.split('\n').filter((line) => line.trim().startsWith('×'))
    // Only a failed test counts. A run that broke down for another reason says nothing about the rule.
    if (!failed.length) missed.push(name)
    console.log(`${failed.length ? 'noticed' : 'MISSED '}  ${name.padEnd(26)}${failed.length ? `${failed.length} ${failed.length === 1 ? 'test' : 'tests'}` : ''}`)
  }
  const after = guard().status === 0
  console.log(`\n${chosen.length - missed.length} of ${chosen.length} broken rules noticed. ${after ? 'All rules are back, and the tests pass.' : 'The tests fail now: run pnpm db:reset.'}`)
  if (missed.length || !after) process.exitCode = 1
} finally {
  await sql.end()
}
