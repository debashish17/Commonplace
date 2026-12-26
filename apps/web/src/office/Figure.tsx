import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import * as THREE from 'three'
import { BODIES, CHAIRS, handsOn, type Look } from '@office/shared'
import type { Motion } from './moves'
import { TONES } from './palette'

/**
 * A person of simple shapes, in the colours they chose. Stands in where the character files are
 * missing (their licence keeps them out of the repository, see README) or did not arrive.
 */
const SKIN = '#d9b08f'
const STANDING = 0.84   // metres from the floor to the hips
const THIGH = 0.4, SHIN = STANDING - THIGH, ARM = 0.44, SHOULDER = 0.44, ON_SEAT = 0.07
const SIDES = [-1, 1]
const { clamp, lerp, smoothstep } = THREE.MathUtils

export default function Figure({ bodyId, look, motion }: { bodyId: string; look?: Look; motion: () => Motion }) {
  const hips = useRef<THREE.Group>(null)
  const thighs = useRef<(THREE.Group | null)[]>([])
  const shins = useRef<(THREE.Group | null)[]>([])
  const arms = useRef<(THREE.Group | null)[]>([])

  useFrame(({ clock }, dt) => {
    const { pose, action = '', emote = '', sitter } = motion()
    const seat = sitter?.seat ?? null, at = seat ? sitter!.at : 0, chair = seat && CHAIRS[seat.part]
    const walks = seat ? at < 1 && sitter!.speed > 0.15 : pose === 'walk'
    const stride = walks ? Math.sin(clock.elapsedTime * 7.5) * 0.5 : 0
    const ease = Math.min(1, dt * 12)
    const turn = (part: THREE.Group | null, to: number, k = ease) => { if (part) part.rotation.x += (to - part.rotation.x) * k }
    // down onto the seat, the thighs as far from level as it takes for the feet to be on the floor, or on the rail
    const down = smoothstep(at, 1.1, 1.9)
    const high = chair ? lerp(STANDING, chair.top + ON_SEAT, down) : STANDING
    const knee = chair ? Math.asin(clamp((high - SHIN - (chair.rail?.y ?? 0) * down) / THIGH, 0, 1)) - Math.PI / 2 : 0
    if (hips.current) hips.current.position.y = high
    // hands in the lap, or at the table's height
    const table = seat && chair && handsOn(chair, seat.table) ? seat.table : null
    const reach = table ? lerp(-0.9, -Math.acos(clamp((high + SHOULDER - table.top - 0.06) / ARM, 0, 1)), smoothstep(at, 2.4, 2.85)) : -0.9
    const tap = action === 'type' && at > 2.9 ? 0.03 : 0
    SIDES.forEach((side, i) => {
      turn(thighs.current[i], down ? knee * down : stride * side, down ? 1 : ease)
      turn(shins.current[i], down ? -knee * down : Math.max(0, stride * side) * 0.9, down ? 1 : ease)
      turn(arms.current[i], emote && side === 1 ? -2.7 + Math.sin(clock.elapsedTime * 9) * 0.25 : down ? reach * down + tap * Math.sin(clock.elapsedTime * 14 + i * 2) : -stride * side)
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
