import { zoneDisplayName } from '@office/shared'
import { send, useNet } from '../net/room'

/** Rings, knocks and notices: top right, in both modes. */
export default function Alerts() {
  const rings = useNet((s) => s.rings)
  const knocks = useNet((s) => s.knocks)
  const notices = useNet((s) => s.notices)
  return (
    <div className="alerts" aria-live="polite">
      {rings.map((r) => (
        <div className="alert ring" role="alertdialog" aria-label={`${r.fromName} is calling`} key={r.callId}>
          <b>{r.fromName} is calling</b>
          <div className="alert-btns">
            <button className="accept" onClick={() => send.answer(r.callId, true)}>Accept</button>
            <button onClick={() => send.answer(r.callId, false)}>Decline</button>
          </div>
        </div>
      ))}
      {knocks.map((k) => (
        <div className="alert" role="alertdialog" aria-label={`${k.name} is knocking`} key={`${k.zoneId}:${k.sessionId}`}>
          <b>{k.name} is knocking</b> <span className="mut">{zoneDisplayName(k.zoneId)}</span>
          <div className="alert-btns">
            <button className="accept" onClick={() => send.admit(k.zoneId, k.sessionId, true)}>Let in</button>
            <button onClick={() => send.admit(k.zoneId, k.sessionId, false)}>Not now</button>
          </div>
        </div>
      ))}
      {notices.map((n) => (
        <div className="alert notice" role="status" key={n.id}>
          {n.text}
          {n.action && <div className="alert-btns"><button onClick={n.action.go}>{n.action.label}</button></div>}
        </div>
      ))}
    </div>
  )
}
