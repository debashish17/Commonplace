import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import type * as THREE from 'three'
import { BODIES, hipsScale } from '@office/shared'
import { extrasSnap } from '../net/room'
import { useNet } from '../net/state'
import type { Motion } from './moves'
import Person from './Person'
import { Sitter, sitters } from './seating'
import { FIRST } from './state'

/**
 * The demo office's colleagues (server: room/extras.ts), drawn like Ada from their synced spots.
 * They are nobody: a "Demo" badge on the name, and nothing happens when you click them. A team's
 * own office has none.
 */
function Colleague({ id, name, body }: { id: string; name: string; body: string }) {
  const root = useRef<THREE.Group>(null)
  const [sitter] = useState(() => new Sitter())
  const motion = useRef<Motion>({ pose: 'stand', speed: 0, sitter })
  const floor = useRef<{ x: number; z: number; facing: number; speed: number } | null>(null)
  const scale = hipsScale(BODIES.find((b) => b.id === body) ?? BODIES[0])
  useEffect(() => {
    sitters.set(id, sitter)
    return () => { sitters.delete(id); sitter.leave() }
  }, [id, sitter])
  useFrame((_, dt) => {
    const g = root.current, snap = extrasSnap.get(id)
    if (!g || !snap) return
    // ease towards the synced spot; on and off a chair the sitter has the word
    const k = floor.current && !sitter.seat ? Math.min(1, dt * 10) : 1
    const at = (floor.current ??= { x: snap.x, z: snap.z, facing: 0, speed: 0 })
    at.x += (snap.x - at.x) * k
    at.z += (snap.z - at.z) * k
    at.facing = snap.facing
    at.speed = snap.speed
    sitter.update(dt, snap.seat, at, scale)
    g.position.set(sitter.x, 0, sitter.z)
    g.rotation.y = sitter.facing
    motion.current.pose = snap.speed > 0 ? 'walk' : 'stand'
    motion.current.speed = snap.speed
    motion.current.action = !sitter.seat ? '' : sitter.seat.kind === 'desk' && snap.activity === 'desk' ? 'type' : 'sit'
  }, FIRST)
  return <Person ref={root} name={name} badge="Demo" bodyId={body} motion={() => motion.current} />
}

export default function Extras() {
  const extras = useNet((s) => s.extras)
  return <>{extras.map((e) => <Colleague key={e.id} {...e} />)}</>
}
