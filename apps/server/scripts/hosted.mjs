/**
 * Getting the office onto the internet, from this computer (docs/rethink/DEPLOY.md):
 *
 *   pnpm hosted setup       the owner's part, once: signs in to Supabase, Fly and Vercel, makes the project at
 *                           Supabase, puts its values into .env.hosted.local, and does `addresses` and `secrets`
 *   pnpm hosted deploy      puts this folder online: new migrations, the server, the page.
 *                           `deploy server` or `deploy page` does only that part
 *
 * Its parts, one by one:
 *
 *   pnpm hosted             checks the values in .env.hosted.local
 *   pnpm hosted database    what the hosted database lacks; with --push, adds it
 *   pnpm hosted addresses   tells Supabase where the links in its emails may lead: to the page, and nowhere else
 *   pnpm hosted secrets     hands the server's settings to Fly, and makes the app there if there is none
 *   pnpm hosted page        builds the page, ready for `vercel deploy --prebuilt`
 *
 * It prints names and what is wrong with them, never a value.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import postgres from 'postgres'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const file = (name) => path.join(root, name)
const settings = (name) => (existsSync(file(name)) ? parseEnv(readFileSync(file(name), 'utf8')) : {})
const HOSTED = process.env.HOSTED_ENV ?? '.env.hosted.local'
const hosted = settings(HOSTED)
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
const stop = (why) => { console.error(`\n${why}`); process.exit(1) }
const here = (url) => /^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname)
const parsed = (text) => { try { return new URL(text) } catch { return null } }
const regionOf = (db) => /aws-\d+-([a-z]+-[a-z]+-\d)/.exec(db?.hostname ?? '')?.[1]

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
    const region = regionOf(db) ?? 'a place the address does not name'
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

/** The hosts' own tools; each keeps its sign-in itself. A terminal that was open before Fly's came does not find it. */
const SUPABASE = [process.execPath, file('node_modules/supabase/dist/supabase.js')]
const FLY = [[path.join(homedir(), '.fly', 'bin', process.platform === 'win32' ? 'flyctl.exe' : 'flyctl')].find((f) => existsSync(f)) ?? 'fly']
const VERCEL = ['vercel']

/** Windows starts a program known only by its name through a shell. Secrets never go that way. */
const shell = (command) => process.platform === 'win32' && !path.isAbsolute(command)

/** Runs a program with this terminal, and ends with it when it fails. */
function run([command, ...args], options = {}) {
  const done = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: shell(command), ...options })
  if (done.error || done.status) process.exit(done.status || 1)
}

/** Asks a program something without showing it: its answer, or null with the reason in `refusal`. */
let refusal = ''
function ask([command, ...args], cwd = root, env = process.env) {
  const done = spawnSync(command, args, { cwd, encoding: 'utf8', shell: shell(command), env })
  if (!done.error && !done.status) return done.stdout
  refusal = done.error?.message ?? done.stderr.split(/\r?\n/).filter((l) => l && !/^(Creating project|Cannot find project ref|Try rerunning|\{\}|A new version|We recommend)/.test(l)).join('\n').replace(/\{"message":"(.*)"\}/, '$1')
  return null
}

/** Puts values into the settings file. What stood there before stays in it, as a comment. */
function keep(values) {
  let text = readFileSync(file(HOSTED), 'utf8')
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`, there = new RegExp(`^${name}=(.*)$`, 'm'), was = there.exec(text)
    hosted[name] = value
    if (was?.[0] !== line) text = was ? text.replace(there, () => (was[1].trim() ? `# before: ${was[0]}\n${line}` : line)) : `${text.trimEnd()}\n${line}\n`
  }
  writeFileSync(file(HOSTED), text)
}

/** Opens the browser for a host that does not know this computer yet. */
function signIn(host, who, login) {
  if (ask(who) === null) {
    if (!process.stdin.isTTY) stop(`${host}: nobody is signed in. Run this in a terminal window of your own: the sign-in needs an answer there.`)
    console.log(`\n${host} opens in your browser. Come back here afterwards.`)
    run(login)
    if (ask(who) === null) stop(`${host}: ${refusal}`)
  }
  say(true, `${host} knows you`)
}

