import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { SCORE, WRONG, type Check, type Results, type SetId } from './score'

const SETS: Record<SetId, { name: string; about: string }> = {
  notes: { name: 'Meeting notes', about: 'from the exact words: every change found, and none too many' },
  heard: { name: 'Meeting notes, from speech', about: 'the same meetings, read out by computer voices and written down by Chrome' },
  questions: { name: 'Questions', about: 'dates, owners, promises, and what it does not know or may not say' },
  hard: { name: 'Harder questions', about: 'the past, lists, clients with similar names, orders hidden in a record' },
  why: { name: 'Questions that ask why', about: 'for more than half of them, the records give no reason' },
  errands: { name: 'Errands for Ada', about: 'drafts, summaries, and changes for a person to approve' },
}

/** What was put to it: a question or an errand in its own words, or a meeting by what makes it hard. */
const asked = (c: { set: SetId; q: string }) => (c.set === 'notes' || c.set === 'heard' ? `A meeting: ${c.q}` : c.q)
const share = (checks: Check[]) => `${checks.filter((c) => c.ok).length} of ${checks.length}`

/**
 * How often the AI is right: a dot for every check of the last run, each of which can be read.
 * The seven that failed are named beside it.
 */
export default function Measured() {
  return (
    <section className="exam" aria-labelledby="exam">
      <div className="exam-head">
        <div>
          <h2 id="exam">It was right {SCORE.right} times out of {SCORE.of}</h2>
          <p>That is the last test with the live model, on {SCORE.day}. Each dot is one check, with the right result written down beforehand. Point at a dot to read it; the arrow keys work too.</p>
        </div>
        <p className="limits"><b>Expect more mistakes with real people.</b> The office in this test is invented, whoever wrote the app also wrote the checks, and the spoken meetings were read out by computer voices. That is why nothing changes until a person has approved it.</p>
      </div>
      <Checks />
    </section>
  )
}

function Checks() {
  const [results, setResults] = useState<Results | null>(null)
  const [picked, pick] = useState('hard h-which_one-1')
  useEffect(() => { void import('./measured.generated.json').then((m) => setResults(m.default as Results)) }, [])
  const all = useMemo(() => (results?.sets ?? []).flatMap((s) => s.checks.map((c, i) => ({ ...c, set: s.id, key: s.id === 'why' ? `why ${c.id} ${i}` : `${s.id} ${c.id}` }))), [results])
  const at = all.findIndex((c) => c.key === picked)
  const shown = all[at]
  const wrong = all.filter((c) => !c.ok)

  const walk = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    const next = step && all[at + step]
    if (!next) return
    e.preventDefault()
    pick(next.key)
    document.getElementById(`check ${next.key}`)?.focus()
  }
  const dots = (set: SetId, held: boolean) => {
    const some = all.filter((c) => c.set === set && c.held === held)
    return (
      <td data-when={held ? 'Held out until the end' : 'While improving it'}>
        <span className="share">{share(some)}</span>
        <span className="dots" role="group" aria-label={`${SETS[set].name}, ${held ? 'held out' : 'development'}`}>
          {some.map((c) => (
            <button key={c.key} id={`check ${c.key}`} className={`check${c.ok ? '' : ' no'}${c.key === picked ? ' on' : ''}`} tabIndex={c.key === picked ? 0 : -1}
              aria-label={`${c.ok ? 'Right' : 'Wrong'}: ${c.q}`} onPointerEnter={() => pick(c.key)} onClick={() => pick(c.key)} />
          ))}
        </span>
      </td>
    )
  }
  return (
    <div className="measured">
      <table onKeyDown={walk}>
        <thead><tr><th scope="col"><span className="sr-only">What was checked</span></th><th scope="col">While improving it</th><th scope="col">Held out until the end</th></tr></thead>
        <tbody>
          {(Object.keys(SETS) as SetId[]).map((set) => (
            <tr key={set}><th scope="row">{SETS[set].name}<small>{SETS[set].about}</small></th>{dots(set, false)}{dots(set, true)}</tr>
          ))}
        </tbody>
      </table>
      <div className="case" aria-live="polite">
        {shown && (
          <>
            <p className="case-set">{SETS[shown.set].name}{shown.held ? ', held out' : ''}</p>
            <p className="case-q">{asked(shown)}</p>
            <p className="case-a">{shown.a}</p>
            <p className={shown.ok ? 'case-ok' : 'case-no'}><b>{shown.ok ? 'Right.' : 'Wrong.'}</b> {!shown.ok && WRONG[shown.key]}</p>
          </>
        )}
      </div>
      <div className="misses">
        <h3 id="misses">The {SCORE.of - SCORE.right} that went wrong</h3>
        <ul aria-labelledby="misses">{wrong.map((c) => <li key={c.key}><button className={c.key === picked ? 'on' : ''} onClick={() => pick(c.key)}>{asked(c)}</button></li>)}</ul>
      </div>
    </div>
  )
}
