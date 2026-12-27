import type { ReactElement } from 'react'
import { AnswerShown, OfficesShown, PolicyShown, ProposalShown, SpeechShown, TickShown, ToolsShown } from './DocShown'
import Measured from './Measured'
import './story.css'
import Parts from './Parts'
import { link } from './route'
import Site from './Site'

const REPO = 'https://github.com/debashish17/Commonplace'

/** What happens to one business meeting, from a spoken line to a changed record. */
const MEETING: { what: string; where: string }[] = [
  { what: 'You speak in a business call. Chrome’s speech recognition writes your words down, one utterance at a time.', where: 'Browser' },
  { what: 'Each line is saved the moment it is said, so a crash or a restart loses nothing.', where: 'Office server → Postgres' },
  { what: 'The call ends. The model reads the transcript with the client’s records and writes notes and proposed changes, as JSON.', where: 'Office server → model' },
  { what: 'Every proposal is checked: it must fit the schema, name a record that exists, and point at the transcript line where it was agreed. One that fails is dropped.', where: 'Office server' },
  { what: 'The proposals wait in Approvals. Nothing has changed yet.', where: 'Postgres' },
  { what: 'A person with the right to approve says yes. One database function checks that right, applies the change and writes the client’s timeline, in one transaction.', where: 'Browser → Postgres' },
  { what: 'Anyone can now ask why it changed, and the answer cites the meeting line.', where: 'Ask the office' },
]

/** The decisions that shaped it: what, why, and what it cost. */
const DECISIONS: { title: string; body: string; cost: string; shown: () => ReactElement }[] = [
  {
    title: 'Permissions live in the database',
    body: 'Who may read or change what is enforced by Postgres row-level security, not only by the page or the server. The AI searches as the person who asks, under the same rules, so a guest’s question cannot find a client they were not given. To test it, a script breaks 25 of those rules one at a time; the tests caught every one.',
    cost: 'Every table, function and query is written with the rules in mind, which is slower to build.',
    shown: PolicyShown,
  },
  {
    title: 'The AI proposes; a person decides',
    body: 'Meeting notes, answers and Ada’s errands can only add a proposed change. Approving it is a database function that checks the approver’s role, applies the change and records who decided.',
    cost: 'One more click for every change. That click is the point.',
    shown: ProposalShown,
  },
  {
    title: 'Every AI reply is checked before anyone sees it',
    body: 'Replies are parsed with a Zod schema. Answers must cite record ids from what the search returned; a claim without a source is dropped, and with nothing left the answer is “I don’t have a record of that.” A reply that fails the schema is sent back once with the error, and then replaced by a plain scripted answer. The same scripted model runs the tests, so they need no key and no network.',
    cost: 'Some true things go unsaid because they could not be cited.',
    shown: AnswerShown,
  },
  {
    title: 'The server decides where everyone stands',
    body: 'Movement is server-authoritative at a fixed 20 ticks a second. The browser predicts your steps so they feel instant, and the server corrects it when they differ. There is no physics engine: furniture is a grid of blocked cells, and nobody walks through a wall by editing their page.',
    cost: 'A slow connection can see a small correction now and then.',
    shown: TickShown,
  },
  {
    title: 'Speech is cut where people pause',
    body: 'Chrome writes down each utterance on its own instead of one long stream, and the note-taker is told what speech recognition tends to get wrong. Words that came out wrong or went missing fell from 38% to 22% in our recorded meetings.',
    cost: 'Notes need Chrome. Other browsers join the call but are not written down, and the call says so.',
    shown: SpeechShown,
  },
  {
    title: 'Many offices, one database',
    body: 'Every table carries its office, and the same row-level rules keep offices apart. Each visitor of the public demo gets a fresh copy of the demo office with its own accounts, deleted within an hour.',
    cost: 'One heavy office can slow the others. At this size that is a fair trade for one thing to run.',
    shown: OfficesShown,
  },
]

const STACK: { what: string; with: string }[] = [
  { what: 'Language', with: 'TypeScript everywhere, strict, with Zod at every boundary: socket messages, HTTP bodies, model output' },
  { what: 'Browser', with: 'React, Three.js through React Three Fiber and Drei, Zustand; a fixed orthographic isometric camera' },
  { what: 'Live office', with: 'Colyseus 0.18 on Node, server-authoritative at 20 Hz' },
  { what: 'Data', with: 'Postgres on Supabase with row-level security, pgvector for search, Supabase Auth (Google and email links)' },
  { what: 'Calls', with: 'LiveKit Cloud; each call is a room of its own, and the office server owns who is in it' },
  { what: 'AI', with: 'Any model with an OpenAI-style API, behind one client that meters every call against a daily allowance' },
  { what: 'Tests', with: 'Vitest for units and the database, Playwright in Chrome for 33 end-to-end journeys, and a scored evaluation of the AI' },
  { what: 'Hosting', with: 'Fly.io for the server, Vercel for the pages, Supabase in Singapore; pnpm workspaces and Turborepo' },
]

