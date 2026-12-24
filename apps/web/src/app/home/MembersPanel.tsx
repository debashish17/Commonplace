import { PRESENCE_LABEL, dmChannel, ringDecision } from '@office/shared'
import { presence } from '../../calls/people'
import { browserUserId, myCall, send, useNet } from '../../net/room'
import { useApp } from '../store'

/** Right panel's Members tab: who is here, their status, and Call / Message (Q47 decides Call). */
export default function MembersPanel() {
  const players = useNet((s) => s.players)
  const calls = useNet((s) => s.calls)
  const selfId = useNet((s) => s.selfId)
  const mine = useNet((s) => myCall(s))
  const openChannel = useApp((s) => s.openChannel)
  const list = Object.values(players)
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
            <div className="it-text">{p.name}{self ? ' (you)' : ''}<div className="mut">{PRESENCE_LABEL[state]}</div></div>
            {!self && !together && decision !== 'message_only' && (
              <button className="mini" onClick={() => send.call(p.id)}>{decision === 'ring' ? 'Call' : 'Request'}</button>
            )}
            {!self && <button className="mini ghost" onClick={() => openChannel(dmChannel(browserUserId(), p.userId))}>Message</button>}
          </div>
        )
      })}
    </>
  )
}
