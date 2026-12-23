import { Html } from '@react-three/drei'
import { forwardRef } from 'react'
import type * as THREE from 'three'
import Video from '../calls/Video'

/**
 * The stand-in person until the character trial (roadmap M2): a soft capsule body and a head,
 * with a name pill, and in a 1:1 call a video bubble above it while their camera is on (Q8).
 * Colours are picked from the name so people tell each other apart.
 */
const TONES = ['#c8894a', '#6f8fa8', '#7c9a6e', '#b07a8c', '#8a7fb0', '#c9a14a', '#5f9e98']

export function toneFor(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]
}

type Props = {
  name: string
  me?: boolean
  onSelect?: () => void
  /** Camera track for the bubble above the head, when shown. */
  video?: MediaStreamTrack
  talking?: boolean
}

const Capsule = forwardRef<THREE.Group, Props>(function Capsule({ name, me, onSelect, video, talking }, ref) {
  const tone = toneFor(name)
  return (
    <group ref={ref}>
      <mesh castShadow position={[0, 0.62, 0]}
        onPointerDown={onSelect ? (e) => { e.stopPropagation(); onSelect() } : undefined}
        onPointerOver={onSelect ? () => { document.body.style.cursor = 'pointer' } : undefined}
        onPointerOut={onSelect ? () => { document.body.style.cursor = '' } : undefined}>
        <capsuleGeometry args={[0.2, 0.72, 6, 16]} />
        <meshStandardMaterial color={tone} roughness={0.7} />
      </mesh>
      <mesh castShadow position={[0, 1.36, 0]}>
        <sphereGeometry args={[0.15, 20, 16]} />
        <meshStandardMaterial color="#e8d6c4" roughness={0.8} />
      </mesh>
      {/* a nose so facing reads */}
      <mesh position={[0, 1.36, 0.14]}>
        <sphereGeometry args={[0.035, 10, 8]} />
        <meshStandardMaterial color="#d4bca6" roughness={0.8} />
      </mesh>
      <Html position={[0, 1.78, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="head-stack">
          {video && <Video track={video} mirror={me} className="video-bubble" />}
          <div className={`name-pill${me ? ' me' : ''}${talking ? ' talking' : ''}`}>{name}</div>
        </div>
      </Html>
    </group>
  )
})

export default Capsule
