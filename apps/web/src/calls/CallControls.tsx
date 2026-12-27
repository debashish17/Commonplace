import { useEffect, useState, type ComponentProps } from 'react'
import { PRESENCE_LABEL, canSetPrivacy, isScripted, type CallView, type RoomAccess } from '@office/shared'
import { useApp } from '../app/store'
import { myCall, othersHere, send, useNet } from '../net/room'
import CallIcon from './CallIcon'
import { enterFull } from './fullScreen'
import { talkAnyway, toggleCamera, toggleMic, useMedia } from './media'
import { useFaces } from './MeetingGrid'
import { callTitle, presence } from './people'
import { canTranscribe } from './speech'
import { CaptionStrip, SayLine } from './Transcriber'

/** When this browser first saw each call, so every view of it shows the same running time. */
const startedAt = new Map<string, number>()

function useSeconds(callId: string) {
  const [, tick] = useState(0)
  if (!startedAt.has(callId)) startedAt.set(callId, Date.now())
  const start = startedAt.get(callId)!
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

/** Which call it is, whether it is written down, how many are in it and for how long. */
export function CallHead({ call, words }: { call: CallView; words?: boolean }) {
  const people = useNet((s) => s.people)
  const selfId = useNet((s) => s.selfId)
  const time = useSeconds(call.id)
  const count = call.members.length
  return (
    <>
      <span className="live-dot" />
      <b className="call-title">{callTitle(call, people, selfId)}</b>
      <span className={`badge ${call.privacy}`} title={call.privacy === 'business' ? 'Business: Chrome sends what is said to an online service that turns it into text. The team gets notes and proposals after it ends.' : 'Personal: never recorded'}>
        {call.privacy === 'business' ? <><span className="rec-dot" />Transcribing</> : 'Personal'}
      </span>
      {call.privacy === 'business' && !canTranscribe() && (
        <span className="no-notes" title="Meeting notes are written from what Chrome hears. Open Commonplace in Chrome for your words to be in them.">Your words are not written down here: use Chrome</span>
      )}
      <span className="mut">{count}{words && (count === 1 ? ' person' : ' people')} · {time}</span>
    </>
  )
}

/**
 * The controls of the call you are in. `pill`: Office's top-centre pill (Q56); `panel`: pinned at
 * the bottom of Workspace's sidebar; `bar`: along the bottom of a large meeting, which says the rest
 * itself. A business call says it is being transcribed, and shows what is said: in Office mode as
 * subtitles, low in the view. The demo's scripted meeting has fewer controls.
 */
export default function CallControls({ variant }: { variant: 'pill' | 'panel' | 'bar' }) {
  const call = useNet((s) => myCall(s))
  const people = useNet((s) => s.people)
  const selfId = useNet((s) => s.selfId)
  const access = useNet((s) => (call?.place ? s.access[call.place] : undefined))
  const media = useMedia()
  const faces = useFaces()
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
  const bar = variant === 'bar'
  const button = (icon: ComponentProps<typeof CallIcon>['id'], label: string, onClick: () => void, more?: ComponentProps<'button'>) => (
    <button onClick={onClick} {...more}>{bar && <CallIcon id={icon} />}{label}</button>
  )
  return (
    <section className={`call-ctl ${variant}`} aria-label="Call" onKeyDown={(e) => { if (adding && e.key === 'Escape') { e.stopPropagation(); setAdding(false) } }}>
      {!bar && (
        <div className="call-head">
          <CallHead call={call} />
          {(variant === 'panel' || faces !== 'shown') && (
            <span className="call-size">
              {variant === 'pill' && faces === 'folded' && <button aria-label="Show the faces" title="Show the faces" onClick={() => useApp.setState({ folded: false })}><CallIcon id="faces" size={16} /></button>}
              <button aria-label="Full screen" title="Full screen" onClick={enterFull}><CallIcon id="expand" size={16} /></button>
            </span>
          )}
        </div>
      )}
      {note && <div className="mut call-note">{note}</div>}
      {!bar && call.privacy === 'business' && <div className="said"><CaptionStrip /><SayLine /></div>}
      <div className="call-btns">
        {quiet ? button('mic', 'Use microphone', talkAnyway) : (
          <>
            {button(media.micOn ? 'mic' : 'micOff', media.micOn ? 'Mute' : 'Unmute', () => void toggleMic(), { 'aria-pressed': !media.micOn })}
            {button('camera', media.camOn ? 'Camera off' : 'Camera', () => void toggleCamera(), { 'aria-pressed': media.camOn })}
            {button('add', 'Add', () => setAdding((a) => !a), { 'aria-expanded': adding })}
            {canSetPrivacy(starter, nextPrivacy) && button(nextPrivacy, nextPrivacy === 'personal' ? 'Make personal' : 'Make business', () => send.privacy(call.id, nextPrivacy))}
          </>
        )}
        {variant === 'panel' && <button onClick={() => setStage(true)}>Show {call.kind}</button>}
        {button('leave', 'Leave', () => send.leave(), { className: 'danger' })}
      </div>
      {!quiet && call.place && access && (
        <label className="door mut">Door
          <select className="door-pick" value={access} onChange={(e) => send.access(call.place, e.target.value as RoomAccess)}>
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
