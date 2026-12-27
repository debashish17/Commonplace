import { lazy, Suspense, useState } from 'react'
import type { BrainLink, BrainPage } from '../access/data'
import { KIND_NAME } from '../brain/graph'
import Picture from './Picture'

/*
 * What each part of the front page shows beside its words: pictures the app took of itself, and
 * cards drawn like the app's own (a call's notes, a client's record, the pages' graph, a chat with
 * Claude). The people, clients and dates are the demo's kind: made up, and said to be.
 */

export function OfficeShown() {
  return <Picture name="desks" sizes="(min-width: 1000px) 56vw, 100vw" alt="A team’s desks from above: people typing, one walking between the desks, one waving to her, two at the team table." />
}

export function AdaShown() {
  return (
    <Picture name="reception" sizes="(min-width: 1000px) 56vw, 100vw" alt="The reception: Ada at her desk by the door, somebody coming in."
      notes={{ ada: <span className="speaker">Ada <span className="badge-ai">AI</span></span> }} />
  )
}

/** A business call as its notes come in. */
export function CallShown() {
  return (
    <div className="card shown-call" aria-label="Example: the notes of a business call as they are written">
      <p className="shown-bar"><span className="live" aria-hidden="true" />Business call · Northwind room <span className="quiet">Notes on</span></p>
      <p><b>Priya Shah</b> The pricing page is ready, they only need the new logo.</p>
      <p><b>Sam Rivera</b> Then we can go live on the ninth instead of the sixth.</p>
      <p><b>Theo Grant</b> Fine by me. I’ll tell Northwind today.</p>
      <div className="shown-proposed">
        <span className="badge-ai">Ada</span>
        <span><b>Pricing page live</b> 6 Jan <span aria-label="becomes">→</span> 9 Jan<br /><span className="quiet">Proposed, waiting for a person</span></span>
      </div>
    </div>
  )
}

/** A client's record, as the client's room shows it on its wall. */
export function ClientShown() {
  return (
    <div className="card shown-client" aria-label="Example: a client’s record">
      <div className="shown-client-head"><p><b>Northwind Traders</b><span>Website and pricing · 2 guests</span></p><span className="state">Active</span></div>
      <dl>
        <div><dt>Next milestone</dt><dd>Pricing page live · 9 Jan</dd></div>
        <div><dt>Open tasks</dt><dd>4, none blocked</dd></div>
        <div><dt>Promises</dt><dd>1 open · send the logo files by 5 Jan</dd></div>
      </dl>
      <ol className="shown-timeline" aria-label="Timeline">
        <li><time>2 Jan</time> Theo Grant approved: Pricing page live moved to 9 Jan</li>
        <li><time>28 Dec</time> Priya Shah added a promise from a meeting</li>
        <li><time>20 Dec</time> Jordan Lee, a guest, came into the Northwind room</li>
      </ol>
    </div>
  )
}

type Kind = BrainPage['kind']
const page = (id: string, kind: Kind, title: string): BrainPage => ({ id, kind, title, clientId: null, updatedAt: '' })
/** A small company brain, of the demo's kind: two clients, their work, people, meetings and files. */
const PAGES: BrainPage[] = [
  page('nw', 'client', 'Northwind Traders'), page('acme', 'client', 'Acme Co'), page('price', 'project', 'Pricing page'),
  page('priya', 'person', 'Priya Shah'), page('theo', 'person', 'Theo Grant'), page('maya', 'person', 'Maya Patel'),
  page('ninth', 'decision', 'Decision: Go live on 9 January'), page('feb', 'decision', 'Decision: Go-live on 11 February'),
  page('jan2', 'topic', 'Meeting, 2 Jan'), page('dec25', 'topic', 'Meeting, 25 Dec'),
  page('brand', 'document', 'Brand guide.pdf'), page('plan', 'document', 'Launch plan.docx'),
]
const pair = (from: string, to: string): BrainLink => ({ from, to })
const LINKS: BrainLink[] = [
  pair('nw', 'price'), pair('nw', 'jan2'), pair('nw', 'brand'), pair('nw', 'plan'), pair('price', 'ninth'), pair('jan2', 'ninth'), pair('jan2', 'priya'),
  pair('jan2', 'theo'), pair('price', 'brand'), pair('plan', 'price'), pair('acme', 'feb'), pair('dec25', 'feb'), pair('dec25', 'theo'),
  pair('dec25', 'priya'), pair('dec25', 'maya'), pair('acme', 'dec25'), pair('maya', 'acme'), pair('priya', 'price'),
]
/** The answer's sources, by their number. */
const CITED: Record<string, string> = { '1': 'ninth', '2': 'jan2' }
const BrainGraph = lazy(() => import('../brain/BrainGraph'))

