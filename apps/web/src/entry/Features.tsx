
import type { ReactNode } from 'react'
import { AdaShown, BrainShown, CallShown, ClaudeShown, ClientShown, OfficeShown } from './Shown'

/** What a team gets, by what they do with it, and what each looks like. */
const GROUPS: { id: string; title: string; lede: string; shown: ReactNode; items: { what: string; how: string }[] }[] = [
  {
    id: 'office', title: 'An office you can walk into',
    lede: 'Everybody is somewhere, so you see who is free before you interrupt them.', shown: <OfficeShown />,
    items: [
      { what: 'Walk over, sit down, say hello', how: 'Click the floor to go there and a chair to sit in it. Wave across the room.' },
      { what: 'Rooms with doors', how: 'A room is open, asks you to knock, or is locked, and the people inside decide.' },
      { what: 'Make it yours', how: 'Pick a body and its colours. An admin picks the layout of the floor and its light.' },
    ],
  },
  {
    id: 'calls', title: 'Calls and meetings',
    lede: 'Click somebody to call them, or step into a room to join whoever is in it.', shown: <CallShown />,
    items: [
      { what: 'Business calls take notes', how: 'What is said in Chrome is written down with who said it, and the notes are there when the call ends. A personal call is never written down.' },
      { what: 'Changes come out of meetings', how: 'A moved date or a new promise becomes a proposed change to the client’s record, waiting for a person.' },
      { what: 'Messages', how: 'To the whole office or one person, with a count of what you have not read.' },
    ],
  },
  {
    id: 'clients', title: 'Clients and projects',
    lede: 'A light CRM for a services team: who the client is, what is due, and what was promised.', shown: <ClientShown />,
    items: [
      { what: 'Records you can trust', how: 'Projects, milestones, tasks and promises, each with a timeline of who changed what and when.' },
      { what: 'A room per client', how: 'Give a client its own room: its record is on the wall screen, and its people can come in as guests.' },
      { what: 'Guests see their room only', how: 'A client’s people see their own room and records, and nothing about anybody else.' },
    ],
  },
  {
    id: 'brain', title: 'A memory for the company',
    lede: 'Notes, documents and meetings, linked, and something that answers when you ask.', shown: <BrainShown />,
    items: [
      { what: 'Pages and links', how: 'Pages in Markdown with links between them, and a graph of them you can drag about.' },
      { what: 'Documents', how: 'Upload PDFs and Word files: they are read and become searchable with everything else.' },
      { what: 'Ask the office', how: 'Answers name the records they come from. When there is none, it says “I don’t have a record of that.”' },
    ],
  },
  {
    id: 'ada', title: 'Ada, who works there too',
    lede: 'An AI coworker with a desk by the reception, who sits in on business meetings and runs errands.', shown: <AdaShown />,
    items: [
      { what: 'She proposes, you decide', how: 'Nothing Ada writes changes a record until a person with the right to approves it.' },
      { what: 'She sees what you see', how: 'Ada answers you with what you may read, and nothing else.' },
      { what: 'She keeps to a budget', how: 'When the day’s AI allowance is spent, she answers with simple rules instead of the model.' },
    ],
  },
  {
    id: 'claude', title: 'In Claude and ChatGPT',
    lede: 'Work in the office from the assistant you already use, without opening Commonplace.', shown: <ClaudeShown />,
    items: [
      { what: 'Connect it once', how: 'Add Commonplace to Claude or ChatGPT as a connector and sign in. It works as you, and sees only what you may see.' },
      { what: 'Ask, propose, write', how: 'Ask about a client or a meeting, propose changes, and post in the office’s chat, marked “via Claude” or “via ChatGPT”.' },
      { what: 'People still decide', how: 'An important change waits for a person in Commonplace, and an admin turns connectors on for the office.' },
    ],
  },
]

/** On the front page, "/#features": what a team gets. */
export default function Features() {
  return (
    <section id="features" className="front-part" aria-labelledby="features-head">
      {GROUPS.map((g, i) => {
        const feature = (
          <section key={g.id} className={`feature${i % 2 ? ' flip' : ''}`} aria-labelledby={g.id}>
            <div className="feature-words">
              <h3 id={g.id}>{g.title}</h3>
              <p className="feature-lede">{g.lede}</p>
              <dl>{g.items.map((it) => <div key={it.what}><dt>{it.what}</dt><dd>{it.how}</dd></div>)}</dl>
            </div>
            <div className="feature-shown">{g.shown}</div>
          </section>
        )
        // the heading shares the first feature's screen, so it never stands alone
        return i > 0 ? feature : (
          <div key="first" className="feature-screen">
            <header className="doc-head">
              <h2 id="features-head">Everything a small team does all day, in one place</h2>
              <p>Commonplace is an office, a phone, a chat, a client list and a memory, for teams of 2 to 15 who work for clients.</p>
            </header>
            {feature}
          </div>
        )
      })}
    </section>
  )
}
