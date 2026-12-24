import { useState, type ComponentType } from 'react'
import { ROLE_LABEL, ROOM_ZONES, type Role } from '@office/shared'
import { create } from 'zustand'
import { useAuth } from '../auth/store'
import AiUsage from './AiUsage'
import OfficeSettings from './OfficeSettings'
import { LeadSelect, PrivateBox, TeamChips } from './client/Team'
import { useAct } from './client/fields'
import { act, loadClients, loadGuestRooms, loadInvites, loadPeople, loadRooms, useRecords, type PersonRow } from './data'

/** Admin (M3, Q44): people and roles, invites, Leads and teams, private clients, rooms, the AI's use. */
export type AdminPage = 'people' | 'clients' | 'records' | 'rooms' | 'office' | 'ai'
const ADMIN_PAGES: { id: AdminPage; label: string }[] = [
  { id: 'people', label: 'People & roles' },
  { id: 'clients', label: 'Leads & private clients' },
  { id: 'records', label: 'Rooms for clients' },
  { id: 'rooms', label: 'Guest room access' },
  { id: 'office', label: 'Office layout & theme' },
  { id: 'ai', label: 'AI usage' },
]
export const useAdminPage = create<{ page: AdminPage; open: (page: AdminPage) => void }>((set) => ({ page: 'people', open: (page) => set({ page }) }))

export function AdminSidebar() {
  const { page, open } = useAdminPage()
  return ADMIN_PAGES.map((p) => <button key={p.id} className={p.id === page ? 'it on' : 'it'} onClick={() => open(p.id)}>{p.label}</button>)
}
const ROLES: Role[] = ['admin', 'member', 'guest']
const ROOMS = ROOM_ZONES.filter((z) => !z.id.startsWith('pod_'))

/** Removing somebody asks once, where they stand in the list. */
function RemovePerson({ person, run }: { person: PersonRow; run: (p: Promise<string | null>) => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <button className="mini ghost" aria-label={`Remove ${person.name}`} onClick={() => setAsking(true)}>Remove</button>
  return (
    <span className="confirm" role="group" aria-label={`Remove ${person.name}?`}>
      <span className="mut">They lose the office at once. What they did stays; their tasks have no owner.</span>
      <button className="mini danger" onClick={() => { setAsking(false); run(act('remove_person', { person: person.id })) }}>Remove {person.name.split(' ')[0]}</button>
      <button className="mini ghost" autoFocus onClick={() => setAsking(false)}>Keep</button>
    </span>
  )
}

function People() {
  const me = useAuth((s) => s.me)
  const people = useRecords(loadPeople).data ?? []
  const invites = useRecords(loadInvites).data ?? []
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member')
  const { error, run } = useAct()
  return (
    <>
      <section>
        <h3>People</h3>
        <table className="admin-table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th aria-label="Remove" /></tr></thead>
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
                <td>{!p.isOwner && p.id !== me?.id && <RemovePerson person={p} run={run} />}</td>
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
  const staff = (useRecords(loadPeople).data ?? []).filter((p) => p.role !== 'guest')
  const { error, run } = useAct()
  return (
    <section>
      <h3>Leads, teams and private clients</h3>
      <p className="mut">The Lead approves a client's important changes (dates, status, team, privacy). Private clients are seen only by their team and admins.</p>
      <table className="admin-table">
        <thead><tr><th>Client</th><th>Lead</th><th>Team</th><th>Private</th></tr></thead>
        <tbody>
          {clients.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td><LeadSelect client={c} staff={staff} run={run} /></td>
              <td><TeamChips client={c} staff={staff} run={run} /></td>
              <td><PrivateBox client={c} run={run} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {clients.length === 0 && <p className="mut">No clients yet. Add the first one under Clients.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** M4 (Q14): an admin gives a room to a client or a project; its wall then shows that record. */
function RoomRecords() {
  const clients = useRecords(loadClients).data ?? []
  const rooms = useRecords(loadRooms).data ?? []
  const { error, run } = useAct()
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
  const { error, run } = useAct()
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
      <p className="mut">Changes apply at once, also to a guest who is in the office now.</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

const PAGE: Record<AdminPage, ComponentType> = { people: People, clients: Clients, records: RoomRecords, rooms: Rooms, office: OfficeSettings, ai: AiUsage }

export function AdminMain() {
  const me = useAuth((s) => s.me)
  const page = useAdminPage((s) => s.page)
  if (!me) return <div className="placeholder"><h2>Admin</h2><p className="mut">Admin needs sign-in{import.meta.env.DEV ? ': start the local database (pnpm db:start) and sign in as an admin' : ''}.</p></div>
  if (me.role !== 'admin') return <div className="placeholder"><h2>Admin</h2><p className="mut">Only admins run the office.</p></div>
  const Page = PAGE[page]
  return (
    <div className="placeholder admin">
      <h2>{ADMIN_PAGES.find((p) => p.id === page)?.label}</h2>
      <Page />
    </div>
  )
}
