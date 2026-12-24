import { useState } from 'react'
import { ROLE_LABEL, ROOM_ZONES, type Role } from '@office/shared'
import { useAuth } from '../auth/store'
import OfficeSettings from './OfficeSettings'
import { act, loadClients, loadGuestRooms, loadInvites, loadPeople, loadRooms, useRecords } from './data'

/** Admin (M3, Q44): people and roles, invites, Leads and teams, private clients, guest rooms. */
export type AdminPage = 'people' | 'clients' | 'records' | 'rooms' | 'office'
export const ADMIN_PAGES: { id: AdminPage; label: string }[] = [
  { id: 'people', label: 'People & roles' },
  { id: 'clients', label: 'Leads & private clients' },
  { id: 'records', label: 'Rooms for clients' },
  { id: 'rooms', label: 'Guest room access' },
  { id: 'office', label: 'Office layout & theme' },
]
const ROLES: Role[] = ['admin', 'member', 'guest']
const ROOMS = ROOM_ZONES.filter((z) => !z.id.startsWith('pod_'))

function useError() {
  const [error, setError] = useState<string | null>(null)
  const run = (p: Promise<string | null>) => void p.then(setError)
  return { error, run }
}

function People() {
  const me = useAuth((s) => s.me)
  const people = useRecords(loadPeople).data ?? []
  const invites = useRecords(loadInvites).data ?? []
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member')
  const { error, run } = useError()
  return (
    <>
      <section>
        <h3>People</h3>
        <table className="admin-table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td>{p.name}{p.id === me?.id && <span className="mut"> (you)</span>}{p.isDemo && <span className="tag">Demo</span>}</td>
                <td className="mut">{p.email}</td>
                <td>
                  {p.isOwner ? <span className="role-badge admin">Owner</span> : (
                    <select aria-label={`Role of ${p.name}`} value={p.role} onChange={(e) => run(act('set_role', { person: p.id, new_role: e.target.value }))}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3>Invite someone</h3>
        <form className="row" onSubmit={(e) => {
          e.preventDefault()
          run(act('invite', { email: email.trim(), new_role: role }).then((err) => { if (!err) setEmail(''); return err }))
        }}>
          <input type="email" required aria-label="Email to invite" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select aria-label="Invite as" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <button className="mini" type="submit">Invite</button>
        </form>
        <p className="mut">They sign in with that email (a link is emailed to them) and join as the role you picked.</p>
        {invites.length > 0 && (
          <ul className="plain">
            {invites.map((i) => (
              <li key={i.email}>{i.email} · {ROLE_LABEL[i.role]} <button className="mini ghost" onClick={() => run(act('cancel_invite', { email: i.email }))}>Cancel</button></li>
            ))}
          </ul>
        )}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

function Clients() {
  const clients = useRecords(loadClients).data ?? []
  const people = (useRecords(loadPeople).data ?? []).filter((p) => p.role !== 'guest')
  const { error, run } = useError()
  return (
    <section>
      <h3>Leads, teams and private clients</h3>
      <p className="mut">The Lead approves a client's important changes (dates, status, team, privacy). Private clients are seen only by their team and admins.</p>
      <table className="admin-table">
        <thead><tr><th>Client</th><th>Lead</th><th>Team</th><th>Private</th></tr></thead>
        <tbody>
          {clients.map((c) => {
            const lead = c.team.find((t) => t.isLead)?.personId ?? ''
            return (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>
                  <select aria-label={`Lead of ${c.name}`} value={lead} onChange={(e) => run(act('set_client_lead', { client: c.id, person: e.target.value }, c.id))}>
                    {!lead && <option value="">No Lead</option>}
                    {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td className="chips">
                  {people.map((p) => {
                    const on = c.team.some((t) => t.personId === p.id)
                    return (
                      <label key={p.id} className={on ? 'chip on' : 'chip'}>
                        <input type="checkbox" checked={on} disabled={p.id === lead} onChange={() => run(act('set_client_team', { client: c.id, person: p.id, on_team: !on }, c.id))} />
                        {p.name.split(' ')[0]}
                      </label>
                    )
                  })}
                </td>
                <td>
                  <input type="checkbox" aria-label={`${c.name} is private`} checked={c.isPrivate} onChange={() => run(act('set_client_private', { client: c.id, private: !c.isPrivate }, c.id))} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** M4 (Q14): an admin gives a room to a client or a project; its wall then shows that record. */
function RoomRecords() {
  const clients = useRecords(loadClients).data ?? []
  const rooms = useRecords(loadRooms).data ?? []
  const { error, run } = useError()
  const valueOf = (zoneId: string) => {
    const r = rooms.find((x) => x.zoneId === zoneId)
    return r?.clientId ? `c:${r.clientId}` : r?.projectId ? `p:${r.projectId}` : ''
  }
  return (
    <section>
      <h3>Rooms for clients and projects</h3>
      <p className="mut">A room given to a client or project is its channel and its record: the wall screen shows status, the next milestone, open tasks and promises, and the timeline.</p>
      <table className="admin-table">
        <thead><tr><th>Room</th><th>Belongs to</th></tr></thead>
        <tbody>
          {ROOMS.map((z) => (
            <tr key={z.id}>
              <td>{z.name}</td>
              <td>
                <select aria-label={`${z.name} belongs to`} value={valueOf(z.id)} onChange={(e) => {
                  const [kind, id] = e.target.value.split(':')
                  const client = kind === 'c' ? id : kind === 'p' ? clients.find((c) => c.projects.some((p) => p.id === id))?.id : undefined
                  run(act('assign_room', { zone: z.id, client: kind === 'c' ? id : null, project: kind === 'p' ? id : null }, client))
                }}>
                  <option value="">Nobody (a shared room)</option>
                  {clients.map((c) => (
                    <optgroup key={c.id} label={c.name}>
                      <option value={`c:${c.id}`}>{c.name} (client)</option>
                      {c.projects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

function Rooms() {
  const guests = (useRecords(loadPeople).data ?? []).filter((p) => p.role === 'guest')
  const rooms = useRecords(loadGuestRooms).data ?? []
  const { error, run } = useError()
  return (
    <section>
      <h3>Guest room access</h3>
      <p className="mut">Guests join only the rooms ticked here, and call only people inside them. They see no records.</p>
      {guests.length === 0 && <p className="mut">No guests yet. Invite someone as a guest under People & roles.</p>}
      {guests.map((g) => (
        <div key={g.id} className="guest-rooms">
          <strong>{g.name}</strong>
          <div className="chips">
            {ROOMS.map((z) => {
              const on = rooms.some((r) => r.personId === g.id && r.zoneId === z.id)
              return (
                <label key={z.id} className={on ? 'chip on' : 'chip'}>
                  <input type="checkbox" checked={on} onChange={() => run(act('set_guest_room', { person: g.id, zone: z.id, allowed: !on }))} />
                  {z.name}
                </label>
              )
            })}
          </div>
        </div>
      ))}
      <p className="mut">Changes apply the next time the guest joins the office.</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

export function AdminMain({ page }: { page: AdminPage }) {
  const me = useAuth((s) => s.me)
  if (!me) return <div className="placeholder"><h2>Admin</h2><p className="mut">Admin needs sign-in: start the local database (pnpm db:start) and sign in as an admin.</p></div>
  if (me.role !== 'admin') return <div className="placeholder"><h2>Admin</h2><p className="mut">Only admins run the office.</p></div>
  return (
    <div className="placeholder admin">
      <h2>{ADMIN_PAGES.find((p) => p.id === page)?.label}</h2>
      {page === 'people' ? <People /> : page === 'clients' ? <Clients /> : page === 'records' ? <RoomRecords /> : page === 'office' ? <OfficeSettings /> : <Rooms />}
    </div>
  )
}
