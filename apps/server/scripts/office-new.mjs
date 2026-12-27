// pnpm office:new "<office name>" <owner email> [--hosted]
//
// An office for a team that asked for one (on /contact): empty, with its owner invited. They sign
// in with the email link at the address of the page and land in it as its admin, then invite their
// team. Without --hosted it is the local database (.env.local); with it, the one online
// (.env.hosted.local). No password or address of a database is printed.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { tsImport } from 'tsx/esm/api'

const args = process.argv.slice(2)
const hosted = args.includes('--hosted')
const [name, email] = args.filter((a) => a !== '--hosted')
if (!name || !email) {
  console.error('Usage: pnpm office:new "<office name>" <owner email> [--hosted]')
  process.exit(1)
}

const envFile = fileURLToPath(new URL(`../../../${hosted ? process.env.HOSTED_ENV ?? '.env.hosted.local' : '.env.local'}`, import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)
if (!process.env.DATABASE_URL) {
  console.error(`office:new: DATABASE_URL is not set in ${hosted ? '.env.hosted.local' : '.env.local'}`)
  process.exit(1)
}
const db = new URL(process.env.DATABASE_URL)
const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(db.hostname)
if (!hosted && !local) {
  console.error('office:new: .env.local points at a database that is not local; for the one online, add --hosted')
  process.exit(1)
}

const { newOffice } = await tsImport('../src/access/offices.ts', import.meta.url)
const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 12, onnotice: () => {}, ssl: local || db.searchParams.has('sslmode') ? undefined : 'require' })
try {
  const made = await newOffice(sql, name, email)
  const page = (hosted ? process.env.PAGE_URL || 'the office page' : 'http://localhost:5173').replace(/\/$/, '')
  console.log(`Made the office "${made.name}" ${hosted ? 'online' : 'locally'} (${made.id}).`)
  console.log(`${made.owner} owns it: they sign in at ${page}/login with that address, and invite their team from Admin.`)
  console.log('The email that tells them is yours to send.')
} catch (e) {
  console.error(`office:new: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
} finally {
  await sql.end()
}
