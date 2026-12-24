import { OFFICE_CHANNEL, dmPeer, zoneDisplayName } from '@office/shared'
import type { PlayerView } from '@office/shared'
import { browserUserId, useNet } from '../../net/room'

/** A channel's name for people: #office, #acme-room, or the other person's name. */
export function channelLabel(channel: string, players: Record<string, PlayerView> = useNet.getState().players): string {
  if (channel === OFFICE_CHANNEL) return '# office'
  if (channel.startsWith('room:')) return `# ${zoneDisplayName(channel.slice(5)).toLowerCase().replace(/\s+/g, '-')}`
  const peer = dmPeer(channel, browserUserId())
  const person = Object.values(players).find((p) => p.userId === peer)
  return person?.name ?? 'Direct message'
}
