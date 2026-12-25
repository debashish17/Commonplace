/**
 * Getting the office onto the internet, from this computer (docs/rethink/DEPLOY.md):
 *
 *   pnpm hosted             checks the values in .env.hosted.local
 *   pnpm hosted database    what the hosted database lacks; with --push, adds it
 *   pnpm hosted secrets     hands the server's settings to Fly, and makes the app there if there is none
 *   pnpm hosted page        builds the page, ready for `vercel deploy --prebuilt`
 *
 * It prints names and what is wrong with them, never a value.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import postgres from 'postgres'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const file = (name) => path.join(root, name)
const settings = (name) => (existsSync(file(name)) ? parseEnv(readFileSync(file(name), 'utf8')) : {})
const hosted = settings(process.env.HOSTED_ENV ?? '.env.hosted.local')
/** Calls and the AI use the same accounts online as on this computer, unless the hosted file names others. */
const SHARED = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'LLM_PROVIDER', 'LLM_BASE_URL', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_TRANSPORT', 'LLM_REASONING_EFFORT', 'LLM_PRICE_INPUT', 'LLM_PRICE_OUTPUT', 'EMBED_BASE_URL', 'EMBED_MODEL', 'EMBED_API_KEY', 'EMBED_INPUT_TYPES']
const OWN = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'OWNER_EMAIL', 'DEMO_PASSWORD', 'AI_TOKENS_PER_DAY', 'AI_REQUESTS_PER_PERSON', 'AI_DEMO_TOKENS_PER_DAY', 'AI_DEMO_TOKENS_PER_COPY']

/** The server's name and place, as fly.toml has them. */
const fly = readFileSync(file('fly.toml'), 'utf8')
const [app, place] = ['app', 'primary_region'].map((name) => new RegExp(`^${name} = "(.+)"`, 'm').exec(fly)[1])
/** Where Supabase has databases next to each of Fly's places. */
const NEAR = { sin: 'ap-southeast-1', nrt: 'ap-northeast-1', fra: 'eu-central-1', lhr: 'eu-west-2', iad: 'us-east-1', sjc: 'us-west-1' }

let wrong = 0
const say = (ok, what, otherwise = '') => {
  if (!ok) wrong += 1
  console.log(ok ? `  ok  ${what}` : `  NO  ${what}${otherwise && `: ${otherwise}`}`)
  return ok
}
const here = (url) => /^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname)
const parsed = (text) => { try { return new URL(text) } catch { return null } }

/** What kind of Supabase key it is; the older ones say it themselves. */
function keyKind(key) {
  if (key.startsWith('sb_publishable_')) return 'publishable'
  if (key.startsWith('sb_secret_')) return 'secret'
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role } catch { return 'unknown' }
}

function checkValues() {
  console.log('The values')
  for (const name of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'OWNER_EMAIL']) {
    if (!hosted[name]) say(false, name, 'it is empty')
  }
  if (wrong) return false
  const site = parsed(hosted.SUPABASE_URL)
  const project = site?.hostname.split('.')[0]
  say(site && !/[^/]\/./.test(site.pathname) && (here(site) || site.hostname.endsWith('.supabase.co')), 'SUPABASE_URL is a project address', 'it looks like https://<letters>.supabase.co')
  const kind = keyKind(hosted.SUPABASE_ANON_KEY)
  say(kind === 'publishable' || kind === 'anon', 'SUPABASE_ANON_KEY is the publishable key', kind === 'secret' || kind === 'service_role' ? 'this is the secret one, which opens everything. Take it out of the file and paste the publishable key' : 'it starts with sb_publishable_')
  const db = parsed(hosted.DATABASE_URL)
  if (!say(db && /^postgres(ql)?:$/.test(db.protocol) && db.hostname, 'DATABASE_URL is a database address', 'a password with signs like @ / # breaks it: reset it to letters and digits, or write those signs encoded')) return false
  say(db.password && !/YOUR-PASSWORD/i.test(decodeURIComponent(db.password)), 'DATABASE_URL has the password in it', 'put it where it says [YOUR-PASSWORD]')
  if (!here(db)) {
    say(db.port !== '6543', 'DATABASE_URL is the session pooler', 'port 6543 is the transaction pooler. Take the line with 5432')
    say(db.hostname.endsWith('.pooler.supabase.com'), 'DATABASE_URL works over IPv4', 'this is the direct connection, which free projects have over IPv6 only. Take "Session pooler"')
    say(db.username.endsWith(`.${project}`), 'both addresses are of the same project')
    const region = /aws-\d+-([a-z]+-[a-z]+-\d)/.exec(db.hostname)?.[1] ?? 'a place the address does not name'
    say(region === NEAR[place], `the database is next to the server (${region})`, `it is in ${region}, and the server will be in "${place}". A page asks it many times, and each time would go around the world. A project keeps its region: create a new one in ${NEAR[place]}`)
  }
  say(/^\S+@\S+\.\S+$/.test(hosted.OWNER_EMAIL), 'OWNER_EMAIL is an email address')
  if (hosted.DEMO_PASSWORD) say(hosted.DEMO_PASSWORD.length >= 16, 'DEMO_PASSWORD is long enough', 'the server wants at least 16 random characters')
  return true
}

