import { presenceOf, zoneDisplayName, type CallView, type PlayerView, type Presence } from '@office/shared'
import { useNet } from '../net/room'

/** What others see of a person: their status, or "in a call / meeting" while they are in one. */
export function presence(p: PlayerView, calls = useNet.getState().calls): Presence {
  const call = p.callId ? calls[p.callId] : undefined
  return presenceOf(p.status, call?.kind ?? null)
}

/** A call's title: the room's name, or the other people in it. */
export function callTitle(call: CallView, players: Record<string, PlayerView>, selfId: string | null): string {
  if (call.place) return zoneDisplayName(call.place)
  const others = call.members.filter((id) => id !== selfId).map((id) => players[id]?.name ?? 'someone')
  if (!others.length) return 'Calling…'
  return `${call.kind === 'meeting' ? 'Meeting' : 'Call'} with ${others.join(', ')}`
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
