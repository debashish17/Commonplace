import { useAuth } from '../auth/store'
import Becomes from './Becomes'
import Measured from './Measured'
import Parts from './Parts'
import Picture from './Picture'
import { link } from './route'
import { usePage } from './usePage'
import './entry.css'

/** Decisions a reader who builds such things would ask about, each with what holds it up. */
const BUILT: { what: string; how: string }[] = [
  { what: 'The AI sees what you may see', how: 'Every search runs in Postgres as the person who asks, under the same row-level security as the rest of the app. A guest’s question finds nothing about a client they were not given. 25 of those rules were broken on purpose, one at a time: the tests noticed each one.' },
  { what: 'It proposes, people approve', how: 'Notes, answers and Ada’s errands can only add a proposed change. One database function applies it, checks who may approve it, and writes the client’s timeline in the same transaction.' },
  { what: 'Every reply is checked', how: 'It has to fit a schema. One that does not goes back once with what was wrong, and is replaced by a plain, scripted answer after that. That scripted model also runs the tests, so they need no key and no network.' },
  { what: 'Speech is cut where people pause', how: 'Chrome writes down each utterance by itself instead of one long stream. Words that came out wrong or went missing fell from 38% to 22%, and the note-taker is told what speech recognition gets wrong.' },
  { what: 'The server decides where you stand', how: 'You see your own steps at once, the server works them out twenty times a second, and corrects you if they differ. Nobody walks through a wall by changing their page.' },
  { what: 'A restart loses no meeting', how: 'Every line is in the database a moment after it is said. If the server stops in the middle of a call, the notes are written when it is back, and the page joins again by itself.' },
]

/** How a visitor gets in: the demo, or an invitation on a server that opens no demo offices. */
const DEMO = {
  to: '/demo', label: 'Try the demo', note: 'No account needed',
  title: 'Theo and Priya are about to start',
  text: 'In the demo you are Maya. You walk in, Theo calls you into the Acme room, and a minute later there is something for you to decide. The two of them are scripted. The notes, the proposals and every answer are not.',
}
const INVITED: typeof DEMO = {
  to: '/login', label: 'Sign in', note: 'By invitation',
  title: 'Your team is in there',
  text: 'An office is by invitation: an admin adds your address, and you sign in with a link that comes by email. There is no password.',
}

/** "/": what this is, what it does with your words, how often it is right, and the way in. */
export default function Landing() {
  const inside = useAuth((s) => s.phase === 'signedIn')
  const way = useAuth((s) => (s.demo || s.phase === 'loading' || s.phase === 'waiting' ? DEMO : INVITED))
  usePage('Commonplace: the office that remembers')
  return (
    <div className="front">
      <header className="top">
        <a className="wordmark" {...link('/')}>Commonplace</a>
        <a className="btn-plain" {...link(inside ? '/office' : '/login')}>{inside ? 'Open my office' : 'Sign in'}</a>
      </header>
      <main>
        <section className="opening">
          <Picture name="office" first sizes="(min-width: 1180px) 100vw, 230vw" notes={{ theo: <span className="speaker">Theo</span> }}
            alt="A cut-away model of an office: glass meeting rooms along a corridor, with people meeting, working and walking." />
          <div className="opening-words">
            <h1>The office that remembers</h1>
            <p>Meet your team in a shared office. Meetings propose updates to your projects and customer records, a person approves them, and anyone can ask what changed, with sources.</p>
            <p className="opening-go"><a className="btn-dark" {...link(way.to)}>{way.label}</a> <span className="small">{way.note}</span></p>
          </div>
          <div className="opening-now">
            <div className="now">
              <p className="now-said"><b>Theo Grant</b> <span>Let’s <mark>move Go-live from 4 February to 11 February</mark>.</span></p>
              <p className="now-proposed"><span className="ada" aria-hidden="true">Ada</span><span><b>Go-live <s>4 Feb</s> → 11 Feb</b><br />Proposed. Waiting for Maya.</span></p>
            </div>
          </div>
        </section>
        <Becomes />
        <Measured />
        <section className="built" aria-labelledby="built">
          <div className="built-head">
            <h2 id="built">How it is built</h2>
            <p>TypeScript from end to end. React and Three.js in the browser, Colyseus for the shared office, Postgres with pgvector on Supabase, LiveKit for calls, and any model with an OpenAI-style interface.</p>
            <p>The browser never talks to the model and has no secret key. One Node process runs both the office and the AI, and searches the database as the person who asks.</p>
          </div>
          <Parts />
          <dl>{BUILT.map((b) => <div key={b.what}><dt>{b.what}</dt><dd>{b.how}</dd></div>)}</dl>
        </section>
        <section className="close" aria-labelledby="close">
          <div>
            <h2 id="close">{way.title}</h2>
            <p>{way.text}</p>
            <a className="btn-dark" {...link(way.to)}>{way.label}</a>
          </div>
          <Picture name="floor" sizes="100vw" alt="The whole office seen from above, on a city block with trees, cars and neighbouring roofs."
            notes={{ door: <a className="walk-in" {...link(way.to)}>Walk in</a> }} />
        </section>
      </main>
      <footer className="foot">
        <span>Commonplace</span>
        <span>The people and the way they move come from Adobe Mixamo. The building, the furniture and the city were made for this project.</span>
      </footer>
    </div>
  )
}
