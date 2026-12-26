import { useClientPick, useRoomRecord } from '../../access/data'
import { useApp } from '../store'

/** A room channel of a client's or project's room is that client's chat (M4, Q10): link to it. */
export default function RoomRecordLink({ channel }: { channel: string }) {
  const record = useRoomRecord(channel.startsWith('room:') ? channel.slice(5) : null)
  const pick = useClientPick((s) => s.pick)
  const setSection = useApp((s) => s.setSection)
  if (!record) return null
  const { client, project } = record
  if (!client) return <span className="mut">A client's room (private)</span>
  return (
    <button className="mini" onClick={() => { pick(client.id); setSection('clients') }}>
      {project ? `${project.name} · ${client.name}` : client.name}: open record
    </button>
  )
}
