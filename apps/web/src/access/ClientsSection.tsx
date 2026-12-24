import { abilitiesFor, ROLE_LABEL } from '@office/shared'
import { useAuth } from '../auth/store'
import { accessOf, loadClients, loadPeople, useClientPick, useRecords } from './data'

const STATUS: Record<string, string> = { active: 'Active', at_risk: 'At risk', paused: 'Paused', closed: 'Closed' }

/** Clients, M3 slice: the clients you may see, with your place on each. Records arrive in M4. */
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
  const people = useRecords(loadPeople).data ?? []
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
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone'
  const can = abilitiesFor(me.role, accessOf(client, me.id))
  const lead = client.team.find((t) => t.isLead)
  return (
    <div className="placeholder client-page">
      <h2>{client.name}</h2>
      <p className="mut">
        {STATUS[client.status] ?? client.status} · {client.isPrivate ? 'Private: only its team and admins see it' : 'Everyone in the office (not guests) sees it'}
      </p>
      <section>
        <h3>Team</h3>
        <ul className="plain">
          {client.team.map((t) => (
            <li key={t.personId}>{nameOf(t.personId)}{t.isLead && <span className="tag lead">Lead</span>}{t.personId === me.id && <span className="mut"> (you)</span>}</li>
          ))}
          {!lead && <li className="mut">No Lead yet: an admin can pick one.</li>}
        </ul>
      </section>
      <section>
        <h3>Projects</h3>
        <ul className="plain">{client.projects.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
      </section>
      <section aria-label="What you can do">
        <h3>What you can do here, as {me.isOwner ? 'Owner' : ROLE_LABEL[me.role]}{accessOf(client, me.id).mine === 'lead' ? ' and Lead' : ''}</h3>
        <ul className="plain checks">{can.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>
      <p className="mut">Records, timeline and room summaries for each client arrive with M4.</p>
    </div>
  )
}
