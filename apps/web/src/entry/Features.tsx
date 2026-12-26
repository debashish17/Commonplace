import Picture from './Picture'
import Site, { WayIn } from './Site'

/** What a team gets, by what they do with it. */
const GROUPS: { id: string; title: string; lede: string; items: { what: string; how: string }[] }[] = [
  {
    id: 'office', title: 'An office you can walk into',
    lede: 'Everybody is somewhere: at a desk, in a meeting room, on the sofa by the window. You see who is free before you interrupt them.',
    items: [
      { what: 'Walk over, sit down, say hello', how: 'Click the floor to go there and a chair to sit in it. Wave across the room.' },
      { what: 'Rooms with doors', how: 'A room is open, asks you to knock, or is locked, and the people inside decide.' },
      { what: 'Make it yours', how: 'Pick a body, colours and an accessory. An admin picks the layout of the floor and its light.' },
    ],
  },
  {
    id: 'calls', title: 'Calls and meetings',
    lede: 'Click somebody to call them, or step into a room to join whoever is in it. A meeting fills the screen when you want it to.',
    items: [
      { what: 'Business calls take notes', how: 'What is said is written down with who said it, and the notes are there when the call ends. A personal call is never written down.' },
      { what: 'Changes come out of meetings', how: 'A moved date or a new promise becomes a proposed change to the client’s record, waiting for a person.' },
      { what: 'Messages', how: 'To the whole office or one person, with a count of what you have not read.' },
    ],
  },
  {
    id: 'clients', title: 'Clients and projects',
    lede: 'A light CRM for a services team: who the client is, what is due, what was promised, and what happened.',
    items: [
      { what: 'Records you can trust', how: 'Projects, milestones, tasks and promises, each with a timeline of who changed what and when.' },
      { what: 'A room per client', how: 'Give a client its own room: its record is on the wall screen, and its people can come in as guests.' },
      { what: 'Guests see their room only', how: 'A client’s people see their own room and records, and nothing about anybody else.' },
    ],
  },
  {
    id: 'brain', title: 'A memory for the company',
    lede: 'Notes, documents and meetings in one place, linked to each other, and something that answers when you ask.',
    items: [
      { what: 'Pages and links', how: 'Pages in Markdown with links between them, and a graph of them you can drag about.' },
      { what: 'Documents', how: 'Upload PDFs and Word files: they are read and become searchable with everything else.' },
      { what: 'Ask the office', how: 'Answers name the records they come from. When there is none, it says “I don’t have a record of that.”' },
    ],
  },
  {
    id: 'ada', title: 'Ada, who works there too',
    lede: 'An AI coworker with a desk by the reception. She sits in on business meetings, drafts, summarises and runs errands.',
    items: [
      { what: 'She proposes, you decide', how: 'Nothing Ada writes changes a record until a person with the right to approves it.' },
      { what: 'She sees what you see', how: 'Ada answers you with what you may read, and nothing else.' },
      { what: 'She keeps to a budget', how: 'When the day’s AI allowance is spent, she answers with simple rules instead of the model.' },
    ],
  },
]

/** "/features": what a team gets. */
export default function Features() {
  return (
    <Site title="Features · Commonplace" className="doc">
      <header className="doc-head">
        <h1>Everything a small team does all day, in one place</h1>
        <p>Commonplace is an office, a phone, a chat, a client list and a memory, for teams of 2 to 15 who work for clients.</p>
      </header>
      {GROUPS.map((g, i) => (
        <section key={g.id} className="doc-group" aria-labelledby={g.id}>
          <div className="doc-group-head">
            <h2 id={g.id}>{g.title}</h2>
            <p>{g.lede}</p>
          </div>
          <dl className="doc-list">{g.items.map((it) => <div key={it.what}><dt>{it.what}</dt><dd>{it.how}</dd></div>)}</dl>
          {i === 1 && <Picture name="meeting" sizes="(min-width: 1000px) 46vw, 100vw" alt="The Acme room: three people at a round table, a screen with the client’s record on the wall." />}
        </section>
      ))}
      <WayIn />
    </Site>
  )
}
