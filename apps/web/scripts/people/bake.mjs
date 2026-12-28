/* global process, setTimeout, fetch, WebSocket, Buffer, console */
// Bake the office's people: stock characters and moves (FBX, downloaded by the owner from
// the character library; the raw files are not kept in the repo) into
//   apps/web/public/assets/people/<body>.glb, moves.glb, moves-extra.glb, LICENSE.txt
//   packages/shared/src/people/bodies.generated.json
//
//   node apps/web/scripts/people/bake.mjs --src <folder> [--probe]
//   node apps/web/scripts/people/bake.mjs --preview <out folder> [--bodies kate,joe] [--clips nod,shrug]   (check sheets of the baked files)
//   node apps/web/scripts/people/bake.mjs --measure   (only how high each baked body sits and types: measure.html)
//
// <folder> holds characters/ ("Kate (Ch21_nonPBR).fbx", ...) and animations/ (the move files
// listed in bake.html). The work runs in headless Chrome (bake.html), so the files are read by
// the same three.js the app plays them with. --probe only lists what each character holds.
// Afterwards every file is resampled, deduplicated and meshopt-compressed here in Node.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, resample } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { toWebp } from './webpTextures.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../../..')
const argv = process.argv.slice(2)
const args = Object.fromEntries(argv.reduce((pairs, a, i, all) =>
  a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]?.startsWith('--') ? true : (all[i + 1] ?? true)]] : pairs, []))
