import { useGLTF } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { WORLD } from '@office/shared'
import { CITY, WALK_Y, type Tree } from './city'
import { seeded } from './random'

/**
 * The plants round the office as models (CC0, from tevy.dev: public/assets/plants/LICENSE.txt): ginkgos
 * on the pavements, in the parks and in the window-side beds, hydrangea, lavender and grass in the beds
 * and box hedges clipped to the planters and along the beds' street side. Each model part is one instanced batch.
 *
 * Only near the office: a ginkgo has 7,500 triangles, and the city has 673 trees. Farther ones keep
 * the simple crowns of Cityscape.tsx, in the haze where nobody looks closely.
 */

/** Metres round the office's block within which a tree is drawn as a model. */
const NEAR = 20
const { width: W, depth: D } = WORLD

/** Is this tree drawn here, and not as a simple crown? */
export function detailed(t: Tree): boolean {
  if (t.kind === 'bush' || t.kind === 'planter') return true
  return t.x > -6 - NEAR && t.x < W + 6 + NEAR && t.z > -6 - NEAR && t.z < D + 6 + NEAR
}

const url = (slug: string) => `/assets/plants/${slug}.glb`
/** Height of the ginkgo model, with its grate (metres). */
const GINKGO_H = 13.6
const BED_TOP = WALK_Y + 0.22
const PLANTER_TOP = WALK_Y + 0.55

let ktx2: KTX2Loader | null = null
/** The textures are KTX2: decoded by three's own transcoder, served from this site (public/basis). */
type Extend = NonNullable<Parameters<typeof useGLTF>[3]>
export function useTextures(): Extend {
  const gl = useThree((s) => s.gl)
  return useMemo(() => {
    ktx2 ??= new KTX2Loader().setTranscoderPath('/basis/').detectSupport(gl)
    const loader = ktx2
    // drei's loader is three-stdlib's: the same KTX2 loader, typed apart
    const extend: Extend = (gltf) => { (gltf as unknown as { setKTX2Loader(l: KTX2Loader): void }).setKTX2Loader(loader) }
    return extend
  }, [gl])
}

type Place = { x: number; y: number; z: number; scale: [number, number, number]; yaw: number }
type Placed = Record<string, Place[]>

function placements(): { all: Placed; bare: Place[] } {
  const turn = seeded(41)
  const all: Placed = { 'ginkgo-tree': [], 'blue-hydrangea': [], 'lavender-clump': [], 'grass-clump': [], 'clipped-hedge-straight': [] }
  const bare: Place[] = []   // ginkgos without their pavement grate: in a park or a bed
  for (const t of CITY.trees) {
    if (!detailed(t)) continue
    const yaw = turn() * Math.PI * 2
    if (t.kind === 'bush') {
      const slug = 'blue-hydrangea'   // lavender and grass read as loose sticks from up here
      const s = t.crown * 1.5
      all[slug].push({ x: t.x, y: BED_TOP, z: t.z, scale: [s, s, s], yaw })
    } else if (t.kind === 'planter') {
      continue   // a planter holds one clipped hedge, below
    } else {
      const s = Math.min(7.2, t.trunk + t.crown * 2) / GINKGO_H
      const place = { x: t.x, y: t.kind === 'bed' ? BED_TOP : WALK_Y, z: t.z, scale: [s, s, s] as [number, number, number], yaw }
      if (t.kind === 'street') all['ginkgo-tree'].push(place)
      else bare.push(place)
    }
  }
  // the hedge model is 2.04 m long along x, 1.09 m deep and 1.68 m high
  // in each planter, a box hedge clipped to its soil and 0.5 m above its rim
  for (const p of CITY.planters) {
    const long = p.x1 - p.x0 > p.z1 - p.z0
    const length = (long ? p.x1 - p.x0 : p.z1 - p.z0) - 0.1, depth = (long ? p.z1 - p.z0 : p.x1 - p.x0) - 0.06
    all['clipped-hedge-straight'].push({ x: (p.x0 + p.x1) / 2, y: PLANTER_TOP - 0.05, z: (p.z0 + p.z1) / 2,
      scale: [length / 2.04, 0.55 / 1.68, depth / 1.09], yaw: long ? 0 : Math.PI / 2 })
  }
  // on the beds' street side: 1 m high and 0.55 m deep, along z
  for (const h of CITY.hedges) all['clipped-hedge-straight'].push({ x: h.x, y: BED_TOP, z: h.z, scale: [h.length / 2.04, 0.6, 0.5], yaw: Math.PI / 2 })
  return { all, bare }
}

/** One mesh of a model, once per place. */
function Batch({ mesh, places }: { mesh: THREE.Mesh; places: Place[] }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const instanced = ref.current
    if (!instanced) return
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0)
    places.forEach((p, i) => {
      m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), new THREE.Vector3(...p.scale))
      instanced.setMatrixAt(i, m.multiply(mesh.matrixWorld))
    })
    instanced.instanceMatrix.needsUpdate = true
    instanced.computeBoundingSphere()
  }, [mesh, places])
  return <instancedMesh ref={ref} args={[mesh.geometry, mesh.material, places.length]} receiveShadow />
}

const named = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m : [m]).map((x) => x.name)

function Model({ slug, places, grate = true }: { slug: string; places: Place[]; grate?: boolean }) {
  const extend = useTextures()
  const { scene } = useGLTF(url(slug), false, true, extend)
  const meshes = useMemo(() => {
    scene.updateMatrixWorld(true)
    const out: THREE.Mesh[] = []
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      if (!grate && named(mesh.material).every((n) => n.startsWith('grate_'))) return
      out.push(mesh)
    })
    return out
  }, [scene, grate])
  if (!places.length) return null
  return <>{meshes.map((mesh) => <Batch key={mesh.uuid} mesh={mesh} places={places} />)}</>
}

export default function Plants() {
  const { all, bare } = useMemo(placements, [])
  return (
    <>
      {Object.entries(all).map(([slug, places]) => <Model key={slug} slug={slug} places={places} />)}
      <Model slug="ginkgo-tree" places={bare} grate={false} />
    </>
  )
}
