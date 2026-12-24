import { OFFICE_CHANNEL, ROOM_ZONES, dmChannel, roomChannel, zoneDisplayName } from '@office/shared'
import { browserUserId, myCall, send, useNet } from '../../net/room'
import { useApp } from '../store'


function Unread({ channel }: { channel: string }) {
  const n = useNet((s) => s.unread[channel] ?? 0)
  return n ? <span className="count">{n}</span> : null
}

/** Home's sidebar (mockup F1): rooms with who is inside, channels, DMs and call requests. */
export default function HomeSidebar() {
  const calls = useNet((s) => s.calls)
  const access = useNet((s) => s.access)
  const players = useNet((s) => s.players)
  const selfId = useNet((s) => s.selfId)
  const requests = useNet((s) => s.requests)
  const mine = useNet((s) => myCall(s)?.id)
  const channel = useApp((s) => s.channel)
  const unread = useNet((s) => s.unread)
  const openChannel = useApp((s) => s.openChannel)
  const me = browserUserId()
  const people = Object.values(players).filter((p) => p.id !== selfId)
  const row = (c: string, label: string) => (
    <button key={c} className={`it${channel === c ? ' on' : ''}`} onClick={() => openChannel(c)}>
      <span className="it-text">{label}</span><Unread channel={c} />
    </button>
  )
  return (
    <>
      <div className="lbl">Rooms</div>
      {ROOM_ZONES.map((zone) => {
        const call = calls[`room-${zone.id}`]
        const inside = call?.members.map((id) => players[id]?.name).filter(Boolean) ?? []
        const door = access[zone.id] ?? 'knock'
        const here = mine === `room-${zone.id}`
        const action = here ? null : inside.length === 0 || door === 'open' ? 'Join' : door === 'locked' ? null : 'Knock'
        // M11: quiet rows: a dot when people are in, the door only when locked, Join on hover
        return (
          <div className={`room-row${inside.length ? ' busy' : ''}${here ? ' here' : ''}`} key={zone.id}>
            <span className={`room-dot${inside.length ? ' on' : ''}`} aria-hidden="true" />
            <div className="it-text">
              {zone.name}{door === 'locked' && <span className="mut"> · Locked</span>}
              {inside.length > 0 && <div className="mut small">{inside.join(', ')}</div>}
            </div>
            {here ? <span className="mut small">You're in</span> : action && <button className="mini reveal" onClick={() => send.joinRoom(zone.id)}>{action}</button>}
          </div>
        )
      })}
      <div className="lbl">Channels</div>
      {row(OFFICE_CHANNEL, '# office')}
      {/* M11: room channels of client and project rooms, plus any with news or open now */}
      {ROOM_ZONES.filter((zone) => zone.type === 'customer_room' || zone.type === 'project_room' || channel === roomChannel(zone.id) || (unread[roomChannel(zone.id)] ?? 0) > 0)
        .map((zone) => row(roomChannel(zone.id), `# ${zoneDisplayName(zone.id).toLowerCase().replace(/\s+/g, '-')}`))}
      <div className="lbl">Direct messages</div>
      {people.length === 0 && <div className="it muted">Nobody else is here yet</div>}
      {people.map((p) => row(dmChannel(me, p.userId), p.name))}
      <div className="lbl">Call requests</div>
      {requests.length === 0 && <div className="it muted">None</div>}
      {requests.map((r) => {
        const back = Object.values(players).find((p) => p.userId === r.fromUserId)
        return (
          <div className="room-row" key={r.fromUserId}>
            <div className="it-text">{r.fromName} <span className="mut">· {new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
            <button className="mini" disabled={!back} onClick={() => { if (back) send.call(back.id); send.dismissRequest(r.fromUserId) }}>Call back</button>
            <button className="mini ghost" aria-label={`Dismiss ${r.fromName}`} onClick={() => send.dismissRequest(r.fromUserId)}>×</button>
          </div>
        )
      })}
    </>
  )
}
