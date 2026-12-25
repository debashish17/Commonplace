import { useEffect } from 'react'
import { seats, zoneAt } from '@office/shared'
import { useMedia } from '../calls/media'
import { myCall, useNet } from '../net/room'
import { goSit } from '../office/Me'
import { avatar } from '../office/state'

/** The scripted meeting is held at a table: joining it takes your character there, to a free chair. */
export function useWalkIn(): void {
  const quiet = useMedia((s) => s.state === 'quiet')
  const place = useNet((s) => myCall(s)?.place)
  useEffect(() => {
    if (!quiet || !place || zoneAt(avatar.x, avatar.z)?.id === place) return
    const taken = new Set(Object.values(useNet.getState().players).map((p) => p.seat))
    const away = (s: { x: number; z: number }) => Math.hypot(s.x - avatar.x, s.z - avatar.z)
    const [chair] = seats().filter((s) => s.kind === 'chair' && !taken.has(s.id) && zoneAt(s.x, s.z)?.id === place).sort((a, b) => away(a) - away(b))
    if (chair) goSit(chair)
  }, [quiet, place])
}