/** A project is on one of its region's poolers, and only that one knows it. */
async function pooler(ref) {
  for (const n of [0, 1, 2, 3]) {
    const address = `postgresql://postgres.${ref}:${hosted.DATABASE_PASSWORD}@aws-${n}-${NEAR[place]}.pooler.supabase.com:5432/postgres`
    const sql = postgres(address, { max: 1, connect_timeout: 8, onnotice: () => {}, ssl: 'require' })
    try {
      await sql`select 1`
      return address
    } catch (e) {
      // Asking on with a wrong password would get this computer locked out.
      if (e.code === '28P01') stop(`The database does not take the DATABASE_PASSWORD in ${HOSTED}. Reset it (Connect > "Reset database password"), and write the new one there.`)
    } finally {
      await sql.end({ timeout: 1 })
    }
  }
}

/** The office's own project at Supabase, next to the server. Stopped halfway, it goes on from there the next time. */
async function project(wanted) {
  const region = NEAR[place]
  if (regionOf(parsed(hosted.DATABASE_URL)) === region) return
  console.log('A project at Supabase')
  const supabase = (...args) => JSON.parse(ask([...SUPABASE, ...args, '--output', 'json']) ?? stop(refusal))
  const find = () => supabase('projects', 'list').find((p) => p.name === app && p.region === region)
  let made = find()
  if (made && !hosted.DATABASE_PASSWORD) stop(`There is a project "${app}" already, but not its password on this computer. Put its three values into ${HOSTED} by hand.`)
  if (!made) {
    const orgs = supabase('orgs', 'list')
    const org = orgs.length === 1 ? orgs[0] : orgs.find((o) => o.slug === wanted)
    if (!org) stop(`You have ${orgs.length} organizations at Supabase. Which one is the office for? Run its line:\n${orgs.map((o) => `\n  ${o.name}:\n    node ${file('apps/server/scripts/hosted.mjs')} setup ${o.slug}`).join('\n')}`)
    // First into the file: Supabase never shows a password again.
    if (!hosted.DATABASE_PASSWORD) keep({ DATABASE_PASSWORD: randomBytes(20).toString('hex') })
    made = supabase('projects', 'create', app, '--org-id', org.slug, '--db-password', hosted.DATABASE_PASSWORD, '--region', region)
  }
  say(true, `"${app}" is there, in ${region}`)
  console.log('      it takes a few minutes to wake up ...')
  const url = `https://${made.id}.supabase.co`
  for (const until = Date.now() + 600_000; ; await sleep(5_000)) {
    if (Date.now() > until) stop('It is still not awake. Run this again in a few minutes: it goes on from here.')
    made = find() ?? made
    const address = made.status === 'ACTIVE_HEALTHY' && (await pooler(made.id))
    if (!address) continue
    const keys = supabase('projects', 'api-keys', '--project-ref', made.id)
    const key = (keys.find((k) => k.type === 'publishable') ?? keys.find((k) => k.name === 'anon'))?.api_key
    const auth = key && (await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(10_000) }).catch(() => null))
    if (!auth?.ok) continue
    keep({ SUPABASE_URL: url, SUPABASE_ANON_KEY: key, DATABASE_URL: address })
    return say(true, `its values are in ${HOSTED}; what stood there before is a comment now`)
  }
}

/**
 * Emailed links may lead to the page and nowhere else, and (M12) Supabase signs people in for Claude and ChatGPT
 * on the page's consent page. Only these settings are written; the rest stay as they are. With GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET in the hosted file, "Continue with Google" is turned on too (2026-12-28); the secret goes to
 * the Supabase CLI in its environment, never on a command line or into the file it reads.
 */
function addresses() {
  const page = hosted.PAGE_URL.replace(/\/$/, '')
  const folder = mkdtempSync(path.join(tmpdir(), 'office-'))
  mkdirSync(path.join(folder, 'supabase'))
  const google = Boolean(hosted.GOOGLE_CLIENT_ID && hosted.GOOGLE_CLIENT_SECRET)
  const googleConfig = google ? `\n[auth.external.google]\nenabled = true\nclient_id = "${hosted.GOOGLE_CLIENT_ID}"\nsecret = "env(COMMONPLACE_GOOGLE_SECRET)"\n` : ''
  writeFileSync(path.join(folder, 'supabase/config.toml'), `project_id = "${app}"\n\n[auth]\nsite_url = "${page}"\nadditional_redirect_urls = ["${page}/office", "${page}/oauth/consent**"]\n\n[auth.oauth_server]\nenabled = true\nauthorization_url_path = "/oauth/consent"\nallow_dynamic_registration = true\n${googleConfig}`)
  const env = google ? { ...process.env, COMMONPLACE_GOOGLE_SECRET: hosted.GOOGLE_CLIENT_SECRET } : process.env
  const done = ask([...SUPABASE, 'config', 'push', '--workdir', folder, '--project-ref', parsed(hosted.SUPABASE_URL).hostname.split('.')[0], '--yes'], root, env)
  rmSync(folder, { recursive: true, force: true })
  if (done === null) stop(`Supabase: ${refusal}`)
  say(true, `emailed links lead to ${page}, and connectors sign in at ${page}/oauth/consent`)
  say(true, google ? '"Continue with Google" is on' : '"Continue with Google" is left as it is (no GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET here)')
}