/**
 * The company brain's graph, the app's own (brain/BrainGraph.tsx) on a small example: drag a page and
 * the pages linked to it follow and settle back; point at one to see its links, click to pick it.
 * Pointing at a source of Ada's answer picks that page too.
 */
export function BrainShown() {
  const [picked, pick] = useState<string | null>(null)
  const [lit, light] = useState<string | null>(null)
  const on = lit ?? picked
  const chosen = on ? PAGES.find((p) => p.id === on) : null
  const linked = on ? LINKS.flatMap((l) => (l.from === on ? [l.to] : l.to === on ? [l.from] : [])).map((id) => PAGES.find((p) => p.id === id)!.title.replace(/^Decision: /, '')) : []
  return (
    <div className="card shown-brain" aria-label="Example: a company brain of pages, people, meetings and documents, and an answer that names its sources">
      <div className="shown-graph">
        <Suspense fallback={null}>
          <BrainGraph pages={PAGES} links={LINKS} focus={on ?? undefined} onOpen={(id) => pick(id)} still springy />
        </Suspense>
      </div>
      <p className="shown-picked" aria-live="polite">
        {chosen ? <><b>{chosen.title.replace(/^Decision: /, '')}</b> <span className="quiet">{KIND_NAME[chosen.kind]} · linked to {linked.join(', ')}</span></>
          : <span className="quiet">Drag a page and its links follow. Point at one to see what it links to; click to pick it.</span>}
      </p>
      <p className="question"><span className="ada" aria-hidden="true">Ada</span>When does the pricing page go live?</p>
      <p className="shown-answer">On 9 January: it moved from 6 January after the meeting on 2 January.{' '}
        {Object.entries(CITED).map(([n, id]) => (
          <button key={n} type="button" className="cite-btn" onMouseEnter={() => light(id)} onMouseLeave={() => light(null)} onFocus={() => light(id)} onBlur={() => light(null)}
            onClick={() => pick(id)} aria-label={`Source ${n}: ${PAGES.find((p) => p.id === id)!.title}`}>[{n}]</button>
        ))}
      </p>
    </div>
  )
}

/** Claude, asked about a client, writing to the team: each step a call to Commonplace. */
export function ClaudeShown() {
  return (
    <div className="shown-claude" aria-label="Example: a conversation in Claude that uses Commonplace">
      <p className="you">What did Northwind decide in yesterday’s meeting?</p>
      <p className="used">Used Commonplace: get_client, get_transcript</p>
      <p className="it">They moved the pricing page from 6 to 9 January, because the new logo is not ready. Theo Grant said he would tell Northwind. The change was approved on 2 January.</p>
      <p className="you">Tell the team in the office chat.</p>
      <p className="used">Used Commonplace: post_message</p>
      <div className="shown-chat">
        <p className="quiet">Office chat</p>
        <p><b>Maya Patel</b> <span className="via">via Claude</span></p>
        <p>Northwind’s pricing page now goes live on 9 January, not the 6th.</p>
      </div>
    </div>
  )
}
