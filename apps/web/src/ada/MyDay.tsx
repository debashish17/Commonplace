import { useState } from 'react'
import type { Brief } from '@office/shared'
import { save } from '../access/client/fields'
import { changed, dayOf, loadClients, ownClient, useClientPick, useRecords } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { supabase, useAuth } from '../auth/store'
import { useApp } from '../app/store'
import { notify } from '../net/room'
import { Draft } from './AdaChat'
import { call, openAda } from './store'
import Pal from '../pals/Pal'
import Dance from '../pals/Dance'

/**
 * My day (M8): the morning brief from Ada with what to do first, your open tasks to tick off,
 * promises coming due on your clients, recent meetings, what Ada drafted for you, and documents.
 * Uploads go to your own private folder; the office reads their text into the brain.
 */
const PARTS = [
  { id: 'brief', label: 'Brief' },
  { id: 'tasks', label: 'My tasks' },
  { id: 'promises', label: 'Promises coming due' },
  { id: 'meetings', label: 'Recent meetings' },
  { id: 'drafts', label: 'Drafts from Ada' },
  { id: 'documents', label: 'Documents' },
] as const

/** The brief, once for the page and its sidebar; null when nobody is signed in. */
const loadMyBrief = async (): Promise<Brief | null> => (useAuth.getState().me ? call<Brief>('/brief') : null)

type Doc = { id: string; name: string; client_id: string | null; chars: number; created_at: string }
const loadDocs = async (): Promise<Doc[]> => {
  if (!supabase) return []
  const { data, error } = await supabase.from('documents').select('id, name, client_id, chars, created_at').order('created_at', { ascending: false }).limit(30)
  if (error) throw new Error(error.message)
  return data as Doc[]
}
type SavedDraft = { id: string; title: string; body: string; created_at: string }
const loadDrafts = async (): Promise<SavedDraft[]> => {
  if (!supabase) return []
  const { data, error } = await supabase.from('ada_drafts').select('id, title, body, created_at').order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return data as SavedDraft[]
}

function Drafts() {
  const { data: drafts, error } = useRecords(loadDrafts)
  const remove = async (d: SavedDraft) => {
    const { error } = await supabase!.from('ada_drafts').delete().eq('id', d.id)
    if (error) notify('That draft could not be removed. Try again.')
    changed()
  }
  return (
    <section id="myday-drafts" aria-label="Drafts from Ada">
      <h3>Drafts from Ada</h3>
      {drafts?.map((d) => (
        <details key={d.id} className="kept-draft">
          <summary><span className="grow">{d.title}</span> <span className="mut">{dayOf(d.created_at)}</span></summary>
          <Draft title={d.title} body={d.body} onRemove={() => void remove(d)} />
        </details>
      ))}
      {!drafts?.length && <p className="mut">{error ? 'Your drafts could not be loaded.' : 'Ada keeps here what she writes for you. She never sends anything.'}</p>}
    </section>
  )
}

/** One of your tasks, to tick off: done at once, or sent for approval when somebody else decides. */
function MyTask({ task: t, today, onOpen }: { task: Brief['tasks'][number]; today: string; onOpen: () => void }) {
  const [ticked, setTicked] = useState(false)
  const done = async () => {
    setTicked(true)
    const went = await save({ target: 'task', action: 'update', targetId: t.id, fields: { status: 'done' }, summary: `${t.title}: done` })
    if (!went) setTicked(false)
  }
  return (
    <div className="row">
      <input type="checkbox" aria-label={`Done: ${t.title}`} checked={ticked} disabled={ticked} onChange={() => void done()} />
      <span className="grow">{t.title} <span className="mut">· {t.project}, {t.client}</span></span>
      <span className={t.status === 'blocked' ? 'overdue' : 'mut'}>{t.status.replace('_', ' ')}</span>
      {t.dueDate && <span className={t.dueDate < today ? 'overdue' : 'mut'}>{dueDay(t.dueDate)}</span>}
      <button className="chip" onClick={onOpen}>Open</button>
    </div>
  )
}