const preview = typeof args.preview === 'string' ? path.resolve(args.preview) : null
const measure = Boolean(args.measure)
const baked = preview || measure   // works from the files an earlier bake made
if (!baked && (!args.src || args.src === true)) throw new Error('usage: node bake.mjs --src <folder with characters/ and animations/> [--probe] | --preview <out folder> | --measure')
const src = baked ? null : path.resolve(args.src)
const probe = Boolean(args.probe)
const outAssets = path.join(repo, 'apps/web/public/assets/people')
const outManifest = path.join(repo, 'packages/shared/src/people/bodies.generated.json')
const three = path.join(repo, 'apps/web/node_modules/three')
const chrome = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`

const sizeOf = (dir) => fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0)
const inputs = baked ? null : {
  characters: fs.readdirSync(path.join(src, 'characters')).filter((f) => f.endsWith('.fbx')),
  animations: fs.readdirSync(path.join(src, 'animations')).filter((f) => f.endsWith('.fbx')),
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.fbx': 'application/octet-stream', '.glb': 'model/gltf-binary' }
if (!probe && !baked) {
  fs.rmSync(outAssets, { recursive: true, force: true })   // nothing else lives here; drop files from earlier bakes
  fs.mkdirSync(outAssets, { recursive: true })
}
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0])
  if (req.method === 'PUT' && url.startsWith('/out/') && !probe) {
    // the page uploads each finished file here
    const name = path.basename(url)
    const out = fs.createWriteStream(path.join(outAssets, name))
    req.pipe(out)
    out.on('finish', () => { res.writeHead(200); res.end() })
    return
  }
  if (url === '/manifest.json' && preview) { res.writeHead(200, { 'Content-Type': 'application/json' }); fs.createReadStream(outManifest).pipe(res); return }
  if (url === '/inputs.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(inputs)); return }
  const file = url === '/' ? path.join(here, 'bake.html')
    : url === '/preview.html' || url === '/measure.html' ? path.join(here, url)
    : url.startsWith('/people/') ? path.join(outAssets, url.slice(8))
    : url.startsWith('/three/') ? path.join(three, url.slice(7))
      : url.startsWith('/in/') ? path.join(src, url.slice(4)) : null
  const root = url.startsWith('/three/') ? three : url.startsWith('/in/') ? src : url.startsWith('/people/') ? outAssets : here
  if (!file || !path.resolve(file).startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const pagePort = server.address().port
const port = Number(process.env.CHROME_DEBUG_PORT ?? 9343)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'office-people-'))
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--js-flags=--max-old-space-size=4096', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', 'about:blank'], { stdio: 'ignore' })

try {
  let target
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200)
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
      .then((list) => list.find((t) => t.type === 'page')).catch(() => undefined)
  }
  if (!target) throw new Error('Chrome did not start')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let nextId = 0
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    const onMessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id !== id) return
      ws.removeEventListener('message', onMessage)
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`))
      else resolve(msg.result)
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 1_800_000 })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  ws.addEventListener('message', (event) => {   // the page reports its progress with console.log
    const msg = JSON.parse(event.data)
    if (msg.method === 'Runtime.consoleAPICalled') console.log('  ' + msg.params.args.map((a) => a.value ?? a.description).join(' '))
  })
  await send('Runtime.enable')
  const open = async (name = '') => {   // a fresh page: a long run in one page starves the decoding of large images
    await evaluate('window.__ready = false').catch(() => {})
    await send('Page.navigate', { url: `http://127.0.0.1:${pagePort}/${name}` })
    for (let i = 0; i < 100 && !(await evaluate('Boolean(window.__ready)').catch(() => false)); i++) await sleep(200)
  }
  const measured = async (manifest) => {   // how high each of the baked bodies sits and types, and how stout it is
    const moves = { url: manifest.moves.find((m) => m.set === 'core').url, hipsHeight: manifest.movesHipsHeight }
    for (const b of manifest.bodies) {
      await open('measure.html')
      Object.assign(b, await evaluate(`window.measure(${JSON.stringify({ url: b.url, hipsHeight: b.hipsHeight })}, ${JSON.stringify(moves)})`))
      console.log(`${b.id.padEnd(10)} sits at ${b.seat} m, types at ${b.keys} m, trunk ${b.trunk.map((t) => t.join(' x ')).join(', ')}`)
    }
    return manifest
  }
  const write = (manifest) => {
    fs.writeFileSync(outManifest, JSON.stringify(manifest, null, 1) + '\n')
    console.log(`manifest -> ${path.relative(repo, outManifest)}`)
  }

  if (preview) {
    fs.mkdirSync(preview, { recursive: true })
    const [width, height] = [1800, 1000]
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const bodies = typeof args.bodies === 'string' ? args.bodies.split(',') : ['kate', 'joe']
    for (const [name, query] of [['cast', 'sheet=cast'], ...bodies.map((b) => [`moves-${b}`, `sheet=moves&body=${b}`]),
      ...(typeof args.clips === 'string' ? [[`film-${bodies[0]}`, `sheet=moves&body=${bodies[0]}&clips=${args.clips}&times=0,0.2,0.4,0.6,0.8,0.95`]] : [])]) {
      await send('Page.navigate', { url: `http://127.0.0.1:${pagePort}/preview.html?${query}` })
      await sleep(500)
      for (let i = 0; i < 600 && !(await evaluate('Boolean(window.__done)').catch(() => false)); i++) await sleep(250)
      const shot = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(preview, `${name}.png`), Buffer.from(shot.data, 'base64'))
      console.log(`${name}.png`)
    }
  } else if (measure) {
    write(await measured(JSON.parse(fs.readFileSync(outManifest, 'utf8'))))
  } else if (probe) {
    await open()
    console.log('PROBE ' + JSON.stringify(await evaluate('window.probe()')))
  } else {
    const bodies = [], files = [], report = []
    for (const character of inputs.characters) {
      await open()
      const r = await evaluate(`window.bakeBody(${JSON.stringify(character)})`)
      report.push(...r.report)
      if (r.body) { bodies.push(r.body); files.push(r.file) }
    }
    await open()
    const { report: moveReport, files: moveFiles, ...moves } = await evaluate('window.bakeMoves()')
    report.push(...moveReport)
    files.push(...moveFiles)
    const result = { files, report, manifest: { schemaVersion: 5, bodies, ...moves } }
    for (const line of result.report) console.log(line)
    // drop keyframes that add nothing, then meshopt-compress geometry and animation (the app's
    // GLTFLoader decodes it with MeshoptDecoder)
    await MeshoptEncoder.ready
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
    const sizes = {}
    for (const name of result.files) {
      const file = path.join(outAssets, name)
      const before = fs.statSync(file).size
      const doc = await io.read(file)
      // moves: keyframes within 1e-3 (about 0.1 degree) of the curve go, and rotations are quantised
      // ("high"); bodies keep full-precision geometry ("medium") so faces and hands stay clean
      const moves = name.startsWith('moves')
      await doc.transform(resample({ tolerance: moves ? 1e-3 : 1e-4 }), dedup(), prune(),
        meshopt({ encoder: MeshoptEncoder, level: moves ? 'high' : 'medium' }))
      // bodies' photos as WebP at the same size: a fifth lighter, no difference on screen (2026-12-28)
      if (!moves) await toWebp(doc)
      await io.write(file, doc)
      sizes[name] = [before, fs.statSync(file).size]
      console.log(`${name.padEnd(18)} ${kb(before).padStart(9)} -> ${kb(sizes[name][1]).padStart(8)}`)
    }
    const total = (i, filter) => Object.entries(sizes).filter(([n]) => filter(n)).reduce((n, [, s]) => n + s[i], 0)
    const isMoves = (n) => n.startsWith('moves')
    console.log(`\ncharacters: FBX ${kb(sizeOf(path.join(src, 'characters')))} -> GLB ${kb(total(0, (n) => !isMoves(n)))} -> compressed ${kb(total(1, (n) => !isMoves(n)))}`)
    console.log(`moves:      FBX ${kb(sizeOf(path.join(src, 'animations')))} -> GLB ${kb(total(0, isMoves))} -> compressed ${kb(total(1, isMoves))}`)
    fs.writeFileSync(path.join(outAssets, 'LICENSE.txt'), [
      'People and moves: stock (the character library), Adobe. stock characters and animations are',
      'royalty-free to use in projects; they may not be redistributed or sold as standalone assets.',
      'Eric: Renderpeople (https://renderpeople.com), "rp_eric_rigged_001", free model, rigged on the same skeleton; the',
      'same terms: used in this project, not to be handed out as a standalone asset.',
      'This folder stays out of the repository, which is public.',
      'Converted by apps/web/scripts/people/bake.mjs.',
    ].join('\n') + '\n')
    for (const b of result.manifest.bodies) b.bytes = sizes[`${b.id}.glb`][1]
    for (const set of result.manifest.moves) set.bytes = sizes[path.basename(set.url)][1]
    fs.mkdirSync(path.dirname(outManifest), { recursive: true })
    write(await measured(result.manifest))
  }
  ws.close()
} finally {
  browser.kill()
  server.close()
  await sleep(300)
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
