import { Fragment, useEffect, useRef, useState } from 'react'
import { CHAT_MAX } from '@office/shared'
import { dayOf } from '../../access/data'
import { browserUserId, send, useNet, viewChannel } from '../../net/room'
import { useApp } from '../store'
import { channelLabel, openTo, useNames } from './channels'
import RoomRecordLink from './RoomRecordLink'
import Pal from '../../pals/Pal'

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** "Today", "Yesterday" or "19 Dec": chat is kept, so a time alone does not say when. */
function dayLabel(at: number): string {
  const day = dayOf(new Date(at).toISOString())
  if (day === dayOf(new Date().toISOString())) return 'Today'
  return day === dayOf(new Date(Date.now() - 86_400_000).toISOString()) ? 'Yesterday' : day
}

/** One channel's messages and a composer (Q10: no threads for now). On screen, what comes in counts as read. */
export function Channel({ channel, label }: { channel: string; label: string }) {
  const messages = useNet((s) => s.chat[channel])
  const online = useNet((s) => s.status === 'online')
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    viewChannel(channel)
    return () => viewChannel(null)
  }, [channel, online])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages?.length])
  const submit = () => {
    const t = text.trim()
    if (!t || !online) return
    send.chat(channel, t)
    setText('')
  }
  return (
    <>
      <div className="chat-list" role="log">
        {messages === undefined && <p className="mut">{online ? 'Loading…' : 'Messages show once you are back in the office.'}</p>}
        {messages?.length === 0 && <p className="mut pal-line"><Pal size={30} play="nap" />No messages yet. Say hello.</p>}
        {messages?.map((m, i) => {
          const day = dayLabel(m.at)
          return (
            <Fragment key={m.id}>
              {(i === 0 || dayLabel(messages[i - 1].at) !== day) && <div className="chat-day">{day}</div>}
              <div className="msg">
                <div><b>{m.fromName}</b> <span className="mut">{m.via ? `via ${m.via} · ` : ''}{time(m.at)}</span></div>
                <div className="msg-text">{m.text}</div>
              </div>
            </Fragment>
          )
        })}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <input aria-label="Message" value={text} maxLength={CHAT_MAX} placeholder={`Message ${label}`}
          onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn-dark small" disabled={!text.trim() || !online}>Send</button>
      </form>
    </>
  )
}

/** Home: the channel you picked. */
export default function ChatView() {
  const asked = useApp((s) => s.channel)
  const pass = useNet((s) => s.pass)
  const channel = openTo(asked, pass, browserUserId())
  const nameOf = useNames()
  if (!channel) {
    return (
      <section className="placeholder">
        <h2>Chat</h2>
        <p className="mut">No room is open to you yet. Ask whoever invited you: an admin opens rooms for guests.</p>
      </section>
    )
  }
  const label = channelLabel(channel, nameOf)
  return (
    <section className="chat" aria-label={`Chat ${label}`}>
      <header className="chat-head"><h2>{label}</h2><RoomRecordLink channel={channel} /></header>
      <Channel channel={channel} label={label} />
    </section>
  )
}
