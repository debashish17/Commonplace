import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import type * as THREE from 'three'
import { ADA_BODY, ADA_NAME, hipsScale } from '@office/shared'
import { openAda } from '../ada/store'
import { useGuest } from '../auth/store'
import { adaSnap } from '../net/room'
import type { Motion } from './moves'
import Person from './Person'
import { Sitter, sitters } from './seating'
import { FIRST } from './state'

const SCALE = hipsScale(ADA_BODY)

/**
 * Ada in the office (M8): the AI coworker, drawn like a person from the server's synced spot.
 * She works at her desk by the reception, takes a chair in business meetings to write the notes,
 * and goes back. Click her to talk, unless you are a guest: she works for the team.
 */
export default function Ada() {
  const root = useRef<THREE.Group>(null)
  const [sitter] = useState(() => new Sitter())
  const motion = useRef<Motion>({ pose: 'stand', speed: 0, sitter })
  const floor = useRef<{ x: number; z: number; facing: number; speed: number } | null>(null)
  const guest = useGuest()
  useEffect(() => {
    sitters.set('ada', sitter)
    return () => { sitters.delete('ada'); sitter.leave() }
  }, [sitter])
  useFrame((_, dt) => {
    const g = root.current
    if (!g || (adaSnap.x === 0 && adaSnap.z === 0)) return
    // Ease towards the synced spot (patches arrive at the tick rate); on and off a chair the sitter has the word.
    const k = floor.current && !sitter.seat ? Math.min(1, dt * 10) : 1
    const at = (floor.current ??= { x: 0, z: 0, facing: 0, speed: 0 })
    at.x += (adaSnap.x - at.x) * k
    at.z += (adaSnap.z - at.z) * k
    at.facing = adaSnap.facing
    at.speed = adaSnap.speed
    sitter.update(dt, adaSnap.seat, at, SCALE)
    g.position.set(sitter.x, 0, sitter.z)
    g.rotation.y = sitter.facing
    motion.current.pose = adaSnap.speed > 0 ? 'walk' : 'stand'
    motion.current.speed = adaSnap.speed
    motion.current.action = !sitter.seat ? '' : sitter.seat.kind === 'desk' && adaSnap.activity === 'desk' ? 'type' : 'sit'
  }, FIRST)
  return <Person ref={root} name={ADA_NAME} badge="AI" bodyId={ADA_BODY.id} motion={() => motion.current} onSelect={guest ? undefined : () => openAda()} />
}
