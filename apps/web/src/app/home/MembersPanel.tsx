import { PRESENCE_LABEL, dmChannel, isScripted, ringDecision } from '@office/shared'
import { loadPeople, useRecords } from '../../access/data'
import { presence, useMayCall } from '../../calls/people'
import { browserUserId, myCall, send, useNet } from '../../net/room'
import { useApp } from '../store'

/** Right panel's Members tab: who is here, their status, and Call / Message (Q47 decides Call); then who is away. */
export default function MembersPanel() {
  const people = useNet((s) => s.people)
  const calls = useNet((s) => s.calls)
  const selfId = useNet((s) => s.selfId)
  const guest = useNet((s) => s.pass?.role === 'guest')
  const mine = useNet((s) => myCall(s))
  const mayCall = useMayCall()
  const team = useRecords(loadPeople).data ?? []
  const openChannel = useApp((s) => s.openChannel)
  const list = Object.values(people)
  const me = browserUserId()
  const away = guest ? [] : team.filter((p) => p.id !== me && !list.some((q) => q.userId === p.id))
  const message = (userId: string) => <button className="mini ghost" onClick={() => openChannel(dmChannel(me, userId))}>Message</button>
  return (
    <>
      <div className="lbl">In the office · {list.length}</div>
      {list.map((p) => {
        const state = presence(p, calls)
        const decision = ringDecision(state)
        const self = p.id === selfId
        const together = mine?.members.includes(p.id)
        return (
          <div className="member" key={p.id}>
            <span className={`dot ${state}`} />
            <div className="it-text">{p.name}{self ? ' (you)' : ''}<div className="mut">{PRESENCE_LABEL[state]}{isScripted(p.id) && ' · scripted'}</div></div>
            {!self && !together && decision !== 'message_only' && mayCall(p.id) && (
              <button className="mini" onClick={() => send.call(p.id)}>{decision === 'ring' ? 'Call' : 'Request'}</button>
            )}
            {!self && p.userId !== me && message(p.userId)}
          </div>
        )
      })}
      {away.length > 0 && <div className="lbl">Not here · {away.length}</div>}
      {away.map((p) => (
        <div className="member away" key={p.id}>
          <span className="dot" />
          <div className="it-text">{p.name}</div>
          {message(p.id)}
        </div>
      ))}
    </>
  )
}
