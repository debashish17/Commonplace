import { link } from './route'

/**
 * The small pictures beside the words on "/engineering" and "/security" (2026-12-28). Real where
 * they can be: the SQL is the live rule (shortened), the tools are the connector's own. Examples
 * are said to be examples.
 */

/** The rule behind "who may see a client", as in supabase/migrations (2026-12-26), shortened. */
export function PolicyShown() {
  return (
    <figure className="eng-snippet" aria-label="The database rule for who may see a client">
      <pre><code>{`create policy clients_read on clients
  for select to authenticated
  using (can_see_client(id));

-- can_see_client(cid):
select my_role() in ('admin', 'member')
  and exists (
    select 1 from clients c
    where c.id = cid
      and c.office_id = my_office()
      and (not c.is_private
           or is_admin()
           or on_client_team(cid)));`}</code></pre>
      <figcaption>The rule for reading a client, from the migrations, slightly shortened. The page, the server and the AI all meet it.</figcaption>
    </figure>
  )
}

export function ProposalShown() {
  return (
    <figure className="eng-snippet" aria-label="A proposed change, as the note-taker returns it">
      <pre><code>{`{
  "target": "milestone",
  "action": "update",
  "targetId": "4f1c…",
  "fields": { "due_date": "2027-01-09" },
  "summary": "Move the design review to 9 January",
  "line": 14
}`}</code></pre>
      <figcaption>An example of what the note-taker returns. Line 14 is where the team agreed; without a line, the proposal is dropped. Until a person approves it, the record is unchanged.</figcaption>
    </figure>
  )
}

export function AnswerShown() {
  return (
    <figure className="eng-card eng-answer" aria-label="An answer with its sources">
      <p className="eng-q">Why did the design review move?</p>
      <p>The design review moved from 6 to 9 January because the client’s brand team needed another week <span className="eng-cite">1</span>, as agreed in Monday’s call with Northwind <span className="eng-cite">2</span>.</p>
      <ol className="eng-sources">
        <li>Milestone: Design review, due 9 January</li>
        <li>Meeting: Northwind weekly, 4 Jan, line 14</li>
      </ol>
      <figcaption>An example answer. Each claim points at a record the person asking may read.</figcaption>
    </figure>
  )
}

/** A step, as the browser and the server see it. */
export function TickShown() {
  const rows: { when: string; browser: string; server: string; fix?: boolean }[] = [
    { when: 'At once', browser: 'You press a key and move.', server: '' },
    { when: 'Within 50 ms', browser: '', server: 'The next tick checks the step against walls and furniture.' },
    { when: 'Then', browser: 'Agrees: nothing happens.', server: 'Sends where you stand.' },
    { when: 'Or', browser: 'Differs: you are put where the server says.', server: '', fix: true },
  ]
  return (
    <figure className="eng-card eng-tick" aria-label="One step, in the browser and on the server">
      <table>
        <thead><tr><th scope="col"><span className="sr-only">When</span></th><th scope="col">Your browser</th><th scope="col">Office server, 20 ticks a second</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.when} className={r.fix ? 'fix' : undefined}><th scope="row">{r.when}</th><td>{r.browser}</td><td>{r.server}</td></tr>
        ))}</tbody>
      </table>
    </figure>
  )
}

/** Words wrong or missing in recorded meetings, before and after cutting at pauses. */
export function SpeechShown() {
  const bars = [{ label: 'One long stream', value: 38 }, { label: 'Cut where people pause', value: 22 }]
  return (
    <figure className="eng-card eng-bars" aria-label="Words that came out wrong or went missing">
      <p className="eng-q">Words that came out wrong or went missing</p>
      <ul>
        {bars.map((b) => (
          <li key={b.label}>
            <span className="eng-bar-label">{b.label}</span>
            <span className="eng-bar"><span style={{ width: `${(b.value / 40) * 100}%` }} /></span>
            <strong>{b.value}%</strong>
          </li>
        ))}
      </ul>
      <figcaption>In our recorded meetings, written down by Chrome’s speech recognition.</figcaption>
    </figure>
  )
}

/** Offices in one database. */
export function OfficesShown() {
  const offices = [
    { name: 'A design studio', note: 'Team office' },
    { name: 'An agency', note: 'Team office' },
    { name: 'Demo copy', note: 'One visitor, deleted within an hour' },
    { name: 'Demo copy', note: 'Another visitor' },
  ]
  return (
    <figure className="eng-card eng-offices" aria-label="Many offices in one database">
      <p className="eng-q">One Postgres database</p>
      <ul>{offices.map((o, i) => <li key={i}><strong>{o.name}</strong><span>{o.note}</span></li>)}</ul>
      <figcaption>Every row carries its office. The rules that keep a guest out of a client keep one office out of another.</figcaption>
    </figure>
  )
}

/** The connector's tools, by what they do. */
export function ToolsShown() {
  const groups: { what: string; tools: string[] }[] = [
    { what: 'Read', tools: ['search', 'list_clients', 'get_client', 'list_meetings', 'get_meeting', 'get_transcript', 'get_document', 'brain_page', 'whos_here'] },
    { what: 'Act', tools: ['propose_change', 'list_approvals', 'decide_change', 'post_message', 'follow_meeting'] },
  ]
  return (
    <figure className="eng-card eng-tools" aria-label="The connector's tools">
      {groups.map((g) => (
        <div key={g.what}>
          <p className="eng-q">{g.what}</p>
          <ul>{g.tools.map((t) => <li key={t}><code>{t}</code></li>)}</ul>
        </div>
      ))}
      <figcaption>The tools Claude or ChatGPT sees. Each call is checked as the person who connected it.</figcaption>
    </figure>
  )
}

/** An item in Approvals, as a person sees it. */
export function ApprovalShown() {
  return (
    <figure className="eng-card eng-approval" aria-label="A proposed change waiting in Approvals">
      <p className="eng-q">Waiting for a decision · Northwind</p>
      <p className="eng-approval-what">Move the design review from 6 to 9 January</p>
      <p className="eng-approval-from">Proposed by the meeting notes, from “Let’s give their brand team another week.”</p>
      <div className="eng-approval-buttons" aria-hidden="true"><span className="b dark">Approve</span><span className="b">Reject</span></div>
      <figcaption>An example. A date is an important change, so only the client’s Lead or an admin may approve it.</figcaption>
    </figure>
  )
}

/** Where the secret keys are. */
export function KeysShown() {
  return (
    <figure className="eng-card eng-keys" aria-label="Where the secret keys are kept">
      <div>
        <p className="eng-q">Office server</p>
        <ul><li>AI model key</li><li>LiveKit key</li><li>Database connection</li></ul>
      </div>
      <div>
        <p className="eng-q">Your browser</p>
        <ul><li>Your own sign-in</li><li className="none">No secret keys</li></ul>
      </div>
      <figcaption>The browser asks; the server decides and holds every key.</figcaption>
    </figure>
  )
}

/** A way to report a problem. */
export function ReportShown() {
  return (
    <figure className="eng-card eng-report" aria-label="Report a security problem">
      <p className="eng-q">Found a security problem?</p>
      <p>Please tell us before anyone else, so it can be fixed first.</p>
      <a className="btn-dark" {...link('/contact')}>Get in touch</a>
    </figure>
  )
}
