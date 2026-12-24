import { OFFICE_CHANNEL, ROOM_ZONES, canEnterRoom, canUseChannel, dmChannel, dmPeer, roomChannel, zoneDisplayName, type RoomPass } from '@office/shared'
import { loadPeople, useRecords } from '../../access/data'
import { browserUserId, useNet, type Person } from '../../net/room'

type NameOf = (userId: string) => string | undefined

/** People's names by user id: whoever is here, and everyone else in this office. */
export function useNames(): NameOf {
  const people = useNet((s) => s.people)
  const team = useRecords(loadPeople).data
  return (userId) => Object.values(people).find((p) => p.userId === userId)?.name ?? team?.find((p) => p.id === userId)?.name
}

const slug = (name: string) => `# ${name.toLowerCase().replace(/\s+/g, '-')}`

/** A channel's name for people: # office, # acme-room, or the other person's name. */
export function channelLabel(channel: string, nameOf: NameOf): string {
  if (channel === OFFICE_CHANNEL) return '# office'
  if (channel.startsWith('room:')) return slug(zoneDisplayName(channel.slice(5)))
  return nameOf(dmPeer(channel, browserUserId()) ?? '') ?? 'Direct message'
}

/** Whether you may enter a room; until the office has said, assume you may (it decides anyway). */
export function useMayEnter(): (zoneId: string) => boolean {
  const pass = useNet((s) => s.pass)
  return (zoneId) => !pass || canEnterRoom(pass, zoneId)
}

/** The channel to show: the one asked for if it is open to you, else the first that is, else none. */
export function openTo(channel: string, pass: RoomPass | null, userId: string): string | null {
  if (!pass) return channel
  const usable = (c: string) => canUseChannel(c, { ...pass, userId })
  return usable(channel) ? channel : [OFFICE_CHANNEL, ...ROOM_ZONES.map((z) => roomChannel(z.id))].find(usable) ?? null
}

export type DmEntry = { userId: string; name: string; here: boolean; channel: string }

/**
 * Who to write to: whoever is here first, then the rest of the team, who read it when they are
 * back. Guests see the people here and those they already write with.
 */
export function dmEntries(who: { me: string; guest: boolean; here: readonly Person[]; team: readonly { id: string; name: string }[]; known: readonly string[] }): DmEntry[] {
  const out = new Map<string, DmEntry>()
  const add = (userId: string, name: string, here: boolean) => {
    if (userId !== who.me && !out.has(userId)) out.set(userId, { userId, name, here, channel: dmChannel(who.me, userId) })
  }
  for (const p of who.here) add(p.userId, p.name, true)
  const writing = new Set(who.known.map((c) => dmPeer(c, who.me)))
  for (const p of who.team) if (!who.guest || writing.has(p.id)) add(p.id, p.name, false)
  return [...out.values()].sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name))
}
