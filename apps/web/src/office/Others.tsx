import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import type * as THREE from 'three'
import { BODIES, hipsScale } from '@office/shared'
import { useMedia } from '../calls/media'
import { buffers, myCall, useNet } from '../net/room'
import { useApp } from '../app/store'
import { useLook } from './look'
import type { Motion } from './moves'
import Person from './Person'
import { Sitter, sitters } from './seating'
import { FIRST, doing } from './state'

/** One remote person, drawn from their snapshot buffer `INTERP_DELAY_MS` behind. */
function Other({ id, name }: { id: string; name: string }) {
  const root = useRef<THREE.Group>(null)
  const select = useApp((s) => s.selectPerson)
  const video = useMedia((s) => s.videos[id])
  const talking = useMedia((s) => s.speaking.includes(id))
  const bubble = useNet((s) => myCall(s)?.kind === 'call')
  const guest = useNet((s) => s.players[id]?.role === 'guest')
  const look = useLook(id)
  const scale = useMemo(() => hipsScale(BODIES.find((b) => b.id === look.body) ?? BODIES[0]), [look.body])
  const [sitter] = useState(() => new Sitter())
  const motion = useRef<Motion>({ pose: 'stand', speed: 0, sitter })
  useEffect(() => {
    sitters.set(id, sitter)
    return () => { sitters.delete(id); sitter.leave() }
  }, [id, sitter])
  useFrame((_, dt) => {
    const s = buffers.get(id)?.buf.sample(performance.now())
    if (!s || !root.current) return
    motion.current.pose = s.pose
    motion.current.speed = s.speed
    const p = useNet.getState().players[id]
    motion.current.action = doing(p)
    motion.current.emote = p?.emote ?? ''
    motion.current.talking = useMedia.getState().speaking.includes(id)
    sitter.update(dt, p?.seat ?? '', s, scale)
    root.current.position.set(sitter.x, 0, sitter.z)
    root.current.rotation.y = sitter.facing
  }, FIRST)
  return <Person ref={root} name={name} bodyId={look.body} look={look} motion={() => motion.current}
    onSelect={() => select({ id, name })} video={bubble ? video : undefined} talking={talking} guest={guest} />
}

export default function Others() {
  // Re-render only when someone arrives, leaves or is renamed, not on every patch.
  const roster = useNet((s) =>
    Object.values(s.players)
      .filter((p) => p.id !== s.selfId)
      .map((p) => `${p.id}\u0000${p.name}`)
      .join('\n'),
  )
  return (
    <>
      {roster
        .split('\n')
        .filter(Boolean)
        .map((row) => {
          const [id, name] = row.split('\u0000')
          return <Other key={id} id={id} name={name} />
        })}
    </>
  )
}
