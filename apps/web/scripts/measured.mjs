/**
 * What the front page shows of the evaluation, one entry per check, from the last live runs in
 * docs/rethink/eval. Run it again after `npx tsx src/eval/run.ts --llm live --set all`:
 *
 *   node apps/web/scripts/measured.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LONG = 260
const short = (text) => (text.length <= LONG ? text : `${text.slice(0, text.lastIndexOf(' ', LONG))}…`)

/** The runner's shorthand for two kinds of answer, in the app's words. */
const inWords = (a) => a.replace('(no record)', "I don't have a record of that.").replace(/^\(asks which: (.*)\)$/, (_, which) => `Which one do you mean? ${which.replaceAll('; ', ', ')}`).replaceAll(' | ', ' ')

/** Questions carry `success`; meetings `exact`: every change found, and none too many. */
const asked = (r) => ({ id: r.id, held: r.split === 'held-out', ok: r.success, q: r.question ?? r.ask, a: short(inWords(r.answer ?? r.reply)) })
const met = (r) => ({ id: r.id, held: r.split === 'held-out', ok: r.exact, q: r.about, a: short(r.written.join(' ')) })
const SETS = { notes: ['notes-live', met], heard: ['heard-live', met], questions: ['live', asked], hard: ['hard-live', asked], why: ['reasons-live', asked], errands: ['ada-live', asked] }

let ranOn = ''
const sets = Object.entries(SETS).map(([id, [file, entry]]) => {
  const { meta, rows } = JSON.parse(readFileSync(path.join(web, `../../docs/rethink/eval/${file}.json`), 'utf8'))
  if (meta.ranAt.slice(0, 10) > ranOn) ranOn = meta.ranAt.slice(0, 10)
  const checks = rows.map(entry)
  console.log(id, checks.length, 'checks,', checks.filter((c) => !c.ok).length, 'wrong')
  return { id, checks: [...checks.filter((c) => !c.held), ...checks.filter((c) => c.held)] }
})
writeFileSync(path.join(web, 'src/entry/measured.generated.json'), `${JSON.stringify({ ranOn, sets })}\n`)
