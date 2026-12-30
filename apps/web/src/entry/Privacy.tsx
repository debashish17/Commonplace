import { link } from './route'
import Site from './Site'

const MAIL = 'hello@dibyadebashish.com'

/** What is kept about a person, and why: plainly, for people and for Google's sign-in (2026-12-28). */
const PARTS: { id: string; title: string; items: { what: string; how: string }[] }[] = [
  {
    id: 'kept', title: 'What is kept about you',
    items: [
      { what: 'When you sign in', how: 'Your email address and your name. With Google, that is all Commonplace asks Google for: no contacts, no mail, no files. Your name is what others in your office see; you can change it.' },
      { what: 'In your office', how: 'What you and your team put there: messages, clients and their records, meeting notes, pages, documents, and what the AI was asked. Only the people of that office see it, as their roles allow.' },
      { what: 'When you write to us', how: 'What you send on the contact page or ask for after signing in: your name, address and message. Only the developer reads it.' },
      { what: 'Counts of use', how: 'How much the AI was used, by office and by person, so that each office stays within its allowance.' },
      { what: 'Counts of visits', how: 'Vercel Web Analytics counts visits to each page, with the site you came from, your country, and your kind of browser and device. It uses no cookies, and gets only the page’s name: never your name or email, or what is open in your office. The site itself counts clicks on its buttons and faults (what kind, on which page), one number a day, with nothing about who.' },
    ],
  },
  {
    id: 'not', title: 'What is not',
    items: [
      { what: 'No advertising, no selling', how: 'Nothing about you is sold, shared for advertising, or used to train AI models.' },
      { what: 'No recordings', how: 'Calls are not recorded. In a business call the words are written down for the meeting’s notes; personal calls are not.' },
      { what: 'No tracking cookies', how: 'The page keeps your sign-in in your browser, and nothing else follows you around the web.' },
    ],
  },
  {
    id: 'go', title: 'How long, and who else',
    items: [
      { what: 'The demo', how: 'A copy of the demo office, with everything done in it, is deleted when it closes, within an hour.' },
      { what: 'Your office', how: 'Kept while it is used. Ask, and your account, or your whole office, is deleted.' },
      { what: 'Who helps to run it', how: 'Supabase keeps the data (in Singapore), Fly.io runs the server, Vercel serves the pages and counts visits to them, LiveKit carries calls, and the AI model the office uses answers questions. Each gets only what its part needs.' },
    ],
  },
]

/** "/privacy". */
export default function Privacy() {
  return (
    <Site title="Privacy · Commonplace" className="doc">
      <header className="doc-head">
        <h1>Privacy</h1>
        <p>Commonplace is built and run by one developer, Dibya Debashish, while it is in early access. This page says what it keeps about you and why. Questions, or a deletion: write to <a href={`mailto:${MAIL}`}>{MAIL}</a>.</p>
      </header>
      {PARTS.map((p) => (
        <section key={p.id} className="doc-group" aria-labelledby={p.id}>
          <div className="doc-group-head"><h2 id={p.id}>{p.title}</h2></div>
          <dl className="doc-list">{p.items.map((it) => <div key={it.what}><dt>{it.what}</dt><dd>{it.how}</dd></div>)}</dl>
        </section>
      ))}
      <p className="doc-foot small">How the office is kept safe: <a {...link('/security')}>Security</a>. The rules for using it: <a {...link('/terms')}>Terms</a>. Last changed 30 December 2026.</p>
    </Site>
  )
}
