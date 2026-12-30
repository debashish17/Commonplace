import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { CountedKind, OperatorNote, OperatorOffice, OperatorView } from '@office/shared'
import { supabase, useAuth } from '../auth/store'
import { go, keepForSignIn, link } from '../entry/route'
import Site from '../entry/Site'
import { sentence, serverUrl } from '../net/server'
import './operator.css'

/**
 * "/operator" (2026-12-28): for the person who runs this Commonplace (the owner of the first
 * office). The requests and notes sent from the site, every office, and how the site is used.
 */
async function call<T>(path: string, body?: unknown): Promise<T> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token
  const res = await fetch(`${serverUrl()}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token ?? ''}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const out = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw Object.assign(new Error(sentence(out.error ?? 'that did not work')), { status: res.status })
  return out
}

const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const when = (iso: string | null) => {
  if (!iso) return 'never'
  const mins = (Date.now() - new Date(iso).getTime()) / 60_000
  if (mins < 60) return `${Math.max(1, Math.round(mins))} min ago`
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`
  return day(iso)
}
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
const KIND_LABEL: Record<OperatorNote['kind'], string> = { access: 'Office request', feedback: 'Feedback', contact: 'Message' }

export default function Operator() {
  const phase = useAuth((s) => s.phase)
  const [view, setView] = useState<OperatorView | null>(null)
  const [error, setError] = useState<{ text: string; status?: number } | null>(null)
  const load = useCallback(() => {
    call<OperatorView>('/operator').then((v) => { setView(v); setError(null) }, (e: Error & { status?: number }) => setError({ text: e.message, status: e.status }))
  }, [])
  const signedIn = phase === 'signedIn' || phase === 'naming' || phase === 'noOffice'
  useEffect(() => { if (signedIn) load() }, [signedIn, load])

  const body = phase === 'signedOut' ? (
    <section className="op-gate">
      <p>Sign in with the account that owns this Commonplace.</p>
      <button className="btn-dark" onClick={() => { keepForSignIn('/operator'); go('/login') }}>Sign in</button>
    </section>
  ) : error?.status === 403 ? (
    <section className="op-gate"><p>{error.text}</p><p><a {...link('/')}>Back to the front page</a></p></section>
  ) : error ? (
    <section className="op-gate"><p role="alert">{error.text}</p><button className="btn-plain" onClick={load}>Try again</button></section>
  ) : !view ? (
    <p className="op-wait" role="status">Loading…</p>
  ) : (
    <Desk view={view} reload={load} />
  )
  return (
    <Site title="Operator · Commonplace" className="doc op">
      <header className="doc-head op-head">
        <h1>Operator</h1>
        {view && <button className="btn-plain" onClick={load}>Refresh</button>}
      </header>
      {body}
    </Site>
  )
}

function Desk({ view, reload }: { view: OperatorView; reload: () => void }) {
  const open = view.notes.filter((n) => n.status === 'new')
  const total = (k: CountedKind) => view.days.reduce((a, d) => a + (d.counts[k] ?? 0), 0)
  return (
    <>
      <section className="op-tiles" aria-label="At a glance">
        <Tile n={open.length} label="open requests and notes" />
        <Tile n={view.offices.length} label="team offices" />
        <Tile n={view.demos.open} label={`demos open now · ${view.demos.startedToday} started today`} />
        <Tile n={total('visit')} label="page visits, 30 days" />
      </section>
      <Notes notes={view.notes} reload={reload} />
      <Offices offices={view.offices} reload={reload} />
      <Use view={view} />
    </>
  )
}

const Tile = ({ n, label }: { n: number; label: string }) => (
  <div className="op-tile"><strong>{n.toLocaleString()}</strong><span>{label}</span></div>
)

