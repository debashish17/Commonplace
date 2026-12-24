import { loadClients, loadRooms, useClientPick, useRecords } from '../../access/data'
import { useApp } from '../store'

/** A room channel of a client's or project's room is that client's chat (M4, Q10): link to it. */
export default function RoomRecordLink({ channel }: { channel: string }) {
  const rooms = useRecords(loadRooms).data ?? []
  const clients = useRecords(loadClients).data ?? []
  const pick = useClientPick((s) => s.pick)
  const setSection = useApp((s) => s.setSection)
  if (!channel.startsWith('room:')) return null
  const room = rooms.find((r) => r.zoneId === channel.slice(5))
  if (!room) return null
  const client = clients.find((c) => c.id === room.clientId || c.projects.some((p) => p.id === room.projectId))
  if (!client) return <span className="mut">A client's room (private)</span>
  const project = client.projects.find((p) => p.id === room.projectId)
  return (
    <button className="mini" onClick={() => { pick(client.id); setSection('clients') }}>
      {project ? `${project.name} · ${client.name}` : client.name}: open record
    </button>
  )
}
