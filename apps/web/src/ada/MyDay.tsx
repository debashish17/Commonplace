import { useState } from 'react'
import type { Brief } from '@office/shared'
import { changed, loadClients, useClientPick, useRecords } from '../access/data'
import { supabase, useAuth } from '../auth/store'
import { useApp } from '../app/store'
import { call, loadBrief, openAda } from './store'

/**
 * My day (M8): the morning brief from Ada, your open tasks, promises coming due on your clients,
 * and documents. Uploads go to your own private folder; the office reads their text into the brain.
 */
type Doc = { id: string; name: string; client_id: string | null; chars: number; created_at: string }
const loadDocs = async (): Promise<Doc[]> => {
  if (!supabase) return []
  const { data } = await supabase.from('documents').select('id, name, client_id, chars, created_at').order('created_at', { ascending: false }).limit(30)
  return (data ?? []) as Doc[]
}
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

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
  const brief = useRecords<Brief | null>(() => (me && me.role !== 'guest' ? loadBrief().catch(() => null) : Promise.resolve(null)), me?.id ?? '').data
  const docs = useRecords(loadDocs).data ?? []
  const clients = useRecords(loadClients).data ?? []
  const setSection = useApp((s) => s.setSection)
  const pick = useClientPick((s) => s.pick)
  const open = (clientId: string) => { pick(clientId); setSection('clients') }
  if (!me || me.role === 'guest') return <div className="placeholder"><h2>My day</h2><p className="mut">My day is for members and admins.</p></div>
  return (
    <div className="placeholder myday">
      <h2>My day</h2>
      <section aria-label="Brief">
        <h3>Morning brief from Ada</h3>
        <div className="brief">{brief ? brief.lines.map((l, i) => <div key={i}>{l}</div>) : <span className="mut">Loading…</span>}</div>
        <p><button className="chip" onClick={() => openAda('Draft a follow-up email to Acme')}>Ask Ada for a follow-up draft</button> <button className="chip" onClick={() => openAda()}>Talk to Ada</button></p>
      </section>
      {brief && (
        <>
          <section aria-label="My tasks">
            <h3>My tasks</h3>
            {brief.tasks.length ? brief.tasks.map((t, i) => (
              <div key={i} className="row"><span className="grow">{t.title} <span className="mut">· {t.project}, {t.client}</span></span><span className={t.status === 'blocked' ? 'overdue' : 'mut'}>{t.status.replace('_', ' ')}</span>{t.dueDate && <span className="mut">{day(t.dueDate)}</span>}<button className="chip" onClick={() => open(t.clientId)}>Open</button></div>
            )) : <p className="mut">No open tasks.</p>}
          </section>
          <section aria-label="Promises due">
            <h3>Promises coming due</h3>
            {brief.promisesDue.length ? brief.promisesDue.map((p, i) => (
              <div key={i} className="row"><span className="grow">{p.text} <span className="mut">· {p.client}</span></span><span className={p.overdue ? 'overdue' : 'mut'}>{p.overdue ? 'Overdue ' : ''}{day(p.dueDate)}</span><button className="chip" onClick={() => open(p.clientId)}>Open</button></div>
            )) : <p className="mut">Nothing due in the next three weeks.</p>}
          </section>
        </>
      )}
      <section aria-label="Documents">
        <h3>Documents</h3>
        <Upload />
        {docs.map((d) => <div key={d.id} className="row"><span className="grow">{d.name}</span><span className="mut">{clients.find((c) => c.id === d.client_id)?.name ?? 'Team'} · {d.chars.toLocaleString()} characters · {day(d.created_at)}</span></div>)}
      </section>
    </div>
  )
}
