import { useMemo } from 'react'
import { readLook, type Look, type PlayerView } from '@office/shared'
import { browserUserId, useNet } from '../net/room'

type Looks = Pick<PlayerView, 'id' | 'userId' | 'look'>

/** How somebody looks: as they chose, or else by who they are (not by this visit's `id`), so they stay the same person. */
export const lookOf = (p: Looks): Look => readLook(p.look, p.userId)

/** The look of somebody in the office, by session id; before you are in, your own. */
export function useLook(id: string | null): Look {
  const look = useNet((s) => (id ? s.players[id]?.look : undefined)) ?? ''
  const userId = useNet((s) => (id ? s.players[id]?.userId : undefined)) ?? browserUserId()
  return useMemo(() => readLook(look, userId), [look, userId])
}
