import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The office loads the light copies `pnpm models:squeeze` makes (assets/models/office), not the
 * Blender pipeline's .glb files. A model the pipeline changed or added without a new copy would
 * quietly show the old one, or nothing: this says so.
 */
const assets = path.resolve(__dirname, '../../public/assets/models')
const catalogue = path.join(assets, 'catalogue')
const office = path.join(assets, 'office')

describe('the office furniture copies', () => {
  it('match every model the pipeline made (run pnpm models:squeeze after it changes one)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(office, 'manifest.json'), 'utf8')) as Record<string, string>
    const made = Object.fromEntries(
      fs.readdirSync(catalogue).filter((f) => f.endsWith('.glb')).map((f) => [f.slice(0, -4), crypto.createHash('sha1').update(fs.readFileSync(path.join(catalogue, f))).digest('hex')]),
    )
    expect(manifest).toEqual(made)
  })

  it('have every file they point at', () => {
    for (const id of Object.keys(JSON.parse(fs.readFileSync(path.join(office, 'manifest.json'), 'utf8')) as object)) {
      // meshopt's fallback buffer has no file of its own (the browser decodes the compressed one), so no uri
      const gltf = JSON.parse(fs.readFileSync(path.join(office, `${id}.gltf`), 'utf8')) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] }
      for (const uri of [...(gltf.buffers ?? []), ...(gltf.images ?? [])].flatMap((r) => r.uri ?? [])) expect(fs.existsSync(path.join(office, uri)), `${id} -> ${uri}`).toBe(true)
    }
  })
})
