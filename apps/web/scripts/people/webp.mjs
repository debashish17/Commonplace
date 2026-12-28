// pnpm people:webp: the people's photos (skin, clothes, hair) as WebP, at the same 1024 pixels (2026-12-28).
//
// The bodies in public/assets/people/ are not in git (the library's licence), so this runs on the computer
// that deploys, after a bake (bake.mjs does it too). A body already in WebP is left alone, so running it
// twice changes nothing. Before a body changes, its file is kept in apps/web/.people-originals/ (ignored by
// git): WebP drops a little detail no screenshot showed (compared 2026-12-28), and that is the way back.
// The moves files carry no photos and are skipped.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { toWebp } from './webpTextures.mjs'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PEOPLE = path.join(web, 'public/assets/people')
const ORIGINALS = path.join(web, '.people-originals')

if (!fs.existsSync(PEOPLE)) {
  console.log('No public/assets/people here (they are not in git): nothing to do.')
  process.exit(0)
}
await MeshoptDecoder.ready
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
io.setLogger({ debug() {}, info() {}, warn() {}, error: (m) => console.error(m) })

const mb = (n) => `${(n / 1048576).toFixed(2)} MB`
let before = 0
let after = 0
for (const name of fs.readdirSync(PEOPLE).filter((f) => f.endsWith('.glb') && !f.startsWith('moves')).sort()) {
  const file = path.join(PEOPLE, name)
  const size = fs.statSync(file).size
  const doc = await io.read(file)
  if (!(await toWebp(doc))) {
    console.log(`${name.padEnd(16)} already WebP`)
    continue
  }
  fs.mkdirSync(ORIGINALS, { recursive: true })
  if (!fs.existsSync(path.join(ORIGINALS, name))) fs.copyFileSync(file, path.join(ORIGINALS, name))
  await io.write(file, doc)
  before += size
  after += fs.statSync(file).size
  console.log(`${name.padEnd(16)} ${mb(size)} -> ${mb(fs.statSync(file).size)}`)
}
if (before) console.log(`bodies: ${mb(before)} -> ${mb(after)} (originals in apps/web/.people-originals)`)
