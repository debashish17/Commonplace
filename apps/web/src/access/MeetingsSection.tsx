import { useState } from 'react'
import { zoneDisplayName } from '@office/shared'
import { create } from 'zustand'
import { openAda } from '../ada/store'
import { useAuth, type Me } from '../auth/store'
import ChangeCard from './ChangeCard'
import { act, dayOf, loadClients, loadMeetingChanges, loadMeetings, loadPeople, loadTranscript, useRecords, type ClientRow, type Meeting, type Topic } from './data'

/**
 * Meetings (M5): business meetings you may see, newest first. Each shows its summary (to those who
 * may see everything it was about), a topic per client it touched with the changes it proposed,
 * topics nobody could place (whoever was there may place them), and the transcript for those
 * allowed to read it.
 */
export const useMeetingPick = create<{ id: string | null; pick: (id: string) => void }>((set) => ({ id: null, pick: (id) => set({ id }) }))
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const when = (m: Meeting) => `${dayOf(m.endedAt)} · ${clock(m.startedAt)}–${clock(m.endedAt)}`
const lineRange = (lines: number[]) => !lines.length ? '' : lines.length === 1 ? `line ${lines[0] + 1}` : `lines ${lines[0] + 1}–${lines[lines.length - 1] + 1}`
/** "Ann", "Ann and Bo", "Ann, Bo and Cy". */
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
/** A room's name, or who was on the call. */
function titleOf(m: Meeting, nameOf: (id: string) => string): string {
  if (m.zoneId) return zoneDisplayName(m.zoneId)
  const names = m.attendees.map(nameOf).filter((n) => n !== 'Someone')
  return names.length ? `Call: ${names.join(', ')}` : 'Call'
}

export function MeetingsSidebar() {
  const me = useAuth((s) => s.me)
  const meetings = useRecords(loadMeetings).data
  const people = useRecords(loadPeople).data ?? []
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone'
  const picked = useMeetingPick((s) => s.id)
  const pick = useMeetingPick((s) => s.pick)
  if (!meetings) return <div className="it muted">{me ? 'Loading…' : 'Sign in to see meetings.'}</div>
  if (!meetings.length) return <div className="it muted">No business meetings yet. Make a call business; notes come after it ends.</div>
  return (
    <div className="meeting-list">
      {meetings.map((m, i) => (
        <button key={m.id} className={(picked ?? meetings[0].id) === m.id || (!picked && i === 0) ? 'it on' : 'it'} onClick={() => pick(m.id)}>
          <span className="it-text">{titleOf(m, nameOf)}</span>
          <span className="mut">{when(m)}</span>
        </button>
      ))}
    </div>
  )
}

/** Place a topic nobody could place on a client you may see; its proposals then wait for approval. */
export function TopicPlacer({ topic, clients }: { topic: Topic; clients: ClientRow[] }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <span className="placer">
      <select aria-label={`Place "${topic.title}" on`} defaultValue="" onChange={(e) => {
        const client = e.target.value
        if (client) void act('assign_topic', { topic: topic.id, client }, client).then(setError)
      }}>
        <option value="" disabled>Place on a client…</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  )
}

/** Guests who were there read nothing of it (Q49): somebody on the team writes to them, with Ada's help. */
function GuestsThere({ names, about, day }: { names: string[]; about: string[]; day: string }) {
  if (!names.length) return null
  const one = names.length === 1
  return (
    <p className="mut guests-there">
      {listed(names)} {one ? 'was there as a guest and does' : 'were there as guests and do'} not see these notes.
      {names.map((n) => (
        <button key={n} className="chip" onClick={() => openAda(`Draft a follow-up email to ${n}, a guest at our meeting${about.length ? ` about ${listed(about)}` : ''} on ${day}: what was agreed, and the next dates.`)}>
          Ask Ada for a follow-up{one ? '' : ` to ${n}`}
        </button>
      ))}
    </p>
  )
}

