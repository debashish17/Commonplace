import { useAuth } from '../auth/store'
import ClientPage from './ClientPage'
import { accessOf, loadClients, useClientPick, useRecords } from './data'

/** Clients: the clients you may see, with your place on each; the page holds their records (M4). */
export function ClientsSidebar() {
  const me = useAuth((s) => s.me)
  const { data } = useRecords(loadClients)
  const picked = useClientPick((s) => s.id)
  const pick = useClientPick((s) => s.pick)
  if (!me) return <div className="it muted">Sign in to see clients.</div>
  if (me.role === 'guest') return <div className="it muted">Guests see no client records.</div>
  return (
    <>
      {(data ?? []).map((c) => {
        const mine = accessOf(c, me.id).mine
        return (
          <button key={c.id} className={c.id === picked ? 'it on' : 'it'} onClick={() => pick(c.id)}>
            <span className="it-text">{c.name}</span>
            {c.isPrivate && <span className="tag">Private</span>}
            {mine === 'lead' && <span className="tag lead">Lead</span>}
            {mine === 'team' && <span className="tag">Team</span>}
          </button>
        )
      })}
      {data?.length === 0 && <div className="it muted">No clients you can see.</div>}
    </>
  )
}

export function ClientsMain() {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data
  const picked = useClientPick((s) => s.id)
  if (!me) return <div className="placeholder"><h2>Clients</h2><p className="mut">Sign in to see clients.</p></div>
  if (me.role === 'guest') {
    return (
      <div className="placeholder">
        <h2>Clients</h2>
        <p className="mut">As a guest you join the rooms you're invited to. Client records, summaries and the brain stay with the team.</p>
      </div>
    )
  }
  const client = clients?.find((c) => c.id === picked) ?? clients?.[0]
  if (!client) return <div className="placeholder"><h2>Clients</h2><p className="mut">{clients ? 'No clients you can see.' : 'Loading…'}</p></div>
  return <ClientPage key={client.id} client={client} me={me} />
}
