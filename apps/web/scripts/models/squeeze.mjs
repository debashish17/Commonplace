// pnpm models:squeeze: the office's furniture, made light for the browser (2026-12-28).
//
// The Blender pipeline writes one .glb per item into public/assets/models/catalogue/ (blender-asset-pipeline,
// catalog/paths.py) and keeps track of those files, so they stay as they are. This writes what the office
// loads into public/assets/models/office/:
//   <id>.gltf + <id>.bin   the item, its geometry meshopt-compressed (as the people's already is)
//   textures/<hash>.jpg    every photo once: 258 items share 21 of them, which each .glb carried again
//   manifest.json          the source file's hash per item, so a test can tell when this is behind
// Same pictures, same detail (compared on screenshots, 2026-12-28); about a third of the bytes.
// Run it after the pipeline changes a model.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const FROM = path.join(web, 'public/assets/models/catalogue')
const TO = path.join(web, 'public/assets/models/office')

const sha = (bytes) => crypto.createHash('sha1').update(bytes).digest('hex')

await MeshoptDecoder.ready
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
// gltf-transform says what it does for every file; only problems are worth reading here
io.setLogger({ debug() {}, info() {}, warn() {}, error: (m) => console.error(m) })

fs.rmSync(TO, { recursive: true, force: true })
fs.mkdirSync(path.join(TO, 'textures'), { recursive: true })

const manifest = {}
let before = 0
let after = 0
const items = fs.readdirSync(FROM).filter((f) => f.endsWith('.glb')).sort()
for (const file of items) {
  const id = file.slice(0, -'.glb'.length)
  const source = fs.readFileSync(path.join(FROM, file))
  before += source.length
  manifest[id] = sha(source)
  const doc = await io.readBinary(new Uint8Array(source))
  await doc.transform(dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage()
    const name = `${sha(image).slice(0, 16)}.${texture.getMimeType() === 'image/png' ? 'png' : 'jpg'}`
    const out = path.join(TO, 'textures', name)
    if (!fs.existsSync(out)) {
      fs.writeFileSync(out, image)
      after += image.byteLength
    }
    texture.setURI(`textures/${name}`)
  }
  for (const buffer of doc.getRoot().listBuffers()) buffer.setURI(`${id}.bin`)
  await io.write(path.join(TO, `${id}.gltf`), doc)
  after += fs.statSync(path.join(TO, `${id}.gltf`)).size + fs.statSync(path.join(TO, `${id}.bin`)).size
}
fs.writeFileSync(path.join(TO, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`)

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`
console.log(`${items.length} items: ${mb(before)} -> ${mb(after)}, ${fs.readdirSync(path.join(TO, 'textures')).length} photos shared between them`)
