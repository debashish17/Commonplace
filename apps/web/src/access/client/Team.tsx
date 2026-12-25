import { act, type ClientRow, type PersonRow } from '../data'
import { Remove, useAct } from './fields'

type Run = (p: Promise<string | null>) => void
type Props = { client: ClientRow; staff: readonly PersonRow[]; run: Run }

const leadOf = (client: ClientRow) => client.team.find((t) => t.isLead)?.personId ?? ''

export function LeadSelect({ client, staff, run }: Props) {
  const lead = leadOf(client)
  return (
    <select aria-label={`Lead of ${client.name}`} value={lead} onChange={(e) => run(act('set_client_lead', { client: client.id, person: e.target.value }, client.id))}>
      {!lead && <option value="">No Lead</option>}
      {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  )
}

export function TeamChips({ client, staff, run }: Props) {
  const lead = leadOf(client)
  return (
    <div className="chips">
      {staff.map((p) => {
        const on = client.team.some((t) => t.personId === p.id)
        return (
          <label key={p.id} className={on ? 'chip on' : 'chip'} title={p.name}>
            <input type="checkbox" checked={on} disabled={p.id === lead} onChange={() => run(act('set_client_team', { client: client.id, person: p.id, on_team: !on }, client.id))} />
            {p.name.split(' ')[0]}
          </label>
        )
      })}
    </div>
  )
}

export const PrivateBox = ({ client, run }: Omit<Props, 'staff'>) => (
  <input type="checkbox" aria-label={`${client.name} is private`} checked={client.isPrivate} onChange={() => run(act('set_client_private', { client: client.id, private: !client.isPrivate }, client.id))} />
)

/** On the client's own page, for its Lead and admins (Q45): who is on it, and who may see it. */
export default function TeamEditor({ client, staff, me }: { client: ClientRow; staff: PersonRow[]; me: string }) {
  const { error, run } = useAct()
  const admin = staff.find((p) => p.id === me)?.role === 'admin'
  const handover = leadOf(client) === me && !admin
  return (
    <section className="team-editor" aria-label="Team and privacy">
      <label>Lead <LeadSelect client={client} staff={staff} run={run} />{handover && <span className="mut">Picking someone else hands {client.name} over to them.</span>}</label>
      <div>Team <TeamChips client={client} staff={staff} run={run} /></div>
      <label><PrivateBox client={client} run={run} /> Private: only the team and admins see it, and only they enter its room.</label>
      {admin && <div>Added by mistake, or asked to be forgotten? <Remove name={client.name} button={`Remove ${client.name}`}
        warning={`Everything filed under ${client.name} goes for good: projects, promises, history and brain pages. For finished work, set its status to Closed instead.`}
        onRemove={() => run(act('delete_client', { client: client.id }))} /></div>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