/** Everything the hosts need to know is right, or this ends here. */
async function sound() {
  if (checkValues()) { await checkProject(); await checkDatabase(false) }
  if (wrong) stop(`${wrong} to put right first. Nothing was sent.`)
}

/** Hands the server its settings. They wait at Fly for the next deploy. */
async function secrets() {
  await sound()
  const apps = JSON.parse((ask([...FLY, 'apps', 'list', '--json']) ?? stop(`Fly: ${refusal}`)) || '[]')
  if (!apps?.some((a) => (a.Name ?? a.name) === app)) run([...FLY, 'apps', 'create', app, '--org', 'personal'])
  const local = settings('.env.local')
  const all = Object.fromEntries([...SHARED.map((n) => [n, hosted[n] ?? local[n]]), ...OWN.map((n) => [n, hosted[n]]), ['ALLOWED_ORIGINS', hosted.PAGE_URL.replace(/\/$/, '')]].filter(([, v]) => v))
  console.log(`\nTo Fly: ${Object.keys(all).join(', ')}`)
  run([...FLY, 'secrets', 'import', '--stage', '--app', app], { input: Object.entries(all).map(([n, v]) => `${n}=${v}`).join('\n'), stdio: ['pipe', 'inherit', 'inherit'] })
}

/** How the page is served (Vercel's Build Output API): what a browser may keep, and which address shows what. */
const ROUTES = [
  { src: '/.*', headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "frame-ancestors 'none'" }, continue: true },
  // A file directly in /assets/ has a mark of its content in its name; the models and pictures keep theirs when they change.
  { src: '/assets/[^/]+', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
  // a returning visitor within a week opens the office from what they have, and gets any change on the next visit
  { src: '/(?:assets/[^/]+|pictures)/.+', headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=604800' }, continue: true },
  // the furniture's shared photos are named by their content (pnpm models:squeeze): a change is a new name
  { src: '/assets/models/office/textures/.+', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
  { handle: 'filesystem' },
  { src: '/(?:assets|pictures)/.*', headers: { 'Cache-Control': 'no-store' }, status: 404 },
  { src: '/.*', dest: '/index.html' },
]

async function migrate(push) {
  const { lacks, theirs } = (await database(state)) ?? process.exit(1)
  if (theirs) stop(`This is not a project for the office: ${theirs}.`)
  console.log(lacks.length ? `The hosted database lacks ${lacks.length} of ${files().length} migrations:\n  ${lacks.join('\n  ')}` : 'The hosted database has every migration.')
  // The address holds the password: it goes to the program itself, not through a shell that could show it.
  if (lacks.length && push) run([...SUPABASE, 'db', 'push', '--db-url', hosted.DATABASE_URL, '--yes'])
}

function buildPage() {
  if (!existsSync(file('apps/web/public/assets/people'))) stop('This computer has no apps/web/public/assets/people (they are not in git): people would be simple figures.')
  // the bodies' photos in WebP (does nothing when they already are)
  run(['pnpm', 'people:webp'])
  const into = { VITE_SERVER_URL: hosted.SERVER_URL, VITE_SUPABASE_URL: hosted.SUPABASE_URL, VITE_SUPABASE_ANON_KEY: hosted.SUPABASE_ANON_KEY, VITE_SITE_URL: hosted.PAGE_URL }
  run(['pnpm', '--filter', '@office/web', 'build'], { env: { ...process.env, ...into } })
  // .env.local holds the addresses of this computer, and would win if one of these went missing.
  const assets = file('apps/web/dist/assets')
  const code = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(assets, f), 'utf8')).join('\n') + readFileSync(file('apps/web/dist/index.html'), 'utf8')
  for (const [name, value] of Object.entries(into)) say(code.includes(value.replace(/\/$/, '')), `the page knows ${name}`)
  if (wrong) process.exit(1)
  const output = file('apps/web/.vercel/output')
  rmSync(output, { recursive: true, force: true })
  cpSync(file('apps/web/dist'), path.join(output, 'static'), { recursive: true })
  writeFileSync(path.join(output, 'config.json'), JSON.stringify({ version: 3, routes: ROUTES }, null, 2))
}

