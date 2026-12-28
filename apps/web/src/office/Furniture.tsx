import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { CHAIRS, FURNITURE, type LayoutPart } from '@office/shared'
import { chairChanges, chairOut, tidyChairs } from './chairs'
import { refreshShadows } from './Lighting'
import { FIRST } from './state'

/** Every placed catalogue part, drawn instanced: one draw call per mesh of each distinct part,
 * however many times it is placed. Chairs stand where whoever sits down on them has them (chairs.ts). */

/** The light copy `pnpm models:squeeze` makes of the pipeline's .glb (2026-12-28): same look, a third of the bytes. */
const modelUrl = (id: string) => `/assets/models/office/${id}.gltf`

/** Part of the floor, in metres: x0, z0, x1, z1. */
export type Region = readonly [number, number, number, number]
export const inRegion = (within: Region | undefined, x: number, z: number): boolean =>
  !within || (x >= within[0] && x <= within[2] && z >= within[1] && z <= within[3])

/** Placements by part, for the current layout (M10: the scene remounts on a layout change), or of a part of it. */
function byPart(within?: Region) {
  const groups = new Map<string, LayoutPart[]>()
  for (const p of FURNITURE) if (inRegion(within, p.x, p.z)) groups.set(p.part, [...(groups.get(p.part) ?? []), p])
  return groups
}

const seatOf = (p: LayoutPart) => `${p.part}@${p.x.toFixed(2)},${p.z.toFixed(2)}`   // as Seat.id

function MeshInstances({ mesh, placements }: { mesh: THREE.Mesh; placements: LayoutPart[] }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const part = placements[0].part
  const drawn = useRef(-1)
  const transparent = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) => m.transparent)
  const write = useCallback(() => {
    const instanced = ref.current
    if (!instanced) return
    const place = new THREE.Matrix4()
    const turn = new THREE.Quaternion()
    const out = new THREE.Matrix4()
    const up = new THREE.Vector3(0, 1, 0)
    const one = new THREE.Vector3(1, 1, 1)
    const at = new THREE.Vector3()
    placements.forEach((p, i) => {
      const facing = (p.rotY * Math.PI) / 180, moved = chairOut(seatOf(p))
      const ahead = moved?.z ?? 0
      turn.setFromAxisAngle(up, facing + (moved?.turn ?? 0))
      place.compose(at.set(p.x + Math.sin(facing) * ahead, p.y, p.z + Math.cos(facing) * ahead), turn, one)
      instanced.setMatrixAt(i, out.multiplyMatrices(place, mesh.matrixWorld))
    })
    instanced.instanceMatrix.needsUpdate = true
  }, [mesh, placements])
  useLayoutEffect(() => {
    write()
    ref.current?.computeBoundingSphere()
  }, [write])
  useFrame(() => {
    const changes = chairChanges(part)
    if (changes === drawn.current) return
    if (drawn.current >= 0) write()
    drawn.current = changes
  })
  return (
    <instancedMesh ref={ref} args={[mesh.geometry, mesh.material, placements.length]}
      castShadow={!transparent} receiveShadow />
  )
}

function PartInstances({ id, placements }: { id: string; placements: LayoutPart[] }) {
  const { scene } = useGLTF(modelUrl(id))
  const meshes = useMemo(() => {
    scene.updateMatrixWorld(true)
    const found: THREE.Mesh[] = []
    scene.traverse((o) => { if (o instanceof THREE.Mesh) found.push(o) })
    return found
  }, [scene])
  return <>{meshes.map((m, i) => <MeshInstances key={i} mesh={m} placements={placements} />)}</>
}

const CHAIR_PARTS = Object.keys(CHAIRS).filter((id) => CHAIRS[id].moves)

/** `within`: only what stands in this part of the floor (the front page's office, entry/Hero). */
export default function Furniture({ within }: { within?: Region }) {
  const groups = useMemo(() => byPart(within), [within])
  const seen = useRef({ changes: 0, still: true })
  useFrame((_, dt) => {
    tidyChairs(Math.min(dt, 0.1))
    // the sun's shadows are drawn once: again when a chair has come to rest somewhere else (Lighting)
    const changes = CHAIR_PARTS.reduce((n, id) => n + chairChanges(id), 0)
    const still = changes === seen.current.changes
    if (still && !seen.current.still) refreshShadows()
    seen.current = { changes, still }
  }, FIRST)
  return <group>{[...groups].map(([id, placements]) => <PartInstances key={id} id={id} placements={placements} />)}</group>
}

/** Start loading every part of the office, before it is drawn. */
export function preloadFurniture(): void {
  for (const id of byPart().keys()) useGLTF.preload(modelUrl(id))
}
