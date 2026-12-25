import { myCall, useNet } from '../net/room'
import { useMedia } from './media'
import { initials } from './people'
import Video from './Video'

/** Everyone in your call as tiles: camera when on, initials otherwise; a ring while speaking. */
export default function MeetingGrid() {
  const call = useNet((s) => myCall(s))
  const people = useNet((s) => s.people)
  const selfId = useNet((s) => s.selfId)
  const videos = useMedia((s) => s.videos)
  const speaking = useMedia((s) => s.speaking)
  if (!call) return null
  return (
    <div className="grid" data-count={call.members.length}>
      {call.members.map((id) => {
        const name = people[id]?.name ?? '…'
        const video = videos[id]
        return (
          <div key={id} className={`tile${speaking.includes(id) ? ' speaking' : ''}`}>
            {video ? <Video track={video} mirror={id === selfId} /> : <span className="tile-face">{initials(name)}</span>}
            <span className="tile-name">{name}{id === selfId ? ' (you)' : ''}</span>
          </div>
        )
      })}
    </div>
  )
}
