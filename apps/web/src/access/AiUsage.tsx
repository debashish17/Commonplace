import { AI_FEATURE_LABEL, type AiFeature, type AiUsageReport, type AiUsageRow } from '@office/shared'
import { call } from '../ada/store'
import { useRecords } from './data'

const loadUsage = () => call<AiUsageReport>('/usage')

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const dollars = (usd: number) => (usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toFixed(2)}`)

const Tile = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="stat"><span className="stat-label">{label}</span><strong>{value}</strong>{note && <span className="mut">{note}</span>}</div>
)

function Rows({ head, rows, nameOf = (n) => n }: { head: string; rows: AiUsageRow[]; nameOf?: (name: string) => string }) {
  const priced = rows.some((r) => r.cost !== null)
  return (
    <table className="admin-table numbers">
      <thead><tr><th>{head}</th><th>Requests</th><th>Tokens</th>{priced && <th>Cost</th>}</tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}><td>{nameOf(r.name)}</td><td>{r.requests.toLocaleString('en')}</td><td>{r.tokens.toLocaleString('en')}</td>{priced && <td>{dollars(r.cost ?? 0)}</td>}</tr>
        ))}
      </tbody>
    </table>
  )
}

/** Admin: what the AI is used for (AI gap 7). Counts only: nobody's questions are kept. */
export default function AiUsage() {
  const { data: report, error } = useRecords(loadUsage)
  if (!report) return <p className="mut">{error ?? 'Loading…'}</p>
  const { total, limits } = report
  return (
    <>
      <p className="mut">
        {report.model ? <>The last {report.days} days, answered by <strong>{report.model}</strong>.</> : 'No model is set up, so the office answers offline and uses nothing.'}
        {' '}Only counts are kept, never what was asked.
      </p>
      <div className="stats">
        <Tile label="Requests" value={compact.format(total.requests)} note={`${compact.format(total.calls)} calls to the model`} />
        <Tile label="Tokens" value={compact.format(total.inputTokens + total.outputTokens)} note={`${compact.format(total.inputTokens)} in, ${compact.format(total.outputTokens)} out`} />
        <Tile label="Cost" value={total.cost === null ? '–' : dollars(total.cost)} note={total.cost === null ? 'Shown once the server knows the model’s prices' : undefined} />
        <Tile label="Typical wait" value={total.p50Ms === null ? '–' : seconds(total.p50Ms)} note={total.p95Ms === null ? undefined : `19 of 20 within ${seconds(total.p95Ms)}`} />
      </div>
      {total.requests > 0 && (
        <>
          <section><h3>Used for</h3><Rows head="Feature" rows={report.byFeature} nameOf={(n) => AI_FEATURE_LABEL[n as AiFeature] ?? n} /></section>
          <section><h3>By person</h3><Rows head="Person" rows={report.byPerson} /></section>
        </>
      )}
      <section>
        <h3>Limits</h3>
        <p className="mut">
          A day allows {limits.officeTokensPerDay.toLocaleString('en')} tokens for the office and {limits.personRequestsPerDay.toLocaleString('en')} requests a person. Past that, answers come from plain search until tomorrow{total.limited ? ` (${total.limited.toLocaleString('en')} did)` : ''}.
          {total.fallbacks > 0 && ` ${total.fallbacks.toLocaleString('en')} request${total.fallbacks === 1 ? '' : 's'} got the offline answer because the model did not reply properly.`}
        </p>
      </section>
    </>
  )
}
