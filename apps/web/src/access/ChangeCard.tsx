import { useState } from 'react'
import { APPROVER, shortDate } from '@office/shared'
import { decide, type Change } from './data'

const STATUS = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', stale: 'Out of date' } as const

/** One proposed change: what, for whom, who asked, and Approve / Reject for those who may. */
export default function ChangeCard({ change, clientName, canDecide, nameOf }: {
  change: Change
  clientName: string
  canDecide: boolean
  nameOf: (id: string | null) => string
}) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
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
          {clientName} · {change.source === 'person' ? `asked by ${nameOf(change.proposedBy)}` : `from ${change.source}`} · {shortDate(change.createdAt)}
        </span>
      </div>
      <span className={`kind ${change.kind}`}>{change.kind === 'important' ? 'Important' : 'Everyday'}</span>
      {change.status === 'pending' ? (
        canDecide ? (
          <span className="change-actions">
            <button className="mini approve" disabled={busy} onClick={() => void run(true)}>Approve</button>
            <button className="mini ghost" disabled={busy} onClick={() => void run(false)}>Reject</button>
          </span>
        ) : <span className="mut">Waiting for {APPROVER[change.kind]}</span>
      ) : (
        <span className="mut">{STATUS[change.status]}{change.decidedBy ? ` by ${nameOf(change.decidedBy)}` : ''}</span>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  )
}
