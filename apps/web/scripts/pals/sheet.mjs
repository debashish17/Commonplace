// pnpm pals:sheet: the loading screen's pals as a sheet of frames (2026-12-28).
//
// The loading screen shows while the office is being built, and that work keeps the page busy: an
// animated SVG, drawn by the page, stutters then. Stepping through frames with a CSS transform is done
// by the compositor, apart from that work, so it stays smooth. This draws public/pals/loading-loop.svg
// at 25 frames a second (its 3.4 s loop is 85 frames, so the last runs into the first), twice the size
// it is shown at, into a 17 x 5 grid: public/pals/loading-sheet.webp. LoadingPals.tsx plays it.
// Run it again only if loading-loop.svg changes.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = createRequire(path.join(web, '../../package.json'))('@playwright/test')

export const SHEET = { fps: 25, seconds: 3.4, cols: 17, rows: 5, cellWidth: 154, cellHeight: 140 } // 77 x 70 shown
const frames = Math.round(SHEET.fps * SHEET.seconds)
if (frames !== SHEET.cols * SHEET.rows) throw new Error(`${frames} frames do not fill ${SHEET.cols} x ${SHEET.rows}`)

const svg = fs.readFileSync(path.join(web, 'public/pals/loading-loop.svg'), 'utf8')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: SHEET.cellWidth, height: SHEET.cellHeight }, deviceScaleFactor: 1 })
await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${SHEET.cellWidth}px;height:${SHEET.cellHeight}px}</style>${svg}`)
await page.evaluate(() => document.querySelector('svg').pauseAnimations())
const cells = []
for (let i = 0; i < frames; i++) {
  await page.evaluate((t) => document.querySelector('svg').setCurrentTime(t), i / SHEET.fps)
  cells.push(await page.screenshot({ omitBackground: true }))
}
await browser.close()

const out = path.join(web, 'public/pals/loading-sheet.webp')
await sharp({ create: { width: SHEET.cols * SHEET.cellWidth, height: SHEET.rows * SHEET.cellHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite(cells.map((input, i) => ({ input, left: (i % SHEET.cols) * SHEET.cellWidth, top: Math.floor(i / SHEET.cols) * SHEET.cellHeight })))
  .webp({ quality: 88, alphaQuality: 100, effort: 6 })
  .toFile(out)
console.log(`${frames} frames -> ${path.relative(web, out)}, ${(fs.statSync(out).size / 1024).toFixed(0)} kB`)
