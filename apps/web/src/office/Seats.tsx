import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { seats } from '@office/shared'
import { goSit } from './Me'

/**
 * Chairs you can click to sit in (M9): one invisible box per seat, in a single instanced mesh
 * (raycasts ignore visibility), and a ring on the floor under the chair the pointer is on.
 */
export default function Seats() {
  const all = useMemo(() => seats(), [])
  const ref = useRef<THREE.InstancedMesh>(null)
  const [hover, setHover] = useState<number | null>(null)
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const o = new THREE.Object3D()
    all.forEach((s, i) => {
      o.position.set(s.x, 0.5, s.z)
      o.rotation.y = s.facing
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
    })
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [all])
  const seat = hover === null ? null : all[hover]
  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, all.length]} visible={false}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.instanceId === undefined) return
          e.stopPropagation()
          goSit(all[e.instanceId])
        }}
        onPointerMove={(e) => { if (e.instanceId !== undefined && e.instanceId !== hover) { setHover(e.instanceId); document.body.style.cursor = 'pointer' } }}
        onPointerOut={() => { setHover(null); document.body.style.cursor = '' }}>
        <boxGeometry args={[0.6, 1, 0.6]} />
        <meshBasicMaterial />
      </instancedMesh>
      {seat && (
        <mesh position={[seat.x, 0.02, seat.z]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
          <ringGeometry args={[0.36, 0.44, 32]} />
          <meshBasicMaterial color="#e0a458" transparent opacity={0.85} depthWrite={false} />
        </mesh>
      )}
    </>
  )
}
