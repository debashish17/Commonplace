import { useApp } from '../app/store'
import { myCall, useNet } from '../net/room'
import { toneFor } from '../office/palette'
import CallIcon from './CallIcon'
import { useMedia } from './media'
import { initials } from './people'
import Video from './Video'

/** One person in the call: their camera when it is on, initials otherwise; a ring while they speak. */
export function Tile({ id, width }: { id: string; width?: number }) {
  const name = useNet((s) => s.people[id]?.name ?? '…')
  const you = useNet((s) => s.selfId === id)
  const video = useMedia((s) => s.videos[id])
  const speaking = useMedia((s) => s.speaking.includes(id))
  const muted = useMedia((s) => (you ? s.state === 'live' && !s.micOn : s.muted.includes(id)))
  return (
    <div className={`tile${speaking ? ' speaking' : ''}`} style={{ width }}>
      {video ? <Video track={video} mirror={you} /> : <span className="tile-face" style={{ background: toneFor(name) }}>{initials(name)}</span>}
      <span className="tile-name"><b>{name}{you && ' (you)'}</b>{muted && <span title="Microphone off"><CallIcon id="micOff" size={14} /><span className="sr-only">Microphone off</span></span>}</span>
    </div>
  )
}

/** In a business call Ada is there too: she writes the notes from what is said. */
export function AdaTile({ width }: { width?: number }) {
  return (
    <div className="tile ada-tile" style={{ width }}>
      <span className="tile-face">Ada</span>
      <span className="tile-name"><b>Ada · taking notes</b></span>
    </div>
  )
}

/** The panel of faces in Office mode: a meeting has one, unless the others are scripted; you may put it away. */
export function useFaces(): 'shown' | 'folded' | null {
  const meeting = useNet((s) => myCall(s)?.kind === 'meeting')
  const quiet = useMedia((s) => s.state === 'quiet')
  const folded = useApp((s) => s.folded)
  return !meeting || quiet ? null : folded ? 'folded' : 'shown'
}

/** Everyone in your call as small tiles: Office mode's panel on the right. */
export default function MeetingGrid() {
  const call = useNet((s) => myCall(s))
  if (!call) return null
  return (
    <div className="grid" data-count={call.members.length}>
      {call.members.map((id) => <Tile key={id} id={id} />)}
      {call.privacy === 'business' && <AdaTile />}
    </div>
  )
}
