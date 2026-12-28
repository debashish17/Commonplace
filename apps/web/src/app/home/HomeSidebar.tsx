import { useState } from 'react'
import { OFFICE_CHANNEL, ROOM_ZONES, roomChannel } from '@office/shared'
import { loadPeople, useRecords } from '../../access/data'
import { browserUserId, myCall, othersHere, roomName, send, useNet } from '../../net/room'
import { useApp } from '../store'
import { channelLabel, dmEntries, openTo, useMayEnter } from './channels'
import Pal from '../../pals/Pal'

const DMS_SHOWN = 8

function Unread({ channel }: { channel: string }) {
  const n = useNet((s) => s.unread[channel] ?? 0)
  return n ? <span className="count">{n}</span> : null
}

function Row({ channel, label, on, away }: { channel: string; label: string; on: boolean; away?: boolean }) {
  const openChannel = useApp((s) => s.openChannel)
  return (
    <button className={`it${on ? ' on' : ''}${away ? ' away' : ''}`} onClick={() => openChannel(channel)}>
      <span className="it-text">{label}</span><Unread channel={channel} />
    </button>
  )
}

/** The rooms you may enter, with who is inside; a private client's room shows as closed (Q48). */
function Rooms({ guest }: { guest: boolean }) {
  const calls = useNet((s) => s.calls)
  const access = useNet((s) => s.access)
  const people = useNet((s) => s.people)
  const mine = useNet((s) => myCall(s)?.id)
  const mayEnter = useMayEnter()
  const zones = ROOM_ZONES.filter((z) => !guest || mayEnter(z.id))
  return (
    <>
      <div className="lbl">Rooms</div>
      {zones.length === 0 && <div className="it muted">No room is open to you yet</div>}
      {zones.map((zone) => {
        const inside = calls[`room-${zone.id}`]?.members.map((id) => people[id]?.name).filter(Boolean) ?? []
        const door = access[zone.id] ?? 'knock'
        const here = mine === `room-${zone.id}`
        const closed = !mayEnter(zone.id) ? 'Private' : door === 'locked' && !here ? 'Locked' : null
        const action = here || !mayEnter(zone.id) ? null : inside.length === 0 || door === 'open' ? 'Join' : door === 'locked' ? null : 'Knock'
        // M11: quiet rows: a dot when people are in, the door only when closed, Join on hover
        return (
          <div className={`room-row${inside.length ? ' busy' : ''}${here ? ' here' : ''}`} key={zone.id}>
            <span className={`room-dot${inside.length ? ' on' : ''}`} aria-hidden="true" />
            <div className="it-text">
              {roomName(zone.id)}{closed && <span className="mut"> · {closed}</span>}
              {inside.length > 0 && <div className="mut small">{inside.join(', ')}</div>}
            </div>
            {here ? <span className="mut small">You're in</span> : action && <button className="mini reveal" onClick={() => send.joinRoom(zone.id)}>{action}</button>}
          </div>
        )
      })}
    </>
  )
}

/** Everyone you can write to; people who are away read it when they are back. */
function DirectMessages({ channel, guest }: { channel: string | null; guest: boolean }) {
  const people = useNet((s) => s.people)
  const selfId = useNet((s) => s.selfId)
  const unread = useNet((s) => s.unread)
  const chat = useNet((s) => s.chat)
  const team = useRecords(loadPeople).data ?? []
  const [all, setAll] = useState(false)
  const known = [...Object.keys(unread), ...Object.keys(chat), channel ?? ''].filter((c) => c.startsWith('dm:'))
  const list = dmEntries({ me: browserUserId(), guest, here: othersHere({ people, selfId }), team, known })
  const shown = all ? list : list.filter((e, i) => i < DMS_SHOWN || e.channel === channel || (unread[e.channel] ?? 0) > 0)
  return (
    <>
      <div className="lbl">Direct messages</div>
      {list.length === 0 && <div className="it muted pal-line"><Pal size={16} play="nap" />Nobody else is here yet</div>}
      {shown.map((e) => <Row key={e.userId} channel={e.channel} label={e.name} on={channel === e.channel} away={!e.here} />)}
      {list.length > shown.length && <button className="it muted" onClick={() => setAll(true)}>Show all {list.length}</button>}
    </>
  )
}

/** Home's sidebar (mockup F1): rooms with who is inside, channels, DMs and call requests. */
export default function HomeSidebar() {
  const people = useNet((s) => s.people)
  const requests = useNet((s) => s.requests)
  const pass = useNet((s) => s.pass)
  const unread = useNet((s) => s.unread)
  const mayEnter = useMayEnter()
  const guest = pass?.role === 'guest'
  const channel = openTo(useApp((s) => s.channel), pass, browserUserId())
  const noNames = () => undefined
  return (
    <>
      <Rooms guest={guest} />
      <div className="lbl">Channels</div>
      {!guest && <Row channel={OFFICE_CHANNEL} label="# office" on={channel === OFFICE_CHANNEL} />}
      {/* M11: room channels of client and project rooms, plus any with news or open now */}
      {ROOM_ZONES.filter((z) => mayEnter(z.id) && (guest || z.type === 'customer_room' || z.type === 'project_room' || channel === roomChannel(z.id) || (unread[roomChannel(z.id)] ?? 0) > 0))
        .map((z) => <Row key={z.id} channel={roomChannel(z.id)} label={channelLabel(roomChannel(z.id), noNames)} on={channel === roomChannel(z.id)} />)}
      <DirectMessages channel={channel} guest={guest} />
      {requests.length > 0 && <div className="lbl">Call requests</div>}
      {requests.map((r) => {
        const back = Object.values(people).find((p) => p.userId === r.fromUserId)
        return (
          <div className="room-row" key={r.fromUserId}>
            <div className="it-text">{r.fromName} <span className="mut">· {new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
            <button className="mini" disabled={!back} title={back ? undefined : `${r.fromName} is not here`} onClick={() => { if (back) send.call(back.id); send.dismissRequest(r.fromUserId) }}>Call back</button>
            <button className="mini ghost" aria-label={`Dismiss ${r.fromName}`} onClick={() => send.dismissRequest(r.fromUserId)}>×</button>
          </div>
        )
      })}
    </>
  )
}
