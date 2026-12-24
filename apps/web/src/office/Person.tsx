import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Suspense, forwardRef, useEffect, useRef } from 'react'
import * as THREE from 'three'
import Video from '../calls/Video'
import type { Look } from '@office/shared'
import Body, { type Motion } from './Body'
import { bodiesLoading } from './loading'

/**
 * A person in the office: their body (a baked Mixamo character, roadmap M2) with a name pill,
 * and in a 1:1 call a video bubble above it while their camera is on (Q8). Until the body has
 * loaded, a soft ring pulses where they stand (M11: no capsules), and the loading screen waits for
 * the people already in the office. Clicking the person selects them.
 */
const TONES = ['#c8894a', '#6f8fa8', '#7c9a6e', '#b07a8c', '#8a7fb0', '#c9a14a', '#5f9e98']

export function toneFor(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]
}

type Props = {
  name: string
  bodyId: string
  /** M9: their chosen body, colours and accessory (bodyId is used when absent). */
  look?: Look
  /** Read every frame: the person's pose and ground speed. */
  motion: () => Motion
  me?: boolean
  onSelect?: () => void
  /** Camera track for the bubble above the head, when shown. */
  video?: MediaStreamTrack
  talking?: boolean
  /** Guests (M3) wear a badge on their name pill. */
  guest?: boolean
  /** Another badge on the pill (M8: "AI" for Ada). */
  badge?: string
}

export function StandIn({ name }: { name: string }) {
  return (
    <mesh castShadow position={[0, 0.62, 0]}>
      <capsuleGeometry args={[0.2, 0.72, 6, 16]} />
      <meshStandardMaterial color={toneFor(name)} roughness={0.7} />
    </mesh>
  )
}

/** While a body loads: a pulsing ring on the floor in the person's colour; counted as loading. */
function Arriving({ name }: { name: string }) {
  const ring = useRef<THREE.Mesh>(null)
  useEffect(() => {
    bodiesLoading.add()
    return () => bodiesLoading.done()
  }, [])
  useFrame(({ clock }) => {
    const m = ring.current
    if (!m) return
    const t = (clock.elapsedTime * 0.8) % 1
    m.scale.setScalar(0.6 + t * 0.6)
    ;(m.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t)
  })
  return (
    <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.02, 0]}>
      <ringGeometry args={[0.28, 0.36, 40]} />
      <meshBasicMaterial color={toneFor(name)} transparent depthWrite={false} />
    </mesh>
  )
}

const Person = forwardRef<THREE.Group, Props>(function Person({ name, bodyId, look, motion, me, onSelect, video, talking, guest, badge }, ref) {
  return (
    <group ref={ref}>
      <Suspense fallback={<Arriving name={name} />}>
        <Body bodyId={bodyId} look={look} motion={motion} />
      </Suspense>
      {onSelect && (
        // an unseen column to click (raycasts ignore `visible`; skinned meshes are not picked where they are drawn)
        <mesh position={[0, 0.9, 0]} visible={false}
          onPointerDown={(e) => { e.stopPropagation(); onSelect() }}
          onPointerOver={() => { document.body.style.cursor = 'pointer' }}
          onPointerOut={() => { document.body.style.cursor = '' }}>
          <cylinderGeometry args={[0.28, 0.28, 1.8, 10]} />
          <meshBasicMaterial />
        </mesh>
      )}
      <Html position={[0, 2.0, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="head-stack">
          {video && <Video track={video} mirror={me} className="video-bubble" />}
          <div className={`name-pill${me ? ' me' : ''}${talking ? ' talking' : ''}`}>{name}{guest && <span className="pill-guest">Guest</span>}{badge && <span className="pill-ai">{badge}</span>}</div>
        </div>
      </Html>
    </group>
  )
})

export default Person
