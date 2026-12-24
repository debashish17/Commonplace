import { useEffect, useRef, useState } from 'react'
import { CHAT_MAX } from '@office/shared'
import { send, useNet, viewChannel } from '../../net/room'
import { useApp } from '../store'
import { channelLabel } from './channels'
import RoomRecordLink from './RoomRecordLink'

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** One channel: messages and a composer (Q10: no threads for now). */
export default function ChatView() {
  const channel = useApp((s) => s.channel)
  const messages = useNet((s) => s.chat[channel])
  const players = useNet((s) => s.players)
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    viewChannel(channel)
    return () => viewChannel(null)
  }, [channel])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages?.length])
  const submit = () => {
    const t = text.trim()
    if (!t) return
    send.chat(channel, t)
    setText('')
  }
  return (
    <section className="chat" aria-label={`Chat ${channelLabel(channel, players)}`}>
      <header className="chat-head"><h2>{channelLabel(channel, players)}</h2><RoomRecordLink channel={channel} /></header>
      <div className="chat-list" role="log">
        {!messages?.length && <p className="mut">No messages yet. Say hello.</p>}
        {messages?.map((m) => (
          <div className="msg" key={m.id}>
            <div><b>{m.fromName}</b> <span className="mut">{time(m.at)}</span></div>
            <div className="msg-text">{m.text}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <input aria-label="Message" value={text} maxLength={CHAT_MAX} placeholder={`Message ${channelLabel(channel, players)}`}
          onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn-dark small" disabled={!text.trim()}>Send</button>
      </form>
    </section>
  )
}
