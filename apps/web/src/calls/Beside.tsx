import { useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { dmChannel, roomChannel, shortDate, type CallView } from '@office/shared'
import { loadClientRecords, loadPeople, useClientPick, useRecords, useRoomRecord, type ClientRow } from '../access/data'
import { useApp } from '../app/store'
import { Channel } from '../app/home/ChatView'
import { channelLabel, useNames } from '../app/home/channels'
import { browserUserId, useNet, type Person } from '../net/room'
import { SayLine, useCaptions } from './Transcriber'

/** What can stand beside a large meeting (MeetingView.tsx): one of these at a time, or nothing. */
type Side = 'transcript' | 'chat' | 'record'
const LABEL: Record<Side, string> = { transcript: 'Transcript', chat: 'Chat', record: 'Record' }
/** Yours for as long as the page is open; until you choose, a business call shows its transcript. */
const usePicked = create<{ side: Side | 'none' }>(() => ({ side: 'transcript' }))

/** Where the people of a call write to each other: their room's channel, or the two of you. */
function channelOf(call: CallView, people: Record<string, Person>, selfId: string | null): string | null {
  if (call.place) return roomChannel(call.place)
  const others = call.members.filter((id) => id !== selfId)
  const other = others.length === 1 ? people[others[0]] : undefined
  return other ? dmChannel(browserUserId(), other.userId) : null
}

export function useBeside(call: CallView) {
  const picked = usePicked((s) => s.side)
  const channel = useNet((s) => channelOf(call, s.people, s.selfId))
  const record = useRoomRecord(call.place || null)
  const sides: Side[] = []
  if (call.privacy === 'business') sides.push('transcript')
  if (channel) sides.push('chat')
  if (record?.client) sides.push('record')
  return { sides, open: sides.find((s) => s === picked) ?? null, channel, record }
}
type BesideState = ReturnType<typeof useBeside>

export function BesideTabs({ beside: { sides, open, channel } }: { beside: BesideState }) {
  const unread = useNet((s) => (channel ? s.unread[channel] ?? 0 : 0))
  return (
    <div className="meet-tabs" role="group" aria-label="Beside the meeting">
      {sides.map((s) => (
        <button key={s} aria-pressed={s === open} onClick={() => usePicked.setState({ side: s === open ? 'none' : s })}>
          {LABEL[s]}{s === 'chat' && unread > 0 && <span className="count">{unread}</span>}
        </button>
      ))}
    </div>
  )
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const PAUSE = 60_000

/** Everything said since you came in. It follows what is said, unless you scrolled up to read. */
function Transcript() {
  const lines = useCaptions((s) => s.lines)
  const interim = useCaptions((s) => s.interim)
  const problem = useCaptions((s) => s.problem)
  const list = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  useLayoutEffect(() => {
    if (atEnd.current) list.current!.scrollTop = list.current!.scrollHeight
  }, [lines, interim])
  return (
    <>
      <div className="chat-list spoken" role="log" aria-label="Transcript" ref={list}
        onScroll={({ currentTarget: el }) => { atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
        {!lines.length && !interim && <p className="mut">What is said shows here, line by line. When the call ends, Ada writes the notes from it and proposes the changes.</p>}
        {lines.map((l, i) => {
          const before = lines[i - 1]
          const same = before?.speaker === l.speaker && l.at - before.at < PAUSE
          return <p key={i}>{!same && <span><b>{l.speaker}</b> <span className="mut">{clock(l.at)}</span></span>}{l.text}</p>
        })}
        {interim && <p className="mut">{interim}…</p>}
      </div>
      {problem && <p className="mut beside-note">{problem}</p>}
      <div className="composer"><SayLine /></div>
    </>
  )
}

function Rows({ title, none, rows }: { title: string; none: string; rows: { id: string; text: string; more: string }[] }) {
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="mut">{none}</p> : <ul className="plain">{rows.map((r) => <li key={r.id}>{r.text}{r.more && <span className="mut">{r.more}</span>}</li>)}</ul>}
    </section>
  )
}

/** The client this room belongs to: what is due, open and promised. It is changed on the client's own page. */
function Record({ client, project }: { client: ClientRow; project?: { id: string; name: string } }) {
  const ids = project ? [project.id] : client.projects.map((p) => p.id)
  const records = useRecords(() => loadClientRecords(client.id, ids), [client.id, ...ids].join()).data
  const people = useRecords(loadPeople).data
  if (!records) return <p className="mut beside-note">Loading…</p>
  const nameOf = (id: string | null) => people?.find((p) => p.id === id)?.name
  const more = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
  const due = (date: string | null) => date && `due ${shortDate(date)}`
  return (
    <div className="beside-record">
      <header>
        <h2>{project?.name ?? client.name}</h2>
        <button className="mini" onClick={() => { useClientPick.getState().pick(client.id); useApp.getState().setSection('clients') }}>Open record</button>
      </header>
      <Rows title="Milestones" none="None ahead." rows={records.milestones.filter((m) => m.status === 'upcoming').map((m) => ({ id: m.id, text: m.name, more: more(due(m.dueDate)) }))} />
      <Rows title="Promises" none="None open." rows={records.promises.filter((p) => p.status === 'open').map((p) => ({ id: p.id, text: p.text, more: more(nameOf(p.ownerId), due(p.dueDate)) }))} />
      <Rows title="Open tasks" none="None." rows={records.tasks.filter((t) => t.status !== 'done').map((t) => ({ id: t.id, text: t.title, more: more(nameOf(t.ownerId), t.status === 'blocked' && 'blocked', due(t.dueDate)) }))} />
    </div>
  )
}

export function Beside({ beside: { open, channel, record } }: { beside: BesideState }) {
  const nameOf = useNames()
  if (!open) return null
  return (
    <div className="meet-side">
      {open === 'transcript' && <Transcript />}
      {open === 'chat' && channel && <Channel channel={channel} label={channelLabel(channel, nameOf)} />}
      {open === 'record' && record?.client && <Record client={record.client} project={record.project} />}
    </div>
  )
}
