import { useState } from 'react'
import type { Brief } from '@office/shared'
import { changed, dayOf, loadClients, ownClient, useClientPick, useRecords } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { supabase, useAuth } from '../auth/store'
import { useApp } from '../app/store'
import { call, openAda } from './store'

/**
 * My day (M8): the morning brief from Ada, your open tasks, promises coming due on your clients,
 * recent meetings, and documents. Uploads go to your own private folder; the office reads their
 * text into the brain.
 */
const PARTS = [
  { id: 'brief', label: 'Brief' },
  { id: 'tasks', label: 'My tasks' },
  { id: 'promises', label: 'Promises coming due' },
  { id: 'meetings', label: 'Recent meetings' },
  { id: 'documents', label: 'Documents' },
] as const

/** The brief, once for the page and its sidebar; null for a guest. */
const loadMyBrief = async (): Promise<Brief | null> => {
  const { me } = useAuth.getState()
  return me && me.role !== 'guest' ? call<Brief>('/brief') : null
}

type Doc = { id: string; name: string; client_id: string | null; chars: number; created_at: string }
const loadDocs = async (): Promise<Doc[]> => {
  if (!supabase) return []
  const { data, error } = await supabase.from('documents').select('id, name, client_id, chars, created_at').order('created_at', { ascending: false }).limit(30)
  if (error) throw new Error(error.message)
  return data as Doc[]
}
/** "Fri 10 Jan" for a due date, which is a plain day. */
const dueDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

export function MyDaySidebar() {
  const me = useAuth((s) => s.me)
  const brief = useRecords(loadMyBrief).data
  if (!me || me.role === 'guest') return <div className="it muted">My day is for members and admins.</div>
  const count: Partial<Record<(typeof PARTS)[number]['id'], number>> = { tasks: brief?.tasks.length, promises: brief?.promisesDue.length, meetings: brief?.meetings.length }
  return PARTS.map((p) => (
    <button key={p.id} className="it" onClick={() => document.getElementById(`myday-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      <span className="it-text">{p.label}</span>{count[p.id] ? <span className="mut">{count[p.id]}</span> : null}
    </button>
  ))
}

function Upload() {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data ?? []
  const [client, setClient] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const upload = async (file: File) => {
    if (!supabase || !me) return
    setBusy(true)
    setNote(null)
    const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-120)
    const path = `${me.id}/${crypto.randomUUID()}-${safe}`
    const { error } = await supabase.storage.from('documents').upload(path, file, { contentType: file.type || undefined })
    if (error) {
      setNote(`Upload failed: ${error.message}`)
    } else {
      try {
        const out = await call<{ chars: number }>('/documents', { path, name: file.name.slice(0, 200), clientId: client || null })
        setNote(`Read ${out.chars.toLocaleString()} characters from ${file.name}; it is in the brain now.`)
        changed()
      } catch (e) {
        setNote(e instanceof Error ? e.message : 'Could not read that file.')
      }
    }
    setBusy(false)
  }
  return (
    <div className="upload">
      <select aria-label="Document for client" value={client} onChange={(e) => setClient(e.target.value)}>
        <option value="">For no client (team only)</option>
        {clients.map((c) => <option key={c.id} value={c.id}>For {c.name}</option>)}
      </select>
      <label className="chip">
        {busy ? 'Reading…' : 'Upload a document'}
        <input type="file" hidden aria-label="Upload a document" accept=".pdf,.docx,.txt,.md" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
      </label>
      <span className="mut">PDF, Word .docx or text, up to 10 MB.</span>
      {note && <p className="mut" role="status">{note}</p>}
    </div>
  )
}

export function MyDayMain() {
  const me = useAuth((s) => s.me)
  const { data: brief, error } = useRecords(loadMyBrief)
  const docs = useRecords(loadDocs).data ?? []
  const clients = useRecords(loadClients).data ?? []
  const setSection = useApp((s) => s.setSection)
  const openClient = (clientId: string) => { useClientPick.getState().pick(clientId); setSection('clients') }
  const openMeeting = (id: string) => { useMeetingPick.getState().pick(id); setSection('meetings') }
  const mine = ownClient(clients, me?.id)
  if (!me || me.role === 'guest') return <div className="placeholder"><h2>My day</h2><p className="mut">My day is for members and admins.</p></div>
  return (
    <div className="placeholder myday">
      <h2>My day</h2>
      <section id="myday-brief" aria-label="Brief">
        <h3>Morning brief from Ada</h3>
        <div className="brief">{brief ? brief.lines.map((l, i) => <div key={i}>{l}</div>) : <span className="mut">{error ? 'The brief could not be loaded.' : 'Loading…'}</span>}</div>
        <p>
          {mine && <button className="chip" onClick={() => openAda(`Draft a follow-up email to ${mine.name}`)}>Ask Ada for a follow-up draft</button>}{' '}
          <button className="chip" onClick={() => openAda()}>Talk to Ada</button>
        </p>
      </section>
      {brief && (
        <>
          <section id="myday-tasks" aria-label="My tasks">
            <h3>My tasks</h3>
            {brief.tasks.length ? brief.tasks.map((t, i) => (
              <div key={i} className="row"><span className="grow">{t.title} <span className="mut">· {t.project}, {t.client}</span></span><span className={t.status === 'blocked' ? 'overdue' : 'mut'}>{t.status.replace('_', ' ')}</span>{t.dueDate && <span className={t.dueDate < brief.date ? 'overdue' : 'mut'}>{dueDay(t.dueDate)}</span>}<button className="chip" onClick={() => openClient(t.clientId)}>Open</button></div>
            )) : <p className="mut">No open tasks.</p>}
          </section>
          <section id="myday-promises" aria-label="Promises due">
            <h3>Promises coming due</h3>
            {brief.promisesDue.length ? brief.promisesDue.map((p, i) => (
              <div key={i} className="row"><span className="grow">{p.text} <span className="mut">· {p.client}</span></span><span className={p.overdue ? 'overdue' : 'mut'}>{p.overdue ? 'Overdue ' : ''}{dueDay(p.dueDate)}</span><button className="chip" onClick={() => openClient(p.clientId)}>Open</button></div>
            )) : <p className="mut">Nothing due in the next three weeks.</p>}
          </section>
          <section id="myday-meetings" aria-label="Recent meetings">
            <h3>Recent meetings</h3>
            {brief.meetings.length ? brief.meetings.map((m) => (
              <div key={m.id} className="row"><span className="grow">{m.summary}</span><span className="mut">{dayOf(m.endedAt)}</span><button className="chip" onClick={() => openMeeting(m.id)}>Open</button></div>
            )) : <p className="mut">No meetings in the last two days.</p>}
          </section>
        </>
      )}
      <section id="myday-documents" aria-label="Documents">
        <h3>Documents</h3>
        <Upload />
        {docs.map((d) => <div key={d.id} className="row"><span className="grow">{d.name}</span><span className="mut">{clients.find((c) => c.id === d.client_id)?.name ?? 'Team'} · {d.chars.toLocaleString()} characters · {dayOf(d.created_at)}</span></div>)}
      </section>
    </div>
  )
}
