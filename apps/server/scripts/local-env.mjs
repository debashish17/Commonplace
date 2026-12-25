/**
 * After `pnpm db:start`: puts the address and keys of the database on this computer into .env.local,
 * and makes the file if there is none. What is filled in already stays.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const own = path.join(root, '.env.local')
const local = JSON.parse(execFileSync(process.execPath, [path.join(root, 'node_modules/supabase/dist/supabase.js'), 'status', '-o', 'json'],
  { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))

let text = readFileSync(existsSync(own) ? own : path.join(root, '.env.example'), 'utf8')
const there = parseEnv(text)
if (there.SUPABASE_URL && there.SUPABASE_URL !== local.API_URL) {
  console.log('.env.local names another Supabase project. It stays as it is.')
  process.exit()
}

const values = {
  SUPABASE_URL: local.API_URL, SUPABASE_ANON_KEY: local.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY, DATABASE_URL: local.DB_URL,
  VITE_SUPABASE_URL: local.API_URL, VITE_SUPABASE_ANON_KEY: local.ANON_KEY,
  DEMO_PASSWORD: randomBytes(16).toString('hex'),
}
const empty = Object.keys(values).filter((name) => !there[name])
for (const name of empty) {
  const line = `${name}=${values[name]}`, at = new RegExp(`^${name}=.*$`, 'm')
  text = at.test(text) ? text.replace(at, () => line) : `${text.trimEnd()}\n${line}\n`
}
if (empty.length) {
  writeFileSync(own, text)
  console.log(`.env.local now has ${empty.join(', ')}.`)
}
