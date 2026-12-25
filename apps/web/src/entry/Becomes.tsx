import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Picture from './Picture'
import { ANSWERS, SAID, type Decision } from './recorded'

/** The change Ada proposed, with the two buttons that decide on it. */
function Proposal({ decision, decide }: { decision: Decision; decide: (d: Decision) => void }) {
  const buttons = useRef<HTMLDivElement>(null)
  // the button you pressed is gone then: the keyboard goes on from the one that took its place
  const choose = (d: Decision) => { flushSync(() => decide(d)); buttons.current?.querySelector('button')?.focus() }
  return (
    <div className="card proposal">
      <p className="card-title">Move Go-live to 11 February</p>
      <p className="card-from">Acme Co, from a meeting on 25 Dec</p>
      <p className="card-value">Due date <s>4 Feb 2027</s> <span aria-label="becomes">→</span> <b>11 Feb 2027</b></p>
      <p className="card-quote">“Theo Grant: Great. Acme also asked for one more week, because their spring campaign only starts on 15 February. Let’s move Go-live from 4 February to 11 February.”</p>
      <div className="card-go" ref={buttons}>
        {decision === 'waiting' ? (
          <>
            <button className="btn-dark" onClick={() => choose('approved')}>Approve</button>
            <button className="btn-plain" onClick={() => choose('rejected')}>Reject</button>
          </>
        ) : (
          <>
            <span className="decided">{decision === 'approved' ? 'Approved' : 'Rejected'} by you</span>
            <button className="btn-text" onClick={() => choose('waiting')}>Decide again</button>
          </>
        )}
      </div>
    </div>
  )
}

/** The milestone as the project page shows it. */
function Milestone({ decision }: { decision: Decision }) {
  return (
    <div className="card milestone" aria-live="polite">
      <p><b>Go-live</b><span>Website relaunch, Acme Co</span></p>
      <p className="due" key={decision}>{decision === 'approved' ? '11 Feb 2027' : '4 Feb 2027'}</p>
      <p className="why">{decision === 'waiting' ? 'Unchanged. One change is waiting.' : decision === 'approved' ? '25 Dec: moved from 4 Feb, changed by Maya Patel.' : 'Unchanged. The proposal is kept as rejected.'}</p>
    </div>
  )
}

/** "Why did Go-live move?", answered from the records as they stand. */
function Answer({ decision }: { decision: Decision }) {
  const { claims, sources } = ANSWERS[decision]
  return (
    <div className="card answer">
      <p className="question"><span className="ada" aria-hidden="true">Ada</span>Why did Go-live move?</p>
      <ul key={decision} aria-live="polite">
        {claims.map((c) => <li key={c.text}>{c.text} <span className="cite">{c.sources.map((n) => `[${n}]`).join('')}</span></li>)}
      </ul>
      <ol className="sources" aria-label="Sources">
        {sources.map((s, i) => <li key={s.title}><span className="cite">[{i + 1}]</span> {s.title}. <span className="quiet">{s.text}</span></li>)}
      </ol>
    </div>
  )
}

/** Which step of the list is in the middle of the window, from 1. */
function useStepInView() {
  const list = useRef<HTMLOListElement>(null)
  const [at, setAt] = useState(1)
  useEffect(() => {
    const steps = [...(list.current?.children ?? [])]
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setAt(steps.indexOf(e.target) + 1)
    }, { rootMargin: '-45% 0px -45% 0px' })
    steps.forEach((s) => seen.observe(s))
    return () => seen.disconnect()
  }, [])
  return { list, at }
}

/**
 * One sentence of the demo's meeting, followed through the product: said, proposed, decided on,
 * asked about. Approve or reject it here: the record and the answer are those of a real run.
 */
export default function Becomes() {
  const [decision, decide] = useState<Decision>('waiting')
  const { list, at } = useStepInView()
  const pin = (n: number) => <span className={`pin pin-${n}${n === at ? ' on' : ''}`}>{n}</span>
  return (
    <section className="becomes" aria-labelledby="becomes">
      <div className="becomes-room">
        <h2 id="becomes">What becomes of something you say</h2>
        <p>Maya, Theo and Priya talk about Acme, a client, in the Acme room. Follow one sentence, and decide on it as Maya.</p>
        <Picture name="meeting" sizes="(min-width: 1000px) 46vw, 100vw" alt="The Acme room: three people at a round table, a screen with the client’s record on the wall, a desk with a computer."
          notes={{ theo: pin(1), maya: pin(2), screen: pin(3), desk: pin(4) }} />
      </div>
      <ol className="steps" ref={list}>
        <li>
          <h3>Theo says it in a meeting</h3>
          <div className="card said">
            {SAID.map((l) => <p key={l.words[0]}><b>{l.by}:</b> {l.meant ? <>{l.words[0]}<mark>{l.words[1]}</mark></> : l.words[0]}</p>)}
          </div>
          <p className="how">In a business call, each utterance is written down as it is said, with who said it. A personal call never is.</p>
        </li>
        <li>
          <h3>Ada proposes a change, and you decide</h3>
          <Proposal decision={decision} decide={decide} />
          <p className="how">The model returns data that has to fit a schema, name a record that exists, and point at the line it comes from. Code checks all three before anybody sees it.</p>
        </li>
        <li>
          <h3>Only then the record changes</h3>
          <Milestone decision={decision} />
          <p className="how">The model has no way to change a record. An approval does it, in one transaction that also writes down who approved it.</p>
        </li>
        <li>
          <h3>And anyone can ask why</h3>
          <Answer decision={decision} />
          <p className="how">The search runs with the rights of whoever asks. A claim that does not cite a record it was given is dropped. With none left, the answer is “I don’t have a record of that.”</p>
        </li>
      </ol>
      <p className="small becomes-note">The meeting is the demo’s script. The proposal and the answers are what the live model wrote about it on 25 December 2026, in three runs: with the change still waiting, approved, and rejected.</p>
    </section>
  )
}
