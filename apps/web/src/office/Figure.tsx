import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type * as THREE from 'three'
import { BODIES, SEATED, type Look } from '@office/shared'
import type { Motion } from './Body'
import { TONES } from './palette'

/**
 * A person of simple shapes, in the colours they chose. Stands in where the character files are
 * missing (their licence keeps them out of the repository, see README) or did not arrive.
 */
const SKIN = '#d9b08f'
const STANDING = 0.84, SITTING = 0.5   // metres from the floor to the hips
const SIDES = [-1, 1]

export default function Figure({ bodyId, look, motion }: { bodyId: string; look?: Look; motion: () => Motion }) {
  const hips = useRef<THREE.Group>(null)
  const thighs = useRef<(THREE.Group | null)[]>([])
  const shins = useRef<(THREE.Group | null)[]>([])
  const arms = useRef<(THREE.Group | null)[]>([])

  useFrame(({ clock }, dt) => {
    const { pose, action = '', emote = '' } = motion()
    const seated = SEATED.has(action), jog = pose === 'jog'
    const stride = pose === 'walk' || jog ? Math.sin(clock.elapsedTime * (jog ? 11 : 7.5)) * (jog ? 0.8 : 0.5) : 0
    const ease = Math.min(1, dt * 12)
    const turn = (part: THREE.Group | null, to: number) => { if (part) part.rotation.x += (to - part.rotation.x) * ease }
    if (hips.current) hips.current.position.y += ((seated ? SITTING : STANDING) - hips.current.position.y) * ease
    SIDES.forEach((side, i) => {
      turn(thighs.current[i], seated ? -Math.PI / 2 : stride * side)
      turn(shins.current[i], seated ? Math.PI / 2 : Math.max(0, stride * side) * 0.9)
      turn(arms.current[i], emote && side === 1 ? -2.7 + Math.sin(clock.elapsedTime * 9) * 0.25 : seated ? -0.9 : -stride * side)
    })
  })

  const cloth = (colour: string) => <meshStandardMaterial color={colour} roughness={0.8} />
  const nth = BODIES.findIndex((b) => b.id === (look?.body ?? bodyId))
  const top = look?.top ?? TONES[Math.max(0, nth) % TONES.length], bottom = look?.bottom ?? '#4a4f57', shoes = look?.shoes ?? '#2e2e30'
  return (
    <group ref={hips} position={[0, STANDING, 0]}>
      {SIDES.map((side, i) => (
        <group key={side} ref={(g) => { thighs.current[i] = g }} position={[side * 0.09, 0, 0]}>
          <mesh position={[0, -0.19, 0]}><capsuleGeometry args={[0.078, 0.26, 4, 12]} />{cloth(bottom)}</mesh>
          <group ref={(g) => { shins.current[i] = g }} position={[0, -0.4, 0]}>
            <mesh position={[0, -0.17, 0]}><capsuleGeometry args={[0.062, 0.26, 4, 12]} />{cloth(bottom)}</mesh>
            <mesh position={[0, -0.39, 0.045]} scale={[1, 0.65, 1.8]}><sphereGeometry args={[0.07, 14, 10]} />{cloth(shoes)}</mesh>
          </group>
        </group>
      ))}
      <mesh position={[0, 0.27, 0]} scale={[1, 1, 0.68]}><capsuleGeometry args={[0.18, 0.26, 6, 18]} />{cloth(top)}</mesh>
      {SIDES.map((side, i) => (
        <group key={side} ref={(g) => { arms.current[i] = g }} position={[side * 0.225, 0.44, 0]} rotation-z={side * 0.09}>
          <mesh position={[0, -0.2, 0]}><capsuleGeometry args={[0.05, 0.34, 4, 12]} />{cloth(top)}</mesh>
          <mesh position={[0, -0.44, 0]}><sphereGeometry args={[0.052, 12, 10]} />{cloth(SKIN)}</mesh>
        </group>
      ))}
      <mesh position={[0, 0.72, 0]}><sphereGeometry args={[0.125, 20, 16]} />{cloth(SKIN)}</mesh>
      <mesh position={[0, 0.735, -0.012]} rotation-x={-0.35}><sphereGeometry args={[0.134, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52]} />{cloth(look?.hair ?? '#3b2d25')}</mesh>
    </group>
  )
}
