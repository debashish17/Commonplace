import Becomes from './Becomes'
import Hero from './Hero'
import Picture from './Picture'
import { link } from './route'
import Site, { useWayIn } from './Site'

/** The product in four lines; each opens the page that says more. */
const GLANCE: { title: string; text: string; to: string }[] = [
  { title: 'An office you can walk into', text: 'See who is free, walk over, and call. Rooms have doors, and the people inside decide.', to: '/features#office' },
  { title: 'Meetings that take notes', text: 'Business calls are written down, and what was decided becomes a change waiting for your yes.', to: '/features#calls' },
  { title: 'Clients and projects', text: 'Milestones, tasks and promises, a room per client, and guests who see only theirs.', to: '/features#clients' },
  { title: 'Ask the office', text: 'Answers with their sources, from your records, pages and documents. Or “I don’t have a record of that.”', to: '/features#brain' },
]

/** "/": what this is, a sentence followed through, and the way in. */
export default function Landing() {
  const way = useWayIn()
  return (
    <Site title="Commonplace: the office that remembers">
      <section className="opening">
        <Hero />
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
      <section className="glance" aria-label="What it does">
        {GLANCE.map((g) => (
          <a key={g.title} className="glance-item" {...link(g.to)}>
            <h3>{g.title}</h3>
            <p>{g.text}</p>
          </a>
        ))}
      </section>
      <Becomes />
      <section className="close" aria-labelledby="close">
        <div>
          <h2 id="close">{way.title}</h2>
          <p>{way.text}</p>
          <a className="btn-dark" {...link(way.to)}>{way.label}</a>
          <p className="small close-more"><a {...link('/how-it-works')}>How it works</a>, and how often its AI is right.</p>
        </div>
        <Picture name="floor" sizes="100vw" alt="The whole office seen from above, on a city block with trees, cars and neighbouring roofs."
          notes={{ door: <a className="walk-in" {...link(way.to)}>Walk in</a> }} />
      </section>
    </Site>
  )
}
