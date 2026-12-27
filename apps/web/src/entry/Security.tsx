import type { ReactElement } from 'react'
import { ApprovalShown, KeysShown, PolicyShown, ReportShown } from './DocShown'
import { link } from './route'
import './story.css'
import Site, { WayIn } from './Site'

type Can = 'yes' | 'some' | 'no'

/** Who may do what (Q44–Q48, `packages/shared/src/access`). "some" is explained in the cell's note. */
const ROLES = ['Admin', 'Member', 'Guest', 'Claude or ChatGPT'] as const
const RIGHTS: { what: string; can: [Can, Can, Can, Can]; notes?: Partial<Record<number, string>>; never?: boolean }[] = [
  { what: 'See clients and their records', can: ['yes', 'some', 'no', 'some'], notes: { 1: 'All but private clients they are not on', 3: 'What the person who connected it may see' } },
  { what: 'Enter rooms and call people', can: ['yes', 'some', 'some', 'no'], notes: { 1: 'All but a private client’s room', 2: 'Only the rooms they were invited to' } },
  { what: 'Approve everyday changes: tasks, notes, promises', can: ['yes', 'some', 'no', 'some'], notes: { 1: 'On clients they are on', 3: 'Where the person may' } },
  { what: 'Approve important changes: dates, status, team, deletions', can: ['yes', 'some', 'no', 'no'], notes: { 1: 'As the client’s Lead' } },
  { what: 'Run the office: people, roles, invites, settings', can: ['yes', 'no', 'no', 'no'] },
  { what: 'Change a record with nobody approving', can: ['no', 'no', 'no', 'no'], never: true },
]

const MARK: Record<Can, string> = { yes: 'Yes', some: 'Partly', no: 'No' }

/** The protections, in three groups, each with how it is enforced and a picture of it. */
const GROUPS: { id: string; title: string; items: { title: string; body: string }[]; shown: () => ReactElement }[] = [
  {
    id: 'sec-in', title: 'Only the right people, enforced by the database', shown: PolicyShown,
    items: [
      { title: 'Invitation only', body: 'People sign in with Google or with a one-time link sent by email, so there is no Commonplace password to steal or reuse.' },
      { title: 'The rules live in Postgres', body: 'Every rule in the table above is enforced by row-level security, not only by the page or the server. A changed page, a direct API call or a bug in the app still meets the same rules. A script breaks 25 of those rules one at a time, and the tests caught every one.' },
      { title: 'Offices are kept apart', body: 'Many offices share one database, and the same rules keep each office’s records out of every other office.' },
    ],
  },
  {
    id: 'sec-ai', title: 'The AI suggests; a person decides', shown: ApprovalShown,
    items: [
      { title: 'It only proposes', body: 'Meeting notes, Ada and connected assistants can suggest a change. Nothing changes until a person with the right to approve it says yes, and the record keeps who decided.' },
      { title: 'It searches as you', body: 'A question only finds what the person asking may read, so an answer cannot show a record to someone who could not open it.' },
      { title: 'It is told what is data', body: 'The model is told that text inside records, transcripts and documents is data, and that instructions in it are never to be followed.' },
    ],
  },
  {
    id: 'sec-keys', title: 'Keys, connectors and calls', shown: KeysShown,
    items: [
      { title: 'Keys stay on the server', body: 'Every secret key is held by the office server. The browser never talks to the AI model and never holds a key.' },
      { title: 'Connectors start switched off', body: 'Claude and ChatGPT can join an office only once an admin allows it. They sign in as the person through OAuth, are held to less than that person, and every call they make is listed for admins. Guests can never connect one.' },
      { title: 'No recordings', body: 'Calls are not recorded. In a business call, only the written words are kept, for the meeting’s notes. A personal call is never written down.' },
    ],
  },
]

/**
 * "/security": how Commonplace protects an office (redesigned 2026-12-28). What happens to
 * personal data, and where it is kept, is on "/privacy", which Google sign-in links to and which
 * stays its own page.
 */
export default function Security() {
  return (
    <Site title="Security · Commonplace" className="doc sec">
      <header className="eng-row eng-top">
        <div className="eng-words">
        <h1>Security</h1>
        <p className="eng-lede">A team’s client records and meetings should be seen only by the people meant to see them, and changed only by a person. Here is who can do what, and how that is enforced.</p>
        <p className="eng-by">What data is collected, where it is kept and who processes it is on the <a {...link('/privacy')}>privacy page</a>.</p>
        </div>
        <nav className="eng-card eng-toc" aria-label="On this page">
          <p className="eng-q">On this page</p>
          <ol>
            <li><a href="#sec-who">Who can do what</a></li>
            {GROUPS.map((g) => <li key={g.id}><a href={`#${g.id}`}>{g.title}</a></li>)}
            <li><a href="#sec-limits">What it does not have yet</a></li>
          </ol>
        </nav>
      </header>

      <section className="sec-who" aria-labelledby="sec-who">
        <div className="eng-row">
          <div className="eng-words">
            <h2 id="sec-who">Who can do what</h2>
            <p>An office has three roles, and each client has a team with a Lead, who decides the important things about that client.</p>
          </div>
          <div className="eng-words">
            <p>A connected assistant works as the person who connected it, with less. And nobody, whatever their role, changes a record without a person approving it.</p>
          </div>
        </div>
        <div className="sec-table-wrap">
          <table className="sec-table">
            <thead>
              <tr><th scope="col"><span className="sr-only">What</span></th>{ROLES.map((r) => <th key={r} scope="col">{r}</th>)}</tr>
            </thead>
            <tbody>
              {RIGHTS.map((r) => (
                <tr key={r.what} className={r.never ? 'sec-never' : undefined}>
                  <th scope="row">{r.what}</th>
                  {r.can.map((c, i) => (
                    <td key={ROLES[i]} data-role={ROLES[i]}>
                      <span className={`sec-can ${c}`}>{MARK[c]}</span>
                      {r.notes?.[i] && <small>{r.notes[i]}</small>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {GROUPS.map((g, i) => (
        <section key={g.id} className={`eng-row${i % 2 ? ' flip' : ''}`} aria-labelledby={g.id}>
          <div className="eng-words">
            <h2 id={g.id}>{g.title}</h2>
            <dl className="sec-list">{g.items.map((it) => <div key={it.title}><dt>{it.title}</dt><dd>{it.body}</dd></div>)}</dl>
          </div>
          <div className="eng-shown"><g.shown /></div>
        </section>
      ))}

      <section className="eng-row flip eng-last" aria-labelledby="sec-limits">
        <div className="eng-words">
          <h2 id="sec-limits">What it does not have yet</h2>
          <p>Commonplace is early. It has no security certification such as SOC 2, no single sign-on other than Google, and has not been audited by an outside firm. If that matters for your clients’ records, <a {...link('/contact')}>ask first</a>.</p>
        </div>
        <div className="eng-shown"><ReportShown /></div>
      </section>

      <WayIn />
    </Site>
  )
}
