import { useEffect, useState } from 'react'
import { PRESENCE_LABEL, canSetPrivacy, isScripted, type RoomAccess } from '@office/shared'
import { useApp } from '../app/store'
import { myCall, othersHere, send, useNet } from '../net/room'
import { talkAnyway, toggleCamera, toggleMic, useMedia } from './media'
import { callTitle, presence } from './people'
import { CaptionStrip, SayLine } from './Transcriber'

/** When this browser first saw each call, so every view of it shows the same running time. */
const startedAt = new Map<string, number>()

function useSeconds(callId: string | undefined) {
  const [, tick] = useState(0)
  if (callId && !startedAt.has(callId)) startedAt.set(callId, Date.now())
  const start = callId ? startedAt.get(callId)! : Date.now()
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.floor((Date.now() - start) / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

const MEDIA_NOTE: Record<string, string> = {
  connecting: 'Connecting audio…',
  unavailable: 'Audio is off: this office has no call server yet',
}

/**
 * The controls of the call you are in. `pill`: Office's top-centre pill (Q56); `panel`: pinned at
 * the bottom of Workspace's sidebar. A business call says it is being transcribed, and shows what is
 * said: in Office mode as subtitles, low in the view. The demo's scripted meeting has fewer controls.
 */
export default function CallControls({ variant }: { variant: 'pill' | 'panel' }) {
  const call = useNet((s) => myCall(s))
  const people = useNet((s) => s.people)
  const selfId = useNet((s) => s.selfId)
  const access = useNet((s) => (call?.place ? s.access[call.place] : undefined))
  const media = useMedia()
  const time = useSeconds(call?.id)
  const stage = useApp((s) => s.stage)
  const setStage = useApp((s) => s.setStage)
  const [adding, setAdding] = useState(false)
  if (!call) {
    return null   // M11: no placeholder box; the panel appears only during a call
  }
  const starter = call.startedBy === selfId
  const nextPrivacy = call.privacy === 'business' ? 'personal' : 'business'
  const candidates = othersHere({ people, selfId }).filter((p) => !call.members.includes(p.id))
  const quiet = media.state === 'quiet'
  const scripted = call.members.filter(isScripted).map((id) => people[id]?.name.split(' ')[0]).join(' and ')
  const note = quiet
    ? scripted ? `${scripted} are scripted: read along, and type your answer.` : 'They are done. When you leave too, Ada writes the notes.'
    : MEDIA_NOTE[media.state] ?? media.error ?? (media.state === 'failed' ? 'Audio could not connect' : null)
  return (
    <section className={`call-ctl ${variant}`} aria-label="Call">
      <div className="call-head">
        <span className="live-dot" />
        <b className="call-title">{callTitle(call, people, selfId)}</b>
        <span className={`badge ${call.privacy}`} title={call.privacy === 'business' ? 'Business: Chrome sends what is said to an online service that turns it into text. The team gets notes and proposals after it ends.' : 'Personal: never recorded'}>
          {call.privacy === 'business' ? <><span className="rec-dot" />Transcribing</> : 'Personal'}
        </span>
        <span className="mut">{call.members.length} · {time}</span>
      </div>
      {note && <div className="mut call-note">{note}</div>}
      {call.privacy === 'business' && <div className="said"><CaptionStrip /><SayLine /></div>}
      <div className="call-btns">
        {quiet ? <button onClick={talkAnyway}>Use microphone</button> : (
          <>
            <button onClick={() => void toggleMic()} aria-pressed={!media.micOn}>{media.micOn ? 'Mute' : 'Unmute'}</button>
            <button onClick={() => void toggleCamera()} aria-pressed={media.camOn}>{media.camOn ? 'Camera off' : 'Camera'}</button>
          </>
        )}
        {!quiet && <button onClick={() => setAdding((a) => !a)} aria-expanded={adding}>Add</button>}
        {!quiet && canSetPrivacy(starter, nextPrivacy) && (
          <button onClick={() => send.privacy(call.id, nextPrivacy)}>{nextPrivacy === 'personal' ? 'Make personal' : 'Make business'}</button>
        )}
        {variant === 'panel' && <button onClick={() => setStage(!stage)}>{stage ? 'Hide stage' : 'Stage'}</button>}
        <button className="danger" onClick={() => send.leave()}>Leave</button>
      </div>
      {!quiet && call.place && access && (
        <label className="door mut">Door
          <select value={access} onChange={(e) => send.access(call.place, e.target.value as RoomAccess)}>
            <option value="open">Open</option>
            <option value="knock">Knock</option>
            <option value="locked">Locked</option>
          </select>
        </label>
      )}
      {adding && (
        <div className="add-list">
          {candidates.length === 0 && <span className="mut">Nobody else is in the office</span>}
          {candidates.map((p) => (
            <button key={p.id} onClick={() => { send.call(p.id); setAdding(false) }}>
              {p.name} <span className="mut">{PRESENCE_LABEL[presence(p)]}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
