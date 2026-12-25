import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type * as THREE from 'three'
import { ADA_BODY, ADA_NAME } from '@office/shared'
import { openAda } from '../ada/store'
import { useGuest } from '../auth/store'
import { adaSnap } from '../net/room'
import type { Motion } from './Body'
import Person from './Person'
import { turnToward } from './turn'

/**
 * Ada in the office (M8): the AI coworker, drawn like a person from the server's synced spot.
 * She waits at her desk by the reception, walks into business meetings in rooms to take notes,
 * and walks back. Click her to talk, unless you are a guest: she works for the team.
 */
export default function Ada() {
  const root = useRef<THREE.Group>(null)
  const motion = useRef<Motion>({ pose: 'stand', speed: 0 })
  const placed = useRef(false)
  const guest = useGuest()
  useFrame((_, dt) => {
    const g = root.current
    if (!g || (adaSnap.x === 0 && adaSnap.z === 0)) return
    if (!placed.current) {
      g.position.set(adaSnap.x, 0, adaSnap.z)
      placed.current = true
    }
    // Ease towards the synced spot (patches arrive at the tick rate).
    const k = Math.min(1, dt * 10)
    g.position.x += (adaSnap.x - g.position.x) * k
    g.position.z += (adaSnap.z - g.position.z) * k
    g.rotation.y = turnToward(g.rotation.y, adaSnap.facing, dt)
    motion.current.pose = adaSnap.speed > 0 ? 'walk' : 'stand'
    motion.current.speed = adaSnap.speed
  })
  return <Person ref={root} name={ADA_NAME} badge="AI" bodyId={ADA_BODY.id} motion={() => motion.current} onSelect={guest ? undefined : () => openAda()} />
}