function Notes({ notes, reload }: { notes: OperatorNote[]; reload: () => void }) {
  const [making, setMaking] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const done = async (n: OperatorNote, to: boolean) => {
    setBusy(n.id)
    await call('/operator/notes', { id: n.id, done: to }).then(reload, (e: Error) => setError(e.message))
    setBusy(null)
  }
  return (
    <section className="op-part" aria-labelledby="op-notes">
      <h2 id="op-notes">Requests and notes</h2>
      {error && <p className="op-error" role="alert">{error}</p>}
      {notes.length === 0 ? <p className="op-none">Nothing sent yet. Office requests, feedback and messages from the site show here.</p> : (
        <ul className="op-notes">
          {notes.map((n) => (
            <li key={n.id} className={n.status === 'done' ? 'done' : ''}>
              <div className="op-note-head">
                <span className={`op-kind ${n.kind}`}>{KIND_LABEL[n.kind]}</span>
                <span className="op-who">{n.name || n.email || 'Anonymous'}{n.name && n.email && <span className="op-mut"> · {n.email}</span>}</span>
                {n.signedIn && <span className="op-tag" title="Sent signed in: the address is the one they signed in with">signed in</span>}
                <span className="op-mut op-when">{day(n.createdAt)}{n.page && ` · from ${n.page}`}</span>
              </div>
              {n.team && <p className="op-team">{n.team}</p>}
              {n.message && <p className="op-message">{n.message}</p>}
              <div className="op-actions">
                {n.kind === 'access' && n.status === 'new' && !n.officeId && n.email && (
                  <button className="btn-dark" onClick={() => setMaking(making === n.id ? null : n.id)} aria-expanded={making === n.id}>Create office</button>
                )}
                {n.officeId && <span className="op-mut">Office made</span>}
                {n.email && <a className="btn-plain" href={`mailto:${n.email}`}>Write back</a>}
                <button className="btn-text" disabled={busy === n.id} onClick={() => void done(n, n.status === 'new')}>{n.status === 'new' ? 'Mark done' : 'Reopen'}</button>
              </div>
              {making === n.id && <MakeOffice note={n} done={() => { setMaking(null); reload() }} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** "Studio North, 6 people" -> "Studio North". */
const nameFrom = (team: string) => team.split(/[,(]/)[0].trim().slice(0, 60)

function MakeOffice({ note, done }: { note: OperatorNote; done: () => void }) {
  const [name, setName] = useState(nameFrom(note.team))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const make = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    await call('/operator/offices', { name, email: note.email }).then(done, (err: Error) => setError(err.message))
    setBusy(false)
  }
  return (
    <form className="op-make" onSubmit={(e) => void make(e)}>
      <label>Office name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus /></label>
      <p className="op-mut">{note.email} is invited as its owner. They sign in with that address (Google or an email link) and land in it as its admin.</p>
      <div className="op-actions"><button className="btn-dark" disabled={busy || !name.trim()}>{busy ? 'Making…' : 'Make the office'}</button></div>
      {error && <p className="op-error" role="alert">{error}</p>}
    </form>
  )
}

function Offices({ offices, reload }: { offices: OperatorOffice[]; reload: () => void }) {
  const [deleting, setDeleting] = useState<string | null>(null)
  return (
    <section className="op-part" aria-labelledby="op-offices">
      <h2 id="op-offices">Offices</h2>
      <div className="op-table-wrap">
        <table className="op-table">
          <thead>
            <tr><th scope="col">Office</th><th scope="col">Owner</th><th scope="col" className="num">People</th><th scope="col" className="num">Clients</th><th scope="col" className="num">Meetings</th><th scope="col" className="num">AI today</th><th scope="col" className="num">AI 7 days</th><th scope="col">Last active</th><th scope="col">Made</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {offices.map((o) => (
              <tr key={o.id}>
                <th scope="row">{o.name}{o.home && <span className="op-tag">yours</span>}</th>
                <td>{o.owner ?? (o.ownerInvited ? <span className="op-mut">{o.ownerInvited} (invited)</span> : <span className="op-mut">none</span>)}</td>
                <td className="num">{o.people}{o.invites > 0 && <span className="op-mut"> +{o.invites}</span>}</td>
                <td className="num">{o.clients}</td>
                <td className="num">{o.meetings}</td>
                <td className="num">{tokens(o.aiTokensToday)}</td>
                <td className="num">{tokens(o.aiTokensWeek)}</td>
                <td>{when(o.lastActive)}</td>
                <td>{day(o.createdAt)}</td>
                <td>{!o.home && <button className="btn-text op-danger" onClick={() => setDeleting(deleting === o.id ? null : o.id)} aria-expanded={deleting === o.id}>Delete</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="op-mut op-note">People counts who signed in; "+n" are invites not used yet. AI is in tokens.</p>
      {deleting && <DeleteOffice office={offices.find((o) => o.id === deleting)!} done={() => { setDeleting(null); reload() }} cancel={() => setDeleting(null)} />}
    </section>
  )
}

function DeleteOffice({ office, done, cancel }: { office: OperatorOffice; done: () => void; cancel: () => void }) {
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const remove = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    await call('/operator/offices/delete', { id: office.id, name: typed }).then(done, (err: Error) => setError(err.message))
    setBusy(false)
  }
  return (
    <form className="op-make op-delete" onSubmit={(e) => void remove(e)}>
      <p><strong>Delete {office.name}?</strong> Its records, messages, meetings and the accounts of its {office.people} people are gone for good. This cannot be undone.</p>
      <label>Type <strong>{office.name}</strong> to delete it<input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>
      <div className="op-actions">
        <button className="btn-dark op-danger-btn" disabled={busy || typed !== office.name}>{busy ? 'Deleting…' : 'Delete for good'}</button>
        <button type="button" className="btn-plain" onClick={cancel}>Keep it</button>
      </div>
      {error && <p className="op-error" role="alert">{error}</p>}
    </form>
  )
}

const STEPS: { kind: CountedKind; label: string }[] = [
  { kind: 'visit', label: 'Page visits' },
  { kind: 'demo', label: 'Demos started' },
  { kind: 'signin', label: 'Sign-ins' },
  { kind: 'request', label: 'Office requests' },
  { kind: 'office', label: 'Offices made' },
  { kind: 'error', label: 'Faults' },
]

function Use({ view }: { view: OperatorView }) {
  const total = (k: CountedKind) => view.days.reduce((a, d) => a + (d.counts[k] ?? 0), 0)
  const top = Math.max(1, total('visit'))
  const days = [...view.days].reverse()
  return (
    <section className="op-part" aria-labelledby="op-use">
      <h2 id="op-use">How the site is used <span className="op-mut">· last 30 days</span></h2>
      <p className="op-mut op-note">Counts only: a visit or a click adds one to that day's number. Nothing about who.</p>
      <ol className="op-funnel">
        {STEPS.map((s) => (
          <li key={s.kind}>
            <span className="op-funnel-label">{s.label}</span>
            <span className="op-funnel-bar"><span style={{ width: `${Math.max(total(s.kind) ? 1.5 : 0, (total(s.kind) / top) * 100)}%` }} /></span>
            <strong className="num">{total(s.kind).toLocaleString()}</strong>
          </li>
        ))}
      </ol>
      <div className="op-two">
        <Top title="Most visited pages" rows={view.pages.map((p) => ({ key: p.path, label: p.path, count: p.count }))} />
        <Top title="Most clicked" rows={view.clicks.map((c) => ({ key: `${c.path} ${c.label}`, label: `${c.label}`, sub: c.path, count: c.count }))} />
        <Top title="What broke" rows={view.faults.map((f) => ({ key: `${f.path} ${f.label}`, label: f.label, sub: f.path, count: f.count }))} />
      </div>
      {days.length > 0 && (
        <div className="op-table-wrap">
          <table className="op-table op-days">
            <caption className="sr-only">By day (UTC)</caption>
            <thead><tr><th scope="col">Day (UTC)</th>{STEPS.map((s) => <th key={s.kind} scope="col" className="num">{s.label}</th>)}</tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day}><th scope="row">{day(d.day)}</th>{STEPS.map((s) => <td key={s.kind} className="num">{d.counts[s.kind] ?? 0}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Top({ title, rows }: { title: string; rows: { key: string; label: string; sub?: string; count: number }[] }) {
  return (
    <div className="op-top">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="op-mut">None yet.</p> : (
        <ol>{rows.map((r) => <li key={r.key}><span>{r.label}{r.sub && <span className="op-mut"> on {r.sub}</span>}</span><strong className="num">{r.count.toLocaleString()}</strong></li>)}</ol>
      )}
    </div>
  )
}