/** "Fri 10 Jan" for a due date, which is a plain day. */
const dueDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

export function MyDaySidebar() {
  const me = useAuth((s) => s.me)
  const brief = useRecords(loadMyBrief).data
  const drafts = useRecords(loadDrafts).data
  if (!me) return <div className="it muted">Sign in to see your day.</div>
  const count: Partial<Record<(typeof PARTS)[number]['id'], number>> = { tasks: brief?.tasks.length, promises: brief?.promisesDue.length, meetings: brief?.meetings.length, drafts: drafts?.length }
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
  const [danced, setDanced] = useState(0)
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
        setDanced((n) => n + 1)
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
        {busy ? <><Pal size={14} play="sizeSwap" />Reading…</> : 'Upload a document'}
        <input type="file" hidden aria-label="Upload a document" accept=".pdf,.docx,.txt,.md" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
      </label>
      <span className="mut">PDF, Word .docx or text, up to 10 MB.</span>
      {note && <p className="mut pal-line" role="status">{danced > 0 && <Dance key={danced} size={22} />}{note}</p>}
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
  if (!me) return <div className="placeholder"><h2>My day</h2><p className="mut">Sign in to see your day.</p></div>
  return (
    <div className="placeholder myday">
      <h2>My day</h2>
      <section id="myday-brief" aria-label="Brief">
        <h3>Morning brief from Ada</h3>
        {brief && brief.first.length > 0 && (
          <div className="first">
            <b>{brief.first.length === 1 ? 'First today' : `${brief.first.length === 2 ? 'Two' : 'Three'} things first today`}</b>
            <ol>{brief.first.map((f) => <li key={f.text}><button onClick={() => (f.open === 'approvals' ? setSection('approvals') : openClient(f.clientId))}>{f.text}</button></li>)}</ol>
          </div>
        )}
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
            {brief.tasks.length ? brief.tasks.map((t) => <MyTask key={t.id} task={t} today={brief.date} onOpen={() => openClient(t.clientId)} />) : <p className="mut">No open tasks.</p>}
          </section>
          <section id="myday-promises" aria-label="Promises due">
            <h3>Promises coming due</h3>
            {brief.promisesDue.length ? brief.promisesDue.map((p) => (
              <div key={p.id} className="row"><span className="grow">{p.text} <span className="mut">· {p.client}</span></span><span className={p.overdue ? 'overdue' : 'mut'}>{p.overdue ? 'Overdue ' : ''}{dueDay(p.dueDate)}</span><button className="chip" onClick={() => openClient(p.clientId)}>Open</button></div>
            )) : <p className="mut">Nothing due in the next three weeks.</p>}
          </section>
          <section id="myday-meetings" aria-label="Recent meetings">
            <h3>Recent meetings</h3>
            {brief.meetings.length ? brief.meetings.map((m) => (
              <div key={m.id} className="row"><span className="grow">{m.summary}{m.waiting > 0 && <> <span className="waiting">{m.waiting === 1 ? '1 change waits' : `${m.waiting} changes wait`} for approval</span></>}</span><span className="mut">{dayOf(m.endedAt)}</span><button className="chip" onClick={() => openMeeting(m.id)}>Open</button></div>
            )) : <p className="mut">No meetings in the last two days.</p>}
          </section>
        </>
      )}
      <Drafts />
      <section id="myday-documents" aria-label="Documents">
        <h3>Documents</h3>
        <Upload />
        {docs.map((d) => <div key={d.id} className="row"><span className="grow">{d.name}</span><span className="mut">{clients.find((c) => c.id === d.client_id)?.name ?? 'Team'} · {d.chars.toLocaleString()} characters · {dayOf(d.created_at)}</span></div>)}
      </section>
    </div>
  )
}