async function checkProject() {
  console.log('The project')
  const ask = async (at) => {
    const res = await fetch(`${hosted.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/${at}`, { headers: { apikey: hosted.SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(10_000) }).catch(() => null)
    return res && { status: res.status, body: await res.json().catch(() => ({})) }
  }
  const auth = await ask('settings')
  if (!say(auth, 'it answers', 'a free project sleeps after a quiet week: wake it in the dashboard')) return
  if (!say(auth.status === 200, 'it takes the key', `it answers ${auth.status}: the key is of another project, or was switched off`)) return
  say(auth.body.external?.email, 'people can sign in by email', 'Authentication > Sign In / Providers > Email')
  say(!auth.body.disable_signup, 'invited people can come in for the first time', 'Authentication > Sign In / Providers > "Allow new users to sign up"')
  say(!auth.body.mailer_autoconfirm, 'an address has to be confirmed by its owner', 'Authentication > Sign In / Providers > Email > "Confirm email"')
  const keys = await ask('.well-known/jwks.json')
  say(keys?.body.keys?.length, 'its sign-ins can be verified', 'Settings > JWT Keys > switch to asymmetric signing keys; without them nobody can enter the office')
}

/** The hosted database, with its migrations: what is there, and what is still missing. */
async function database(run) {
  const db = parsed(hosted.DATABASE_URL)
  const sql = postgres(hosted.DATABASE_URL, { max: 1, connect_timeout: 12, onnotice: () => {}, ssl: here(db) || db.searchParams.has('sslmode') ? undefined : 'require' })
  try {
    return await run(sql)
  } catch (e) {
    say(false, 'the database lets us in', e.code === '28P01' ? 'the password is wrong. Reset it: Connect > "Reset database password"' : `${e.code ?? 'no answer'}`)
  } finally {
    await sql.end({ timeout: 2 })
  }
}
const files = () => readdirSync(file('supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
async function state(sql) {
  const [{ known }] = await sql`select to_regclass('supabase_migrations.schema_migrations') is not null as known`
  const done = new Set(known ? (await sql`select version from supabase_migrations.schema_migrations`).map((r) => r.version) : [])
  const ours = files().map((f) => f.split('_')[0])
  // Tables that these migrations did not make are another app's, and ours would clash with them.
  const mixed = !done.has(ours[0]) || [...done].some((v) => !ours.includes(v))
  const tables = mixed ? (await sql`select tablename from pg_tables where schemaname = 'public' order by 1`).map((r) => r.tablename) : []
  return { lacks: files().filter((f) => !done.has(f.split('_')[0])), theirs: tables.length ? `it holds ${tables.length} tables of another app (${tables.slice(0, 4).join(', ')} ...). Create a new project for the office` : '' }
}

async function checkDatabase(filled = true) {
  console.log('The database')
  await database(async (sql) => {
    const [{ version }] = await sql`select current_setting('server_version') as version`
    say(true, `it lets us in (Postgres ${version.split(' ')[0]})`)
    const [may] = await sql`select has_table_privilege('auth.users', 'INSERT, DELETE') as accounts, pg_has_role('authenticated', 'MEMBER') as people`
    say(may.people, 'the server can act as the person who asks')
    say(may.accounts, 'the server can make accounts for the demo')
    const { lacks, theirs } = await state(sql)
    if (!say(!theirs, 'nothing of another app is in it', theirs) || !filled) return
    if (!say(!lacks.length, `all ${files().length} migrations are in it`, `${lacks.length} are missing. Add them: pnpm hosted database --push`)) return
    const [bucket] = await sql`select public from storage.buckets where id = 'documents'`
    say(bucket && !bucket.public, 'uploads have a private place')
    const [owner] = await sql`select 1 from public.people where is_owner`
    console.log(`      the office ${owner ? 'has its owner' : 'has no owner yet: OWNER_EMAIL becomes it with the first sign-in'}`)
  })
}

/** Runs a program with this terminal, and ends with it when it fails. */
function run(command, args, options = {}) {
  const done = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', ...options })
  if (done.error || done.status) process.exit(done.status || 1)
}

/** How the page is served (Vercel's Build Output API): what a browser may keep, and which address shows what. */
const ROUTES = [
  { src: '/.*', headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "frame-ancestors 'none'" }, continue: true },
  // A file directly in /assets/ has a mark of its content in its name; the models and pictures keep theirs when they change.
  { src: '/assets/[^/]+', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
  { src: '/(?:assets/[^/]+|pictures)/.+', headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' }, continue: true },
  { handle: 'filesystem' },
  { src: '/(?:assets|pictures)/.*', headers: { 'Cache-Control': 'no-store' }, status: 404 },
  { src: '/.*', dest: '/index.html' },
]

const need = (...names) => {
  const empty = names.filter((n) => !hosted[n])
  if (empty.length) { console.error(`.env.hosted.local lacks ${empty.join(', ')}`); process.exit(1) }
}

const [task = 'check', ...flags] = process.argv.slice(2)
if (task === 'check') {
  if (checkValues()) { await checkProject(); await checkDatabase() }
  console.log(wrong ? `\n${wrong} to put right.` : '\nReady.')
  process.exitCode = wrong ? 1 : 0
} else if (task === 'database') {
  need('DATABASE_URL')
  const { lacks, theirs } = (await database(state)) ?? process.exit(1)
  if (theirs) { console.error(`This is not a project for the office: ${theirs}.`); process.exit(1) }
  console.log(lacks.length ? `The hosted database lacks ${lacks.length} of ${files().length} migrations:\n  ${lacks.join('\n  ')}` : 'The hosted database has every migration.')
  // The address holds the password: it goes to the program itself, not through a shell that could show it.
  if (lacks.length && flags.includes('--push')) run(process.execPath, [file('node_modules/supabase/dist/supabase.js'), 'db', 'push', '--db-url', hosted.DATABASE_URL, '--yes'], { shell: false })
} else if (task === 'page') {
  need('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SERVER_URL', 'PAGE_URL')
  if (!existsSync(file('apps/web/public/assets/people'))) { console.error('This computer has no apps/web/public/assets/people (they are not in git): the office would be empty.'); process.exit(1) }
  const into = { VITE_SERVER_URL: hosted.SERVER_URL, VITE_SUPABASE_URL: hosted.SUPABASE_URL, VITE_SUPABASE_ANON_KEY: hosted.SUPABASE_ANON_KEY, VITE_SITE_URL: hosted.PAGE_URL }
  run('pnpm', ['--filter', '@office/web', 'build'], { env: { ...process.env, ...into } })
  // .env.local holds the addresses of this computer, and would win if one of these went missing.
  const assets = file('apps/web/dist/assets')
  const code = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(assets, f), 'utf8')).join('\n') + readFileSync(file('apps/web/dist/index.html'), 'utf8')
  for (const [name, value] of Object.entries(into)) say(code.includes(value.replace(/\/$/, '')), `the page knows ${name}`)
  if (wrong) process.exit(1)
  const output = file('apps/web/.vercel/output')
  rmSync(output, { recursive: true, force: true })
  cpSync(file('apps/web/dist'), path.join(output, 'static'), { recursive: true })
  writeFileSync(path.join(output, 'config.json'), JSON.stringify({ version: 3, routes: ROUTES }, null, 2))
  console.log('Ready to go up: cd apps/web, then vercel deploy --prebuilt --prod')
} else if (task === 'secrets') {
  need('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'OWNER_EMAIL', 'PAGE_URL')
  if (checkValues()) { await checkProject(); await checkDatabase(false) }
  if (wrong) { console.error(`\n${wrong} to put right first. Nothing was sent.`); process.exit(1) }
  // Fly's tool lives in the user's folder. A terminal that was open before it came does not know it.
  const own = path.join(homedir(), '.fly', 'bin', process.platform === 'win32' ? 'flyctl.exe' : 'flyctl')
  const tool = existsSync(own) ? own : 'fly'
  const apps = spawnSync(tool, ['apps', 'list', '--json'], { encoding: 'utf8' })
  if (apps.error || apps.status) { console.error(`\nFly: ${apps.error ? 'its tool is not on this computer' : apps.stderr.trim()}`); process.exit(1) }
  if (!JSON.parse(apps.stdout || '[]')?.some((a) => (a.Name ?? a.name) === app)) run(tool, ['apps', 'create', app, '--org', 'personal'], { shell: false })
  const local = settings('.env.local')
  const all = Object.fromEntries([...SHARED.map((n) => [n, hosted[n] ?? local[n]]), ...OWN.map((n) => [n, hosted[n]]), ['ALLOWED_ORIGINS', hosted.PAGE_URL.replace(/\/$/, '')]].filter(([, v]) => v))
  console.log(`\nTo Fly: ${Object.keys(all).join(', ')}`)
  run(tool, ['secrets', 'import', '--stage', '--app', app], { input: Object.entries(all).map(([n, v]) => `${n}=${v}`).join('\n'), stdio: ['pipe', 'inherit', 'inherit'], shell: false })
} else {
  console.error('Use: check, database [--push], page or secrets')
  process.exitCode = 1
}
