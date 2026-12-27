import Measured from './Measured'
import Parts from './Parts'
import { link } from './route'
import Site from './Site'

/** Decisions a reader who builds such things would ask about, each with what holds it up. */
const BUILT: { what: string; how: string }[] = [
  { what: 'The AI sees what you may see', how: 'Every search runs in Postgres as the person who asks, under the same row-level security as the rest of the app. A guest’s question finds nothing about a client they were not given. 25 of those rules were broken on purpose, one at a time: the tests noticed each one.' },
  { what: 'It proposes, people approve', how: 'Notes, answers and Ada’s errands can only add a proposed change. One database function applies it, checks who may approve it, and writes the client’s timeline in the same transaction.' },
  { what: 'Every reply is checked', how: 'It has to fit a schema, name a record that exists, and point at the line it comes from. One that does not goes back once with what was wrong, and is replaced by a plain, scripted answer after that. That scripted model also runs the tests, so they need no key and no network.' },
  { what: 'Answers cite, or say they can’t', how: 'A claim that does not cite a record the search returned is dropped. With none left, the answer is “I don’t have a record of that.”' },
  { what: 'Speech is cut where people pause', how: 'Chrome writes down each utterance by itself instead of one long stream. Words that came out wrong or went missing fell from 38% to 22%, and the note-taker is told what speech recognition gets wrong.' },
  { what: 'The server decides where you stand', how: 'You see your own steps at once, the server works them out twenty times a second, and corrects you if they differ. Nobody walks through a wall by changing their page.' },
  { what: 'A restart loses no meeting', how: 'Every line is in the database a moment after it is said. If the server stops in the middle of a call, the notes are written when it is back, and the page joins again by itself.' },
]

/** M12: what Claude or ChatGPT can do in the office, once somebody connects it (the front page shows it in use). */
const CONNECTED: { what: string; how: string }[] = [
  { what: 'Connect it once', how: 'Add Commonplace to Claude or ChatGPT as a connector and sign in. It works as you, and sees only what you may see.' },
  { what: 'Read and ask', how: 'Search the office; open a client’s overview, meetings and their transcripts, documents and pages; follow a business meeting you are in; see who is in.' },
  { what: 'Propose and decide', how: 'It proposes changes, and approves or rejects everyday ones. An important change still waits for a person in Commonplace: through a connector nobody is an admin.' },
  { what: 'Write in the chat', how: 'It can post in the office’s chat. What it wrote or decided says “via Claude” or “via ChatGPT”.' },
  { what: 'An admin turns it on', how: 'Each office’s switch starts off. Office settings turns it on and lists every call a connector made. A guest never connects one.' },
  { what: 'No model of ours in between', how: 'The connector is a remote MCP server at /mcp, signed in through OAuth 2.1. Your own assistant does the thinking; Commonplace checks every call as you.' },
]

/**
 * "/engineering", Under the hood: the parts, the decisions behind them, the connectors, and how often
 * the AI is right. For the people who build such things; the front page is for the people who buy it.
 * It was a part of the front page ("/#how-it-works") until 2026-12-27; that address comes here.
 */
export default function UnderTheHood() {
  return (
    <Site title="Under the hood · Commonplace" className="doc">
      <header className="doc-head" id="how-it-works">
        <h1>Under the hood</h1>
        <p>TypeScript from end to end. React and Three.js in the browser, Colyseus for the shared office, Postgres with pgvector on Supabase, LiveKit for calls, and any model with an OpenAI-style interface.</p>
        <p>The browser never talks to the model and has no secret key. One Node process runs both the office and the AI, and searches the database as the person who asks.</p>
      </header>
      <section className="built" aria-labelledby="built">
        <div className="built-head">
          <h2 id="built">The parts</h2>
          <p>Five of them, and every secret key is in the one in the middle: the office server.</p>
        </div>
        <Parts />
        <dl>{BUILT.map((b) => <div key={b.what}><dt>{b.what}</dt><dd>{b.how}</dd></div>)}</dl>
      </section>
      <section className="doc-group" aria-labelledby="connected">
        <div className="doc-group-head">
          <h2 id="connected">In Claude and ChatGPT</h2>
          <p>A connector lets the assistant someone already uses work in the office as them. <a {...link('/#claude')}>See it in use</a>.</p>
        </div>
        <dl className="doc-list">{CONNECTED.map((c) => <div key={c.what}><dt>{c.what}</dt><dd>{c.how}</dd></div>)}</dl>
      </section>
      <Measured />
    </Site>
  )
}
