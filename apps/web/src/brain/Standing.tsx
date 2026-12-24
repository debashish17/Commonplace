import { useEffect, useState } from 'react'
import type { BrainSummary } from '@office/shared'
import { call } from '../ada/store'
import { dayOf } from '../access/data'

/**
 * "Where things stand" (AI gap 5): a few sentences about a client or project, each with the lines
 * of the brain it rests on. Asked for once per visit and not after every edit: writing it can
 * cost a model call, and the server keeps it until the facts change.
 */
export default function Standing({ page }: { page: string }) {
  const [summary, setSummary] = useState<BrainSummary | null>()
  useEffect(() => {
    let live = true
    setSummary(undefined)
    call<BrainSummary>('/summary', { page }).then((s) => { if (live) setSummary(s) }, () => { if (live) setSummary(null) })
    return () => { live = false }
  }, [page])
  // Nothing to say, or not reachable: the records below say it anyway.
  if (summary === null || summary?.claims.length === 0) return null
  const lines = [...new Map(summary?.claims.flatMap((c) => c.sources).map((s) => [s.id, s.text])).entries()]
  const number = (id: string) => lines.findIndex(([x]) => x === id) + 1
  return (
    <section className="standing" aria-label="Where things stand" aria-busy={!summary}>
      <h3>Where things stand</h3>
      {!summary ? <p className="mut">Reading the records…</p> : (
        <>
          <ul className="claims">
            {summary.claims.map((c, i) => <li key={i}>{c.text} {c.sources.map((s) => <sup key={s.id} className="cite" title={s.text}>[{number(s.id)}]</sup>)}</li>)}
          </ul>
          <details>
            <summary className="mut">{summary.by === 'model' ? 'Written by the AI' : 'Put together'} from {lines.length} line{lines.length === 1 ? '' : 's'} of the records · {dayOf(summary.at)}</summary>
            <ol className="mut">{lines.map(([id, text]) => <li key={id}>{text}</li>)}</ol>
          </details>
        </>
      )}
    </section>
  )
}
