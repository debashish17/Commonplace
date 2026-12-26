/* global process, window, console */
// Does anybody go through anything? Every character sits down, stays, talks, greets and gets up again
// on one seat of every kind the three layouts have, and is held against the furniture round them.
//
//   pnpm dev                                          (in another terminal; WEB_PORT when it is not 5173)
//   pnpm test:seats [--bodies josh,suzie] [--places sofa] [--from 2.5]
//
// Prints how deep which part of a body gets into what, in cm. It fails when a hand, an arm or a body is
// in a table, or anything is deeper than DEEPEST. Soft things give: a thigh is 4 to 5 cm in its cushion.
// All 12 characters take about ten minutes, and need the character files (rig.html, solid.js).
import { chromium } from '@playwright/test'

const DEEPEST = 6, IN_TABLE = 2
const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => a.trim().split(/\s+/)))
const least = Number(args.from ?? 2.5)
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
page.on('pageerror', (e) => console.error(e.message))
await page.goto(`http://localhost:${process.env.WEB_PORT ?? 5173}/scripts/people/rig.html`)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60_000 })

const bodies = args.bodies?.split(',') ?? await page.evaluate(() => window.rig.shared.BODIES.map((b) => b.id))
// one seat for every kind of place: the chair, the table, how far it is, how you get there, what you do there
const places = (await page.evaluate(() => {
  const { shared } = window.rig, kinds = new Map()
  for (const layout of ['clusters', 'focus', 'social']) for (const s of shared.floorOf(layout).seats) {
    const { back, sit, turn, side } = s.way
    const kind = [s.part, s.table?.part ?? 'no table', s.table?.edge.toFixed(2), back, sit, turn.toFixed(2), turn ? '' : side, s.table?.keys?.z.toFixed(2)].join()
    if (!kinds.has(kind)) kinds.set(kind, { layout, id: s.id, desk: s.kind === 'desk', name: `${s.id} (${[layout, s.table?.part ?? 'no table'].join(', ')})` })
  }
  return [...kinds.values()]
})).filter((p) => !args.places || new RegExp(args.places).test(p.name))

const worst = new Map()
for (const [i, place] of places.entries()) {
  process.stderr.write(`\r${i + 1} of ${places.length} places `)
  for (const body of bodies) {
    const found = await page.evaluate(({ place, body }) => {
      const { shared, check } = window.rig
      if (shared.officeLayout() !== place.layout) shared.setOfficeLayout(place.layout)
      return check({ layout: place.layout, id: place.id, body, steps: [
        { name: 'sitting down', sit: true, doing: { action: place.desk ? 'type' : 'sit' }, go: 4.2 }, { name: 'sitting', go: 2, every: 0.5 },
        { name: 'talking', doing: { talking: true }, go: 8, every: 0.5 }, { name: 'quiet again', doing: { talking: false }, go: 1, every: 0.25 },
        ...['wave', 'clap', 'laugh', 'agree'].map((emote) => ({ name: emote, doing: { emote }, go: 2.6, every: 0.2 })),
        { name: 'done', doing: { emote: '' }, go: 0.6, every: 0.3 }, { name: 'getting up', rise: true, go: 2.6 },
      ] })
    }, { place, body })
    for (const [what, { depth }] of Object.entries(found)) {
      const cm = depth * 100
      if (cm >= least && !(worst.get(what)?.cm >= cm)) worst.set(what, { cm, body, place: place.name })
    }
  }
}
await browser.close()

const wrong = ([what, { cm }]) => cm > DEEPEST || (/: (hand|arm|trunk|head) (in|THROUGH) (?!own chair|lounge\.(sofa|lounge-chair|high-back|3-seater|accent))/.test(what) && cm > IN_TABLE)
const list = [...worst].sort((a, b) => b[1].cm - a[1].cm)
console.log(`\n${bodies.length} characters on ${places.length} kinds of place`)
for (const row of list) console.log(`${wrong(row) ? 'WRONG' : '     '} ${row[1].cm.toFixed(1).padStart(5)} cm  ${row[0]}  (${row[1].body}, ${row[1].place})`)
process.exitCode = list.some(wrong) ? 1 : 0
