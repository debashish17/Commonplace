import Site, { WayIn } from './Site'

/** What happens to a team's words and records, said plainly. */
const PARTS: { id: string; title: string; items: { what: string; how: string }[] }[] = [
  {
    id: 'who', title: 'Who gets in, and what they see',
    items: [
      { what: 'By invitation', how: 'An admin adds a person’s email address. They sign in with Google, or with a link that comes by email; there are no passwords to steal or reuse.' },
      { what: 'Rights in the database itself', how: 'Who may read and change what is enforced by Postgres row-level security, not only by the page. A person sees what their role allows.' },
      { what: 'Guests see their own room', how: 'A client’s people see the rooms and records they were given, and nothing about other clients.' },
    ],
  },
  {
    id: 'ai', title: 'The AI',
    items: [
      { what: 'It cannot change a record', how: 'Ada and the meeting notes can only propose a change. A person with the right to approve it decides, and the record says who.' },
      { what: 'It searches as you', how: 'A question finds only what the person asking may read. The answer names its sources, or says it has none.' },
      { what: 'Where your words go', how: 'A question, with the records found for it, goes to the AI model the office is set up with. The browser never talks to the model and holds no key.' },
    ],
  },
  {
    id: 'connectors', title: 'Claude and ChatGPT',
    items: [
      { what: 'Off until an admin turns them on', how: 'A person can connect Claude or ChatGPT to the office only once an admin allows it. The demo office never does, and guests never can.' },
      { what: 'As you, and less', how: 'A connected app sees what the person who connected it may see. It can propose changes and approve everyday ones, but never an important change, and never do what an admin does. The database holds it to that.' },
      { what: 'Where its reads go', how: 'What it reads goes to Claude or ChatGPT, under the person’s own account there. What it writes in the chat says which app it came from, and admins see each thing it did.' },
    ],
  },
  {
    id: 'calls', title: 'Calls and speech',
    items: [
      { what: 'Calls', how: 'Voice and video travel through LiveKit Cloud. Each call is a room of its own there.' },
      { what: 'Written down only in business calls', how: 'In a business call, your own words are written down by Chrome’s built-in speech recognition, which can send the audio to Google’s speech service to do so. A personal call is never written down.' },
      { what: 'No recordings', how: 'No audio or video is stored. The written lines are kept for the meeting’s notes.' },
    ],
  },
  {
    id: 'where', title: 'Where it lives',
    items: [
      { what: 'Data', how: 'Records, pages and uploaded documents are kept in Postgres and storage on Supabase, in Singapore.' },
      { what: 'The app', how: 'The office’s server runs on Fly.io; the pages are served by Vercel.' },
      { what: 'Early access', how: 'Commonplace has no security certification yet. If that matters to your clients, ask before you bring their records in.' },
    ],
  },
]

/** "/security": security and privacy. */
export default function Security() {
  return (
    <Site title="Security and privacy · Commonplace" className="doc">
      <header className="doc-head">
        <h1>Security and privacy</h1>
        <p>Your team’s meetings and your clients’ records are the most sensitive things you have. Here is what Commonplace does with them, and what it does not.</p>
      </header>
      {PARTS.map((p) => (
        <section key={p.id} className="doc-group" aria-labelledby={p.id}>
          <div className="doc-group-head"><h2 id={p.id}>{p.title}</h2></div>
          <dl className="doc-list">{p.items.map((it) => <div key={it.what}><dt>{it.what}</dt><dd>{it.how}</dd></div>)}</dl>
        </section>
      ))}
      <WayIn />
    </Site>
  )
}
