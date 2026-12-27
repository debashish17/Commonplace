/**
 * The front pages' pictures of the office, taken by the app itself: `?view=picture` draws the
 * scene described here (src/picture/Stage.tsx) and cuts it out of its background.
 *
 *   node apps/web/scripts/pictures.mjs [names…]      with `pnpm dev` running; BASE is its address
 *
 * Writes public/pictures/<name>-<width>.webp, and what the pages need to know about them to
 * src/entry/pictures.generated.json. `share` is the picture a shared link shows, taken from the
 * top of the front page. Run it again after changing the office's look.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = process.env.BASE ?? `http://localhost:${process.env.WEB_PORT ?? 5173}`
const out = path.join(web, 'public/pictures')
const list = path.join(web, 'src/entry/pictures.generated.json')

const chair = (x, z) => `seating.visitor-chair@${x.toFixed(2)},${z.toFixed(2)}`
const desk = (x, z) => `seating.task-chair-black@${x.toFixed(2)},${z.toFixed(2)}`
const EAST = Math.PI / 2, NORTH = Math.PI, WEST = -EAST   // which way somebody looks; 0 is south, towards us

// The demo's Acme room: who sits where, and its screen, as a new copy of the demo shows them.
const theo = { body: 'lewis', seat: chair(13.7, 2.9), talking: true }
const priya = { body: 'jody', seat: chair(13, 3.6) }
const maya = { body: 'elizabeth', seat: chair(14.4, 3.6) }
const screen = {
  zoneId: 'acme_room', title: 'Acme Co', subtitle: 'Contact: Alex Morgan', status: 'active', clientId: null,
  lines: [{ label: 'Next milestone', value: 'Design sign-off · 14 Jan' }, { label: 'Open tasks', value: '3 (1 blocked)' }, { label: 'Promises', value: '2 open · next 18 Jan' }],
  timeline: ['23 Dec  Promise: send the launch plan by 18 Jan', '22 Dec  Fix the checkout redirect: blocked', '19 Dec  Design sign-off moved to 14 Jan'],
}
const table = [13.7, 0.75, 3.6]
/** Just above their heads, for their names. */
const heads = { theo: [13.7, 1.36, 2.8], priya: [12.9, 1.3, 3.6], maya: [14.5, 1.32, 3.6] }
/** The Acme room by itself, all of it in the picture. */
const acmeRoom = { at: [16.46, 1.76], zoom: 96, cut: [11.44, -0.13, 18.56, 6.56], screens: [screen], points: { table, ...heads, screen: [13.7, 1.75, 0.2], desk: [16.3, 1.25, 2], chair: [14.4, 0.98, 3.6] } }

