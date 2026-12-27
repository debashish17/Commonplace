import { openAsk } from '../ask/store'
import { useGuest } from '../auth/store'
import { PRESENCE_LABEL, dmChannel, isRoomZone, isScripted, ringDecision } from '@office/shared'
import CallControls from '../calls/CallControls'
import ActionBar from '../office/ActionBar'
import CallIcon from '../calls/CallIcon'
import { enterFull } from '../calls/fullScreen'
import MeetingGrid, { useFaces } from '../calls/MeetingGrid'
import { presence, useMayCall } from '../calls/people'
import { useWalkIn } from '../demo/useWalkIn'
import { useOfficeUi } from '../office/state'
import { browserUserId, myCall, roomName, send, useNet } from '../net/room'
import { useMayEnter } from './home/channels'
import { useApp } from './store'

const RING_LABEL = { ring: 'Call', request: 'Request a call', message_only: 'Message only (do not disturb)' } as const

/** The menu of a clicked person (Q52: click, not proximity popups). */
function PersonMenu() {
  const selected = useApp((s) => s.selected)
  const select = useApp((s) => s.selectPerson)
  const openChannel = useApp((s) => s.openChannel)
  const person = useNet((s) => (selected ? s.people[selected.id] : undefined))
  const calls = useNet((s) => s.calls)
  const mine = useNet((s) => myCall(s))
  const mayCall = useMayCall()
  if (!selected) return null
  if (!person) {
    return (
      <div className="person-menu" role="dialog" aria-label={selected.name}>
        <div className="person-head"><b>{selected.name}</b><button aria-label="Close" onClick={() => select(null)}>×</button></div>
        <span className="mut">Left the office</span>
      </div>
    )
  }
  const state = presence(person, calls)
  const decision = ringDecision(state)
  const together = mine && mine.members.includes(person.id)
  return (
    <div className="person-menu" role="dialog" aria-label={person.name}>
      <div className="person-head"><b>{person.name}</b><button aria-label="Close" onClick={() => select(null)}>×</button></div>
      <span className="mut">{PRESENCE_LABEL[state]}{isScripted(person.id) && ' · scripted for this demo'}</span>
      {!together && decision !== 'message_only' && mayCall(person.id) && (
        <button onClick={() => { send.call(person.id); select(null) }}>
          {mine ? (decision === 'ring' ? 'Add to this call' : RING_LABEL[decision]) : RING_LABEL[decision]}
        </button>
      )}
      {decision === 'message_only' && !isScripted(person.id) && <span className="mut">{RING_LABEL.message_only}</span>}
      <button onClick={() => openChannel(dmChannel(browserUserId(), person.userId))}>Message</button>
    </div>
  )
}

/** Standing in a room you are not talking in: join it, knock, or see that it is locked (Q9). */
function RoomDoor() {
  const zone = useOfficeUi((s) => s.zone)
  const zoneId = zone && isRoomZone(zone.id) ? zone.id : null
  const call = useNet((s) => (zoneId ? s.calls[`room-${zoneId}`] : undefined))
  const access = useNet((s) => (zoneId ? s.access[zoneId] : undefined))
  const inIt = useNet((s) => myCall(s)?.id === `room-${zoneId}`)
  const mayEnter = useMayEnter()
  if (!zoneId || inIt) return null
  if (!mayEnter(zoneId)) return <div className="bubble door-bubble closed"><span className="mut">{roomName(zoneId)}: private to its team</span></div>
  const people = call?.members.length ?? 0
  const label = people === 0 || access === 'open' ? `Join ${roomName(zoneId)}` : access === 'locked' ? 'Locked' : 'Knock'
  return (
    <div className="bubble door-bubble">
      <span className="mut">{people ? `${people} in its call` : 'Nobody in its call yet'}</span>
      <button className="btn-dark small" disabled={label === 'Locked' && people > 0} onClick={() => send.joinRoom(zoneId)}>{label}</button>
    </div>
  )
}

/**
 * Office mode's bubbles over the full-screen 3D view (Q52): where you are, who is here, a
 * messages bubble that jumps to Workspace, the call pill, the meeting grid, the AI bar, and the
 * menu of a clicked person.
 */
export default function OfficeOverlay() {
  const zone = useOfficeUi((s) => s.zone)
  useNet((s) => s.pass?.roomNames) // the room you stand in may be given to another client
  const count = useNet((s) => Object.keys(s.people).length)
  const unread = useNet((s) => Object.values(s.unread).reduce((a, b) => a + b, 0))
  const faces = useFaces()
  useWalkIn()
  const setSection = useApp((s) => s.setSection)
  const openChannel = useApp((s) => s.openChannel)
  const guest = useGuest()
  return (
    <div className="overlay">
      <div className="bubble where">{zone ? roomName(zone.id) : 'Office floor'}</div>
      <div className="call-pill-slot"><CallControls variant="pill" /></div>
      <div className="bubbles-right">
        <button className="bubble" onClick={() => setSection('home')} title="Signed in now; see them in Home">{count || 1} of the team here</button>
        <button className="bubble has-badge" onClick={() => openChannel('office')}>Messages{unread > 0 && <span className="corner-badge">{unread > 99 ? '99+' : unread}</span>}</button>
      </div>
      <PersonMenu />
      {faces === 'shown' && (
        <aside className="meeting-panel" aria-label="Meeting">
          <header>
            <button onClick={enterFull}><CallIcon id="expand" size={16} />Full screen</button>
            <button aria-label="Hide the faces" title="Hide the faces" onClick={() => useApp.setState({ folded: true })}><CallIcon id="fold" size={16} /></button>
          </header>
          <MeetingGrid />
        </aside>
      )}
      {/* M11: the door and the action buttons share one row, so they never overlap */}
      <div className="dock"><RoomDoor /><ActionBar /></div>
      {!guest && <button className="ai-bar" onClick={openAsk}><span className="ada">Ada</span>Ask the office… <span className="mut">Ctrl K</span></button>}
    </div>
  )
}
