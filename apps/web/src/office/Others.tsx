import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type * as THREE from 'three'
import { useMedia } from '../calls/media'
import { buffers, myCall, useNet } from '../net/room'
import { useApp } from '../app/store'
import { bodyFor, readLook, seatLift } from '@office/shared'
import type { Motion } from './Body'
import Person from './Person'
import { turnToward } from './turn'

/** One remote person, drawn from their snapshot buffer `INTERP_DELAY_MS` behind. */
function Other({ id, name }: { id: string; name: string }) {
  const root = useRef<THREE.Group>(null)
  const select = useApp((s) => s.selectPerson)
  const video = useMedia((s) => s.videos[id])
  const talking = useMedia((s) => s.speaking.includes(id))
  const bubble = useNet((s) => myCall(s)?.kind === 'call')
  const guest = useNet((s) => s.players[id]?.role === 'guest')
  const lookText = useNet((s) => s.players[id]?.look ?? '')
  const look = useMemo(() => readLook(lookText, id), [lookText, id])
  const motion = useRef<Motion>({ pose: 'stand', speed: 0 })
  useFrame((_, dt) => {
    const s = buffers.get(id)?.buf.sample(performance.now())
    if (!s || !root.current) return
    motion.current.pose = s.pose
    motion.current.speed = s.speed
    const p = useNet.getState().players[id]
    motion.current.action = p?.action ?? ''
    motion.current.emote = p?.emote ?? ''
    motion.current.talking = useMedia.getState().speaking.includes(id)
    root.current.position.set(s.x, p?.seat && (p.action === 'sit' || p.action === 'type') ? seatLift(p.seat) : 0, s.z)   // M11: stools sit higher
    root.current.rotation.y = motion.current.action === 'sit' || motion.current.action === 'type' ? s.facing : turnToward(root.current.rotation.y, s.facing, dt)
  })
  return <Person ref={root} name={name} bodyId={bodyFor(id).id} look={look} motion={() => motion.current}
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
