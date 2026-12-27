import { link } from './route'
import Site from './Site'
import { useWayIn } from './Site'

/** What an office has in early access: everything. */
const INCLUDED = [
  'The office, with calls, meeting rooms and messages',
  'Meeting notes from business calls',
  'Clients, projects, milestones, tasks and promises',
  'A room per client, and guests from the client',
  'Pages, documents and the brain graph',
  'Ada, and asking the office, with sources',
  'Layouts, light and characters of your own',
]

/** "/pricing": free in early access, and what that comes with. */
export default function Pricing() {
  const way = useWayIn()
  return (
    <Site title="Pricing · Commonplace" className="doc pricing">
      <header className="doc-head">
        <h1>Free while in early access</h1>
        <p>One plan, with everything in it, for teams of 2 to 15. Early access is by invitation: try the demo first, and <a {...link('/contact?kind=access')}>request access</a> for an office of your own.</p>
      </header>
      <section className="plan" aria-labelledby="plan">
        <div className="plan-card">
          <h2 id="plan">Early access</h2>
          <p className="plan-price"><b>Free</b> <span className="small">for the whole team</span></p>
          <ul>{INCLUDED.map((i) => <li key={i}>{i}</li>)}</ul>
          <p className="plan-go">
            <a className="btn-dark" {...link(way.to)}>{way.label}</a>
            {way.to !== '/login' && <a className="btn-plain" {...link('/login')}>Sign in</a>}
          </p>
        </div>
        <dl className="doc-list plan-limits">
          <div><dt>Questions to Ada</dt><dd>Up to 200 per person a day, and a daily allowance for the office as a whole. When it is spent, Ada answers with simple rules instead of the model until the next day.</dd></div>
          <div><dt>Calls</dt><dd>Voice and video in the browser, for everybody in the office.</dd></div>
          <div><dt>Later</dt><dd>Paid plans may come after early access. This page will say so before anything changes.</dd></div>
        </dl>
      </section>
    </Site>
  )
}
