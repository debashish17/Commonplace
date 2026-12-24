import { canCallPerson, presenceOf, zoneAt, zoneDisplayName, type CallView, type Presence } from '@office/shared'
import { useNet, type Person } from '../net/room'

/** What others see of a person: their status, or "in a call / meeting" while they are in one. */
export function presence(p: Pick<Person, 'status' | 'callId'>, calls = useNet.getState().calls): Presence {
  const call = p.callId ? calls[p.callId] : undefined
  return presenceOf(p.status, call?.kind ?? null)
}

/** A call's title: the room's name, or the other people in it. */
export function callTitle(call: CallView, people: Record<string, Person>, selfId: string | null): string {
  if (call.place) return zoneDisplayName(call.place)
  const others = call.members.filter((id) => id !== selfId).map((id) => people[id]?.name ?? 'someone')
  if (!others.length) return 'Calling…'
  return `${call.kind === 'meeting' ? 'Meeting' : 'Call'} with ${others.join(', ')}`
}

/** Whether you may ring somebody: guests call only people inside a room open to them (Q47). */
export function useMayCall(): (sessionId: string) => boolean {
  // As text, so it changes when somebody walks into a room and not with every step.
  const callable = useNet((s) => {
    const { pass } = s
    if (!pass || pass.role !== 'guest') return null
    return Object.values(s.players).filter((p) => canCallPerson(pass, zoneAt(p.x, p.z)?.id ?? null)).map((p) => p.id).join(' ')
  })
  return (sessionId) => callable === null || callable.split(' ').includes(sessionId)
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
