import { useEffect } from 'react'
import Becomes from './Becomes'
import Features from './Features'
import Hero from './Hero'
import Picture from './Picture'
import { link } from './route'
import Site, { useWayIn } from './Site'
import { SCORE } from './score'

/** The product in four lines; each goes to the part of the page that says more. */
const GLANCE: { title: string; text: string; to: string }[] = [
  { title: 'An office you can walk into', text: 'See who is free, walk over, and call. Rooms have doors, and the people inside decide.', to: '/#office' },
  { title: 'Meetings that take notes', text: 'Business calls are written down, and what was decided becomes a change waiting for your yes.', to: '/#calls' },
  { title: 'Clients and projects', text: 'Milestones, tasks and promises, a room per client, and guests who see only theirs.', to: '/#clients' },
  { title: 'Ask the office', text: 'Answers with their sources, from your records, pages and documents. Or “I don’t have a record of that.”', to: '/#brain' },
]

/**
 * "/": what this is, a sentence followed through, what a team gets, and the way in. Features was a
 * page of its own until 2026-12-27; how it is built is on "/engineering" (HowItWorks.tsx).
 */
export default function Landing() {
  const way = useWayIn()
  // opened at a part of the page ("/#features"): there, once it is drawn
  useEffect(() => {
    const part = window.location.hash.slice(1)
    if (part && !part.includes('=')) document.getElementById(part)?.scrollIntoView()
  }, [])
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
            <p className="glance-title">{g.title}</p>
            <p>{g.text}</p>
          </a>
        ))}
      </section>
      <Becomes />
      <Features />
      <section className="proof" aria-label="How often the AI is right">
        <p><b>Right {SCORE.right} times out of {SCORE.of}</b> in the last test of the AI with the live model, every check written down beforehand.</p>
        <a className="btn-text" {...link('/engineering')}>How it is built and tested</a>
      </section>
      <section className="close" aria-labelledby="close">
        <div>
          <h2 id="close">{way.title}</h2>
          <p>{way.text}</p>
          <a className="btn-dark" {...link(way.to)}>{way.label}</a>
          <p className="small close-more"><a {...link('/contact?kind=access')}>Request access for your team</a>, <a {...link('/contact?kind=feedback')}>tell us what you think</a>, or read about <a {...link('/pricing')}>pricing</a> and <a {...link('/security')}>security</a>.</p>
        </div>
        <Picture name="floor" sizes="100vw" alt="The whole office seen from above, on a city block with trees, cars and neighbouring roofs."
          notes={{ door: <a className="walk-in" {...link(way.to)}>Walk in</a> }} />
      </section>
    </Site>
  )
}
