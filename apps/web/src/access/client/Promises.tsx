import { PROMISE_STATUS_LABEL, PromiseStatus, shortDate } from '@office/shared'
import type { ClientRow, PersonRow, Promise_ } from '../data'
import { AddRow, DateField, EditableText, OwnerSelect, Remove, save } from './fields'

function PromiseRow({ p, staff }: { p: Promise_; staff: PersonRow[] }) {
  const update = (fields: Record<string, string | null>, summary: string) => void save({ target: 'promise', action: 'update', targetId: p.id, fields, summary: summary.slice(0, 300) })
  return (
    <tr className={`promise ${p.status}`}>
      <td><EditableText value={p.text} label="Promise" maxLength={300} onSave={(text) => update({ text }, `Promise now reads: ${text}`)} /></td>
      <td><DateField value={p.dueDate} label={`Promise date: ${p.text}`} onSave={(v) => update({ due_date: v }, v ? `Promise due ${shortDate(v)}: ${p.text}` : `Promise without a date: ${p.text}`)} /></td>
      <td>
        <select aria-label={`Promise: ${p.text}`} value={p.status} onChange={(e) => update({ status: e.target.value }, `Promise ${PROMISE_STATUS_LABEL[e.target.value as PromiseStatus].toLowerCase()}: ${p.text}`)}>
          {PromiseStatus.options.map((st) => <option key={st} value={st}>{PROMISE_STATUS_LABEL[st]}</option>)}
        </select>
      </td>
      <td className="end">
        <OwnerSelect value={p.ownerId} people={staff} label={`Promise owner: ${p.text}`} onSave={(id, name) => update({ owner_id: id }, `Promise now ${id ? `${name}'s` : "nobody's"}: ${p.text}`)} />
        <Remove name={`the promise: ${p.text}`} onRemove={() => void save({ target: 'promise', action: 'delete', targetId: p.id, fields: {}, summary: `Remove promise: ${p.text}`.slice(0, 300) })} />
      </td>
    </tr>
  )
}

/** What was promised to the client, to whom it falls and by when. */
export default function Promises({ client, promises, staff, me }: { client: ClientRow; promises: Promise_[] | undefined; staff: PersonRow[]; me: string }) {
  return (
    <section aria-label="Promises">
      <h3>Promises to {client.name}</h3>
      <table className="records"><tbody>{promises?.map((p) => <PromiseRow key={p.id} p={p} staff={staff} />)}</tbody></table>
      <AddRow dated label={`New promise to ${client.name}`} placeholder="Add a promise…" maxLength={300} onAdd={(text, date) => void save({ target: 'promise', action: 'create', targetId: null,
        fields: { client_id: client.id, text, owner_id: me, ...(date ? { due_date: date } : {}) }, summary: `Promise: ${text}`.slice(0, 300) })} />
    </section>
  )
}
