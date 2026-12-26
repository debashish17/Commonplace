import { useState } from 'react'
import { APPROVER, STATUS_LABELS, canChangeEveryday, canChangeImportant, changedRecordName, fieldChanges, summaryOf } from '@office/shared'
import { useAuth, type Me } from '../auth/store'
import { accessOf, dayOf, decide, loadClients, loadPeople, useRecords, type Change, type ClientRow, type PersonRow } from './data'

const STATUS = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', stale: 'Out of date' } as const

/** Whether you may approve this change: the Lead or an admin for important ones, the team for the rest. */
export function mayDecide(me: Me | null, clients: readonly ClientRow[], change: Pick<Change, 'clientId' | 'kind'>): boolean {
  const client = clients.find((c) => c.id === change.clientId)
  if (!me || !client) return false
  return (change.kind === 'important' ? canChangeImportant : canChangeEveryday)(me.role, accessOf(client, me.id))
}

/** One value of a proposed change, to correct before approving it. */
function ValueField({ change, field, label, value, staff, onChange }: {
  change: Change; field: string; label: string; value: string | null; staff: PersonRow[]; onChange: (v: string | null) => void
}) {
  const props = { 'aria-label': label, value: value ?? '', onChange: (e: { target: { value: string } }) => onChange(e.target.value || null) }
  if (field === 'due_date') return <input type="date" {...props} />
  if (field === 'status') return <select {...props}>{Object.entries(STATUS_LABELS[change.target]).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
  if (field === 'owner_id') return <select {...props}><option value="">Nobody</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
  return <input maxLength={field === 'note' ? 500 : 200} {...props} />
}

function EditFirst({ change, staff, nameOf, onDone }: { change: Change; staff: PersonRow[]; nameOf: (id: string) => string | undefined; onDone: (error: string | null) => void }) {
  const [fields, setFields] = useState(change.fields)
  const [busy, setBusy] = useState(false)
  const edited = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== change.fields[k]))
  const summary = Object.keys(edited).length ? summaryOf({ ...change, fields }, nameOf) : change.summary
  return (
    <form className="change-edit" aria-label="Edit first" onSubmit={(e) => {
      e.preventDefault()
      setBusy(true)
      void decide(change, true, edited, summary).then((error) => { setBusy(false); onDone(error) })
    }}>
      {fieldChanges(change, nameOf).map((v) => (
        <label key={v.field}>{v.label}
          <ValueField change={change} field={v.field} label={v.label} value={fields[v.field] ?? null} staff={staff} onChange={(value) => setFields({ ...fields, [v.field]: value })} />
        </label>
      ))}
      <button className="mini approve" type="submit" disabled={busy}>Approve as edited</button>
      <button className="mini ghost" type="button" onClick={() => onDone(null)}>Cancel</button>
      <span className="mut">Saves as: {summary}</span>
    </form>
  )
}

/**
 * One proposed change: what it does to the record (before → after, from its values and not only
 * its wording), where it came from, and Approve, Edit first or Reject for those who may.
 */
export default function ChangeCard({ change }: { change: Change }) {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data ?? []
  const people = useRecords(loadPeople).data ?? []
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name
  const who = (id: string | null) => (id && nameOf(id)) || 'someone who left'
  const values = fieldChanges(change, nameOf)
  const record = change.action === 'create' ? '' : changedRecordName(change)
  const from = change.source === 'meeting' ? 'from a meeting' : change.via ? `asked by ${who(change.proposedBy)} via ${change.via}` : change.source === 'ai' ? `asked of Ada by ${who(change.proposedBy)}` : `asked by ${who(change.proposedBy)}`
  const run = async (approve: boolean) => {
    setBusy(true)
    setError(await decide(change, approve))
    setBusy(false)
  }
  return (
    <article className={`change ${change.kind} ${change.status}`} aria-label={change.summary}>
      <div className="change-main">
        <strong>{change.summary}</strong>
        <span className="mut">
          {clients.find((c) => c.id === change.clientId)?.name ?? 'A client'}{record && !change.summary.includes(record) ? ` · ${record}` : ''} · {from} · {dayOf(change.createdAt)}
        </span>
        {values.length > 0 && !editing && (
          <dl className="change-values">
            {values.map((v) => (
              <div key={v.field}>
                <dt>{v.label}</dt>
                <dd>{change.action === 'update' && <><span className="was">{v.from ?? 'none'}</span><span aria-label="becomes"> → </span></>}<b>{v.to ?? 'none'}</b></dd>
              </div>
            ))}
          </dl>
        )}
        {change.quote?.split('\n').map((line) => <blockquote key={line}>{line}</blockquote>)}
      </div>
      <span className={`kind ${change.kind}`}>{change.kind === 'important' ? 'Important' : 'Everyday'}</span>
      {change.status !== 'pending' ? (
        <span className="mut">{STATUS[change.status]}{change.decidedBy ? ` by ${who(change.decidedBy)}` : ''}{change.decidedVia ? ` via ${change.decidedVia}` : ''}{change.editedBy ? ', after an edit' : ''}</span>
      ) : !mayDecide(me, clients, change) ? (
        <span className="mut">Waiting for {APPROVER[change.kind]}</span>
      ) : !editing && (
        <span className="change-actions">
          <button className="mini approve" disabled={busy} onClick={() => void run(true)}>Approve</button>
          {change.action !== 'delete' && values.length > 0 && <button className="mini" disabled={busy} onClick={() => setEditing(true)}>Edit first</button>}
          <button className="mini ghost" disabled={busy} onClick={() => void run(false)}>Reject</button>
        </span>
      )}
      {editing && (
        <EditFirst change={change} nameOf={nameOf} staff={people.filter((p) => p.role !== 'guest')}
          onDone={(problem) => { setError(problem); setEditing(false) }} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  )
}