function MeetingPage({ meeting, me }: { meeting: Meeting; me: Me }) {
  const clients = useRecords(loadClients).data ?? []
  const people = useRecords(loadPeople).data ?? []
  const changes = useRecords(() => loadMeetingChanges(meeting.id), meeting.id).data ?? []
  const transcript = useRecords(async () => ({ lines: await loadTranscript(meeting.id) }), meeting.id).data
  const [focus, setFocus] = useState<number[]>([])
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? (id ? 'Someone' : 'Nobody')
  const clientName = (id: string | null) => clients.find((c) => c.id === id)?.name ?? (id ? 'A private client' : 'Not placed')
  const attended = meeting.attendees.includes(me.id)
  // Two topics may be about the same client: its proposals show once, under the first.
  const firstFor = (t: Topic) => meeting.topics.find((x) => x.clientId === t.clientId) === t
  return (
    <div className="placeholder meeting-page">
      <h2>{titleOf(meeting, nameOf)}</h2>
      <p className="mut">{when(meeting)} · {meeting.attendees.map(nameOf).join(', ') || 'no signed-in attendees'} · notes by {meeting.extractor === 'fixture' ? 'the offline note-taker' : meeting.extractor.replace(/^[^:]*:/, '')}</p>
      {meeting.summary ? <p>{meeting.summary}</p> : <p className="mut">You see the parts about clients open to you. The summary of the whole meeting stays with those who were there.</p>}
      <GuestsThere names={people.filter((p) => p.role === 'guest' && meeting.attendees.includes(p.id)).map((p) => p.name)}
        about={clients.filter((c) => meeting.topics.some((t) => t.clientId === c.id)).map((c) => c.name)} day={dayOf(meeting.endedAt)} />
      <section aria-label="Topics">
        <h3>Topics</h3>
        {meeting.topics.map((t) => (
          <article key={t.id} className="topic" aria-label={`Topic ${t.title}`} onMouseEnter={() => setFocus(t.lines)} onMouseLeave={() => setFocus([])}>
            <header>
              <strong>{t.clientId ? clientName(t.clientId) : t.title}</strong>
              {!t.clientId && <><span className="tag">Not placed</span>{(attended || me.role === 'admin') && <TopicPlacer topic={t} clients={clients} />}</>}
              <span className="mut">{lineRange(t.lines)}</span>
            </header>
            <p className="mut">{t.summary}</p>
            {firstFor(t) && changes.filter((c) => c.clientId === t.clientId).map((c) => <ChangeCard key={c.id} change={c} />)}
            {!t.clientId && t.proposals > 0 && <p className="mut">{t.proposals} proposed change{t.proposals === 1 ? '' : 's'} wait{t.proposals === 1 ? 's' : ''} for a client.</p>}
          </article>
        ))}
        {!meeting.topics.length && <p className="mut">No client topics in this meeting.</p>}
      </section>
      <section aria-label="Transcript">
        <h3>Transcript</h3>
        {transcript === null ? <p className="mut">Loading…</p> : transcript.lines === null ? <p className="mut">Read by the team members who were there, admins, and a client's Lead when every client in it is open to them.</p> : (
          <div className="transcript">
            {transcript.lines.map((l, i) => (
              <div key={i} className={focus.includes(i) ? 'hl' : undefined}><span className="n">{i + 1}</span><b>{l.speaker}:</b> {l.text}</div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export function MeetingsMain() {
  const me = useAuth((s) => s.me)
  const meetings = useRecords(loadMeetings).data
  const picked = useMeetingPick((s) => s.id)
  if (!me) return <div className="placeholder"><h2>Meetings</h2><p className="mut">Sign in to see meetings.</p></div>
  const meeting = meetings?.find((m) => m.id === picked) ?? meetings?.[0]
  if (!meeting) {
    return (
      <div className="placeholder">
        <h2>Meetings</h2>
        <p className="mut">{meetings ? 'No business meetings yet. Calls in client and project rooms start as business: say what you agree, and the notes, topics and proposals land here after the call.' : 'Loading…'}</p>
      </div>
    )
  }
  return <MeetingPage key={meeting.id} meeting={meeting} me={me} />
}