/** The project at Vercel is the one its address names. Linking leaves two files nobody needs here. */
function link(web) {
  if (existsSync(path.join(web, '.vercel/project.json'))) return
  const name = parsed(hosted.PAGE_URL).hostname.split('.')[0]
  const extra = ['.env.local', '.gitignore'].map((f) => path.join(web, f)).filter((f) => !existsSync(f))
  if (ask([...VERCEL, 'project', 'inspect', name]) === null) run([...VERCEL, 'project', 'create', name])
  run([...VERCEL, 'link', '--project', name, '--yes'], { cwd: web })
  for (const f of extra) rmSync(f, { force: true })
}

/** Puts this folder online: first the database, because the new server needs it, then the server, then the page. */
async function deploy(part) {
  const all = !part, web = file('apps/web')
  if (!all && part !== 'server' && part !== 'page') stop('Use: deploy, deploy server or deploy page')
  const get = (url) => fetch(url, { signal: AbortSignal.timeout(20_000) })
  await sound()
  if (all || part === 'server') {
    await migrate(true)
    // Never two servers: each would be an office of its own.
    run([...FLY, 'deploy', '--ha=false', '--remote-only', '--yes'])
    const health = await get(`${hosted.SERVER_URL.replace(/\/$/, '')}/health`).then((r) => r.json()).catch(() => null)
    say(health?.ok, `the server answers (AI: ${health?.ai})`, 'its log says why: fly logs')
    say(health?.database === 'ok', 'and reaches its database', 'look at the project at Supabase: is it paused?')
  }
  if (all || part === 'page') {
    buildPage()
    link(web)
    console.log('The page goes up ...')
    if (ask([...VERCEL, 'deploy', '--prebuilt', '--prod', '--yes'], web) === null) stop(`Vercel: ${refusal}`)
    const shown = await get(hosted.PAGE_URL).then((r) => r.text()).catch(() => '')
    say(shown === readFileSync(file('apps/web/dist/index.html'), 'utf8'), `${hosted.PAGE_URL} shows what is in this folder`, 'it shows something else')
  }
  process.exitCode = wrong ? 1 : 0
}

const need = (...names) => {
  const empty = names.filter((n) => !hosted[n])
  if (empty.length) stop(`${HOSTED} lacks ${empty.join(', ')}`)
}

const [task = 'check', ...flags] = process.argv.slice(2)
if (task === 'check') {
  if (checkValues()) { await checkProject(); await checkDatabase() }
  console.log(wrong ? `\n${wrong} to put right.` : '\nReady.')
  process.exitCode = wrong ? 1 : 0
} else if (task === 'setup') {
  need('OWNER_EMAIL', 'PAGE_URL')
  console.log('The sign-ins')
  signIn('Supabase', [...SUPABASE, 'orgs', 'list'], [...SUPABASE, 'login'])
  signIn('Fly', [...FLY, 'auth', 'whoami'], [...FLY, 'auth', 'login'])
  signIn('Vercel', [...VERCEL, 'whoami'], [...VERCEL, 'login'])
  await project(flags[0])
  addresses()
  await secrets()
  console.log('\nThat was your part.')
} else if (task === 'database') {
  need('DATABASE_URL')
  await migrate(flags.includes('--push'))
} else if (task === 'addresses') {
  need('SUPABASE_URL', 'PAGE_URL')
  addresses()
} else if (task === 'deploy') {
  need('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'OWNER_EMAIL', 'SERVER_URL', 'PAGE_URL')
  await deploy(flags[0])
} else if (task === 'page') {
  need('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SERVER_URL', 'PAGE_URL')
  buildPage()
  console.log('Ready to go up: cd apps/web, then vercel deploy --prebuilt --prod')
} else if (task === 'secrets') {
  need('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'DATABASE_URL', 'OWNER_EMAIL', 'PAGE_URL')
  await secrets()
} else {
  console.error('Use: setup, deploy [server | page], check, database [--push], addresses, secrets or page')
  process.exitCode = 1
}
