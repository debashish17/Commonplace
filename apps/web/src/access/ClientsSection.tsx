import { useState } from 'react'
import { CLIENT_STATUS_LABEL, type ClientStatus } from '@office/shared'
import { useAuth } from '../auth/store'
import ClientPage from './ClientPage'
import { accessOf, loadClients, make, shownClients, useClientPick, useRecords, type ClientFilter } from './data'

const FILTERS: { id: ClientFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'mine', label: 'Mine' }, { id: 'at_risk', label: 'At risk' }]

/** Clients: the clients you may see, with your place on each; the page holds their records (M4). */
export function ClientsSidebar() {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data
  const { id, filter, query, adding, pick } = useClientPick()
  if (!me) return <div className="it muted">Sign in to see clients.</div>
  if (me.role === 'guest') return <div className="it muted">Guests see no client records.</div>
  const shown = shownClients(clients ?? [], filter, query, me.id)
  const open = clients?.find((c) => c.id === id)?.id ?? (adding ? null : clients?.[0]?.id)
  return (
    <>
      {me.role === 'admin' && <button className={adding ? 'it add on' : 'it add'} onClick={() => useClientPick.setState({ adding: true })}>+ Add client</button>}
      {clients && clients.length > 1 && (
        <>
          <input type="search" className="side-search" aria-label="Find a client" placeholder="Find by name, contact or project" value={query} onChange={(e) => useClientPick.setState({ query: e.target.value })} />
          <div className="seg" role="group" aria-label="Show">
            {FILTERS.map((f) => <button key={f.id} aria-pressed={filter === f.id} onClick={() => useClientPick.setState({ filter: f.id })}>{f.label}</button>)}
          </div>
        </>
      )}
      {shown.map((c) => {
        const mine = accessOf(c, me.id).mine
        return (
          <button key={c.id} className={c.id === open && !adding ? 'it on' : c.status === 'closed' ? 'it away' : 'it'} onClick={() => pick(c.id)}>
            <span className={`status-dot ${c.status}`} role="img" aria-label={CLIENT_STATUS_LABEL[c.status as ClientStatus]} title={CLIENT_STATUS_LABEL[c.status as ClientStatus]} />
            <span className="it-text">{c.name}</span>
            {c.isPrivate && <span className="tag">Private</span>}
            {mine === 'lead' && <span className="tag lead">Lead</span>}
            {mine === 'team' && <span className="tag">Team</span>}
          </button>
        )
      })}
      {clients?.length === 0 && <div className="it muted">{me.role === 'admin' ? 'No clients yet.' : 'No clients you can see.'}</div>}
      {clients && clients.length > 0 && shown.length === 0 && <div className="it muted">No client matches.</div>}
    </>
  )
}

/** Admins add clients (Q44); then its team, projects and room follow on its page. */
function AddClient({ first }: { first: boolean }) {
  const pick = useClientPick((s) => s.pick)
  const [name, setName] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const add = async () => {
    setBusy(true)
    const done = await make<string>('create_client', { client_name: name.trim(), private: isPrivate }, (id) => id)
    setBusy(false)
    if (done.ok) pick(done.data)
    else setError(done.error)
  }
  return (
    <div className="placeholder">
      <h2>{first ? 'Add your first client' : 'Add a client'}</h2>
      <p className="mut">Everything the office knows hangs on its clients: projects, promises, meetings, and what Ada can answer.</p>
      <form className="add-client" onSubmit={(e) => { e.preventDefault(); void add() }}>
        <label>Name<input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private: only its team and admins see it</label>
        <span>
          <button className="btn-dark small" type="submit" disabled={busy || !name.trim()}>Add client</button>
          {!first && <button className="mini ghost" type="button" onClick={() => useClientPick.setState({ adding: false })}>Cancel</button>}
        </span>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </div>
  )
}

export function ClientsMain() {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data
  const { id, adding } = useClientPick()
  if (!me) return <div className="placeholder"><h2>Clients</h2><p className="mut">Sign in to see clients.</p></div>
  if (me.role === 'guest') {
    return (
      <div className="placeholder">
        <h2>Clients</h2>
        <p className="mut">As a guest you join the rooms you're invited to. Client records, summaries and the brain stay with the team.</p>
      </div>
    )
  }
  if (!clients) return <div className="placeholder"><h2>Clients</h2><p className="mut">Loading…</p></div>
  if (me.role === 'admin' && (adding || clients.length === 0)) return <AddClient first={clients.length === 0} />
  const client = clients.find((c) => c.id === id) ?? clients[0]
  if (!client) return <div className="placeholder"><h2>Clients</h2><p className="mut">No clients you can see yet. An admin adds them, and puts you on their team.</p></div>
  return <ClientPage key={client.id} client={client} me={me} />
}
