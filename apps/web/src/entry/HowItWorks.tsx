import Measured from './Measured'
import Parts from './Parts'
import Site, { WayIn } from './Site'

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

/** "/how-it-works": the parts, the decisions behind them, and how often the AI is right. */
export default function HowItWorks() {
  return (
    <Site title="How it works · Commonplace" className="doc">
      <header className="doc-head">
        <h1>How it works</h1>
        <p>TypeScript from end to end. React and Three.js in the browser, Colyseus for the shared office, Postgres with pgvector on Supabase, LiveKit for calls, and any model with an OpenAI-style interface.</p>
        <p>The browser never talks to the model and has no secret key. One Node process runs both the office and the AI, and searches the database as the person who asks.</p>
      </header>
      <section className="built" aria-labelledby="built">
        <div className="built-head">
          <h2 id="built">The parts</h2>
        </div>
        <Parts />
        <dl>{BUILT.map((b) => <div key={b.what}><dt>{b.what}</dt><dd>{b.how}</dd></div>)}</dl>
      </section>
      <Measured />
      <WayIn heading="See it for yourself" />
    </Site>
  )
}