/**
 * "/engineering": how Commonplace is built, for engineers and the people who hire them
 * (redesigned 2026-12-28). A case study: the shape, one meeting end to end, the decisions and
 * what they cost, the measured results, the stack.
 */
const ON_PAGE: [string, string][] = [['eng-shape', 'The parts'], ['eng-meeting', 'One meeting'], ['eng-decisions', 'Decisions'], ['exam', 'Results'], ['eng-claude', 'Connector'], ['eng-stack', 'Stack']]

export default function UnderTheHood() {
  return (
    <Site title="Under the hood · Commonplace" className="doc eng">
      <header className="eng-row eng-top" id="how-it-works">
        <div className="eng-words">
          <h1>Under the hood</h1>
          <p className="eng-lede">Commonplace is a shared 3D office for small client-services teams, with a light CRM and an AI that turns meetings into proposed changes to the records. This is how it is built, the decisions that shaped it, and how it is tested to tell the truth.</p>
          <p className="eng-by">Built by Dibya Debashish · <a href={REPO} target="_blank" rel="noreferrer">The code is on GitHub</a></p>
        </div>
        <nav className="eng-card eng-toc" aria-label="On this page">
          <p className="eng-q">On this page</p>
          <ol>{ON_PAGE.map(([id, name]) => <li key={id}><a href={`#${id}`}>{name}</a></li>)}</ol>
        </nav>
      </header>

      <section className="eng-row" aria-labelledby="eng-shape">
        <div className="eng-words">
          <h2 id="eng-shape">Five parts, one with the keys</h2>
          <p>The browser draws the office and talks to one Node process: the office server. That server runs the live office and the AI, and it holds every secret key. The browser never talks to the model and never holds a key.</p>
          <p>Postgres keeps the records and decides who may see them. LiveKit carries sound and video. The model only ever sees what the person asking may see.</p>
        </div>
        <div className="eng-shown"><Parts /></div>
      </section>

      <section className="eng-row flip" aria-labelledby="eng-meeting">
        <div className="eng-words eng-sticky">
          <h2 id="eng-meeting">One meeting, end to end</h2>
          <p>The core of the product is what happens between something said in a call and a changed record. Seven steps, and only the last one changes anything.</p>
        </div>
        <ol className="eng-flow">
          {MEETING.map((s) => (
            <li key={s.what}>
              <p>{s.what}</p>
              <span className="eng-where">{s.where}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="eng-decisions" aria-labelledby="eng-decisions">
        {DECISIONS.map((d, i) => {
          const decision = (
            <article key={d.title} className={`eng-row eng-decision${i % 2 ? ' flip' : ''}`}>
              <div className="eng-words">
                <h3>{d.title}</h3>
                <p>{d.body}</p>
                <p className="eng-cost"><strong>The cost:</strong> {d.cost}</p>
              </div>
              <div className="eng-shown"><d.shown /></div>
            </article>
          )
          // the heading shares the first decision's screen, so it never stands alone
          return i > 0 ? decision : (
            <div key="first" className="eng-screen">
              <div className="eng-words eng-decisions-head">
                <h2 id="eng-decisions">Decisions, and what they cost</h2>
                <p>Each of these closed off an easier path. Here is why, and the price.</p>
              </div>
              {decision}
            </div>
          )
        })}
      </section>

      <Measured />

      <section className="eng-row" aria-labelledby="eng-claude">
        <div className="eng-words">
          <h2 id="eng-claude">Claude and ChatGPT, as a connector</h2>
          <p>Commonplace is also a remote MCP server at <code>/mcp</code>, signed in through OAuth 2.1. Someone adds it to Claude or ChatGPT once, and their own assistant can search the office, read a client’s overview or a meeting’s transcript, propose changes and post in the chat, as them.</p>
          <p>It is held to less than the person: it can approve everyday changes but never an important one, never does what an admin does, and everything it writes says “via Claude” or “via ChatGPT”. An admin turns it on per office; the demo never does. <a {...link('/#claude')}>See it in use</a>.</p>
        </div>
        <div className="eng-shown"><ToolsShown /></div>
      </section>

      <section className="eng-row flip eng-last" aria-labelledby="eng-stack">
        <div className="eng-words eng-sticky">
          <h2 id="eng-stack">The stack</h2>
          <p>Chosen to keep one person able to run all of it: one language, one server process, one database.</p>
          <p className="eng-end"><a className="btn-dark" href={REPO} target="_blank" rel="noreferrer">Read the code</a> <a className="btn-plain" {...link('/demo')}>Try the demo</a></p>
        </div>
        <dl className="eng-stack">
          {STACK.map((s) => <div key={s.what}><dt>{s.what}</dt><dd>{s.with}</dd></div>)}
        </dl>
      </section>
    </Site>
  )
}