const PICTURES = {
  // The front page's opening: the north rooms and the corridor before them, cut out like a model.
  office: {
    size: [1440, 1100], widths: [1440, 2880],
    picture: {
      at: [15.8, 2], zoom: 56, cut: [-0.13, -0.13, 50, 8.88],
      screens: [screen],
      points: { table, ...heads },
      people: [
        theo, priya, maya,
        { body: 'joe', seat: 'seating.conference-chair@4.10,2.55' }, { body: 'kate', seat: 'seating.conference-chair@4.90,2.55', talking: true },
        { body: 'leonard', seat: 'seating.conference-chair@5.70,4.15' }, { body: 'martha', seat: 'seating.conference-chair@2.70,3.35' },
        { body: 'megan', seat: 'seating.task-chair-black@28.35,2.75' }, { body: 'david', seat: 'seating.task-chair-black@29.65,2.75' },
        { body: 'suzie', at: [22.4, 7.7], facing: EAST, pose: 'walk', speed: 1.35 },
        { body: 'louise', at: [8.2, 7.6], facing: EAST, talking: true },
        { body: 'josh', at: [9.1, 7.9], facing: WEST },
      ],
    },
  },
  // The demo's door: Theo and Priya wait in the Acme room, a chair is free.
  acme: { size: [960, 840], widths: [960, 1920], picture: { ...acmeRoom, people: [theo, priya] } },
  // The same room in the meeting.
  meeting: { size: [960, 840], widths: [960, 1920], picture: { ...acmeRoom, people: [theo, priya, maya] } },
  // Signing in: the front door, from the pavement to the reception.
  entrance: {
    size: [960, 700], widths: [960, 1920],
    picture: {
      at: [13.3, 39.2], zoom: 72, cut: [8.6, 34.4, 17.6, 43.6], city: true, points: {},
      people: [{ body: 'megan', seat: 'seating.executive-chair@9.90,36.50', action: 'type' }, { body: 'kate', at: [14.4, 41.7], facing: NORTH, pose: 'walk', speed: 1.35 }],
    },
  },
  // Features, the office: one team's desks, people at work, one waving across to another.
  desks: {
    size: [1200, 760], widths: [960, 1920],
    picture: {
      at: [24.6, 14.6], zoom: 66, cut: [16.4, 9.2, 33.4, 19.3],
      points: { wave: [21.4, 1.95, 14.4] },
      people: [
        { body: 'megan', seat: desk(19.9, 12.85), action: 'type' }, { body: 'eric', seat: desk(22.8, 11.15), action: 'type' },
        { body: 'louise', seat: desk(24.2, 12.85), action: 'type' }, { body: 'joe', seat: desk(27.1, 15.95), action: 'type' },
        { body: 'martha', seat: desk(28.5, 17.65), action: 'type' }, { body: 'lewis', seat: desk(19.9, 17.65), action: 'type' },
        { body: 'leonard', seat: 'seating.task-chair-grey@31.35,12.90', talking: true }, { body: 'suzie', seat: 'seating.task-chair-grey@32.25,12.00' },
        { body: 'josh', at: [21.4, 14.4], facing: EAST, emote: 'wave' },
        { body: 'kate', at: [25.6, 14.25], facing: WEST, pose: 'walk', speed: 1.35 },
      ],
    },
  },
  // Features, Ada: at her desk by the reception, somebody coming in.
  reception: {
    size: [960, 700], widths: [960, 1920],
    picture: {
      at: [9.6, 36.6], zoom: 92, cut: [2.2, 33.4, 15.4, 40.0], points: { ada: [9.9, 1.45, 36.5] },
      people: [{ body: 'david', seat: 'seating.executive-chair@9.90,36.50', action: 'type' }, { body: 'jody', at: [14.4, 38.2], facing: NORTH, pose: 'walk', speed: 1.35 }],
    },
  },
  // The whole floor in its city.
  floor: {
    size: [1920, 1080], widths: [1440, 2400],
    picture: { at: [32, 20], zoom: 21.5, city: true, points: { door: [14.75, 2.2, 40] }, people: [] },
  },
}

const wanted = process.argv.slice(2)
mkdirSync(out, { recursive: true })
let known = {}
try { known = JSON.parse(readFileSync(list, 'utf8')) } catch { /* the first time */ }
const browser = await chromium.launch({ channel: 'chrome' })
for (const [name, { size: [width, height], widths, picture, quality = 0.82 }] of Object.entries(PICTURES)) {
  if (wanted.length && !wanted.includes(name)) continue
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage()
  page.on('pageerror', (e) => console.error(name, e.message))
  await page.addInitScript((p) => { window.__picture = p }, picture)
  await page.goto(`${base}/?view=picture`)
  await page.waitForFunction(() => window.__officeReady === true, null, { timeout: 120_000 })
  await page.waitForTimeout(370 * picture.people.length + 2500)   // the last one is in, and has settled
  const sizes = []
  let points = {}
  for (const w of widths) {
    const shot = await page.evaluate(([w, q]) => window.__takePicture(w, q), [w, quality])
    const file = Buffer.from(shot.image, 'base64')
    writeFileSync(path.join(out, `${name}-${w}.webp`), file)
    points = shot.points
    sizes.push([shot.width, shot.height])
    console.log(`${name} ${shot.width} x ${shot.height}: ${Math.round(file.length / 1024)} KB`)
  }
  known[name] = { width, height, widths: sizes.map(([w]) => w), points }
  await page.close()
}
writeFileSync(list, `${JSON.stringify(known, null, 2)}\n`)
if (!wanted.length || wanted.includes('share')) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' })).newPage()
  await page.goto(base)
  await page.addStyleTag({ content: '.top .btn-plain, .opening-go { visibility: hidden }' })
  await page.waitForFunction(() => { const img = document.querySelector('.opening img'); return img?.complete && img.naturalWidth > 0 })
  await page.waitForTimeout(500)
  const file = await page.screenshot({ path: path.join(out, 'share.jpg'), type: 'jpeg', quality: 88 })
  console.log(`share 1200 x 630: ${Math.round(file.length / 1024)} KB`)
}
await browser.close()
